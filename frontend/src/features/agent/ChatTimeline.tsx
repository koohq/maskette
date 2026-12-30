import {
  IconAlertTriangle,
  IconCheck,
  IconExternalLink,
  IconLoader2,
  IconPhotoOff,
  IconPhotoPlus,
  IconPhotoSearch,
  IconPlugConnected,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AgentEvent,
  type ApproveAction,
  type Attachment,
  approveActionFor,
  type Conversation,
  isDesignRole,
  isEyeDetailRole,
  isTurnaroundRole,
} from "./agentApi";
import { DesignNotesCard } from "./DesignNotesCard";
import { errorEventText, failureText } from "./failureText";

type TimelineProps = {
  events: AgentEvent[];
  conversation: Conversation | null;
  running: boolean;
  onApprove: (imageId: string) => void;
  onOpenImage: (url: string) => void;
  /** Open a version in the editor (IDE workspace). Falls back to the lightbox when absent. */
  onOpenVersion?: (imageId: string) => void;
  /** Delete an assistant reply (timeline and model context). */
  onDeleteMessage?: (seq: number) => void;
  /** Run the last user turn again. Offered on the newest reply only. */
  onRegenerate?: () => void;
  /** Generate an image again from the same inputs, without the assistant. Offered on `state.retry_image_id` only. */
  onRetryImage?: ((imageId: string) => void) | undefined;
  /** Compare a version with the references. Offered next to the approve buttons. */
  onCompare?: ((imageId: string) => void) | undefined;
};

/** User messages that ran an action without the assistant; they have no reply to regenerate. */
const DIRECT_ACTIONS = new Set(["local_revision", "annotated_revision", "retry_image"]);

const TOOL_KEYS = new Set([
  "analyze_references",
  "generate_design",
  "revise_design",
  "approve_design",
  "generate_front_view",
  "revise_front_view",
  "approve_front_view",
  "generate_turnaround",
  "generate_eye_detail",
  "write_design_notes",
  "local_revision",
  "annotated_revision",
]);

