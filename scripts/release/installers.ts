// The installers `tauri build` makes on each system (bundle.targets in src-tauri/tauri.conf.json): the folder under
// <Cargo's target directory>/release/bundle/ it leaves them in, and how their names end.

export type InstallerKind = { folder: string; suffix: string };

export const INSTALLER_KINDS: Partial<Record<NodeJS.Platform, InstallerKind[]>> = {
  win32: [{ folder: "nsis", suffix: "-setup.exe" }],
  darwin: [{ folder: "dmg", suffix: ".dmg" }],
  linux: [
    { folder: "appimage", suffix: ".AppImage" },
    { folder: "deb", suffix: ".deb" },
  ],
};

export type BuiltFile = { name: string; time: number };

/** The one built last among the files of a kind: older versions can still sit next to the new one. */
export function newestOfKind(files: BuiltFile[], kind: InstallerKind): BuiltFile | undefined {
  return files.filter((file) => file.name.endsWith(kind.suffix)).sort((a, b) => b.time - a.time)[0];
}
