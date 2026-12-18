import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseKey, defaultKeyPath } from "./signing.ts";

const home = join("home", "test_user");
const keyPath = join(home, ".tauri", "maskette.key");

test("the key comes from the environment when it is set, as a path or the key itself", () => {
  const exists = () => true;
  assert.deepEqual(chooseKey({ TAURI_SIGNING_PRIVATE_KEY: "other.key" }, home, exists), {
    ok: true,
    value: "other.key",
    from: "environment",
  });
  assert.deepEqual(chooseKey({ TAURI_SIGNING_PRIVATE_KEY: "untrusted comment: ..." }, home, exists), {
    ok: true,
    value: "untrusted comment: ...",
    from: "environment",
  });
});

test("without the environment, the key at the default path is used", () => {
  assert.equal(defaultKeyPath(home), keyPath);
  assert.deepEqual(
    chooseKey({ TAURI_SIGNING_PRIVATE_KEY: "" }, home, (path) => path === keyPath),
    { ok: true, value: keyPath, from: "default path" },
  );
});

test("with neither, it says where it looked", () => {
  const choice = chooseKey({}, home, () => false);
  assert.equal(choice.ok, false);
  assert.match(
    choice.ok ? "" : choice.message,
    /maskette\.key does not exist and TAURI_SIGNING_PRIVATE_KEY is not set/,
  );
});
