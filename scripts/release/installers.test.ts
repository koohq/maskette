import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { INSTALLER_KINDS, newestOfKind, oldInstallers, removeOldInstallers } from "./installers.ts";

test("each system has its own installers", () => {
  assert.deepEqual(INSTALLER_KINDS.win32, [{ folder: "nsis", suffix: "-setup.exe" }]);
  assert.deepEqual(
    INSTALLER_KINDS.darwin?.map((kind) => kind.suffix),
    [".dmg"],
  );
  assert.deepEqual(
    INSTALLER_KINDS.linux?.map((kind) => kind.suffix),
    [".deb"],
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

const setup = (version: string): string[] => [
  `Maskette_${version}_x64-setup.exe`,
  `Maskette_${version}_x64-setup.exe.sig`,
];

test("the newest versions up to the published one are kept", () => {
  const names = ["0.1.9", "0.1.10", "0.1.8", "0.1.7", "0.0.12"].flatMap(setup);
  assert.deepEqual(oldInstallers(names, "0.1.10", 3), [...setup("0.0.12"), ...setup("0.1.7")]);
  assert.deepEqual(oldInstallers(names, "0.1.10", 5), []);
  assert.deepEqual(oldInstallers([], "0.1.10", 3), []);
});

test("the published version and newer ones are never old", () => {
  const names = ["0.2.0", "0.1.8", "0.1.7"].flatMap(setup);
  assert.deepEqual(oldInstallers(names, "0.1.8", 1), setup("0.1.7"));
  assert.deepEqual(oldInstallers(names, "0.1.8", 0), setup("0.1.7"));
});

test("only the old installers are deleted", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "maskette-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const others = [
    "Maskette_0.1.1-local.gabc1234_x64-setup.exe",
    // Cargo's build folder can be shared with other apps.
    "Other App_0.1.1_x64-setup.exe",
    "latest.json",
    "notes-0.1.1.txt",
    "third-party-notices.txt",
  ];
  for (const name of [...["0.1.1", "0.1.2", "0.1.3", "0.1.4"].flatMap(setup), ...others]) {
    writeFileSync(join(dir, name), "");
  }
  assert.deepEqual(removeOldInstallers(dir, "0.1.4", 3), { removed: setup("0.1.1"), failed: [] });
  assert.deepEqual(removeOldInstallers(join(dir, "none"), "0.1.4", 3), { removed: [], failed: [] });
  assert.deepEqual(readdirSync(dir).sort(), [...["0.1.2", "0.1.3", "0.1.4"].flatMap(setup), ...others].sort());
});
