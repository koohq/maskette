import assert from "node:assert/strict";
import { test } from "node:test";
import { localVersion } from "./local-version.ts";

test("a local build is a pre-release of the next patch, with its commit", () => {
  assert.equal(localVersion("0.1.6", "1a2b3c4", false), "0.1.7-local.g1a2b3c4");
  assert.equal(localVersion("0.1.9", "1a2b3c4", false), "0.1.10-local.g1a2b3c4");
});

test("uncommitted changes show in the version", () => {
  assert.equal(localVersion("0.1.6", "1a2b3c4", true), "0.1.7-local.g1a2b3c4.dirty");
});

test("a commit of digits only still makes a valid semantic version", () => {
  assert.equal(localVersion("0.1.6", "0123456", false), "0.1.7-local.g0123456");
});

test("anything but x.y.z and a commit hash is refused", () => {
  assert.throws(() => localVersion("0.1.7-beta.1", "1a2b3c4", false), /not x\.y\.z/);
  assert.throws(() => localVersion("0.1.6", "", false), /Not a commit hash/);
});
