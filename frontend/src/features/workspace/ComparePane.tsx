// What the views with two pictures side by side share: one pane that is moved and zoomed, the buttons for the view, and
// the pictures with their faces measured.

import { IconMinus, IconPlus } from "@tabler/icons-react";
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Point, Size, View, ViewPreset } from "./compareAlignment";
import { type LocatedPicture, locatedPicture, locatePicture } from "./comparePicture";

export type PictureState = { status: "locating" | "failed" } | { status: "ready"; picture: LocatedPicture };

const VIEW_PRESETS: readonly ViewPreset[] = ["whole", "eyes"];

/** One press of a zoom button or key; a notch of the wheel does about half of it. */
const ZOOM_STEP = 1.3;
const WHEEL_ZOOM = 0.0013;
/** Screen pixels one arrow key press moves the picture. */
const PAN_STEP = 40;
/** A press that moves less than this many screen pixels is a click. */
const CLICK_SLACK = 4;

/** Buttons for what both panes show: a preset, or closer and further away. */
export function ViewControls({
  onPreset,
  onZoom,
  preset,
}: {
  onPreset: (preset: ViewPreset) => void;
  onZoom: (factor: number) => void;
  /** The preset in use; anything else once the user moved away from it. */
  preset: ViewPreset | View;
}) {
  const { t } = useTranslation();
  return (
    <>
      <fieldset aria-label={t("workspace.compare.view")} className="ide-compare-presets">
        {VIEW_PRESETS.map((item) => (
          <button
            aria-pressed={preset === item}
            className="ide-button"
            key={item}
            onClick={() => onPreset(item)}
            type="button"
          >
            {t(`workspace.compare.${item}`)}
          </button>
        ))}
      </fieldset>
      <span className="ide-compare-zoom">
        <button
          aria-label={t("workspace.compare.zoomOut")}
          className="ide-icon-button"
          onClick={() => onZoom(1 / ZOOM_STEP)}
          title={t("workspace.compare.zoomOut")}
          type="button"
        >
          <IconMinus size={16} />
        </button>
        <button
          aria-label={t("workspace.compare.zoomIn")}
          className="ide-icon-button"
          onClick={() => onZoom(ZOOM_STEP)}
          title={t("workspace.compare.zoomIn")}
          type="button"
        >
          <IconPlus size={16} />
        </button>
      </span>
    </>
  );
}

/** Drawing in a pane; places are given in screen pixels from the pane's middle. */
export type PaneBrush = { begin: (at: Point) => void; extend: (at: Point) => void; end: () => void };

/**
 * One picture's half: drag to move, wheel to zoom at the pointer; arrow keys, + and - do the same. With a brush,
 * dragging draws instead. Enter stands for a click, or a dab of the brush, at the middle of the pane.
 */
export function ComparePane({
  brush,
  label,
  onHover,
  onPan,
  onPress,
  onZoom,
  children,
}: {
  brush?: PaneBrush | undefined;
  label: string;
  /** Where the pointer is, or null once it left. */
  onHover?: ((at: Point | null) => void) | undefined;
  onPan: (by: Point) => void;
  /** A click: a press that did not move the picture. */
  onPress?: ((at: Point) => void) | undefined;
  onZoom: (factor: number, at: Point) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const dragged = useRef<{ from: Point; moved: boolean } | null>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Not React's onWheel: that listener is passive, and Ctrl with the wheel would zoom the whole window as well.
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      if (element) onZoom(Math.exp(-event.deltaY * WHEEL_ZOOM), fromMiddle(element, event));
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  function release(event?: PointerEvent<HTMLDivElement>) {
    if (drawing.current) {
      drawing.current = false;
      brush?.end();
    }
    if (event && dragged.current && !dragged.current.moved) onPress?.(fromMiddle(event.currentTarget, event));
    dragged.current = null;
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a picture that is moved and zoomed with the arrow keys, + and -; <fieldset> groups form controls
    <div
      aria-label={label}
      className="ide-compare-pane"
      data-aim={brush || onPress ? true : undefined}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const moves: Record<string, Point> = {
          ArrowDown: { x: 0, y: -PAN_STEP },
          ArrowLeft: { x: PAN_STEP, y: 0 },
          ArrowRight: { x: -PAN_STEP, y: 0 },
          ArrowUp: { x: 0, y: PAN_STEP },
        };
        const move = moves[event.key];
        const middle = { x: 0, y: 0 };
        if (move) onPan(move);
        else if (event.key === "+" || event.key === "=") onZoom(ZOOM_STEP, middle);
        else if (event.key === "-") onZoom(1 / ZOOM_STEP, middle);
        else if (event.key === "Enter" && brush) {
          brush.begin(middle);
          brush.end();
        } else if (event.key === "Enter" && onPress) onPress(middle);
        else return;
        event.preventDefault();
      }}
      onLostPointerCapture={() => release()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        if (brush) {
          drawing.current = true;
          brush.begin(fromMiddle(event.currentTarget, event));
        } else dragged.current = { from: { x: event.clientX, y: event.clientY }, moved: false };
      }}
      onPointerLeave={() => onHover?.(null)}
      onPointerMove={(event) => {
        onHover?.(fromMiddle(event.currentTarget, event));
        if (drawing.current) brush?.extend(fromMiddle(event.currentTarget, event));
        const drag = dragged.current;
        if (!drag) return;
        const by = { x: event.clientX - drag.from.x, y: event.clientY - drag.from.y };
        if (onPress && !drag.moved && Math.hypot(by.x, by.y) < CLICK_SLACK) return;
        dragged.current = { from: { x: event.clientX, y: event.clientY }, moved: true };
        onPan(by);
      }}
      onPointerUp={release}
      ref={ref}
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: takes focus so the arrow keys, + and - can move and zoom the picture
      tabIndex={0}
    >
      {children}
    </div>
  );
}

function fromMiddle(element: HTMLElement, pointer: { clientX: number; clientY: number }): Point {
  const box = element.getBoundingClientRect();
  return { x: pointer.clientX - box.left - box.width / 2, y: pointer.clientY - box.top - box.height / 2 };
}

/** The picture at an address with its face measured; a picture measured before is there at once. */
export function usePicture(url: string, role?: string): PictureState {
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
export function usePaneSize(panes: React.RefObject<HTMLDivElement | null>): Size {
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
