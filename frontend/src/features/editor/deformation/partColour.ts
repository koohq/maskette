// Brings one painted part of a front view (an iris, the lashes, an ornament) to a colour picked on the design.
//
// Neither the paint nor the colour is enough on its own: a loose stroke covers the hair next to an ornament, and gold
// trim runs into blond hair when only the colour decides. So a pixel moves only where it is painted and also has the
// colour the stroke began on. Where such pixels go on beyond the paint, the change fades out instead of ending in the
// outline of the brush. Everything is worked out from the front view as it was, so strokes can overlap, be taken
// back and change their strength without wearing the picture down.

import { fromOklab, median, type Oklab, smoothstep, toByte, toOklab } from "./oklab";

export type PartPixels = { data: Uint8ClampedArray; height: number; width: number };

/** A place in the picture, in image pixels. */
export type PartPoint = { x: number; y: number };

/** A brush stroke; both the path and the radius are in image pixels. */
export type PartStroke = { points: readonly PartPoint[]; radius: number };

/** What has been painted with one picked colour. */
export type PartPaint = {
  target: Oklab;
  strokes: readonly PartStroke[];
  /** How far the hue and its strength go to the picked colour, 0 to 1. */
  tint: number;
  /** How far the lightness goes, 0 to 1. */
  light: number;
  /** How different from the stroke's first colour the part may be, as a multiple of the usual limits. */
  range: number;
};

/** How far across from the stroke's first colour a pixel still belongs to the part, in OKLab units. */
const acrossLimit = 9;
/**
 * Light and shadow move a colour along the line to black, so along that line a part reaches this many times further.
 */
const alongReach = 4.5;
/** The share of the limits up to which a pixel moves in full, and at which it no longer moves. */
const fullShare = 0.75;
const emptyShare = 1.25;

/** Neighbours this close to the picked spot are the same flat colour of the drawing. */
const sameFlatColour = 5;
/** How far from the picked spot the flat colour is followed, in image pixels. */
const flatReach = 60;
/** Fewer pixels than this are a line or a speck; the spot itself then says the colour. */
const minFlatPixels = 9;
const pickRadius = 2;
const strokeStartRadius = 3;

/**
 * Where a part goes on beyond the paint, its new colour fades out over this share of the brush's radius; at the part's
 * own edge it does not. A hard end would show as the outline of the brush.
 */
const fadeShare = 0.5;

/** Pixels that surely belong to the part tell which colour it has now. */
const surelyPart = 0.6;

/** Dark pixels have hardly any readable colour; below this lightness it is not blown up any further. */
const minReadableLightness = 15;
/** Lighter parts are scaled, which keeps the shading; past this the rest is added, or noise would be scaled too. */
const maxLightGain = 1.6;
/** Nothing is made lighter than this unless it already was: highlights keep their shape. */
const highlightLightness = 97;

/** The colour of the design at a place: that of the flat area around it, so a highlight or a line nearby is left out. */
export function pickPartColour(pixels: PartPixels, at: PartPoint): Oklab | null {
  const spot = spotColour(pixels, at, pickRadius);
  if (!spot) return null;
  const { data, height, width } = pixels;
  const startX = Math.floor(at.x);
  const startY = Math.floor(at.y);
  const left = Math.max(0, startX - flatReach);
  const top = Math.max(0, startY - flatReach);
  const columns = Math.min(width, startX + flatReach + 1) - left;
  const rows = Math.min(height, startY + flatReach + 1) - top;
  const seen = new Uint8Array(columns * rows);
  const queue = [(startY - top) * columns + startX - left];
  const lab = { a: 0, b: 0, l: 0 };
  const found: Oklab[] = [];
  for (let index = queue.pop(); index !== undefined; index = queue.pop()) {
    if (seen[index]) continue;
    seen[index] = 1;
    const column = index % columns;
    const row = Math.floor(index / columns);
    readLab(data, ((row + top) * width + column + left) * 4, lab);
    if (Math.hypot(lab.l - spot.l, lab.a - spot.a, lab.b - spot.b) >= sameFlatColour) continue;
    found.push({ ...lab });
    if (column > 0) queue.push(index - 1);
    if (column < columns - 1) queue.push(index + 1);
    if (row > 0) queue.push(index - columns);
    if (row < rows - 1) queue.push(index + columns);
  }
  return found.length < minFlatPixels ? spot : medianColour(found);
}

