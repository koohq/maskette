// Publish the installer `pnpm bundle` built as a GitHub release, with the latest.json installed copies read, and
// the macOS and Linux installers from the newest successful run of bundle-other-os.yml that built the same app.
//
// Run it after `pnpm bundle` (with the signing key set), on a clean main that is pushed, once bundle-other-os.yml
// has passed on it. It writes latest.json with the release notes, checks that the pieces belong together, shows
// what it will publish and asks first. After publishing, it waits (up to 15 minutes) until the updater's endpoint
// names the new version.
//
// Usage: pnpm release:publish --notes <file> [--dry-run] [--yes]
//   --notes <file>  release notes as plain text, shown in the app's update dialog and on the release page
//                   (`pnpm release:notes` drafts them; a line still starting with "TODO:" stops the release)
//   --dry-run       check and show everything, but publish nothing
//   --yes           publish without asking
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { signatureProblem } from "./minisign.ts";
import { hasTodo, TODO_MARKER } from "./release/draft-notes.ts";
import { cargoTargetDirectory, removeOldInstallers } from "./release/installers.ts";
import { dropArtifact, isKept, keepArtifact, type RunArtifact, soleArtifact } from "./release/kept-artifact.ts";
import {
  artifactProblem,
  BUNDLE_WORKFLOW,
  type BundleRun,
  noticesName,
  noticesVersion,
  OTHER_SYSTEMS,
  pickBundleRun,
} from "./release/other-os.ts";
import { describeAnswer, formatDuration, waitForLatest } from "./release/wait-for-latest.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: options } = parseArgs({
  options: {
    notes: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(`Not published: ${message}`);
  process.exit(1);
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { cwd: root, encoding: "utf8" }).trim();
}

if (!options.notes) fail("give the release notes with --notes <file>.");
const notesFile = resolve(options.notes);
if (!existsSync(notesFile)) fail(`there is no notes file at ${options.notes}.`);
const notes = readFileSync(notesFile, "utf8").trim();
if (!notes) fail("the notes file is empty.");
if (hasTodo(notes)) fail(`the notes still have a line starting with "${TODO_MARKER}". Write it, then publish.`);

// tauri.conf.json's version is the one the updater compares; Cargo's must say the same.
const config = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8")) as {
  version?: string;
  plugins?: { updater?: { pubkey?: string; endpoints?: string[] } };
};
const version = config.version ?? "";
const cargoVersion = /^version = "([^"]+)"/m.exec(readFileSync(join(root, "src-tauri", "Cargo.toml"), "utf8"))?.[1];
if (!version || version !== cargoVersion) {
  fail(`tauri.conf.json says ${version || "no version"} and src-tauri/Cargo.toml says ${cargoVersion ?? "none"}.`);
}
const tag = `v${version}`;
const endpoint = config.plugins?.updater?.endpoints?.[0] ?? "";
const repo = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/latest\/download\/latest\.json$/.exec(endpoint)?.[1];
if (!repo) fail(`the updater endpoint in tauri.conf.json is not a GitHub release URL: ${endpoint}`);
const pubkey = config.plugins?.updater?.pubkey;
if (!pubkey) fail("tauri.conf.json has no updater public key.");