export function ChatTimeline({
  events: allEvents,
  conversation,
  running,
  onApprove,
  onOpenImage,
  onOpenVersion,
  onDeleteMessage,
  onRegenerate,
  onRetryImage,
  onCompare,
}: TimelineProps) {
  const { t } = useTranslation();
  const events = allEvents.filter((event) => !event["deleted"]);
  const approvedIds = new Set(
    [conversation?.state.approved_design_id, conversation?.state.approved_front_id].filter(Boolean) as string[],
  );
  const approvable = approvableImages(events, approvedIds);
  const lastEvent = events[events.length - 1];
  const lastReplySeq = events.filter((event) => event.type === "assistant_message").at(-1)?.seq;
  const waitingForModel = running && (lastEvent?.type === "user_message" || lastEvent?.type === "run_state");
  const lastUser = events.filter((event) => event.type === "user_message").at(-1);
  const lastUserSeq = lastUser?.seq ?? 0;
  // An action without the assistant leaves no turn of its own to run again.
  const directAction = DIRECT_ACTIONS.has(lastUser?.["action"] as string);
  // The last turn failed when an error event sits after the last user message; retrying re-runs that turn.
  const turnFailed = !directAction && events.some((event) => event.type === "error" && event.seq > lastUserSeq);
  const retryImageId = !running && onRetryImage ? conversation?.state.retry_image_id : null;

  return (
    <ol className="flex flex-col gap-3" aria-live="polite">
      {events.map((event) => {
        switch (event.type) {
          case "user_message":
            return <UserMessage event={event} key={event.seq} onOpenImage={onOpenImage} />;
          case "references_added":
            return <ReferencesAdded event={event} key={event.seq} onOpenImage={onOpenImage} />;
          case "assistant_message":
            return (
              <li className="flex gap-2" key={event.seq}>
                <Avatar />
                <div className="min-w-0 flex-1">
                  <div className="agent-bubble whitespace-pre-wrap wrap-break-word">{event["text"] as string}</div>
                  {!running && (onDeleteMessage || onRegenerate) ? (
                    <div className="agent-message-actions">
                      {onRegenerate && event.seq === lastReplySeq && event.seq > lastUserSeq ? (
                        <button
                          aria-label={t("agent.regenerate")}
                          className="agent-message-action"
                          onClick={onRegenerate}
                          title={t("agent.regenerate")}
                          type="button"
                        >
                          <IconRefresh size={13} />
                        </button>
                      ) : null}
                      {onDeleteMessage ? (
                        <button
                          aria-label={t("agent.deleteMessage")}
                          className="agent-message-action"
                          onClick={() => onDeleteMessage(event.seq)}
                          title={t("agent.deleteMessage")}
                          type="button"
                        >
                          <IconTrash size={13} />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          case "tool":
            return <ToolCard event={event} key={event.seq} />;
          case "image":
            return (
              <ImageCard
                approved={approvedIds.has(event["image_id"] as string)}
                approval={running ? undefined : approvable.get(event["image_id"] as string)}
                event={event}
                key={event.seq}
                onApprove={onApprove}
                onCompare={onCompare}
                onOpenImage={onOpenImage}
                onOpenVersion={onOpenVersion}
                onRetry={retryImageId && retryImageId === event["image_id"] ? onRetryImage : undefined}
              />
            );
          case "design_notes":
            return (
              <DesignNotesCard
                approvedFrontId={conversation?.state.approved_front_id}
                event={event}
                key={event.seq}
                title={conversation?.title ?? ""}
              />
            );
          case "error":
            return (
              <li className="agent-notice agent-notice-error" key={event.seq}>
                <IconAlertTriangle className="shrink-0" size={14} />
                <span className="min-w-0 wrap-break-word">
                  {errorEventText(t, event["code"], event["params"], event["message"] as string)}
                </span>
              </li>
            );
          case "notice": {
            const code = event["code"] as string;
            return (
              <li className="agent-notice" key={event.seq}>
                {t(`agent.notices.${code}`, { defaultValue: code })}
              </li>
            );
          }
          default:
            return null;
        }
      })}
      {turnFailed && !running && onRegenerate ? (
        <li className="ml-8">
          <button className="ide-button" onClick={onRegenerate} type="button">
            <IconRefresh size={14} />
            {t("agent.retry")}
          </button>
        </li>
      ) : null}
      {waitingForModel ? <ThinkingIndicator startedAt={lastEvent?.created_at as string | undefined} /> : null}
    </ol>
  );
}

function formatElapsed(totalSeconds: number): string {
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

/** Seconds since `startedAt`, ticking once a second while `active`. Measured from the event's timestamp, so it
 *  survives page reloads and SSE reconnects instead of counting from the component's mount. */
function useElapsedSeconds(startedAt: string | undefined, active: boolean): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !startedAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, startedAt]);
  if (!active || !startedAt) return null;
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return null;
  return Math.max(0, Math.floor((now - started) / 1000));
}

function ThinkingIndicator({ startedAt }: { startedAt: string | undefined }) {
  const { t } = useTranslation();
  const elapsed = useElapsedSeconds(startedAt, true);
  return (
    <li className="flex items-center gap-2 text-xs text-(--ide-text-muted)">
      <Avatar />
      <IconLoader2 className="animate-spin" size={14} />
      {t("agent.thinking")}
      {elapsed !== null ? <span>· {t("agent.elapsed", { duration: formatElapsed(elapsed) })}</span> : null}
    </li>
  );
}

function Avatar() {
  return (
    <span className="agent-avatar" aria-hidden>
      <IconSparkles size={14} />
    </span>
  );
}

function UserMessage({ event, onOpenImage }: { event: AgentEvent; onOpenImage: (url: string) => void }) {
  const { t } = useTranslation();
  const attachments = (event["attachments"] ?? []) as Attachment[];
  const action = event["action"] as string | null | undefined;
  const text =
    (event["text"] as string) ||
    (action === "approve_front"
      ? t("agent.approveMessage")
      : action === "approve_design"
        ? t("agent.approveDesignMessage")
        : "");
  // An approval names its version too: it need not be the newest one.
  const actionLabel =
    action === "approve_front"
      ? t("agent.approve")
      : action === "approve_design"
        ? t("agent.approveDesign")
        : action && DIRECT_ACTIONS.has(action)
          ? t(`agent.actions.${action}`)
          : null;
  return (
    <li className="flex flex-col items-end gap-1.5">
      {event["via"] === "external" ? (
        <span className="flex items-center gap-1 text-[11px] text-(--ide-text-muted)">
          <IconPlugConnected size={12} />
          {t("agent.sentByOtherApp")}
        </span>
      ) : null}
      {attachments.length ? <Thumbnails attachments={attachments} onOpenImage={onOpenImage} /> : null}
      {text || actionLabel ? (
        <div className="agent-bubble agent-bubble-user max-w-[92%] whitespace-pre-wrap wrap-break-word">
          {actionLabel ? (
            <span className="mb-0.5 block text-[11px] font-semibold text-(--ide-accent)">
              {actionLabel} · {event["image_id"] as string}
            </span>
          ) : null}
          {text}
        </div>
      ) : null}
    </li>
  );
}

function ReferencesAdded({ event, onOpenImage }: { event: AgentEvent; onOpenImage: (url: string) => void }) {
  const { t } = useTranslation();
  const attachments = (event["attachments"] ?? []) as Attachment[];
  return (
    <li className="flex flex-col items-end gap-1.5">
      <span className="flex items-center gap-1 text-[11px] text-(--ide-text-muted)">
        <IconPhotoPlus size={12} />
        {t("agent.referencesAdded")}
      </span>
      <Thumbnails attachments={attachments} onOpenImage={onOpenImage} />
    </li>
  );
}

function Thumbnails({ attachments, onOpenImage }: { attachments: Attachment[]; onOpenImage: (url: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {attachments.map(({ id, kind, url, deleted }) =>
        deleted || !url ? (
          <span
            aria-label={t("agent.referenceDeleted")}
            className="agent-thumb agent-thumb-deleted"
            key={id}
            role="img"
            title={t("agent.referenceDeleted")}
          >
            <IconPhotoOff size={18} />
          </span>
        ) : (
          <button
            className="agent-thumb"
            key={id}
            onClick={() => onOpenImage(url)}
            title={t("agent.openImage")}
            type="button"
          >
            <img alt="" src={url} />
            {kind === "front" ? <span className="agent-thumb-tag">{t("agent.referenceMain")}</span> : null}
          </button>
        ),
      )}
    </div>
  );
}

const TOOL_PHASES = new Set(["analyzing", "preparing_references", "generating", "saving_outputs", "writing_notes"]);

/** The backend sends a job step's status as the phase; unknown ones are shown as they are. */
function phaseLabel(t: TFunction, phase: string): string {
  return TOOL_PHASES.has(phase) ? t(`agent.toolPhase.${phase}`) : phase;
}

function ToolCard({ event }: { event: AgentEvent }) {
  const { t } = useTranslation();
  const tool = event["tool"] as string;
  const status = (event["status"] as string) || "running";
  const running = status === "running";
  const progress = Math.max(0, Math.min(100, Number(event["progress"] ?? 0)));
  const reasoningTokens = Number(event["reasoning_tokens"] ?? 0);
  const elapsed = useElapsedSeconds(event.created_at as string | undefined, running);
  const label = TOOL_KEYS.has(tool) ? t(`agent.tools.${tool}`) : tool;
  return (
    <li className="agent-tool ml-8 flex flex-col gap-1.5" data-status={status}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
        {running ? <IconLoader2 className="animate-spin" size={14} /> : null}
        {status === "succeeded" ? <IconCheck size={14} /> : null}
        {status === "failed" ? <IconX className="text-(--ide-danger)" size={14} /> : null}
        <span className="font-semibold">{label}</span>
        <span className="max-w-full truncate text-(--ide-text-muted)">
          · {running && event["phase"] ? phaseLabel(t, event["phase"] as string) : t(`agent.toolStatus.${status}`)}
          {elapsed !== null ? ` · ${t("agent.elapsed", { duration: formatElapsed(elapsed) })}` : ""}
        </span>
      </div>
      {running && reasoningTokens > 0 ? (
        <p className="text-[11px] text-(--ide-text-muted)">{t("agent.toolReasoning", { count: reasoningTokens })}</p>
      ) : null}
      {running && progress > 0 ? (
        <div
          className="agent-progress"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span style={{ width: `${progress}%` }} />
        </div>
      ) : null}
      {status === "failed" && event["error"] ? (
        <p className="wrap-break-word text-[11px] text-(--ide-danger)">
          {failureText(t, event["error_code"], event["error_params"], event["error"] as string)}
        </p>
      ) : null}
    </li>
  );
}

/** The approve button of an image: the suggested choice, or the original an automatic correction was made from. */
type Approval = "suggested" | "original";

/**
 * The images that offer the approve button. Only the newest one of each approvable stage does, and, when that is an
 * automatic eye correction, the version it was made from too: the correction can be wrong, and the original is then the
 * one to go on with. Once either of the two is approved, the choice is made and both buttons go. So does the button of
 * a newest version that was passed over: an older one was approved, from the list of versions or in words, after it was
 * made. The list still offers it.
 */
function approvableImages(events: AgentEvent[], approvedIds: ReadonlySet<string>): Map<string, Approval> {
  const newest = new Map<ApproveAction, AgentEvent>();
  const approvedSeq = new Map<ApproveAction, number>();
  for (const event of events) {
    const action = event.type === "image" ? approveActionFor(event["role"] as string) : null;
    if (action) newest.set(action, event);
    if (event.type === "design_approved") approvedSeq.set("approve_design", event.seq);
    if (event.type === "front_approved") approvedSeq.set("approve_front", event.seq);
  }
  const approvable = new Map<string, Approval>();
  for (const [action, event] of newest) {
    if ((approvedSeq.get(action) ?? 0) > event.seq) continue;
    const imageId = event["image_id"] as string;
    const original = event["source"] === "auto_symmetry" ? (event["parent_id"] as string | null | undefined) : null;
    if (approvedIds.has(imageId) || (original && approvedIds.has(original))) continue;
    approvable.set(imageId, "suggested");
    if (original) approvable.set(original, "original");
  }
  return approvable;
}

function ImageCard({
  event,
  approved,
  approval,
  onApprove,
  onCompare,
  onOpenImage,
  onOpenVersion,
  onRetry,
}: {
  event: AgentEvent;
  approved: boolean;
  approval?: Approval | undefined;
  onApprove: (imageId: string) => void;
  onCompare?: ((imageId: string) => void) | undefined;
  onOpenImage: (url: string) => void;
  onOpenVersion?: ((imageId: string) => void) | undefined;
  onRetry?: ((imageId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const role = event["role"] as string;
  // Four-view sheets and eye close-ups are wide: give them the full width.
  const isTurnaround = isTurnaroundRole(role) || isEyeDetailRole(role);
  const url = event["url"] as string;
  const imageId = event["image_id"] as string;
  const source = (event["source"] as string) || "agent";
  const open = () => (onOpenVersion ? onOpenVersion(imageId) : onOpenImage(url));
  return (
    <li className={`agent-image-card ml-8 ${isTurnaround ? "" : "max-w-60"}`}>
      <button
        className="block w-full"
        onClick={open}
        title={onOpenVersion ? t("agent.openInEditor") : t("agent.openImage")}
        type="button"
      >
        <img
          alt={t(`workspace.roles.${role}`)}
          className="block w-full"
          height={event["height"] as number}
          loading="lazy"
          src={url}
          width={event["width"] as number}
        />
      </button>
      <div className="agent-image-card-footer">
        <span className="text-xs font-semibold">{imageId}</span>
        <span className="ide-badge">{t(`workspace.roles.${role}`)}</span>
        <span className="ide-badge">{t(`workspace.sources.${source}`, { defaultValue: source })}</span>
        {approved ? (
          <span className="agent-badge">
            <IconCheck size={12} /> {t("agent.approved")}
          </span>
        ) : null}
        <span className="flex-1" />
        {onOpenVersion ? (
          <button className="agent-icon-button" onClick={open} title={t("agent.openInEditor")} type="button">
            <IconExternalLink size={14} />
          </button>
        ) : null}
        {onRetry ? (
          <button
            className="agent-button"
            onClick={() => onRetry(imageId)}
            title={t("agent.retryImageHint")}
            type="button"
          >
            <IconRefresh size={14} />
            {t("agent.retryImage")}
          </button>
        ) : null}
        {approval && onCompare ? (
          <button
            className="agent-button"
            onClick={() => onCompare(imageId)}
            title={t("workspace.compare.openHint")}
            type="button"
          >
            <IconPhotoSearch size={14} />
            {t("workspace.compare.open")}
          </button>
        ) : null}
        {approval ? (
          <button
            className={`agent-button ${approval === "suggested" ? "agent-button-primary" : ""}`}
            onClick={() => onApprove(imageId)}
            type="button"
          >
            <IconCheck size={14} />
            {isDesignRole(role) ? t("agent.approveDesign") : t("agent.approve")}
          </button>
        ) : null}
      </div>
    </li>
  );
}
