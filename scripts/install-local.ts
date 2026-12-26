// Build the app from this checkout and install it over the installed copy, without a release (`pnpm install:local`
// runs it, after writing the third-party notices). For using a fix every day before it is released. Windows only.
//
// The build is the one a release makes, but for its version (scripts/release/local-version.ts) and the updater's
// files, so it needs no signing key. The installer runs as it does for an update from within the app: it keeps the
// data, asks nothing, and opens the app when it is done. It closes a running copy without asking, so this waits until
// you have closed it. release/ is left alone: what is in there is for a release.
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { cargoTargetDirectory } from "./release/installers.ts";
import { localVersion } from "./release/local-version.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const localAppData = process.env["LOCALAPPDATA"];
if (process.platform !== "win32" || !localAppData) {
  console.error("This installs the Windows app only. `pnpm bundle:local` builds the installer for this system.");
  process.exit(1);
}

const { version: released } = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8")) as {
  version: string;
};
const version = localVersion(released, git("rev-parse", "--short", "HEAD"), git("status", "--porcelain") !== "");
console.log(`Building Maskette ${version}.`);

const tauriCli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const config = JSON.stringify({ version, bundle: { createUpdaterArtifacts: false } });
const build = spawnSync(process.execPath, [tauriCli, "build", "--config", config], { cwd: root, stdio: "inherit" });
if (build.error) console.error(build.error.message);
if (build.status !== 0) process.exit(build.status ?? 1);

const installer = join(
  cargoTargetDirectory(root),
  "release",
  "bundle",
  "nsis",
  `Maskette_${version}_${process.arch}-setup.exe`,
);
if (!existsSync(installer)) {
  console.error(`The build left no installer at ${installer}.`);
  process.exit(1);
}

// Where the installer puts the app (`installMode: "currentUser"`).
const app = join(localAppData, "Maskette", "maskette.exe");
if (isRunning(app)) {
  console.log("Maskette is open. Close it to go on with the installation.");
  while (isRunning(app)) await sleep(1000);
}

// The arguments the updater passes: /P shows only the progress, /UPDATE replaces the app in place, /R opens it.
console.log("Installing.");
const install = spawnSync(installer, ["/P", "/UPDATE", "/R"], { stdio: "inherit" });
if (install.error) console.error(install.error.message);
if (install.status !== 0) {
  console.error(`The installer did not finish (exit code ${install.status}). It is still at ${installer}.`);
  process.exit(1);
}
// Left there, it would be the newest installer, which `pnpm release:copy` takes.
rmSync(installer, { force: true });
console.log(`Installed Maskette ${version}. The app offers the next release as an update when it is out.`);

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

/** Windows does not let the file of a running program be opened for writing. */
function isRunning(file: string): boolean {
  try {
    closeSync(openSync(file, "r+"));
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return false;
    if (code === "EBUSY") return true;
    throw error;
  }
}
