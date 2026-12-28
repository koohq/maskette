// Where two pictures sit next to each other in the compare view. Both are measured in the same unit, the distance
// between the eyes, so one shared view shows both faces at about the same size, and moving it moves both.

import { isTurnaroundRole } from "../agent/agentApi";
import type { ManualLandmarks } from "../editor/deformation/landmarks";

export type Point = { x: number; y: number };
export type Size = { height: number; width: number };
export type Rect = Size & Point;

/** How one picture maps to the shared view. */
export type Frame = {
  /** The image pixel at the origin of the shared view: the middle between the eyes. */
  anchor: Point;
  /** Image pixels per unit: the distance between the eyes. */
  unit: number;
  /** How far the line through the eyes leans, in radians, clockwise; 0 for a face that is about level. */
  lean: number;
  /** The part of the image the view of the whole head shows, in image pixels. */
  area: Rect;
};

/** What the panes show: the point at their middle, in units from the origin, and the screen pixels per unit. */
export type View = Point & { scale: number };

export type ViewPreset = "whole" | "eyes";

/**
 * A pane of the eyes preset spans this many eye distances. Across, that holds both eyes with their lashes even where
 * the face is turned a little; down, the brows and the lower lids.
 */
const eyesSpan: Size = { height: 1.1, width: 2.1 };

/** What a whole generated head takes up, for a picture without a face to measure: it is shown whole at that size. */
const headSpan: Size = { height: 4.8, width: 3.5 };
/** The middle of such a head lies this far above the eyes. */
const headRise = 0.3;

/** Below this, about 2.5 degrees, a lean is no more than how well the eyes were found; turning would only blur. */
const minLean = 0.044;

const minScale = 12;
const maxScale = 2400;

/** The front view is the leftmost head of a four-view sheet. */
const turnaroundFrontShare = 0.26;

/** The part of a version to look for the face in: all of it, or the front view of a four-view sheet. */
export function faceArea(size: Size, role?: string): Rect {
  return { ...size, width: isTurnaroundRole(role) ? size.width * turnaroundFrontShare : size.width, x: 0, y: 0 };
}

/** The frame of a picture whose eyes were found; the landmarks are shares of the image. */
export function frameFromEyes(landmarks: Pick<ManualLandmarks, "leftEye" | "rightEye">, size: Size, area: Rect): Frame {
  const left = { x: landmarks.leftEye.x * size.width, y: landmarks.leftEye.y * size.height };
  const right = { x: landmarks.rightEye.x * size.width, y: landmarks.rightEye.y * size.height };
  const across = { x: right.x - left.x, y: right.y - left.y };
  const lean = Math.atan2(across.y, across.x);
  return {
    anchor: { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 },
    area,
    lean: Math.abs(lean) < minLean ? 0 : lean,
    unit: Math.max(1, Math.hypot(across.x, across.y)),
  };
}

/** The frame of a picture without a measurable face: all of it takes the place of a whole head. */
export function frameFromArea(area: Rect): Frame {
  const unit = Math.max(1, area.width / headSpan.width, area.height / headSpan.height);
  return {
    anchor: { x: area.x + area.width / 2, y: area.y + area.height / 2 + headRise * unit },
    area,
    lean: 0,
    unit,
  };
}

/** Stands in for a version that is still loading or cannot be shown: a picture of the size the app generates. */
export const typicalFrame = frameFromArea({ height: 1100, width: 800, x: 0, y: 0 });

function rotate(point: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

function clampScale(scale: number) {
  return Math.min(maxScale, Math.max(minScale, scale));
}

/**
 * The view a preset stands for in panes of this size. "whole" is the whole of the version: that is one head, while a
 * reference can be a full-length drawing in which the head would become tiny.
 */
export function presetView(preset: ViewPreset, version: Frame, pane: Size): View {
  if (preset === "eyes") {
    return {
      scale: clampScale(Math.min(pane.width / eyesSpan.width, pane.height / eyesSpan.height)),
      x: 0,
      y: 0,
    };
  }
  const { anchor, area, unit } = version;
  return {
    scale: clampScale(unit * Math.min(pane.width / area.width, pane.height / area.height)),
    x: (area.x + area.width / 2 - anchor.x) / unit,
    y: (area.y + area.height / 2 - anchor.y) / unit,
  };
}

/** The CSS transform of an image whose top left corner lies at the middle of its pane. */
export function imageTransform(frame: Frame, view: View, level: boolean): string {
  const scale = view.scale / frame.unit;
  return [
    `translate(${-view.x * view.scale}px, ${-view.y * view.scale}px)`,
    `rotate(${level ? -frame.lean : 0}rad)`,
    `scale(${scale})`,
    `translate(${-frame.anchor.x}px, ${-frame.anchor.y}px)`,
  ].join(" ");
}

/** The image pixel at a place of the pane, given from the pane's middle; the inverse of imageTransform. */
export function imagePoint(frame: Frame, view: View, at: Point, level: boolean): Point {
  const reach = rotate({ x: view.x + at.x / view.scale, y: view.y + at.y / view.scale }, level ? frame.lean : 0);
  return { x: frame.anchor.x + reach.x * frame.unit, y: frame.anchor.y + reach.y * frame.unit };
}

/** Moves both pictures by a distance on the screen. */
export function panView(view: View, by: Point): View {
  return { ...view, x: view.x - by.x / view.scale, y: view.y - by.y / view.scale };
}

/** Enlarges both pictures around a point of the pane, given from the pane's middle. */
export function zoomView(view: View, factor: number, at: Point = { x: 0, y: 0 }): View {
  const scale = clampScale(view.scale * factor);
  return {
    scale,
    x: view.x + at.x / view.scale - at.x / scale,
    y: view.y + at.y / view.scale - at.y / scale,
  };
}

/** Moves one picture by a distance on the screen, leaving the other where it is. */
export function panFrame(frame: Frame, view: View, by: Point, level: boolean): Frame {
  const shift = rotate(by, level ? frame.lean : 0);
  const pixels = frame.unit / view.scale;
  return { ...frame, anchor: { x: frame.anchor.x - shift.x * pixels, y: frame.anchor.y - shift.y * pixels } };
}

/** Enlarges one picture around a point of the pane, given from the pane's middle, leaving the other as it is. */
export function zoomFrame(frame: Frame, view: View, factor: number, level: boolean, at: Point = { x: 0, y: 0 }): Frame {
  const unit = Math.max(1, frame.unit / factor);
  // The image point under `at` stays there: the anchor takes up the difference between the two units.
  const reach = rotate({ x: view.x + at.x / view.scale, y: view.y + at.y / view.scale }, level ? frame.lean : 0);
  return {
    ...frame,
    anchor: {
      x: frame.anchor.x + reach.x * (frame.unit - unit),
      y: frame.anchor.y + reach.y * (frame.unit - unit),
    },
    unit,
  };
}