/** The CSS colour of a picked colour, for its swatch. */
export function partColourCss(colour: Oklab): string {
  const rgb = { b: 0, g: 0, r: 0 };
  fromOklab(colour.l, colour.a, colour.b, rgb);
  return `rgb(${toByte(rgb.r)} ${toByte(rgb.g)} ${toByte(rgb.b)})`;
}

type Box = { bottom: number; left: number; right: number; top: number };

/** How much of each pixel of a box is painted, 0 to 1, and how far it is from the stroke's first colour. */
type StrokeArea = Box & { apart: Float32Array; cover: Float32Array; fade: number };

/** How much each pixel of a box changes, 0 to 1. */
type PartWeights = Box & { weights: Float32Array };

/** Strokes are measured once: changing the strength leaves them as they are, and adding one leaves the others. */
const measuredStrokes = new WeakMap<PartPixels, WeakMap<PartStroke, StrokeArea | null>>();
const measuredParts = new WeakMap<
  PartPixels,
  WeakMap<readonly PartStroke[], { part: PartWeights | null; range: number }>
>();

/** Writes the front view with its painted parts recoloured into `out`; later paints lie over earlier ones. */
export function recolourParts(front: PartPixels, paints: readonly PartPaint[], out: PartPixels) {
  out.data.set(front.data);
  for (const paint of paints) recolourPart(front, paint, out);
}

function recolourPart(front: PartPixels, paint: PartPaint, out: PartPixels) {
  const { part } = remembered(
    measuredParts,
    front,
    paint.strokes,
    () => ({ part: measurePart(front, paint), range: paint.range }),
    (known) => known.range === paint.range,
  );
  if (!part) return;
  const { bottom, left, right, top, weights } = part;
  const columns = right - left;
  const lab = { a: 0, b: 0, l: 0 };
  const visit = (each: (at: number, weight: number) => void) => {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const weight = weights[(y - top) * columns + x - left] ?? 0;
        if (weight > 0) each((y * front.width + x) * 4, weight);
      }
    }
  };

  const sure: Oklab[] = [];
  visit((at, weight) => {
    if (weight <= surelyPart) return;
    readLab(front.data, at, lab);
    sure.push({ ...lab });
  });
  if (sure.length === 0) return;
  const move = moveColour(medianColour(sure), paint);

  const rgb = { b: 0, g: 0, r: 0 };
  visit((at, weight) => {
    readLab(front.data, at, lab);
    const { a, b, l } = lab;
    move(lab);
    fromOklab(l + (lab.l - l) * weight, a + (lab.a - a) * weight, b + (lab.b - b) * weight, rgb);
    out.data[at] = toByte(rgb.r);
    out.data[at + 1] = toByte(rgb.g);
    out.data[at + 2] = toByte(rgb.b);
  });
}

/** The change that turns the part's typical colour into the picked one, and its lights and shades along with it. */
function moveColour(from: Oklab, { light, target, tint }: PartPaint) {
  const wantedLightness = from.l + (target.l - from.l) * light;
  const gain = Math.min(maxLightGain, wantedLightness / Math.max(from.l, 1));
  const lift = wantedLightness - from.l * gain;
  const fromLightness = Math.max(from.l, minReadableLightness);
  const targetLightness = Math.max(target.l, minReadableLightness);
  // As in the hair's correction, a colour is compared by its a and b per lightness: shading leaves those alone.
  const shiftA = (target.a / targetLightness - from.a / fromLightness) * tint;
  const shiftB = (target.b / targetLightness - from.b / fromLightness) * tint;
  return (lab: Oklab) => {
    const lightness = Math.min(lab.l * gain + lift, Math.max(lab.l, highlightLightness));
    const scale = lab.l > 0 ? Math.min(maxLightGain, lightness / lab.l) : 1;
    lab.a = lab.a * scale + shiftA * lightness;
    lab.b = lab.b * scale + shiftB * lightness;
    lab.l = lightness;
  };
}

