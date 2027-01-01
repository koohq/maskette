import { IconCheck, IconCopy } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyToClipboard } from "../../ui/copyToClipboard";
import { errorDetail } from "../agent/apiErrorText";
import {
  EXTERNAL_ACCESS_KEY,
  type ExternalAccess,
  getExternalAccess,
  renewAccessKey,
  setExternalAccess,
} from "./externalAccessApi";

/** The number of the port in an address like `http://127.0.0.1:26275`. */
function portOf(address: string): string {
  return address.split(":").pop() ?? "";
}

/** Lets other apps on this PC control Maskette. Applies at once, unlike the backend settings above it. */
export function ExternalAccessSection() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const access = useQuery({ queryKey: EXTERNAL_ACCESS_KEY, queryFn: getExternalAccess });
  // Kept here only, so the key is gone from the screen once the page is left.
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply(action: () => Promise<ExternalAccess>) {
    setBusy(true);
    setError(null);
    try {
      const { key, ...next } = await action();
      queryClient.setQueryData(EXTERNAL_ACCESS_KEY, next);
      setNewKey(key ?? null);
    } catch (cause) {
      setError(t("settings.saveFailed", { error: errorDetail(t, cause) }));
    } finally {
      setBusy(false);
    }
  }

  const data = access.data;
  const notRunning = data?.enabled && !data.running;
  return (
    <section className="rounded-md border border-(--ide-border) bg-(--ide-panel) p-4">
      <h2 className="text-sm font-semibold">{t("settings.externalAccess.section")}</h2>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
        <input
          checked={data?.enabled ?? false}
          disabled={busy || !data}
          onChange={(event) => {
            const enabled = event.target.checked;
            void apply(() => setExternalAccess(enabled));
          }}
          type="checkbox"
        />
        {t("settings.externalAccess.allow")}
      </label>
      <p className="mt-1 text-xs text-(--ide-text-muted)">{t("settings.externalAccess.hint")}</p>
      {error || notRunning || (access.isError && !data) ? (
        <p className="mt-2 text-xs text-(--ide-danger)" role="alert">
          {error ??
            (!data
              ? t("settings.loadFailed")
              : data.error === "port_in_use"
                ? t("settings.externalAccess.portInUse", { port: portOf(data.address) })
                : t("settings.externalAccess.notListening"))}
        </p>
      ) : null}
      {data?.enabled ? (
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
          <dt className="text-xs text-(--ide-text-muted)">{t("settings.externalAccess.address")}</dt>
          <dd className="select-text wrap-anywhere font-mono text-xs">{data.address}</dd>
          <dt className="text-xs text-(--ide-text-muted)">{t("settings.externalAccess.key")}</dt>
          <dd>
            {newKey ? (
              <NewKey value={newKey} />
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("settings.keySet", { hint: `…${data.key_hint ?? ""}` })}</span>
                <button className="ide-button" disabled={busy} onClick={() => void apply(renewAccessKey)} type="button">
                  {t("settings.externalAccess.renew")}
                </button>
              </span>
            )}
          </dd>
          <dd className="col-span-2 text-xs text-(--ide-text-muted)">
            {newKey ? t("settings.externalAccess.keyOnce") : t("settings.externalAccess.renewHint")}
          </dd>
        </dl>
      ) : null}
      {data?.running ? (
        <div className="mt-3 border-t border-(--ide-border) pt-3">
          <CopyButton
            label={t("settings.externalAccess.agentCopy")}
            text={t("settings.externalAccess.agentInstructions", { address: data.address })}
          />
          <p className="mt-2 text-xs text-(--ide-text-muted)">{t("settings.externalAccess.agentHint")}</p>
        </div>
      ) : null}
    </section>
  );
}

function NewKey({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="select-text wrap-anywhere text-xs">{value}</code>
      <CopyButton label={t("agent.designNotes.copy")} text={value} />
    </span>
  );
}

/** Copies `text`, and says next to the button how that went. */
function CopyButton({ label, text }: { label: string; text: string }) {
  const { t } = useTranslation();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (copy === "idle") return;
    const timer = window.setTimeout(() => setCopy("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        className="ide-button"
        onClick={() => void copyToClipboard(text).then((done) => setCopy(done ? "copied" : "failed"))}
        type="button"
      >
        {copy === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}
        {label}
      </button>
      <span aria-live="polite" className="text-xs text-(--ide-text-muted)">
        {copy === "copied" ? t("agent.designNotes.copied") : copy === "failed" ? t("agent.designNotes.copyFailed") : ""}
      </span>
    </span>
  );
}
