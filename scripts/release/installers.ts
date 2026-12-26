// The installers `tauri build` makes on each system (bundle.targets in src-tauri/tauri.conf.json): the folder under
// <Cargo's target directory>/release/bundle/ it leaves them in, and how their names end.

import { execFileSync } from "node:child_process";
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