function remembered<Key extends object, Value>(
  known: WeakMap<PartPixels, WeakMap<Key, Value>>,
  front: PartPixels,
  key: Key,
  measure: () => Value,
  holds: (value: Value) => boolean = () => true,
): Value {
  let values = known.get(front);
  if (!values) {
    values = new WeakMap();
    known.set(front, values);
  }
  const before = values.get(key);
  if (before !== undefined && holds(before)) return before;
  const value = measure();
  values.set(key, value);
  return value;
}

function measureStroke(front: PartPixels, { points, radius }: PartStroke): StrokeArea | null {
  const start = points[0];
  const colour = start ? spotColour(front, start, Math.min(strokeStartRadius, radius)) : null;
  if (!colour) return null;
  const fade = Math.max(1, radius * fadeShare);
  const reach = radius + 1;
  // Some room around the paint, to see where the part goes on.
  const room = reach + fade;
  const box: Box = {
    bottom: Math.min(front.height, Math.ceil(Math.max(...points.map((point) => point.y)) + room)),
    left: Math.max(0, Math.floor(Math.min(...points.map((point) => point.x)) - room)),
    right: Math.min(front.width, Math.ceil(Math.max(...points.map((point) => point.x)) + room)),
    top: Math.max(0, Math.floor(Math.min(...points.map((point) => point.y)) - room)),
  };
  const columns = box.right - box.left;
  const cover = new Float32Array(columns * (box.bottom - box.top));
  const apart = new Float32Array(cover.length);
  // The paint first, one piece of the path after the other: only what a piece can reach is looked at.
  points.forEach((to, index) => {
    const from = points[Math.max(0, index - 1)] ?? to;
    const right = Math.min(box.right, Math.ceil(Math.max(from.x, to.x) + reach));
    const bottom = Math.min(box.bottom, Math.ceil(Math.max(from.y, to.y) + reach));
    for (let y = Math.max(box.top, Math.floor(Math.min(from.y, to.y) - reach)); y < bottom; y++) {
      for (let x = Math.max(box.left, Math.floor(Math.min(from.x, to.x) - reach)); x < right; x++) {
        const covered = Math.min(1, Math.max(0, radius + 0.5 - pathDistance(x + 0.5, y + 0.5, from, to)));
        const at = (y - box.top) * columns + x - box.left;
        if (covered > (cover[at] ?? 0)) cover[at] = covered;
      }
    }
  });
  const difference = differenceFrom(colour);
  const lab = { a: 0, b: 0, l: 0 };
  for (let at = 0; at < apart.length; at++) {
    readLab(front.data, ((box.top + Math.floor(at / columns)) * front.width + box.left + (at % columns)) * 4, lab);
    apart[at] = difference(lab);
  }
  return { ...box, apart, cover, fade };
}

/** Returns how far a colour is from the one a stroke began on; at 1 it is as likely as not another part's. */
function differenceFrom(colour: Oklab) {
  const size = Math.max(1, Math.hypot(colour.l, colour.a, colour.b));
  const l = colour.l / size;
  const a = colour.a / size;
  const b = colour.b / size;
  return (lab: Oklab) => {
    const along = lab.l * l + lab.a * a + lab.b * b;
    const across = Math.hypot(lab.l - along * l, lab.a - along * a, lab.b - along * b);
    return across / acrossLimit + Math.abs(along - size) / (acrossLimit * alongReach);
  };
}

