import assert from "node:assert/strict";
import { test } from "node:test";
import { INSTALLER_KINDS, newestOfKind } from "./installers.ts";

test("each system has its own installers", () => {
  assert.deepEqual(INSTALLER_KINDS.win32, [{ folder: "nsis", suffix: "-setup.exe" }]);
  assert.deepEqual(
    INSTALLER_KINDS.darwin?.map((kind) => kind.suffix),
    [".dmg"],
  );
  assert.deepEqual(
    INSTALLER_KINDS.linux?.map((kind) => kind.suffix),
    [".AppImage", ".deb"],
  );
  assert.equal(INSTALLER_KINDS.freebsd, undefined);
});

test("the installer built last is taken, and other files are passed over", () => {
  const files = [
    { name: "Maskette_0.1.2_x64-setup.exe", time: 100 },
    { name: "Maskette_0.1.3_x64-setup.exe", time: 300 },
    { name: "Maskette_0.1.3_x64-setup.exe.sig", time: 400 },
    { name: "notes.txt", time: 500 },
  ];
  assert.equal(newestOfKind(files, { folder: "nsis", suffix: "-setup.exe" })?.name, "Maskette_0.1.3_x64-setup.exe");
  assert.equal(newestOfKind(files, { folder: "dmg", suffix: ".dmg" }), undefined);
  assert.equal(newestOfKind([], { folder: "deb", suffix: ".deb" }), undefined);
});
