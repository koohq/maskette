import { IconMinus, IconPlus, IconRefresh, IconX } from "@tabler/icons-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModalFocus } from "../../ui/useModalFocus";
import { type Conversation, type DesignImage, versionSourceUrl } from "../agent/agentApi";
import {
  type Frame,
  frameFromArea,
  imageTransform,
  type Point,
  panFrame,
  panView,
  presetView,
  type Size,
  type View,
  type ViewPreset,
  zoomFrame,
  zoomView,
} from "./compareAlignment";
import { type LocatedPicture, locatedPicture, locatePicture } from "./comparePicture";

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

type PictureState = { status: "locating" | "failed" } | { status: "ready"; picture: LocatedPicture };

const VIEW_PRESETS: readonly ViewPreset[] = ["whole", "eyes"];

/** One press of a zoom button or key; a notch of the wheel does about half of it. */
const ZOOM_STEP = 1.3;
const WHEEL_ZOOM = 0.0013;
/** Screen pixels one arrow key press moves the picture. */
const PAN_STEP = 40;

/** Stands in for a version that is still loading or cannot be shown: a picture of the size the app generates. */
const TYPICAL_FRAME = frameFromArea({ height: 1100, width: 800, x: 0, y: 0 });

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
  const view =
    typeof chosenView === "string" ? presetView(chosenView, versionFrame ?? TYPICAL_FRAME, pane) : chosenView;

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
        <fieldset aria-label={t("workspace.compare.view")} className="ide-compare-presets">
          {VIEW_PRESETS.map((preset) => (
            <button
              aria-pressed={chosenView === preset}
              className="ide-button"
              key={preset}
              onClick={() => setChosenView(preset)}
              type="button"
            >
              {t(`workspace.compare.${preset}`)}
            </button>
          ))}
        </fieldset>
        <span className="ide-compare-zoom">
          <button
            aria-label={t("workspace.compare.zoomOut")}
            className="ide-icon-button"
            onClick={() => changeView((current) => zoomView(current, 1 / ZOOM_STEP))}
            title={t("workspace.compare.zoomOut")}
            type="button"
          >
            <IconMinus size={16} />
          </button>
          <button
            aria-label={t("workspace.compare.zoomIn")}
            className="ide-icon-button"
            onClick={() => changeView((current) => zoomView(current, ZOOM_STEP))}
            title={t("workspace.compare.zoomIn")}
            type="button"
          >
            <IconPlus size={16} />
          </button>
        </span>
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

/** One picture's half: drag to move, wheel to zoom at the pointer; arrow keys, + and - do the same. */
function ComparePane({
  label,
  onPan,
  onZoom,
  children,
}: {
  label: string;
  onPan: (by: Point) => void;
  onZoom: (factor: number, at: Point) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const dragged = useRef<Point | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Not React's onWheel: that listener is passive, and Ctrl with the wheel would zoom the whole window as well.
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      if (!element) return;
      const box = element.getBoundingClientRect();
      onZoom(Math.exp(-event.deltaY * WHEEL_ZOOM), {
        x: event.clientX - box.left - box.width / 2,
        y: event.clientY - box.top - box.height / 2,
      });
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  return (
    // biome-ignore lint/a11y/useSemanticElements: a picture that is moved and zoomed with the arrow keys, + and -; <fieldset> groups form controls
    <div
      aria-label={label}
      className="ide-compare-pane"
      onKeyDown={(event) => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const moves: Record<string, Point> = {
          ArrowDown: { x: 0, y: -PAN_STEP },
          ArrowLeft: { x: PAN_STEP, y: 0 },
          ArrowRight: { x: -PAN_STEP, y: 0 },
          ArrowUp: { x: 0, y: PAN_STEP },
        };
        const move = moves[event.key];
        if (move) onPan(move);
        else if (event.key === "+" || event.key === "=") onZoom(ZOOM_STEP, { x: 0, y: 0 });
        else if (event.key === "-") onZoom(1 / ZOOM_STEP, { x: 0, y: 0 });
        else return;
        event.preventDefault();
      }}
      onLostPointerCapture={() => {
        dragged.current = null;
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragged.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMove={(event) => {
        const from = dragged.current;
        if (!from) return;
        dragged.current = { x: event.clientX, y: event.clientY };
        onPan({ x: event.clientX - from.x, y: event.clientY - from.y });
      }}
      onPointerUp={() => {
        dragged.current = null;
      }}
      ref={ref}
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: takes focus so the arrow keys, + and - can move and zoom the picture
      tabIndex={0}
    >
      {children}
    </div>
  );
}

/** The picture at an address with its face measured; a picture measured before is there at once. */
function usePicture(url: string, role?: string): PictureState {
  const [loaded, setLoaded] = useState<{ url: string; state: PictureState } | null>(null);

  useEffect(() => {
    if (!url || locatedPicture(url)) return;
    const controller = new AbortController();
    locatePicture(url, role, controller.signal).then(
      (picture) => {
        if (!controller.signal.aborted) setLoaded({ state: { picture, status: "ready" }, url });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Loading a picture for the comparison failed", error);
        setLoaded({ state: { status: "failed" }, url });
      },
    );
    return () => controller.abort();
  }, [url, role]);

  const known = locatedPicture(url);
  if (known) return { picture: known, status: "ready" };
  return loaded?.url === url ? loaded.state : { status: "locating" };
}

/** The size of one pane; both are the same. */
function usePaneSize(panes: React.RefObject<HTMLDivElement | null>): Size {
  const [size, setSize] = useState<Size>({ height: 1, width: 1 });

  useLayoutEffect(() => {
    const element = panes.current?.firstElementChild;
    if (!element) return;
    const measure = () => {
      const { clientHeight: height, clientWidth: width } = element;
      setSize((current) => (current.height === height && current.width === width ? current : { height, width }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [panes]);

  return size;
}
