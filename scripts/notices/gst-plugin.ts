// Tauri's GStreamer plugin for audio and video over `asset://`. The Tauri CLI puts it into every .deb it builds,
// next to the app (usr/lib/<product name>/gstreamer-1.0/libgsttauriasset.so); which release it is follows the CLI's
// version (crates/tauri-bundler/src/bundle/linux/gst-plugin/README.md in the Tauri repository).
//
// The plugin's Cargo.toml, Cargo.lock and license files at that release's tag are kept in scripts/notices/<dir>/, so
// the third-party notices can list the crates compiled into it. `pnpm release:copy` checks the plugin in the built .deb
// against the hashes below; when the Tauri CLI moves to another release, that check stops until this file and the kept
// files are updated.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const GST_PLUGIN = {
  name: "gst-plugin-tauri",
  version: "0.0.2",
  /** Under scripts/notices/. */
  dir: "gst-plugin-tauri-0.0.2",
  url: "https://github.com/tauri-apps/tauri-gstreamer-plugin/releases/tag/gst-plugin-tauri-v0.0.2",
  /** The release's libgsttauriasset-x86_64.so and -aarch64.so, by the .deb's architecture. */
  sha256: {
    amd64: "7e94585bd146e20022df4fee574f10967840bae9ded3b5099a13b182cdb0d2f8",
    arm64: "7b80b57e5bcb8b806fd620ca879d52ccdd9a4d65a196918ad9b0ea8feffb8e5a",
  } as Record<string, string>,
} as const;

/**
 * The plugin's Cargo.lock with its own version set to the release's: the lock at the tag still names the version before
 * it, which `cargo metadata --locked` would refuse to rewrite. Nothing else in it changes.
 */
export function lockForRelease(lock: string, name: string, version: string): string {
  const own = new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = )"[^"]*"`);
  if (!own.test(lock)) throw new Error(`The Cargo.lock has no entry for ${name}.`);
  return lock.replace(own, `$1"${version}"`);
}

/** Why the plugin in `debName` (built for its architecture) is not the release the notices name; undefined if it is. */
export function pluginProblem(debName: string, plugin: Buffer | undefined): string | undefined {
  const arch = /_([^_]+)\.deb$/.exec(debName)?.[1] ?? "";
  const expected = GST_PLUGIN.sha256[arch];
  if (plugin === undefined) return `${debName} carries no libgsttauriasset.so`;
  if (expected === undefined) return `there is no hash of ${GST_PLUGIN.name} for ${arch || "this architecture"}`;
  const actual = createHash("sha256").update(plugin).digest("hex");
  if (actual !== expected)
    return `its libgsttauriasset.so (sha256 ${actual}) is not ${GST_PLUGIN.name} ${GST_PLUGIN.version}`;
  return undefined;
}

/** The plugin's file in a .deb, read with dpkg-deb and tar; undefined when the .deb has none. */
export function readPlugin(deb: string): Buffer | undefined {
  const tar = execFileSync("dpkg-deb", ["--fsys-tarfile", deb], { maxBuffer: 1024 * 1024 * 1024 });
  const names = execFileSync("tar", ["-t", "-f", "-"], { input: tar, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter((name) => name.endsWith("/libgsttauriasset.so"));
  const name = names[0];
  if (name === undefined) return undefined;
  return execFileSync("tar", ["-x", "-O", "-f", "-", name], { input: tar, maxBuffer: 64 * 1024 * 1024 });
}
