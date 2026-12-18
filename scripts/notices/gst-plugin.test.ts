import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GST_PLUGIN, lockForRelease, pluginProblem } from "./gst-plugin.ts";

const kept = join(dirname(fileURLToPath(import.meta.url)), GST_PLUGIN.dir);

test("the kept Cargo.toml is the release the notices name", () => {
  const manifest = readFileSync(join(kept, "Cargo.toml"), "utf8");
  assert.match(manifest, new RegExp(`^name = "${GST_PLUGIN.name}"$`, "m"));
  assert.match(manifest, new RegExp(`^version = "${GST_PLUGIN.version}"$`, "m"));
});

test("the lock gets the release's own version, and nothing else changes", () => {
  const lock = readFileSync(join(kept, "Cargo.lock"), "utf8");
  const fixed = lockForRelease(lock, GST_PLUGIN.name, GST_PLUGIN.version);
  assert.match(fixed, new RegExp(`name = "${GST_PLUGIN.name}"\\nversion = "${GST_PLUGIN.version}"`));
  // The lock at the tag names the version before the release.
  assert.equal(lockForRelease(fixed, GST_PLUGIN.name, "0.0.1"), lock);
  assert.equal(lockForRelease(fixed, GST_PLUGIN.name, GST_PLUGIN.version), fixed);
});

test("a lock with CRLF line ends works too, and one without the plugin is refused", () => {
  const lock =
    '[[package]]\r\nname = "a"\r\nversion = "1.0.0"\r\n\r\n[[package]]\r\nname = "b"\r\nversion = "0.1.0"\r\n';
  assert.equal(lockForRelease(lock, "b", "0.2.0"), lock.replace('"0.1.0"', '"0.2.0"'));
  assert.throws(() => lockForRelease(lock, "c", "1.0.0"), /no entry for c/);
});

test("a plugin that is not the release, or none at all, is a problem", () => {
  const other = Buffer.from("not the plugin");
  assert.match(pluginProblem("Maskette_0.1.4_amd64.deb", other) ?? "", /is not gst-plugin-tauri 0\.0\.2/);
  assert.match(pluginProblem("Maskette_0.1.4_amd64.deb", undefined) ?? "", /carries no libgsttauriasset\.so/);
  assert.match(pluginProblem("Maskette_0.1.4_riscv64.deb", other) ?? "", /no hash of gst-plugin-tauri for riscv64/);
});