// Made from main as it is on GitHub, with nothing left uncommitted.
if (run("git", ["status", "--porcelain"])) {
  fail("there are uncommitted changes. Commit and push them, then build again.");
}
if (run("git", ["rev-parse", "--abbrev-ref", "HEAD"]) !== "main") fail("releases are made from main.");
run("git", ["fetch", "--quiet", "origin", "main"]);
const head = run("git", ["rev-parse", "HEAD"]);
if (head !== run("git", ["rev-parse", "origin/main"])) fail("main differs from origin/main. Push (or pull) first.");
if (run("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`])) {
  fail(`${tag} already exists on GitHub. Raise the version and build again.`);
}

// latest.json for the newest build, with the notes.
execFileSync(process.execPath, [join(root, "scripts", "copy-installer.ts"), "--notes", notesFile], {
  cwd: root,
  stdio: "inherit",
});
const latestPath = join(root, "release", "latest.json");
if (!existsSync(latestPath)) {
  fail("the build has no signature. Set TAURI_SIGNING_PRIVATE_KEY and its password, then run `pnpm bundle`.");
}
const latest = JSON.parse(readFileSync(latestPath, "utf8")) as {
  version: string;
  platforms: Record<string, { url: string } | undefined>;
};
if (latest.version !== version) fail(`the newest build is ${latest.version}, not ${version}. Run \`pnpm bundle\`.`);
const installerName = latest.platforms["windows-x86_64"]?.url.split("/").pop() ?? "";
const installer = join(root, "release", installerName);
const signatureFile = `${installer}.sig`;
// Where `tauri build` left it, and the ones before it. Asked now, so that nothing can fail on it after publishing.
const buildFolder = join(cargoTargetDirectory(root), "release", "bundle", "nsis");

// Built after the last commit to the app, so it is what main holds. The app answers other apps with LOCAL-API.md.
const appPaths = ["src-tauri", "frontend", "LOCAL-API.md", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"];
const lastChange = Number(run("git", ["log", "-1", "--format=%ct", "--", ...appPaths])) * 1000;
if (statSync(installer).mtimeMs < lastChange) {
  fail("the installer is older than the last commit to the app. Run `pnpm bundle` again.");
}

// The third-party notices that went into the same build, for anyone who reads them before installing.
const noticesFile = join(root, "release", "third-party-notices.txt");
if (!existsSync(noticesFile)) fail("the build has no third-party notices. Run `pnpm bundle`, which writes them.");
if (noticesVersion(readFileSync(noticesFile, "utf8")) !== version || statSync(noticesFile).mtimeMs < lastChange) {
  fail("the third-party notices are not from this build. Run `pnpm bundle` again.");
}

// Signed with the key installed copies trust; anything else they would refuse to install.
const problem = signatureProblem(readFileSync(installer), readFileSync(signatureFile, "utf8"), pubkey);
if (problem) fail(`the installer's signature does not check out with the updater's public key: ${problem}.`);

// The macOS and Linux installers, from the newest run of bundle-other-os.yml on a commit with the same app as this
// one, so a later commit to the README or the docs needs no new build. Each comes with the notices of its build.
// They stay in release/other-os/, so running this again does not download them again (release/kept-artifact.ts).
const sameApp = (sha: string): boolean =>
  spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: root }).status === 0 &&
  spawnSync("git", ["diff", "--quiet", sha, head, "--", ...appPaths], { cwd: root }).status === 0;
const runs = JSON.parse(
  run("gh", [
    "run",
    "list",
    "--repo",
    repo,
    "--workflow",
    BUNDLE_WORKFLOW,
    "--branch",
    "main",
    "--status",
    "success",
    "--limit",
    "30",
    "--json",
    "databaseId,headSha",
  ]),
) as BundleRun[];
const bundleRun = pickBundleRun(runs, sameApp);
if (!bundleRun) {
  fail(`no successful run of ${BUNDLE_WORKFLOW} built this app. Run it on main and wait for it to pass.`);
}
const windowsNotices = join(root, "release", noticesName("windows"));
copyFileSync(noticesFile, windowsNotices);
const { artifacts } = JSON.parse(
  run("gh", ["api", `repos/${repo}/actions/runs/${bundleRun.databaseId}/artifacts`]),
) as {
  artifacts: RunArtifact[];
};
const mib = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
const otherFiles: string[] = [];
for (const target of OTHER_SYSTEMS) {
  const dir = join(root, "release", "other-os", target.system);
  const artifact = soleArtifact(artifacts, target.artifact);
  const kept = artifact !== undefined && isKept(dir, artifact.id);
  if (kept) {
    console.log(`Using ${target.artifact} from the earlier download.`);
  } else {
    dropArtifact(dir);
    const size = artifact ? ` (${mib(artifact.size_in_bytes)})` : "";
    console.log(`Downloading ${target.artifact}${size} from GitHub. This can take a minute or more.`);
    const startedAt = Date.now();
    const downloaded = spawnSync(
      "gh",
      ["run", "download", String(bundleRun.databaseId), "--repo", repo, "--name", target.artifact, "--dir", dir],
      { cwd: root, stdio: "inherit" },
    );
    if (downloaded.status !== 0) fail(`could not download ${target.artifact} from run ${bundleRun.databaseId}.`);
    console.log(`Downloaded in ${formatDuration(Date.now() - startedAt)}.`);
  }
  const files = readdirSync(dir);
  const noticesPath = join(dir, "third-party-notices.txt");
  const notices = existsSync(noticesPath) ? readFileSync(noticesPath, "utf8") : undefined;
  const problem = artifactProblem(target, version, files, notices);
  if (problem) fail(`${problem}. Run ${BUNDLE_WORKFLOW} again on main.`);
  if (artifact && !kept) keepArtifact(dir, artifact.id);
  const renamed = join(root, "release", noticesName(target.system));
  copyFileSync(noticesPath, renamed);
  otherFiles.push(join(dir, target.installer(version)), renamed);
}

