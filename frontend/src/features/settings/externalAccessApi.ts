import { z } from "zod";
import { apiFetch } from "../../api/backend";

/** Whether other apps on this PC may control Maskette (`src-tauri/src/backend/external/`). */
export const externalAccessSchema = z.object({
  enabled: z.boolean(),
  // Whether Maskette really listens; false with an `error` when it could not start to.
  running: z.boolean(),
  address: z.string(),
  // The access key's last characters; the key itself cannot be read back.
  key_hint: z.string().nullable(),
  error: z.string().nullable(),
  // A key just made, in the one answer that has it.
  key: z.string().optional(),
});

export type ExternalAccess = z.infer<typeof externalAccessSchema>;

export const EXTERNAL_ACCESS_KEY = ["external-access"];

async function request(path = "", init?: RequestInit): Promise<ExternalAccess> {
  const response = await apiFetch(`/api/external-access${path}`, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(typeof body?.detail === "string" ? body.detail : `HTTP ${response.status}`);
  }
  return externalAccessSchema.parse(await response.json());
}

export function getExternalAccess(): Promise<ExternalAccess> {
  return request();
}

export function setExternalAccess(enabled: boolean): Promise<ExternalAccess> {
  return request("", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/** Makes a new access key; the one before stops working. */
export function renewAccessKey(): Promise<ExternalAccess> {
  return request("/key", { method: "POST" });
}
