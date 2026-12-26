// The version a build for your own PC carries (`pnpm install:local`): a pre-release of the patch after the version in
// tauri.conf.json, with the commit it was built from, such as `0.1.7-local.g1a2b3c4`. It is newer than the release it
// comes after, so the app does not offer that one as an update, and older than the next release, so the app does
// offer that. The settings page shows it, which tells such a build from a release.

/** `dirty`: whether the checkout had changes that were not committed. */
export function localVersion(released: string, commit: string, dirty: boolean): string {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(released);
  if (!parts) throw new Error(`The version in tauri.conf.json is not x.y.z: ${released}`);
  if (!/^[0-9a-f]+$/.test(commit)) throw new Error(`Not a commit hash: ${commit}`);
  // The "g", as in `git describe`: a part of digits only may not start with a zero in a semantic version.
  return `${parts[1]}.${parts[2]}.${Number(parts[3]) + 1}-local.g${commit}${dirty ? ".dirty" : ""}`;
}
