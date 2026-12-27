// The macOS and Linux builds a release carries are downloaded from a GitHub Actions run, which takes a minute or
// more each. `pnpm release:publish` keeps them, with a record of what they were, so that running it again (after
// --dry-run, or an answer of "no") uses them again. The files are hashed each time: what changed since, or was only
// partly written, is downloaded again.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** An artifact as GitHub's API lists it. Its ID is new with every upload, also when a run is started again. */
export type RunArtifact = { id: number; name: string; size_in_bytes: number };

/** The run's artifact of that name, or undefined when there is none, or more than one to tell apart. */
export function soleArtifact(artifacts: RunArtifact[], name: string): RunArtifact | undefined {
  const named = artifacts.filter((artifact) => artifact.name === name);
  return named.length === 1 ? named[0] : undefined;
}

/** Record that `dir` holds the files of this artifact. Call it once they are complete and checked. */
export function keepArtifact(dir: string, artifactId: number): void {
  writeFileSync(recordFile(dir), describe(dir, artifactId));
}

/** Whether `dir` still holds exactly the files that were recorded for this artifact. */
export function isKept(dir: string, artifactId: number): boolean {
  const record = recordFile(dir);
  return existsSync(dir) && existsSync(record) && readFileSync(record, "utf8") === describe(dir, artifactId);
}

/** Delete the files and their record, before a new download. */
export function dropArtifact(dir: string): void {
  rmSync(recordFile(dir), { force: true });
  rmSync(dir, { recursive: true, force: true });
}

/** Next to the folder, not in it: the folder holds what the artifact held and nothing else. */
function recordFile(dir: string): string {
  return `${dir}.json`;
}

function describe(dir: string, artifactId: number): string {
  const files = readdirSync(dir)
    .sort()
    .map((name) => [
      name,
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    ]);
  return `${JSON.stringify({ artifactId, sha256: Object.fromEntries(files) }, null, 2)}\n`;
}
