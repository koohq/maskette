import assert from "node:assert/strict";
import { test } from "node:test";
import { artifactProblem, noticesName, noticesVersion, OTHER_SYSTEMS, pickBundleRun } from "./other-os.ts";

const [macos, linux] = OTHER_SYSTEMS;
if (!macos || !linux) throw new Error("expected macOS and Linux");

test("the installers are named as Tauri names them", () => {
  assert.equal(macos.installer("0.1.5"), "Maskette_0.1.5_aarch64.dmg");
  assert.equal(linux.installer("0.1.5"), "Maskette_0.1.5_amd64.deb");
  assert.equal(noticesName("windows"), "third-party-notices-windows.txt");
  assert.equal(noticesName("linux"), "third-party-notices-linux.txt");
});

test("the notices' version is read from their heading", () => {
  assert.equal(noticesVersion("Third-party notices for Maskette 0.1.5\n\nRust crates\n"), "0.1.5");
  assert.equal(noticesVersion("Some other text\n"), undefined);
});

test("the newest run with the same app is taken", () => {
  const runs = [
    { databaseId: 3, headSha: "ccc" },
    { databaseId: 2, headSha: "bbb" },
    { databaseId: 1, headSha: "aaa" },
  ];
  assert.equal(pickBundleRun(runs, (sha) => sha !== "ccc")?.databaseId, 2);
  assert.equal(
    pickBundleRun(runs, () => false),
    undefined,
  );
});

test("an artifact must hold this version's installer and notices", () => {
  const notices = "Third-party notices for Maskette 0.1.5\n";
  const files = ["Maskette_0.1.5_amd64.deb", "third-party-notices.txt"];
  assert.equal(artifactProblem(linux, "0.1.5", files, notices), undefined);
  assert.match(
    artifactProblem(linux, "0.1.5", ["Maskette_0.1.4_amd64.deb", "third-party-notices.txt"], notices) ?? "",
    /no Maskette_0\.1\.5_amd64\.deb \(it has Maskette_0\.1\.4_amd64\.deb\)/,
  );
  assert.match(artifactProblem(linux, "0.1.5", files.slice(0, 1), undefined) ?? "", /no third-party-notices/);
  assert.match(
    artifactProblem(linux, "0.1.5", files, "Third-party notices for Maskette 0.1.4\n") ?? "",
    /are for 0\.1\.4/,
  );
});
