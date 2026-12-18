// The updater's signing key for `pnpm bundle`: where the private key is, and the password saved in Windows
// Credential Manager (`pnpm release:password`), so that a release build needs no environment variables.
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

export const KEY_VARIABLE = "TAURI_SIGNING_PRIVATE_KEY";
export const PASSWORD_VARIABLE = "TAURI_SIGNING_PRIVATE_KEY_PASSWORD";
/** The generic credential in Windows Credential Manager that holds the key's password. */
export const CREDENTIAL_TARGET = "maskette-updater-signing-key";

/** Where `tauri signer generate -w ~/.tauri/maskette.key` puts the private key. */
export function defaultKeyPath(home: string): string {
  return join(home, ".tauri", "maskette.key");
}

export type KeyChoice =
  { ok: true; value: string; from: "environment" | "default path" } | { ok: false; message: string };

/**
 * `TAURI_SIGNING_PRIVATE_KEY` as it is set (a path or the key itself), or else the key at the default path.
 */
export function chooseKey(
  env: Record<string, string | undefined>,
  home: string,
  exists: (path: string) => boolean,
): KeyChoice {
  const fromEnv = env[KEY_VARIABLE];
  if (fromEnv) return { ok: true, value: fromEnv, from: "environment" };
  const path = defaultKeyPath(home);
  if (exists(path)) return { ok: true, value: path, from: "default path" };
  return {
    ok: false,
    message: `No signing key: ${path} does not exist and ${KEY_VARIABLE} is not set. Set it to the private key's path or contents.`,
  };
}

const helper = resolve(import.meta.dirname, "credential.ps1");

function runHelper(action: "read" | "write" | "delete", input?: string) {
  return spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helper,
      action,
      "-Target",
      CREDENTIAL_TARGET,
    ],
    { input: input ?? "", encoding: "utf8", windowsHide: true },
  );
}

function helperError(action: string, result: ReturnType<typeof runHelper>): Error {
  const detail = result.error?.message ?? result.stderr.trim().split(/\r?\n/)[0] ?? `exit code ${result.status}`;
  return new Error(`Could not ${action} the password in Windows Credential Manager: ${detail}`);
}

/** The saved password, or undefined when none is saved (or this is not Windows). */
export function readSavedPassword(): string | undefined {
  if (process.platform !== "win32") return undefined;
  const result = runHelper("read");
  if (result.status === 2) return undefined;
  if (result.status !== 0) throw helperError("read", result);
  return Buffer.from(result.stdout.trim(), "base64").toString("utf8");
}

export function savePassword(password: string): void {
  const result = runHelper("write", Buffer.from(password, "utf8").toString("base64"));
  if (result.status !== 0) throw helperError("save", result);
}

/** Removes the saved password; false when none was saved. */
export function deleteSavedPassword(): boolean {
  const result = runHelper("delete");
  if (result.status === 2) return false;
  if (result.status !== 0) throw helperError("delete", result);
  return true;
}

/** Asks for a secret in the terminal without echoing it. Pasting works; Ctrl+C cancels. */
export function promptHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return Promise.reject(new Error("This needs a terminal to ask for the password."));
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolvePrompt, rejectPrompt) => {
    let value = "";
    const finish = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n") {
          finish();
          resolvePrompt(value);
          return;
        }
        if (character === "\u0003") {
          finish();
          rejectPrompt(new Error("Canceled."));
          return;
        }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else value += character;
      }
    };
    stdin.on("data", onData);
  });
}
