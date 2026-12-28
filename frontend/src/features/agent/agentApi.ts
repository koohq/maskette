import { z } from "zod";
import { apiFetch, apiUrl, resolveApiUrls } from "../../api/backend";

const API_BASE = "/api/agent";

export const agentEventSchema = z
  .object({
    seq: z.number(),
    type: z.string(),
    created_at: z.string().optional(),
  })
  .loose();

export type AgentEvent = z.infer<typeof agentEventSchema> & Record<string, unknown>;

/** What a reference image shows; `front` is the one main reference. Mirrors `REFERENCE_TAGS` in the backend. */
export const REFERENCE_TAGS = ["front", "side", "back", "expression", "accessory", "supplemental"] as const;
export type ReferenceTag = (typeof REFERENCE_TAGS)[number];

const referenceSchema = z.object({
  id: z.string(),
  key: z.string(),
  kind: z.string(),
  url: z.string(),
  file_name: z.string(),
  note: z.string().default(""),
});

const designImageSchema = z.object({
  id: z.string(),
  role: z.enum(["design", "design_turnaround", "front", "turnaround", "eyes"]),
  job_id: z.string(),
  url: z.string(),
  width: z.number(),
  height: z.number(),
  instructions: z.string().default(""),
  parent_id: z.string().nullable().default(null),
  source: z.enum(["agent", "manual", "local_revision", "auto_symmetry", "imported"]).default("agent"),
});

export type ReferenceImage = z.infer<typeof referenceSchema>;

/** A reference as the chat shows it where it was added; one deleted since has no picture left. */
export type Attachment = { id: string; kind: string; url?: string; deleted?: boolean };

export type ApproveAction = "approve_design" | "approve_front";

/** Stage 1 roles are 2D character designs; stage 2 roles are the physical head shell. */
export function isDesignRole(role: string | undefined): boolean {
  return role === "design" || role === "design_turnaround";
}

export function isTurnaroundRole(role: string | undefined): boolean {
  return role === "turnaround" || role === "design_turnaround";
}

/** The eyes of an approved head shell front view, drawn larger for the mask maker. */
export function isEyeDetailRole(role: string | undefined): boolean {
  return role === "eyes";
}

export function approveActionFor(role: string | undefined): ApproveAction | null {
  if (isDesignRole(role)) return "approve_design";
  return role === "front" ? "approve_front" : null;
}

export const conversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  created_at: z.string(),
  locale: z.string(),
  status: z.string(),
  running: z.boolean(),
  last_seq: z.number(),
  events: z.array(agentEventSchema),
  state: z.object({
    references: z.array(referenceSchema),
    /** The views (`side`, `back`) no reference shows, so generation will guess them. */
    missing_views: z.array(z.string()).default([]),
    images: z.array(designImageSchema),
    current_design_id: z.string().nullable().default(null),
    approved_design_id: z.string().nullable().default(null),
    current_front_id: z.string().nullable(),
    approved_front_id: z.string().nullable(),
    /** The newest generated version, while it can be generated again without the assistant. */
    retry_image_id: z.string().nullable().default(null),
  }),
});

export const conversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  created_at: z.string(),
  status: z.string(),
  thumbnail_url: z.string().nullable().default(null),
  version_count: z.number().default(0),
});

export type Conversation = z.infer<typeof conversationSchema>;
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type DesignImage = z.infer<typeof designImageSchema>;

export class AgentApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<S extends z.ZodTypeAny>(path: string, schema: S, init?: RequestInit): Promise<z.output<S>> {
  const response = await apiFetch(`${API_BASE}${path}`, init);
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // keep statusText
    }
    throw new AgentApiError(detail, response.status);
  }
  return schema.parse(resolveApiUrls(await response.json()));
}

export function listConversations() {
  return request("/conversations", z.array(conversationSummarySchema));
}

