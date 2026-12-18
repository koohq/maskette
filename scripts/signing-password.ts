// Save the password of the updater's signing key in Windows Credential Manager, so that `pnpm bundle` signs
// without asking. It is checked against the key before it is saved, and it is kept for you on this PC only.
// Any program that runs as you can read it back, so the key and its password are then as safe as your Windows
// account; leave it unsaved to type it (or paste it from a password manager) at each release instead.
//
// Usage: pnpm release:password [--delete]
//   --delete  remove the saved password
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import {
  CREDENTIAL_TARGET,
  chooseKey,
  deleteSavedPassword,
  KEY_VARIABLE,
  PASSWORD_VARIABLE,
  promptHidden,
  readSavedPassword,
  savePassword,
} from "./release/signing.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauriCli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const { values: options } = parseArgs({ options: { delete: { type: "boolean", default: false } } });

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Signs a scratch file with the key and password; the Tauri CLI's complaint when that fails. */
function keyProblem(key: string, password: string): string | undefined {
  const folder = mkdtempSync(join(tmpdir(), "maskette-key-check-"));
  try {
    const file = join(folder, "check.txt");
    writeFileSync(file, "maskette\n");
    const env: NodeJS.ProcessEnv = { ...process.env, [PASSWORD_VARIABLE]: password };
    delete env[KEY_VARIABLE];
    delete env[`${KEY_VARIABLE}_PATH`];
    env[existsSync(key) ? `${KEY_VARIABLE}_PATH` : KEY_VARIABLE] = key;
    const result = spawnSync(process.execPath, [tauriCli, "signer", "sign", file], {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.status === 0) return undefined;
    const lines = stripVTControlCharacters(`${result.stderr}\n${result.stdout}`).trim().split(/\r?\n/);
    const last = lines
      .at(-1)
      ?.trim()
      .replace(/^Error\s+/, "");
    return result.error?.message ?? last ?? `exit code ${result.status}`;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.platform !== "win32")
  fail("Saving the password uses Windows Credential Manager, so it works on Windows only.");

try {
  if (options.delete) {
    console.log(deleteSavedPassword() ? "Removed the saved password." : "No password was saved.");
    process.exit(0);
  }

  const key = chooseKey(process.env, homedir(), existsSync);
  if (!key.ok) fail(key.message);
  if (key.from === "default path") console.log(`The key: ${key.value}`);

  const password = await promptHidden("Password of the updater signing key (not shown): ");
  const problem = keyProblem(key.value, password);
  if (problem) fail(`Not saved: the password does not open the key (${problem}).`);

  savePassword(password);
  if (readSavedPassword() !== password) fail("The saved password reads back differently. Run this again.");
  console.log(
    [
      `Saved in Windows Credential Manager as "${CREDENTIAL_TARGET}" (Windows Credentials), for you on this PC only.`,
      "`pnpm bundle` now signs without asking. `pnpm release:password --delete` removes it.",
    ].join("\n"),
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
