// `tauri build` for a release, signed for the updater, without setting anything first (`pnpm bundle` runs it).
//
// The private key is TAURI_SIGNING_PRIVATE_KEY when that is set, or else ~/.tauri/maskette.key. Its password
// is TAURI_SIGNING_PRIVATE_KEY_PASSWORD when that is set, or else the one `pnpm release:password` saved in
// Windows Credential Manager. With neither, the Tauri CLI asks for it in the terminal.
// Other arguments go to `tauri build`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseKey, KEY_VARIABLE, PASSWORD_VARIABLE, readSavedPassword } from "./release/signing.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauriCli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");

const key = chooseKey(process.env, homedir(), existsSync);
if (!key.ok) {
  console.error(key.message);
  process.exit(1);
}
const env: NodeJS.ProcessEnv = { ...process.env, [KEY_VARIABLE]: key.value };
if (key.from === "default path") console.log(`Signing for the updater with the key at ${key.value}.`);

if (env[PASSWORD_VARIABLE] === undefined) {
  let saved: string | undefined;
  try {
    saved = readSavedPassword();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  if (saved === undefined) {
    console.log(
      "No password is saved for the key, so the Tauri CLI will ask for it (`pnpm release:password` saves it).",
    );
  } else {
    env[PASSWORD_VARIABLE] = saved;
    console.log("Using the key's password saved in Windows Credential Manager.");
  }
}

const result = spawnSync(process.execPath, [tauriCli, "build", ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: "inherit",
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
