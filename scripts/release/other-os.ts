// The macOS and Linux installers a release carries. They are built on GitHub's runners by the workflow
// bundle-other-os.yml (without the updater's files, which need the signing key that stays on the maintainer's PC),
// and `pnpm release:publish` takes them from its artifacts.

export const BUNDLE_WORKFLOW = "bundle-other-os.yml";

export type OtherSystem = {
  /** The suffix of its third-party notices on the release: third-party-notices-<system>.txt. */
  system: "macos" | "linux";
  /** The artifact bundle-other-os.yml uploads its release/ folder as. */
  artifact: string;
  installer: (version: string) => string;
};

export const OTHER_SYSTEMS: OtherSystem[] = [
  { system: "macos", artifact: "maskette-macos-arm64", installer: (version) => `Maskette_${version}_aarch64.dmg` },
  { system: "linux", artifact: "maskette-linux-x64", installer: (version) => `Maskette_${version}_amd64.deb` },
];

/** The name each system's third-party notices get on the release, so the three lists can sit side by side. */
export function noticesName(system: "windows" | OtherSystem["system"]): string {
  return `third-party-notices-${system}.txt`;
}

/** The version in the heading `scripts/third-party-notices.ts` writes, or undefined. */
export function noticesVersion(text: string): string | undefined {
  return /^Third-party notices for Maskette (\S+)$/m.exec(text)?.[1];
}

export type BundleRun = { databaseId: number; headSha: string };

/**
 * The newest successful run (as `gh run list` gives them, newest first) whose commit holds the same app as the one
 * being released, so a later commit to the README or the docs needs no new build.
 */
export function pickBundleRun(runs: BundleRun[], sameApp: (sha: string) => boolean): BundleRun | undefined {
  return runs.find((run) => sameApp(run.headSha));
}

/** What is wrong with one system's downloaded artifact, given the files in it and its notices, or undefined. */
export function artifactProblem(
  target: OtherSystem,
  version: string,
  files: string[],
  notices: string | undefined,
): string | undefined {
  const installer = target.installer(version);
  if (!files.includes(installer)) {
    const found = files.filter((name) => name !== "third-party-notices.txt").join(", ") || "nothing else";
    return `${target.artifact} has no ${installer} (it has ${found})`;
  }
  if (notices === undefined) return `${target.artifact} has no third-party-notices.txt`;
  const listed = noticesVersion(notices);
  if (listed !== version) return `the third-party notices in ${target.artifact} are for ${listed ?? "no version"}`;
  return undefined;
}