export function createConversation(locale: string, title = "") {
  return request("/conversations", conversationSchema, {
    body: JSON.stringify({ locale, title }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
}

/** GET download of the whole project as a .maskette file; the backend names the attachment. */
export function exportProjectUrl(id: string) {
  return apiUrl(`${API_BASE}/conversations/${id}/export`);
}

/** Restore a .maskette (or Visual Studio Kigurumi .vkp) file as a new project (a copy with a fresh id). */
export function importProject(file: File) {
  const form = new FormData();
  form.append("file", file, file.name);
  return request("/conversations/import", conversationSchema, { body: form, method: "POST" });
}

export function getConversation(id: string) {
  return request(`/conversations/${id}`, conversationSchema);
}

export function renameConversation(id: string, title: string) {
  return request(`/conversations/${id}`, conversationSchema, {
    body: JSON.stringify({ title }),
    headers: { "Content-Type": "application/json" },
    method: "PATCH",
  });
}

export function uploadReferences(id: string, files: File[]) {
  const form = new FormData();
  for (const file of files) form.append("files", file, file.name);
  return request(`/conversations/${id}/references`, conversationSchema, { body: form, method: "POST" });
}

/** Retag a reference; tagging one `front` makes the old front `supplemental`. */
export function tagReference(id: string, referenceId: string, kind: ReferenceTag) {
  return request(`/conversations/${id}/references/${referenceId}`, conversationSchema, {
    body: JSON.stringify({ kind }),
    headers: { "Content-Type": "application/json" },
    method: "PATCH",
  });
}

/** Delete a reference and its file. The front can only go last (`front_reference_required`). */
export function deleteReference(id: string, referenceId: string) {
  return request(`/conversations/${id}/references/${referenceId}`, conversationSchema, { method: "DELETE" });
}

/** Unwatermarked pixels of a version: the editor works on these so watermarks never stack. */
export function versionSourceUrl(id: string, imageId: string) {
  return apiUrl(`${API_BASE}/conversations/${id}/versions/${imageId}/source`);
}

/** The version's public watermarked image re-encoded as a PNG attachment download. */
export function versionDownloadUrl(id: string, imageId: string) {
  return apiUrl(`${API_BASE}/conversations/${id}/versions/${imageId}/download`);
}

/**
 * Stores pixels from this screen as a new version of `baseImageId`: the user's own edit (`manual`), the automatic
 * eye-symmetry correction of a generated version (`auto_symmetry`), or a picture file edited in another app
 * (`imported`).
 */
export function saveManualVersion(
  id: string,
  {
    baseImageId,
    image,
    note,
    recipe,
    source = "manual",
  }: {
    baseImageId: string;
    image: Blob;
    note: string;
    recipe: unknown;
    source?: "manual" | "auto_symmetry" | "imported";
  },
) {
  const form = new FormData();
  form.append("base_image_id", baseImageId);
  form.append("note", note);
  form.append("recipe", JSON.stringify(recipe));
  form.append("source", source);
  form.append("image", image, "edit.png");
  return request(`/conversations/${id}/versions`, conversationSchema, { body: form, method: "POST" });
}

export function startLocalRevision(
  id: string,
  payload: {
    baseImageId: string;
    baseImage: Blob;
    mask: Blob;
    editNote: string;
    lockOutside: boolean;
    referenceIds: string[];
    referenceFile?: File | undefined;
  },
) {
  const form = new FormData();
  form.append("base_image_id", payload.baseImageId);
  form.append("edit_note", payload.editNote);
  form.append("lock_outside", String(payload.lockOutside));
  form.append("reference_ids", JSON.stringify(payload.referenceIds));
  form.append("mask", payload.mask, "mask.png");
  form.append("base_image", payload.baseImage, "base.png");
  if (payload.referenceFile) form.append("reference_file", payload.referenceFile, payload.referenceFile.name);
  return request(`/conversations/${id}/local-revision`, conversationSchema, { body: form, method: "POST" });
}

export function startAnnotatedRevision(
  id: string,
  payload: { baseImageId: string; image: Blob; instructions: string },
) {
  const form = new FormData();
  form.append("base_image_id", payload.baseImageId);
  form.append("instructions", payload.instructions);
  form.append("image", payload.image, "annotated.png");
  return request(`/conversations/${id}/annotated-revision`, conversationSchema, { body: form, method: "POST" });
}

export function deleteConversation(id: string) {
  return request(`/conversations/${id}`, z.object({ deleted: z.boolean() }), { method: "DELETE" });
}

export function cancelRun(id: string) {
  return request(`/conversations/${id}/cancel`, z.object({ cancelling: z.boolean() }), { method: "POST" });
}

export function sendMessage(
  id: string,
  {
    text = "",
    files = [],
    action,
    imageId,
  }: { text?: string; files?: File[]; action?: ApproveAction; imageId?: string },
) {
  const form = new FormData();
  form.append("text", text);
  if (action) form.append("action", action);
  if (imageId) form.append("image_id", imageId);
  for (const file of files) form.append("files", file, file.name);
  return request(`/conversations/${id}/messages`, conversationSchema, { body: form, method: "POST" });
}

export function deleteAssistantMessage(id: string, seq: number) {
  return request(`/conversations/${id}/messages/${seq}`, conversationSchema, { method: "DELETE" });
}

export function regenerateLastTurn(id: string) {
  return request(`/conversations/${id}/regenerate`, conversationSchema, { method: "POST" });
}

/** Generate a version again with the same tool, instructions and references, without the assistant. */
export function retryImage(id: string, imageId: string) {
  return request(`/conversations/${id}/images/${encodeURIComponent(imageId)}/retry`, conversationSchema, {
    method: "POST",
  });
}

const SSE_RETRY_MS = 3000;

/**
 * Subscribe to live agent events after `getAfterSeq()`. Returns an unsubscribe function.
 *
 * EventSource retries a dropped connection by itself, but gives up for good when a retry gets an error response
 * (e.g. while the backend restarts). Then the page would never see the end of a run, so reopen it here and call
 * `onReconnect` to catch up on anything missed in between.
 */
export function subscribeToEvents(
  id: string,
  getAfterSeq: () => number,
  onEvent: (event: AgentEvent) => void,
  onReconnect: () => void = () => undefined,
) {
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let opened = false;

  const open = () => {
    source = new EventSource(apiUrl(`${API_BASE}/conversations/${id}/events?after=${getAfterSeq()}`));
    source.addEventListener("agent", (message) => {
      const parsed = agentEventSchema.safeParse(resolveApiUrls(JSON.parse((message as MessageEvent<string>).data)));
      if (parsed.success) onEvent(parsed.data as AgentEvent);
    });
    source.addEventListener("open", () => {
      if (opened) onReconnect();
      opened = true;
    });
    source.addEventListener("error", () => {
      if (closed || source?.readyState !== EventSource.CLOSED) return;
      retry = setTimeout(() => {
        if (!closed) open();
      }, SSE_RETRY_MS);
    });
  };
  open();
  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    source?.close();
  };
}

/** Apply a new event to the event list: patches update their target in place, others append. */
export function applyEvent(events: AgentEvent[], event: AgentEvent): AgentEvent[] {
  if (events.some((existing) => existing.seq === event.seq)) return events;
  if (event.type === "event_patch") {
    const target = event["target_seq"] as number;
    const patch = (event["patch"] ?? {}) as Record<string, unknown>;
    return events.map((existing) => (existing.seq === target ? { ...existing, ...patch } : existing));
  }
  return [...events, event];
}

/** Downscale large uploads client-side; generation backends cap inputs at ~2048px anyway. */
export async function prepareUpload(file: File, maxSide = 2048): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale >= 1) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) return file;
  return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
}
