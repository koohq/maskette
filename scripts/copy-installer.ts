// Copy the installers that `tauri build` just made into ./release/, so they are easy to find, and write the
// `latest.json` that installed copies read to find updates. The installers are this system's
// (scripts/release/installers.ts): the NSIS setup.exe on Windows, the .dmg on macOS, the .deb on Linux.
// latest.json is written for the Windows installer only: updates are not offered on the others yet. A .deb is
// checked for the GStreamer plugin the third-party notices name (scripts/notices/gst-plugin.ts).
// Cargo may put its build output outside the repository (a shared `target-dir` in the user's Cargo config),
// so ask Cargo where that is instead of assuming src-tauri/target.
//
// Options:
//   --notes <file>   release notes for latest.json (shown in the app's update dialog), as plain text
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { GST_PLUGIN, pluginProblem, readPlugin } from "./notices/gst-plugin.ts";
import { type BuiltFile, INSTALLER_KINDS, newestOfKind } from "./release/installers.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = join(root, "src-tauri", "Cargo.toml");
const { values: options } = parseArgs({ options: { notes: { type: "string" } } });

const metadata = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--manifest-path", manifest], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }),
) as { target_directory: string };

const kinds = INSTALLER_KINDS[process.platform];
if (!kinds) {
  console.error(`Maskette has no installer for this system (${process.platform}).`);
  process.exit(1);
}

const outDir = join(root, "release");
const copied: { folder: string; file: BuiltFile; target: string }[] = [];
for (const kind of kinds) {
  const folder = join(metadata.target_directory, "release", "bundle", kind.folder);
  let files: BuiltFile[];
  try {
    files = readdirSync(folder).map((name) => ({ name, time: statSync(join(folder, name)).mtimeMs }));
  } catch {
    files = [];
  }
  const newest = newestOfKind(files, kind);
  if (!newest) {
    console.error(`No installer (*${kind.suffix}) found in ${folder}. Run \`pnpm bundle\` first.`);
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  const target = join(outDir, newest.name);
  copyFileSync(join(folder, newest.name), target);
  // Keep the build's time: `pnpm release:publish` compares it with the last commit to the app.
  utimesSync(target, new Date(), new Date(newest.time));
  console.log(`Installer copied to ${shown(target)}`);
  copied.push({ folder, file: newest, target });
}

// The third-party notices that went into this build: scripts/third-party-notices.ts writes them into frontend/public/,
// and the screen's build carries them into frontend/dist/. The release attaches them.
const noticesTarget = join(outDir, "third-party-notices.txt");
rmSync(noticesTarget, { force: true });
const builtNotices = join(root, "frontend", "dist", "third-party-notices.txt");
if (existsSync(builtNotices)) {
  copyFileSync(builtNotices, noticesTarget);
  utimesSync(noticesTarget, new Date(), statSync(builtNotices).mtime);
  console.log(`Third-party notices copied to ${shown(noticesTarget)}`);
} else {
  console.warn(
    "This build has no third-party notices (frontend/dist/third-party-notices.txt); `pnpm bundle` writes them.",
  );
}

// The notices list Tauri's GStreamer plugin, which the .deb carries, at the release scripts/notices/gst-plugin.ts names.
// Another Tauri CLI may bring another release, and then the notices would be wrong.
for (const { target } of copied.filter((entry) => entry.target.endsWith(".deb"))) {
  const problem = pluginProblem(basename(target), readPlugin(target));
  if (problem) {
    console.error(
      `The third-party notices do not fit ${shown(target)}: ${problem}.\n` +
        "Find which gst-plugin-tauri release the Tauri CLI bundles (crates/tauri-bundler/src/bundle/linux/gst-plugin/" +
        `README.md in the Tauri repository at the CLI's version), keep its Cargo.toml, Cargo.lock and license files ` +
        `in scripts/notices/ in place of ${GST_PLUGIN.dir}/, update scripts/notices/gst-plugin.ts, and build again.`,
    );
    process.exit(1);
  }
  console.log(
    `The GStreamer plugin in ${shown(target)} is ${GST_PLUGIN.name} ${GST_PLUGIN.version}, as the notices say.`,
  );
}

const windows = process.platform === "win32" ? copied[0] : undefined;
if (!windows) {
  console.log("latest.json is written for the Windows installer only; updates are not offered on this system yet.");
  process.exit(0);
}
const { folder: nsisDir, file: newest, target } = windows;

// The signature `tauri build` writes next to the installer when the signing key is set
// (TAURI_SIGNING_PRIVATE_KEY). One older than the installer belongs to an earlier build of the same version.
const signature = join(nsisDir, `${newest.name}.sig`);
if (!existsSync(signature) || statSync(signature).mtimeMs < newest.time) {
  // Files from an earlier signed build must not be published with this one.
  rmSync(join(outDir, "latest.json"), { force: true });
  rmSync(`${target}.sig`, { force: true });
  console.warn("No signature for this installer, so latest.json was not written (the build had no signing key).");
  process.exit(0);
}

const version = /_(\d+\.\d+\.\d+[^_]*)_[^_]+-setup\.exe$/.exec(newest.name)?.[1];
if (!version) {
  console.error(`Could not read the version from ${newest.name}.`);
  process.exit(1);
}

// Installed copies ask the endpoint in tauri.conf.json, `.../releases/latest/download/latest.json`; the installer
// is attached to the same GitHub release, whose tag is `v<version>`.
const config = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8")) as {
  plugins?: { updater?: { endpoints?: string[] } };
};
const endpoint = config.plugins?.updater?.endpoints?.[0] ?? "";
const releases = /^(https:\/\/github\.com\/[^/]+\/[^/]+\/releases)\/latest\/download\/latest\.json$/.exec(
  endpoint,
)?.[1];
if (!releases) {
  console.error(`The updater endpoint in tauri.conf.json is not a GitHub "latest release" URL: ${endpoint}`);
  process.exit(1);
}

copyFileSync(signature, `${target}.sig`);
const latest = {
  version,
  ...(options.notes ? { notes: readFileSync(options.notes, "utf8").trim() } : {}),
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(signature, "utf8").trim(),
      url: `${releases}/download/v${version}/${newest.name}`,
    },
  },
};
const latestPath = join(outDir, "latest.json");
writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`);
console.log(
  `Wrote ${shown(latestPath)} for version ${version}${options.notes ? "" : " (no release notes: --notes <file>)"}`,
);

function shown(path: string): string {
  return relative(root, path).replaceAll("\\", "/");
}
