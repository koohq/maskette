import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBrush,
  IconColorPicker,
  IconDeviceFloppy,
  IconX,
} from "@tabler/icons-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "../../ui/IdeDialog";
import { shortcutLabel } from "../../ui/shortcuts";
import { useModalFocus } from "../../ui/useModalFocus";
import { type DesignImage, versionSourceUrl } from "../agent/agentApi";
import { requireContext } from "../editor/deformation/eyeSymmetry";
import type { Oklab } from "../editor/deformation/oklab";
import {
  type PartPaint,
  type PartPoint,
  type PartStroke,
  partColourCss,
  pickPartColour,
  recolourParts,
} from "../editor/deformation/partColour";
import { ComparePane, type PictureState, usePaneSize, usePicture, ViewControls } from "./ComparePane";
import {
  type Frame,
  imagePoint,
  imageTransform,
  type Point,
  panView,
  presetView,
  typicalFrame,
  type View,
  type ViewPreset,
  zoomView,
} from "./compareAlignment";
import { canvasToPngBlob, loadImagePixels } from "./versionPixels";

type PartColourViewProps = {
  projectId: string;
  /** Where the colours are picked. */
  design: DesignImage;
  /** The front view that is painted. */
  front: DesignImage;
  /** Saves the recoloured picture and closes the view; the painting stays when that fails. */
  onSave: (image: Blob) => Promise<void>;
  onClose: () => void;
};

/** Paints in the order they were begun; one is begun with every picked colour. */
type Painting = {
  paints: readonly PartPaint[];
  /** Strokes that were taken back, newest last, with the paint each belongs to. */
  undone: ReadonlyArray<{ paint: number; stroke: PartStroke }>;
};

const emptyPainting: Painting = { paints: [], undone: [] };

const BRUSH = { initial: 15, max: 60, min: 2 } as const;
/**
 * The hue follows the design. The lightness goes halfway: a front view is a photo and darker than the flat drawing, so
 * gold trim and gems at the drawing's own lightness look as if they glowed.
 */
const INITIAL_LEVELS: PartLevels = { light: 0.5, range: 1, tint: 1 };
/** The slider shows the usual range at its middle, so there is room both ways. */
const USUAL_RANGE = 50;

type PartLevels = Pick<PartPaint, "light" | "range" | "tint">;

/** A picked colour that was not used yet is replaced; what is already painted keeps its colour. */
function withColour({ paints }: Painting, target: Oklab, levels: PartLevels): Painting {
  const kept = paints.at(-1)?.strokes.length === 0 ? paints.slice(0, -1) : paints;
  return { paints: [...kept, { ...levels, strokes: [], target }], undone: [] };
}

function withStrokes(
  paints: readonly PartPaint[],
  at: number,
  change: (strokes: readonly PartStroke[]) => PartStroke[],
) {
  return paints.map((paint, index) => (index === at ? { ...paint, strokes: change(paint.strokes) } : paint));
}

function withStroke({ paints }: Painting, stroke: PartStroke): Painting {
  return { paints: withStrokes(paints, paints.length - 1, (strokes) => [...strokes, stroke]), undone: [] };
}

function undo(painting: Painting): Painting {
  const at = painting.paints.reduce((last, paint, index) => (paint.strokes.length > 0 ? index : last), -1);
  const stroke = painting.paints[at]?.strokes.at(-1);
  if (!stroke) return painting;
  return {
    paints: withStrokes(painting.paints, at, (strokes) => strokes.slice(0, -1)),
    undone: [...painting.undone, { paint: at, stroke }],
  };
}

function redo(painting: Painting): Painting {
  const last = painting.undone.at(-1);
  if (!last) return painting;
  return {
    paints: withStrokes(painting.paints, last.paint, (strokes) => [...strokes, last.stroke]),
    undone: painting.undone.slice(0, -1),
  };
}

/**
 * The design and a front view made from it, side by side: a click on the design picks a colour, and what is painted on
 * the front view takes it on. Runs on this screen and costs no image generation.
 */