const shownFiles = [
  `${installerName} (${mib(statSync(installer).size)}), ${installerName}.sig, latest.json, ${noticesName("windows")}`,
  ...OTHER_SYSTEMS.map((target, index) => {
    const file = otherFiles[index * 2] ?? "";
    return `${target.installer(version)} (${mib(statSync(file).size)}), ${noticesName(target.system)}`;
  }),
];
console.log(`
Release ${tag} on ${repo}
  commit: ${run("git", ["log", "-1", "--format=%h %s"])}
  macOS and Linux from run ${bundleRun.databaseId} of ${BUNDLE_WORKFLOW} (${bundleRun.headSha.slice(0, 7)})
  files:  ${shownFiles.join("\n          ")}
  notes:
${notes
  .split(/\r?\n/)
  .map((line) => `    ${line}`)
  .join("\n")}
`);

if (options["dry-run"]) {
  console.log("Dry run: nothing was published.");
  process.exit(0);
}
if (!options.yes) {
  const prompt = createInterface({ input: stdin, output: stdout });
  const answer = await prompt.question("Publish it? Installed copies will offer this update. (y/N) ");
  prompt.close();
  if (answer.trim().toLowerCase() !== "y") {
    console.log("Not published.");
    process.exit(0);
  }
}

const created = spawnSync(
  "gh",
  [
    "release",
    "create",
    tag,
    installer,
    signatureFile,
    latestPath,
    windowsNotices,
    ...otherFiles,
    "--repo",
    repo,
    "--target",
    head,
    "--title",
    `Maskette ${version}`,
    "--notes-file",
    notesFile,
  ],
  { cwd: root, stdio: "inherit" },
);
if (created.status !== 0) fail("`gh release create` failed (see above).");
console.log(`Published ${tag}.`);

// Each release adds an installer to release/ and to Cargo's build folder. The older ones are on their own releases on
// GitHub.
const KEPT_INSTALLERS = 3;
for (const { dir, place } of [
  { dir: join(root, "release"), place: "release/" },
  { dir: buildFolder, place: "Cargo's build folder" },
]) {
  const { removed, failed } = removeOldInstallers(dir, version, KEPT_INSTALLERS);
  if (removed.length > 0) {
    console.log(`Deleted from ${place}, older than the last ${KEPT_INSTALLERS}: ${removed.join(", ")}`);
  }
  if (failed.length > 0) console.warn(`Could not delete from ${place}: ${failed.join(", ")}`);
}

// GitHub can take a while to point releases/latest at the new release, and until it does, installed copies keep
// finding the previous latest.json. Wait for the switch, so it is clear when the update can be tried.
console.log(`Waiting until the updater's latest.json names ${version} (Ctrl+C stops waiting; the release stays).`);
const waited = await waitForLatest({
  endpoint,
  version,
  timeoutMs: 15 * 60_000,
  intervalMs: 10_000,
  onWaiting: (answer, elapsedMs) => console.log(`  ${formatDuration(elapsedMs)}: ${describeAnswer(answer)}`),
});
if (waited.seen) {
  console.log(
    `Installed copies can find ${version} now, ${formatDuration(waited.elapsedMs)} after publishing. ` +
      `They offer it at their next launch, or at once with "Check now" in the settings.`,
  );
} else {
  console.log(
    `After ${formatDuration(waited.elapsedMs)}, ${describeAnswer(waited.last)}. ` +
      `Installed copies will find ${version} once GitHub points releases/latest at ${tag}.`,
  );
}
