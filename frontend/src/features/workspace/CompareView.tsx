import { IconRefresh, IconX } from "@tabler/icons-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModalFocus } from "../../ui/useModalFocus";
import { type Conversation, type DesignImage, versionSourceUrl } from "../agent/agentApi";
import { ComparePane, type PictureState, usePaneSize, usePicture, ViewControls } from "./ComparePane";
import {
  type Frame,
  imageTransform,
  type Point,
  panFrame,
  panView,
  presetView,
  typicalFrame,
  type View,
  type ViewPreset,
  zoomFrame,
  zoomView,
} from "./compareAlignment";

type Reference = Conversation["state"]["references"][number];

type CompareViewProps = {
  projectId: string;
  references: readonly Reference[];
  versions: readonly DesignImage[];
  initialVersionId: string;
  /** The version with edits that are not saved yet; the comparison shows it without them. */
  unsavedVersionId?: string | null | undefined;
  onClose: () => void;
};

/** The main reference, which the generated versions follow most. */
function mainReference(references: readonly Reference[]) {
  return references.find((reference) => reference.kind === "front") ?? references[0];
}

/**
 * A reference and a version next to each other over the whole window, with their faces at about the same size. Moving
 * and zooming act on both, so the same place is always in view on both sides. Nothing is generated or changed here.
 */
export function CompareView({
  projectId,
  references,
  versions,
  initialVersionId,
  unsavedVersionId,
  onClose,
}: CompareViewProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const panesRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(dialogRef);

  const [referenceId, setReferenceId] = useState(() => mainReference(references)?.id ?? "");
  const [versionId, setVersionId] = useState(initialVersionId);
  /** A preset follows the pictures and the window's size until the user moves away from it. */
  const [chosenView, setChosenView] = useState<ViewPreset | View>("whole");
  const [level, setLevel] = useState(true);
  const [linked, setLinked] = useState(true);
  /** The pictures the user moved by hand, by their address. */
  const [movedFrames, setMovedFrames] = useState<Record<string, Frame>>({});

  const reference = references.find((item) => item.id === referenceId);
  const version = versions.find((item) => item.id === versionId);
  const referenceUrl = reference?.url ?? "";
  const versionUrl = version ? versionSourceUrl(projectId, version.id) : "";
  const referenceState = usePicture(referenceUrl);
  const versionState = usePicture(versionUrl, version?.role);
  const pane = usePaneSize(panesRef);

  const frameOf = (url: string, state: PictureState) =>
    state.status === "ready" ? (movedFrames[url] ?? state.picture.frame) : null;
  const versionFrame = frameOf(versionUrl, versionState);
  const view = typeof chosenView === "string" ? presetView(chosenView, versionFrame ?? typicalFrame, pane) : chosenView;

  function changeView(change: (current: View) => View) {
    setChosenView((current) => change(typeof current === "string" ? view : current));
  }

  /** Changes one picture's place; the view stays where it is, also when it still followed a preset. */
  function changeFrame(url: string, frame: Frame, change: (current: Frame) => Frame) {
    changeView((current) => current);
    setMovedFrames((frames) => ({ ...frames, [url]: change(frames[url] ?? frame) }));
  }

  function pan(url: string, frame: Frame, turned: boolean, by: Point) {
    if (linked) changeView((current) => panView(current, by));
    else changeFrame(url, frame, (current) => panFrame(current, view, by, turned));
  }

  function zoom(url: string, frame: Frame, turned: boolean, factor: number, at: Point) {
    if (linked) changeView((current) => zoomView(current, factor, at));
    else changeFrame(url, frame, (current) => zoomFrame(current, view, factor, turned, at));
  }

  function reset() {
    setMovedFrames({});
    setChosenView("whole");
    setLinked(true);
  }

  function renderPane(label: string, url: string, state: PictureState, turned: boolean) {
    const frame = frameOf(url, state);
    // The presets are measured on the version: until that is there, a reference would be shown at the wrong size.
    const shown = frame && versionState.status !== "locating";
    return (
      <ComparePane
        label={label}
        onPan={(by) => frame && pan(url, frame, turned, by)}
        onZoom={(factor, at) => frame && zoom(url, frame, turned, factor, at)}
      >
        {shown ? (
          <img
            alt={label}
            crossOrigin="anonymous"
            draggable={false}
            src={url}
            style={{ transform: imageTransform(frame, view, turned) }}
          />
        ) : null}
        <PaneNote moved={url in movedFrames} state={state} />
      </ComparePane>
    );
  }

  const referenceLabel = (item: Reference) =>
    `${t(`workspace.referenceTags.${item.kind}`, { defaultValue: item.kind })} · ${item.file_name}`;
  const versionLabel = (item: DesignImage) => `${item.id} · ${t(`workspace.roles.${item.role}`)}`;

  return (
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className="ide-compare"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
      ref={dialogRef}
      role="dialog"
      tabIndex={-1}
    >
      <div className="ide-compare-bar">
        <h2 id={titleId}>{t("workspace.compare.title")}</h2>
        <ViewControls
          onPreset={setChosenView}
          onZoom={(factor) => changeView((current) => zoomView(current, factor))}
          preset={chosenView}
        />
        <label title={t("workspace.compare.levelHint")}>
          <input checked={level} onChange={(event) => setLevel(event.target.checked)} type="checkbox" />
          {t("workspace.compare.level")}
        </label>
        <label title={t("workspace.compare.linkedHint")}>
          <input checked={linked} onChange={(event) => setLinked(event.target.checked)} type="checkbox" />
          {t("workspace.compare.linked")}
        </label>
        <button className="ide-button" onClick={reset} type="button">
          <IconRefresh size={14} />
          {t("workspace.compare.reset")}
        </button>
        <button
          aria-label={t("workspace.compare.close")}
          className="ide-icon-button ide-compare-close"
          onClick={onClose}
          title={t("workspace.compare.close")}
          type="button"
        >
          <IconX size={18} />
        </button>
      </div>

      <div className="ide-compare-pickers">
        <select
          aria-label={t("workspace.compare.reference")}
          className="ide-input"
          onChange={(event) => setReferenceId(event.target.value)}
          value={referenceId}
        >
          {references.map((item) => (
            <option key={item.id} value={item.id}>
              {referenceLabel(item)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("workspace.compare.version")}
          className="ide-input"
          onChange={(event) => setVersionId(event.target.value)}
          value={versionId}
        >
          {versions.map((item) => (
            <option key={item.id} value={item.id}>
              {versionLabel(item)}
            </option>
          ))}
        </select>
      </div>

      <div className="ide-compare-panes" ref={panesRef}>
        {renderPane(reference ? referenceLabel(reference) : "", referenceUrl, referenceState, level)}
        {/* Never turned: eyes at different heights are a fault of the version that has to stay visible. */}
        {renderPane(version ? versionLabel(version) : "", versionUrl, versionState, false)}
      </div>

      <p className="ide-compare-hint">
        {t("workspace.compare.hint")}
        {unsavedVersionId === versionId ? ` ${t("workspace.compare.unsaved")}` : null}
      </p>
    </div>
  );
}

/** What the pane is waiting for, or what went wrong with its picture; empty once the picture is in place. */
function PaneNote({ moved, state }: { moved: boolean; state: PictureState }) {
  const { t } = useTranslation();
  let text: string | null = null;
  if (state.status !== "ready") text = t(`workspace.compare.${state.status}`);
  else if (!state.picture.faceFound && !moved) text = t("workspace.compare.noFace");
  return (
    <p className="ide-compare-note" role="status">
      {text}
    </p>
  );
}
