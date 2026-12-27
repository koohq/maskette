import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { dropArtifact, isKept, keepArtifact, soleArtifact } from "./kept-artifact.ts";

/** A folder like release/other-os/linux after a download, removed after the test. */
function downloaded(t: TestContext): string {
  const parent = mkdtempSync(join(tmpdir(), "maskette-artifact-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const dir = join(parent, "linux");
  mkdirSync(dir);
  writeFileSync(join(dir, "Maskette_0.1.5_amd64.deb"), "the package");
  writeFileSync(join(dir, "third-party-notices.txt"), "the notices");
  return dir;
}

test("a kept download is used again for the same artifact only", (t) => {
  const dir = downloaded(t);
  assert.equal(isKept(dir, 7), false);
  keepArtifact(dir, 7);
  assert.equal(isKept(dir, 7), true);
  assert.equal(isKept(dir, 8), false);
});

test("a download that changed since is not used again", (t) => {
  const dir = downloaded(t);
  const installer = join(dir, "Maskette_0.1.5_amd64.deb");
  keepArtifact(dir, 7);
  writeFileSync(installer, "the packagE");
  assert.equal(isKept(dir, 7), false);
  writeFileSync(installer, "the package");
  assert.equal(isKept(dir, 7), true);
  writeFileSync(join(dir, "extra.txt"), "");
  assert.equal(isKept(dir, 7), false);
  rmSync(join(dir, "extra.txt"));
  rmSync(installer);
  assert.equal(isKept(dir, 7), false);
  rmSync(dir, { recursive: true });
  assert.equal(isKept(dir, 7), false);
});

test("an unreadable record counts as none", (t) => {
  const dir = downloaded(t);
  writeFileSync(`${dir}.json`, "{");
  assert.equal(isKept(dir, 7), false);
});

test("dropping a download removes its record too", (t) => {
  const dir = downloaded(t);
  keepArtifact(dir, 7);
  dropArtifact(dir);
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(`${dir}.json`), false);
  dropArtifact(dir);
});

test("an artifact is only told apart when its name is there once", () => {
  const macos = { id: 1, name: "maskette-macos-arm64", size_in_bytes: 10 };
  const linux = { id: 2, name: "maskette-linux-x64", size_in_bytes: 20 };
  assert.equal(soleArtifact([macos, linux], "maskette-linux-x64"), linux);
  assert.equal(soleArtifact([macos], "maskette-linux-x64"), undefined);
  assert.equal(soleArtifact([macos, linux, { ...linux, id: 3 }], "maskette-linux-x64"), undefined);
});
