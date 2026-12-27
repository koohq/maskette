// The installers `tauri build` makes on each system (bundle.targets in src-tauri/tauri.conf.json): the folder under
// <Cargo's target directory>/release/bundle/ it leaves them in, and how their names end.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export type InstallerKind = { folder: string; suffix: string };

export const INSTALLER_KINDS: Partial<Record<NodeJS.Platform, InstallerKind[]>> = {
  win32: [{ folder: "nsis", suffix: "-setup.exe" }],
  darwin: [{ folder: "dmg", suffix: ".dmg" }],
  linux: [{ folder: "deb", suffix: ".deb" }],
};

export type BuiltFile = { name: string; time: number };

/**
 * Where Cargo puts its build output, asked of Cargo: it may be outside the repository (a shared `target-dir` in the
 * user's Cargo config) instead of src-tauri/target.
 */
export function cargoTargetDirectory(root: string): string {
  const manifest = join(root, "src-tauri", "Cargo.toml");
  const metadata = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--manifest-path", manifest], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }),
  ) as { target_directory: string };
  return metadata.target_directory;
}

/** The one built last among the files of a kind: older versions can still sit next to the new one. */
export function newestOfKind(files: BuiltFile[], kind: InstallerKind): BuiltFile | undefined {
  return files.filter((file) => file.name.endsWith(kind.suffix)).sort((a, b) => b.time - a.time)[0];
}

/**
 * The Windows installers among `names`, with their signatures, that are older than the `keep` newest versions up to
 * `published`. That version, anything newer and every other file are never among them.
 */
export function oldInstallers(names: string[], published: string, keep: number): string[] {
  const versionOf = (name: string) => /^Maskette_(\d+\.\d+\.\d+)_[^_]+-setup\.exe(?:\.sig)?$/.exec(name)?.[1];
  const older = new Set(names.map(versionOf).filter((version) => version && compareVersions(version, published) < 0));
  const dropped = new Set([...older].sort((a = "", b = "") => compareVersions(b, a)).slice(Math.max(0, keep - 1)));
  return names.filter((name) => dropped.has(versionOf(name))).sort();
}

/** Delete the old installers in `dir`, if it exists, and say which are gone and which could not be deleted. */
export function removeOldInstallers(
  dir: string,
  published: string,
  keep: number,
): { removed: string[]; failed: string[] } {
  const removed: string[] = [];
  const failed: string[] = [];
  for (const name of oldInstallers(existsSync(dir) ? readdirSync(dir) : [], published, keep)) {
    try {
      rmSync(join(dir, name));
      removed.push(name);
    } catch {
      failed.push(name);
    }
  }
  return { removed, failed };
}

function compareVersions(a: string, b: string): number {
  const [left, right] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