export function PartColourView({ projectId, design, front, onSave, onClose }: PartColourViewProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const panesRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawnRef = useRef<PartPoint[]>([]);
  useModalFocus(dialogRef);

  const [chosenView, setChosenView] = useState<ViewPreset | View>("whole");
  const [picked, setPicked] = useState<{ at: PartPoint; colour: Oklab } | null>(null);
  const [levels, setLevels] = useState(INITIAL_LEVELS);
  const [radius, setRadius] = useState<number>(BRUSH.initial);
  const [painting, setPainting] = useState(emptyPainting);
  /** The stroke being drawn; it is worked out once it ends. */
  const [drawn, setDrawn] = useState<readonly PartPoint[]>([]);
  const [pointer, setPointer] = useState<Point | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const designUrl = versionSourceUrl(projectId, design.id);
  const frontUrl = versionSourceUrl(projectId, front.id);
  const designPicture = usePicture(designUrl, design.role);
  const frontPicture = usePicture(frontUrl, front.role);
  const designPixels = useImagePixels(designUrl);
  const frontPixels = useImagePixels(frontUrl);
  const pane = usePaneSize(panesRef);
  const designFrame = designPicture.status === "ready" ? designPicture.picture.frame : null;
  const frontFrame = frontPicture.status === "ready" ? frontPicture.picture.frame : null;
  const view = typeof chosenView === "string" ? presetView(chosenView, frontFrame ?? typicalFrame, pane) : chosenView;
  // Shown together: until the front view is measured, the design would be at the wrong size.
  const ready = designFrame && frontFrame && designPixels.pixels && frontPixels.pixels;
  const painted = painting.paints.some((paint) => paint.strokes.length > 0);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!ready || !canvas || !frontPixels.pixels) return;
    const result = new ImageData(frontPixels.pixels.width, frontPixels.pixels.height);
    recolourParts(frontPixels.pixels, painting.paints, result);
    requireContext(canvas).putImageData(result, 0, 0);
  }, [ready, frontPixels.pixels, painting.paints]);

  function changeView(change: (current: View) => View) {
    setChosenView((current) => change(typeof current === "string" ? view : current));
  }

  function pick(at: Point) {
    if (!designFrame || !designPixels.pixels) return;
    const place = imagePoint(designFrame, view, at, false);
    const colour = pickPartColour(designPixels.pixels, place);
    if (!colour) return;
    setPicked({ at: place, colour });
    setPainting((current) => withColour(current, colour, levels));
  }

  function changeLevels(change: Partial<PartLevels>) {
    const next = { ...levels, ...change };
    setLevels(next);
    setPainting(({ paints, undone }) => ({
      paints: paints.map((paint, index) => (index === paints.length - 1 ? { ...paint, ...next } : paint)),
      undone,
    }));
  }

  function draw(at: Point) {
    if (!frontFrame) return;
    drawnRef.current = [...drawnRef.current, imagePoint(frontFrame, view, at, false)];
    setDrawn(drawnRef.current);
  }

  const brush = {
    begin(at: Point) {
      if (!picked || !frontFrame || !frontPixels.pixels) return;
      const { x, y } = imagePoint(frontFrame, view, at, false);
      // The place a stroke begins at says which colour it changes.
      if (x < 0 || y < 0 || x >= frontPixels.pixels.width || y >= frontPixels.pixels.height) return;
      draw(at);
    },
    end() {
      const points = drawnRef.current;
      drawnRef.current = [];
      setDrawn([]);
      if (points.length > 0) setPainting((current) => withStroke(current, { points, radius }));
    },
    extend(at: Point) {
      if (drawnRef.current.length > 0) draw(at);
    },
  };

  async function save() {
    const canvas = canvasRef.current;
    if (!canvas || !painted || saving) return;
    setSaving(true);
    try {
      await onSave(await canvasToPngBlob(canvas));
    } finally {
      setSaving(false);
    }
  }

  function leave() {
    if (saving) return;
    if (painted) setLeaving(true);
    else onClose();
  }

  function onKeyDown(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (event.key === "Escape") leave();
    else if (command && key === "s") void save();
    else if (command && key === "z" && !event.shiftKey) setPainting(undo);
    else if (command && (key === "y" || key === "z")) setPainting(redo);
    else return;
    event.preventDefault();
    // The editor behind this view listens for the same keys.
    event.stopPropagation();
  }

  const label = (item: DesignImage) => `${item.id} · ${t(`workspace.roles.${item.role}`)}`;
  const zoom = (factor: number, at?: Point) => changeView((current) => zoomView(current, factor, at));
  const pan = (by: Point) => changeView((current) => panView(current, by));
  const failed = [designPicture.status, frontPicture.status, designPixels.status, frontPixels.status].includes(
    "failed",
  );
  const waiting = ready ? null : t(failed ? "workspace.partColour.failed" : "workspace.compare.locating");

  return (
    <>
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className="ide-compare"
        onKeyDown={onKeyDown}
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className="ide-compare-bar">
          <h2 id={titleId}>{t("workspace.partColour.title")}</h2>
          <ViewControls onPreset={setChosenView} onZoom={zoom} preset={chosenView} />
          <span className="ide-compare-zoom">
            <button
              aria-label={t("workspace.partColour.undo")}
              className="ide-icon-button"
              disabled={!painted || saving}
              onClick={() => setPainting(undo)}
              title={`${t("workspace.partColour.undo")} (${shortcutLabel("undo")})`}
              type="button"
            >
              <IconArrowBackUp size={16} />
            </button>
            <button
              aria-label={t("workspace.partColour.redo")}
              className="ide-icon-button"
              disabled={painting.undone.length === 0 || saving}
              onClick={() => setPainting(redo)}
              title={`${t("workspace.partColour.redo")} (${shortcutLabel("redo")})`}
              type="button"
            >
              <IconArrowForwardUp size={16} />
            </button>
          </span>
          <button
            className="ide-button ide-button-primary ide-compare-close"
            disabled={!painted || saving}
            onClick={() => void save()}
            title={shortcutLabel("save")}
            type="button"
          >
            <IconDeviceFloppy size={14} />
            {saving ? t("workspace.saving") : t("workspace.saveVersion")}
          </button>
          <button
            aria-label={t("workspace.compare.close")}
            className="ide-icon-button"
            onClick={leave}
            title={t("workspace.compare.close")}
            type="button"
          >
            <IconX size={18} />
          </button>
        </div>

        <div className="ide-part-controls">
          <span className="ide-part-colour">
            {t("workspace.partColour.colour")}
            <span
              aria-label={picked ? partColourCss(picked.colour) : t("workspace.partColour.notPicked")}
              className="ide-part-swatch"
              data-testid="part-swatch"
              role="img"
              style={picked ? { background: partColourCss(picked.colour) } : undefined}
            />
          </span>
          <Level
            label={t("workspace.partColour.brush")}
            max={BRUSH.max}
            min={BRUSH.min}
            onChange={setRadius}
            unit="px"
            value={radius}
          />
          <Level
            label={t("workspace.partColour.range")}
            min={10}
            onChange={(value) => changeLevels({ range: value / USUAL_RANGE })}
            unit="%"
            value={Math.round(levels.range * USUAL_RANGE)}
          />
          <Level
            label={t("workspace.partColour.tint")}
            onChange={(value) => changeLevels({ tint: value / 100 })}
            unit="%"
            value={Math.round(levels.tint * 100)}
          />
          <Level
            label={t("workspace.partColour.light")}
            onChange={(value) => changeLevels({ light: value / 100 })}
            unit="%"
            value={Math.round(levels.light * 100)}
          />
        </div>

        <div className="ide-compare-pickers">
          <p className="ide-part-step" data-current={!picked || undefined}>
            <IconColorPicker size={14} />
            {t("workspace.partColour.pickStep")}
          </p>
          <p className="ide-part-step" data-current={Boolean(picked) || undefined}>
            <IconBrush size={14} />
            {t("workspace.partColour.paintStep")}
          </p>
        </div>

        <div className="ide-compare-panes" ref={panesRef}>
          <ComparePane label={label(design)} onPan={pan} onPress={pick} onZoom={zoom}>
            {ready ? (
              <>
                <img
                  alt={label(design)}
                  crossOrigin="anonymous"
                  draggable={false}
                  src={designUrl}
                  style={{ transform: imageTransform(designFrame, view, false) }}
                />
                {picked ? <PickMark at={picked.at} frame={designFrame} view={view} /> : null}
              </>
            ) : null}
            <p className="ide-compare-note" role="status">
              {waiting}
            </p>
          </ComparePane>
          <ComparePane brush={brush} label={label(front)} onHover={setPointer} onPan={pan} onZoom={zoom}>
            {ready && frontPixels.pixels ? (
              <>
                <canvas
                  aria-label={label(front)}
                  height={frontPixels.pixels.height}
                  ref={canvasRef}
                  role="img"
                  style={{ transform: imageTransform(frontFrame, view, false) }}
                  width={frontPixels.pixels.width}
                />
                <svg
                  aria-hidden="true"
                  height={frontPixels.pixels.height}
                  style={{ transform: imageTransform(frontFrame, view, false) }}
                  width={frontPixels.pixels.width}
                >
                  <polyline
                    // A dab is a line without length, which SVG does not draw unless it has two points.
                    points={[...drawn, ...drawn.slice(-1)].map((point) => `${point.x},${point.y}`).join(" ")}
                    strokeWidth={radius * 2}
                  />
                </svg>
                {picked && pointer ? (
                  <span
                    className="ide-part-brush"
                    style={{
                      height: (2 * radius * view.scale) / frontFrame.unit,
                      transform: `translate(${pointer.x}px, ${pointer.y}px) translate(-50%, -50%)`,
                      width: (2 * radius * view.scale) / frontFrame.unit,
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </ComparePane>
        </div>

        <p className="ide-compare-hint">{t("workspace.partColour.hint")}</p>
      </div>
      {leaving ? (
        <ConfirmDialog
          confirmLabel={t("workspace.partColour.discard")}
          danger
          message={t("workspace.partColour.discardMessage")}
          onCancel={() => setLeaving(false)}
          onConfirm={onClose}
          title={t("workspace.partColour.discardTitle")}
        />
      ) : null}
    </>
  );
}

function PickMark({ at, frame, view }: { at: PartPoint; frame: Frame; view: View }) {
  const scale = view.scale / frame.unit;
  const x = (at.x - frame.anchor.x) * scale - view.x * view.scale;
  const y = (at.y - frame.anchor.y) * scale - view.y * view.scale;
  return <span className="ide-part-mark" style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }} />;
}

function Level({
  label,
  max = 100,
  min = 0,
  onChange,
  unit,
  value,
}: {
  label: string;
  max?: number;
  min?: number;
  onChange: (value: number) => void;
  unit: string;
  value: number;
}) {
  return (
    <label className="ide-part-level">
      <span>{label}</span>
      <input
        aria-label={label}
        className="ide-part-range"
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        type="range"
        value={value}
      />
      <output>
        {value}
        {unit}
      </output>
    </label>
  );
}

type PixelsState = { pixels: ImageData | null; status: PictureState["status"] };

/** The pixels of the picture at an address, for reading and changing its colours. */
function useImagePixels(url: string): PixelsState {
  const [loaded, setLoaded] = useState<PixelsState & { url: string }>({ pixels: null, status: "locating", url });

  useEffect(() => {
    const controller = new AbortController();
    loadImagePixels(url, controller.signal).then(
      (pixels) => {
        if (!controller.signal.aborted) setLoaded({ pixels, status: "ready", url });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Reading a picture's colours failed", error);
        setLoaded({ pixels: null, status: "failed", url });
      },
    );
    return () => controller.abort();
  }, [url]);

  return loaded.url === url ? loaded : { pixels: null, status: "locating" };
}