/** Puts the strokes of one part together, and lets the change fade out where the part goes on without paint. */
function measurePart(front: PartPixels, { range, strokes }: PartPaint): PartWeights | null {
  const areas = strokes
    .map((stroke) => remembered(measuredStrokes, front, stroke, () => measureStroke(front, stroke)))
    .filter((area) => area !== null);
  if (areas.length === 0) return null;
  const box: Box = {
    bottom: Math.max(...areas.map((area) => area.bottom)),
    left: Math.min(...areas.map((area) => area.left)),
    right: Math.max(...areas.map((area) => area.right)),
    top: Math.min(...areas.map((area) => area.top)),
  };
  const columns = box.right - box.left;
  const weights = new Float32Array(columns * (box.bottom - box.top));
  const cover = new Float32Array(weights.length);
  const same = new Float32Array(weights.length);
  const fades = new Float32Array(weights.length);
  for (const area of areas) {
    const width = area.right - area.left;
    area.cover.forEach((covered, index) => {
      const at = (area.top - box.top + Math.floor(index / width)) * columns + area.left - box.left + (index % width);
      const alike = 1 - smoothstep(fullShare * range, emptyShare * range, area.apart[index] ?? 0);
      if (alike > (same[at] ?? 0)) same[at] = alike;
      if (covered > (cover[at] ?? 0)) cover[at] = covered;
      if (covered * alike > (weights[at] ?? 0)) {
        weights[at] = covered * alike;
        fades[at] = area.fade;
      }
    });
  }
  // Painted pixels that do not change are no gap in the paint: they have another part's colour.
  const unpainted = (at: number) => (same[at] ?? 0) > 0.5 && (cover[at] ?? 0) < 0.5;
  const distance = distances(columns, weights.length, unpainted);
  weights.forEach((weight, at) => {
    if (weight > 0) weights[at] = weight * smoothstep(0, fades[at] ?? 1, distance[at] ?? 0);
  });
  return { ...box, weights };
}

/** How far each pixel is from the nearest one that `from` accepts, near enough: steps go straight or diagonally. */
function distances(columns: number, length: number, from: (at: number) => boolean): Float32Array {
  const found = new Float32Array(length);
  for (let at = 0; at < length; at++) found[at] = from(at) ? 0 : Number.POSITIVE_INFINITY;
  const step = (at: number, by: number, cost: number) => {
    const other = at + by;
    if (other < 0 || other >= length) return;
    const through = (found[other] ?? 0) + cost;
    if (through < (found[at] ?? 0)) found[at] = through;
  };
  // Once from the first pixel on and once from the last one back; `way` points to what was already looked at.
  for (const way of [-1, 1]) {
    for (let count = 0; count < length; count++) {
      const at = way < 0 ? count : length - 1 - count;
      const column = at % columns;
      const first = way < 0 ? column > 0 : column < columns - 1;
      const last = way < 0 ? column < columns - 1 : column > 0;
      if (first) step(at, way, 1);
      step(at, way * columns, 1);
      if (first) step(at, way * (columns + 1), Math.SQRT2);
      if (last) step(at, way * (columns - 1), Math.SQRT2);
    }
  }
  return found;
}

/** The typical colour of a small round spot, or null outside the picture. */
function spotColour({ data, height, width }: PartPixels, at: PartPoint, radius: number): Oklab | null {
  const centreX = Math.floor(at.x);
  const centreY = Math.floor(at.y);
  if (centreX < 0 || centreY < 0 || centreX >= width || centreY >= height) return null;
  const found: Oklab[] = [];
  const lab = { a: 0, b: 0, l: 0 };
  const reach = Math.floor(radius);
  for (let y = Math.max(0, centreY - reach); y <= Math.min(height - 1, centreY + reach); y++) {
    for (let x = Math.max(0, centreX - reach); x <= Math.min(width - 1, centreX + reach); x++) {
      if (Math.hypot(x - centreX, y - centreY) > radius) continue;
      readLab(data, (y * width + x) * 4, lab);
      found.push({ ...lab });
    }
  }
  return medianColour(found);
}

function medianColour(colours: readonly Oklab[]): Oklab {
  return {
    a: median(colours.map((colour) => colour.a)),
    b: median(colours.map((colour) => colour.b)),
    l: median(colours.map((colour) => colour.l)),
  };
}

function readLab(data: Uint8ClampedArray, at: number, out: Oklab) {
  toOklab(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, out);
}

function pathDistance(x: number, y: number, from: PartPoint, to: PartPoint) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - from.x) * dx + (y - from.y) * dy) / length));
  return Math.hypot(x - from.x - dx * along, y - from.y - dy * along);
}
