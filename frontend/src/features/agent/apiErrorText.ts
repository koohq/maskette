import type { TFunction } from "i18next";
import { serviceText, settingKind, settingLabel } from "../settings/settingLabels";

/**
 * Codes the backend sends as the `detail` of an HTTP error (`src-tauri/src/backend/error.rs` and the routers) that a
 * user can run into, translated as `agent.errors.<code>`. The `dev_backend_...` ones come from the dev server's `/api`
 * proxy (`vite.config.ts`) when a browser tab cannot reach the app, and `backend_unreachable` from `apiFetch`
 * (`src/api/backend.ts`) when a request gets no answer at all. Failures inside a run (the CLIs, the hosted APIs) come as
 * events instead and are translated by `failureText.ts`; the two sets of codes do not overlap.
 *
 * `apiErrorCodes.test.ts` reads the backend's source and fails when it sends a code that is neither here nor in its
 * list of codes the screen never shows, so a new code cannot slip through untranslated.
 */
export const DETAIL_CODES = new Set([
  "conversation_not_found",
  "conversation_running",
  "message_not_found",
  "nothing_to_regenerate",
  "retry_unavailable",
  "empty_message",
  "too_many_files",
  "too_many_references",
  "front_reference_required",
  "reference_not_found",
  "unsupported_image_type",
  "unknown_image",
  "image_too_large",
  "image_invalid",
  "edit_note_required",
  "recipe_too_large",
  "recipe_invalid",
  "not_a_project_file",
  "project_too_large",
  "not_a_zip",
  "missing_manifest",
  "invalid_json",
  "invalid_project",
  "unknown_format",
  "unsafe_entry",
  "import_not_saved",
  "invalid_setting",
  "invalid_api_key",
  "probe_unsupported",
  "settings_not_saved",
  "version_not_saved",
  "reference_not_saved",
  "reference_not_deleted",
  "token_rejected",
  "dev_backend_not_running",
  "dev_backend_no_answer",
  "backend_unreachable",
  "update_check_failed",
  "update_in_progress",
]);

/**
 * Codes that carry a value after a colon: `invalid_setting:<key>` names the setting, shown by its name on the settings
 * page with what the backend checks that kind of value for; `invalid_api_key:<service>` names the service whose key
 * was refused (`serviceOf` in `settingsApi.ts`); the `..._not_saved: <error>`
 * ones add the system's own words, which are shown as they are (like `detail` in `failureText.ts`).
 */
const VALUE_PARAMS: Record<string, "key" | "service" | "detail"> = {
  invalid_setting: "key",
  invalid_api_key: "service",
  settings_not_saved: "detail",
  version_not_saved: "detail",
  reference_not_saved: "detail",
  reference_not_deleted: "detail",
  update_check_failed: "detail",
};

/** The `detail` of an HTTP error in the user's language when it is a known code, else `null`. */
export function detailText(t: TFunction, detail: string): string | null {
  const match = /^([a-z][a-z0-9_]*)(?::\s?([\s\S]*))?$/.exec(detail.trim());
  const code = match?.[1];
  if (!code || !DETAIL_CODES.has(code)) return null;
  const value = match[2]?.trim() ?? "";
  const param = VALUE_PARAMS[code];
  if (param === "key") {
    const key =
      settingKind(value) === "extra_body" ? "agent.errors.invalidSettingJson" : "agent.errors.invalid_setting";
    return t(key, { label: settingLabel(t, value) });
  }
  if (param === "service") return serviceText(t, "agent.errors.invalid_api_key", value);
  const text = t(`agent.errors.${code}`);
  if (param === "detail" && value)
    return [text, t("agent.failures.detail", { detail: value })].join(t("agent.failures.gap"));
  return text;
}

/** Why an API call failed, for a message that already says what failed ("Saving failed: …"). */
export function errorDetail(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return detailText(t, message) ?? message;
}

/**
 * A failed API call for the screen: the translated code, or "Something went wrong: <text>" with the backend's or the
 * browser's own words when there is no code.
 */
export function apiErrorText(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return detailText(t, message) ?? t("agent.errors.generic", { message });
}
