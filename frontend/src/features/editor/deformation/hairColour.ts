// Brings the hair of a head-shell front view back to the colour it has in the character design. The image models turn
// the hair redder on the way from the drawing to the photo, whatever the prompt says.
//
// Colours are compared as a "tint": OKLab a and b divided by the lightness. Light and shadow on one material change all
// three together, so a lock keeps one tint from its lit side to its shaded side, and only the tint is corrected: the
// shading of the photo stays. (CIELAB made light orange hair look yellower than the same orange in the shade.)

import type { LandmarkPoint, ManualLandmarks } from "./landmarks";

export type Tint = { a: number; b: number };

export type HairPixels = { data: Uint8ClampedArray; height: number; width: number };

/** Skin runs from its pale tint to its blush; hair close to the colour of skin is told apart by which one is nearer. */
type Skin = { blush: Tint; pale: Tint };

export type HairColourPlan = {
  /** The hair's colour in the front view, and the tint it should have. */
  from: Sample;
  to: Tint;
  skin: Skin;
};

/** Makes one unit of tint about as large as one unit of CIELAB a or b on mid-light hair. */
const tintScale = 300;
/** Tint distance below which the two pictures already show the same hair colour. */
export const minHairTintDifference = 1.5;
/**
 * Tint distance above which the two samples are not the same hair (an ornament, one side of two-coloured hair). Strong
 * colours can drift further, so it grows with the hair's chroma.
 */
const maxHairTintDifference = 20;
const maxHairTintSpread = 0.35;

/**
 * How far from the hair's own tint a pixel is still wholly hair, and where it stops being hair. Strong colours spread
 * further, so both grow with the hair's chroma.
 */
const hairCoreDistance = 4;
const hairEdgeDistance = 10;
const hairCoreSpread = 0.14;
const hairEdgeSpread = 0.26;
/** Darker, more saturated strands reach past the median tint by this factor. */
const hairSaturationReach = 1.7;
/** The shaded side of hair is at most this much darker than the hair's usual lightness. */
const hairShadowDepth = 47;
/** Hair less colourful than the first value is shifted as a whole; more than the second, in step with its colour. */
const neutralHairChroma = 4;
const colouredHairChroma = 12;

/** Below this share of the fringe, what does not look like skin is an ornament, and the hair is skin-coloured. */
const minHairShare = 0.4;

/** Lit skin is lighter than this, on a scale of 100. */
const minSkinLightness = 65;
/** Outlines and deep shadow, darker than this, have no readable colour. */
const minLightness = 25;
/** Fewer pixels than this are no measurement. */
const minSamples = 200;

/** Side of one cell of the tint histogram. */
const tintCell = 1.5;
const tintCells = 160;

/** Returns the correction for the front view's hair, or null when the same hair cannot be measured in both pictures. */
export function planHairColour(
  design: { landmarks: ManualLandmarks; pixels: HairPixels },
  front: { landmarks: ManualLandmarks; pixels: HairPixels },
): HairColourPlan | null {
  const designSkin = measureSkin(design.pixels, design.landmarks);
  const frontSkin = measureSkin(front.pixels, front.landmarks);
  if (!designSkin || !frontSkin) return null;
  const drawn = measureHair(design.pixels, design.landmarks, designSkin);
  const from = measureHair(front.pixels, front.landmarks, frontSkin);
  if (!drawn || !from) return null;
  if (tintDistance(drawn, from) > maxHairTintDifference + Math.hypot(from.a, from.b) * maxHairTintSpread) return null;
  return { from, skin: frontSkin, to: targetTint(drawn, from) };
}

/**
 * The drawing's hue, at a strength that looks right in a photo. The photo is darker than the flat drawing, on the hair
 * and the face alike, and the drawing's own strength looks grey there: hair that came out stronger is brought halfway.
 */
function targetTint(drawn: Sample, from: Sample): Tint {
  const drawnChroma = Math.hypot(drawn.a, drawn.b);
  const photoChroma = Math.hypot(from.a, from.b);
  const gain = drawnChroma > 0 && photoChroma > drawnChroma ? Math.sqrt(photoChroma / drawnChroma) : 1;
  return { a: drawn.a * gain, b: drawn.b * gain };
}

export function hairTintDifference(plan: Pick<HairColourPlan, "from" | "to">) {
  return tintDistance(plan.from, plan.to);
}

/**
 * The typical tint of the whole hair. The fringe shows which colour the hair is; the rest of the hair then counts too,
 * because a drawing often has a lighter fringe than sides.
 */
function measureHair(pixels: HairPixels, landmarks: ManualLandmarks, skin: Skin): Sample | null {
  const fringe = findFringeTint(pixels, landmarks, skin);
  if (!fringe) return null;
  const { data, height, width } = pixels;
  const isHair = hairTest(fringe, skin);
  const background = findBackground(pixels);
  const features = faceFeatures(pixels, landmarks);
  const face = bareFace(pixels, landmarks);
  const lab = { a: 0, b: 0, l: 0 };
  const as: number[] = [];
  const bs: number[] = [];
  const lightnesses: number[] = [];
  // Around the face only: there are horns and hats above it, and maybe clothes below.
  const { distance, eyeY, left, right } = eyeLine(pixels, landmarks);
  const box = clampBox(pixels, {
    bottom: landmarks.chin.y * height,
    left: left - distance * 0.45,
    right: right + distance * 0.45,
    top: eyeY - distance * 1.5,
  });
  for (let y = box.top; y < box.bottom; y += 2) {
    for (let x = box.left; x < box.right; x += 2) {
      const index = y * width + x;
      if (background[index]) continue;
      toOklab(data[index * 4] ?? 0, data[index * 4 + 1] ?? 0, data[index * 4 + 2] ?? 0, lab);
      if (lab.l < minLightness) continue;
      const tint = tintOf(lab);
      if (isHair(tint, lab.l, 0) < 0.5 || insideFace(face, x, y) > 0 || featureCover(features, x, y) > 0) continue;
      as.push(tint.a);
      bs.push(tint.b);
      lightnesses.push(lab.l);
    }
  }
  return as.length < minSamples ? fringe : { a: median(as), b: median(bs), lightness: median(lightnesses) };
}

/** The most common tint of the hair above the brows. */
function findFringeTint(pixels: HairPixels, landmarks: ManualLandmarks, skin: Skin): Sample | null {
  const { distance, eyeY, left, right } = eyeLine(pixels, landmarks);
  const box = { bottom: eyeY - distance * 0.7, left, right, top: eyeY - distance * 1.5 };
  const isSkin = (tint: Tint) => segmentDistance(tint, skin.pale, skin.blush) < 2.5;
  const common = commonTint(pixels, box, () => true);
  if (!common || !isSkin(common)) return common;
  // Either a bare forehead under other hair, or hair the colour of skin, maybe with an ornament on it.
  const other = commonTint(pixels, box, (tint) => !isSkin(tint));
  return other && other.share > minHairShare && tintDistance(other, common) > 6 ? other : common;
}

/** The tint of the face between the eyes and the mouth, and the reddest tint there. */
function measureSkin(pixels: HairPixels, landmarks: ManualLandmarks): Skin | null {
  const { distance, eyeY, left, right } = eyeLine(pixels, landmarks);
  const mouthY = landmarks.mouthCenter.y * pixels.height;
  const box = { bottom: mouthY - distance * 0.05, left, right, top: eyeY + distance * 0.28 };
  const pale = commonTint(pixels, box, (tint, lightness) => lightness > minSkinLightness && tint.a > -2);
  if (!pale) return null;
  const redder: Tint[] = [];
  forEachTint(pixels, box, (tint, lightness) => {
    if (lightness > minSkinLightness && tint.a > pale.a && tintDistance(tint, pale) < 24) redder.push(tint);
  });
  redder.sort((left, right) => left.a - right.a);
  // The very reddest pixels are the nose, the mouth or a stray lock.
  const blush = redder.slice(Math.floor(redder.length * 0.88), Math.ceil(redder.length * 0.97));
  if (blush.length === 0) return { blush: pale, pale };
  const sum = blush.reduce((total, tint) => ({ a: total.a + tint.a, b: total.b + tint.b }), { a: 0, b: 0 });
  return { blush: { a: sum.a / blush.length, b: sum.b / blush.length }, pale };
}

function eyeLine(pixels: HairPixels, landmarks: ManualLandmarks) {
  const leftX = landmarks.leftEye.x * pixels.width;
  const rightX = landmarks.rightEye.x * pixels.width;
  return {
    distance: Math.abs(rightX - leftX),
    eyeY: ((landmarks.leftEye.y + landmarks.rightEye.y) / 2) * pixels.height,
    left: Math.min(leftX, rightX),
    right: Math.max(leftX, rightX),
  };
}

type Sample = Tint & { lightness: number };

type Box = { bottom: number; left: number; right: number; top: number };

function clampBox({ height, width }: HairPixels, box: Box): Box {
  return {
    bottom: Math.min(height, Math.round(box.bottom)),
    left: Math.max(0, Math.round(box.left)),
    right: Math.min(width, Math.round(box.right)),
    top: Math.max(0, Math.round(box.top)),
  };
}

function forEachTint(pixels: HairPixels, box: Box, visit: (tint: Tint, lightness: number) => void) {
  const { data, width } = pixels;
  const lab = { a: 0, b: 0, l: 0 };
  const { bottom, left, right, top } = clampBox(pixels, box);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = (y * width + x) * 4;
      toOklab(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, lab);
      if (lab.l >= minLightness) visit(tintOf(lab), lab.l);
    }
  }
}

/** The mean tint around the fullest spot of the tint histogram. */
function commonTint(
  pixels: HairPixels,
  box: Box,
  accepts: (tint: Tint, lightness: number) => boolean,
): (Sample & { share: number }) | null {
  const counts = new Float32Array(tintCells * tintCells);
  const cell = (value: number) => Math.min(tintCells - 2, Math.max(1, Math.round(value / tintCell) + tintCells / 2));
  let total = 0;
  let seen = 0;
  forEachTint(pixels, box, (tint, lightness) => {
    seen++;
    if (!accepts(tint, lightness)) return;
    total++;
    const at = cell(tint.b) * tintCells + cell(tint.a);
    counts[at] = (counts[at] ?? 0) + 1;
  });
  if (total < minSamples) return null;
  let best = 0;
  let bestCount = -1;
  for (let row = 1; row < tintCells - 1; row++) {
    for (let column = 1; column < tintCells - 1; column++) {
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) count += counts[(row + dy) * tintCells + column + dx] ?? 0;
      }
      if (count > bestCount) {
        bestCount = count;
        best = row * tintCells + column;
      }
    }
  }
  const peak = {
    a: ((best % tintCells) - tintCells / 2) * tintCell,
    b: (Math.floor(best / tintCells) - tintCells / 2) * tintCell,
  };
  let sumA = 0;
  let sumB = 0;
  let sumLightness = 0;
  let near = 0;
  forEachTint(pixels, box, (tint, lightness) => {
    if (!accepts(tint, lightness) || tintDistance(tint, peak) > 5) return;
    sumA += tint.a;
    sumB += tint.b;
    sumLightness += lightness;
    near++;
  });
  return near > 0 ? { a: sumA / near, b: sumB / near, lightness: sumLightness / near, share: total / seen } : null;
}

/** Returns a test for how surely a tint is hair, 0 to 1. `doubt` asks for a clearer difference from the skin. */
function hairTest(hair: Sample, skin: Skin) {
  const chroma = Math.hypot(hair.a, hair.b);
  const coloured = hairColourfulness(hair);
  const furthest = { a: hair.a * hairSaturationReach, b: hair.b * hairSaturationReach };
  // Colourless pixels count as hair only when the hair itself has little colour.
  const nearest = { a: hair.a * 0.35 * coloured, b: hair.b * 0.35 * coloured };
  const core = hairCoreDistance + chroma * hairCoreSpread;
  const edge = hairEdgeDistance + chroma * hairEdgeSpread;
  // Light hair has no nearly black parts; a dark horn or ribbon can still share its faint tint.
  const darkest = hair.lightness - hairShadowDepth;
  return (tint: Tint, lightness: number, doubt: number) => {
    const hairDistance = segmentDistance(tint, nearest, furthest);
    if (hairDistance >= edge || lightness <= darkest) return 0;
    const lead = segmentDistance(tint, skin.pale, skin.blush) - hairDistance;
    return (
      (1 - smoothstep(core, edge, hairDistance)) *
      smoothstep(doubt - 1, doubt + 2, lead) *
      smoothstep(darkest, darkest + 10, lightness)
    );
  };
}

function hairColourfulness(hair: Tint) {
  return smoothstep(neutralHairChroma, colouredHairChroma, Math.hypot(hair.a, hair.b));
}

/** Recolours the hair in place. */
export function applyHairColour(pixels: HairPixels, landmarks: ManualLandmarks, plan: HairColourPlan) {
  const { data, height, width } = pixels;
  const { from, skin, to } = plan;
  const shift = { a: to.a - from.a, b: to.b - from.b };
  const chromaSquared = from.a * from.a + from.b * from.b;
  const coloured = hairColourfulness(from);
  const isHair = hairTest(from, skin);
  const background = findBackground(pixels);
  const features = faceFeatures(pixels, landmarks);
  const face = bareFace(pixels, landmarks);
  const lab = { a: 0, b: 0, l: 0 };
  const rgb = { b: 0, g: 0, r: 0 };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (background[index]) continue;
      const at = index * 4;
      toOklab(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, lab);
      const tint = tintOf(lab);
      // Between the eyes and the chin the skin gets the benefit of the doubt; hair there has to look like hair.
      let weight = isHair(tint, lab.l, 5 * insideFace(face, x, y));
      if (weight <= 0) continue;
      weight *= 1 - featureCover(features, x, y);
      if (weight <= 0) continue;
      // A highlight has less of the hair's colour, so it gets less of the change.
      const along = chromaSquared > 0 ? Math.max(0, (tint.a * from.a + tint.b * from.b) / chromaSquared) : 0;
      const amount = weight * (1 + (along - 1) * coloured);
      const scale = lab.l / tintScale;
      fromOklab(lab.l, (tint.a + shift.a * amount) * scale, (tint.b + shift.b * amount) * scale, rgb);
      // Keep the brightest channel, as paler paint does; at the same lightness, paler hair looks dull. Scaling the
      // light leaves the tint alone.
      const brightest = Math.max(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
      const light = (linearLight[brightest] ?? 0) / Math.max(rgb.r, rgb.g, rgb.b, 1e-6);
      data[at] = toByte(rgb.r * light);
      data[at + 1] = toByte(rgb.g * light);
      data[at + 2] = toByte(rgb.b * light);
    }
  }
}

type Ellipse = { radiusX: number; radiusY: number; x: number; y: number };

/** The eyes and the mouth: a pink iris or mouth can have the colour of pink hair. */
function faceFeatures(pixels: HairPixels, landmarks: ManualLandmarks): Ellipse[] {
  const { distance } = eyeLine(pixels, landmarks);
  const eye = (center: LandmarkPoint, side: "left" | "right"): Ellipse => {
    const region = landmarks.eyeRegions?.[side];
    return {
      radiusX: region ? region.radiusX * pixels.width : distance * 0.3,
      radiusY: region ? region.radiusY * pixels.height : distance * 0.2,
      x: center.x * pixels.width,
      y: center.y * pixels.height,
    };
  };
  const mouthWidth = Math.abs(landmarks.mouthRight.x - landmarks.mouthLeft.x) * pixels.width;
  return [
    eye(landmarks.leftEye, "left"),
    eye(landmarks.rightEye, "right"),
    {
      radiusX: Math.max(mouthWidth * 0.8, distance * 0.12),
      radiusY: Math.max(mouthWidth * 0.8, distance * 0.12),
      x: landmarks.mouthCenter.x * pixels.width,
      y: landmarks.mouthCenter.y * pixels.height,
    },
  ];
}

/** The part of the face that is nearly always bare: below the eyes, down to the chin. */
function bareFace(pixels: HairPixels, landmarks: ManualLandmarks): Ellipse {
  const { distance, eyeY, left, right } = eyeLine(pixels, landmarks);
  const top = eyeY + distance * 0.1;
  const bottom = Math.max(top + distance * 0.4, landmarks.chin.y * pixels.height);
  return { radiusX: distance * 0.75, radiusY: (bottom - top) / 2, x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** 1 inside, 0 outside, with a soft edge; rounder than a box and fuller than an ellipse, to reach the cheeks. */
function insideFace(face: Ellipse, x: number, y: number) {
  const across = Math.abs((x - face.x) / face.radiusX);
  const down = Math.abs((y - face.y) / face.radiusY);
  return 1 - smoothstep(0.85, 1.15, Math.cbrt(across ** 3 + down ** 3));
}

function featureCover(features: readonly Ellipse[], x: number, y: number) {
  let cover = 0;
  for (const feature of features) {
    const distance = Math.hypot((x - feature.x) / feature.radiusX, (y - feature.y) / feature.radiusY);
    cover = Math.max(cover, 1 - smoothstep(0.9, 1.1, distance));
  }
  return cover;
}

/** Marks the plain backdrop, reached from the picture's edges: it can have the colour of white hair. */
function findBackground({ data, height, width }: HairPixels): Uint8Array {
  const marked = new Uint8Array(width * height);
  const corner = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
  const plain = (index: number) =>
    Math.abs((data[index * 4] ?? 0) - (corner[0] ?? 0)) <= 5 &&
    Math.abs((data[index * 4 + 1] ?? 0) - (corner[1] ?? 0)) <= 5 &&
    Math.abs((data[index * 4 + 2] ?? 0) - (corner[2] ?? 0)) <= 5;
  const queue: number[] = [];
  const reach = (index: number) => {
    if (marked[index] || !plain(index)) return;
    marked[index] = 1;
    queue.push(index);
  };
  for (let x = 0; x < width; x++) {
    reach(x);
    reach((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    reach(y * width);
    reach(y * width + width - 1);
  }
  for (let index = queue.pop(); index !== undefined; index = queue.pop()) {
    const x = index % width;
    if (x > 0) reach(index - 1);
    if (x < width - 1) reach(index + 1);
    if (index >= width) reach(index - width);
    if (index < width * (height - 1)) reach(index + width);
  }
  return marked;
}

function tintOf(lab: { a: number; b: number; l: number }): Tint {
  const scale = lab.l > 0 ? tintScale / lab.l : 0;
  return { a: lab.a * scale, b: lab.b * scale };
}

function median(values: number[]) {
  values.sort((left, right) => left - right);
  return values[values.length >> 1] ?? 0;
}

function tintDistance(left: Tint, right: Tint) {
  return Math.hypot(left.a - right.a, left.b - right.b);
}

function segmentDistance(point: Tint, start: Tint, end: Tint) {
  const a = end.a - start.a;
  const b = end.b - start.b;
  const length = a * a + b * b;
  const along =
    length === 0 ? 0 : Math.min(1, Math.max(0, ((point.a - start.a) * a + (point.b - start.b) * b) / length));
  return Math.hypot(point.a - start.a - a * along, point.b - start.b - b * along);
}

function smoothstep(from: number, to: number, value: number) {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

const linearLight = Float64Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
});

/** All three on a scale of 100. */
function toOklab(red: number, green: number, blue: number, out: { a: number; b: number; l: number }) {
  const r = linearLight[red] ?? 0;
  const g = linearLight[green] ?? 0;
  const b = linearLight[blue] ?? 0;
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out.l = 100 * (0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short);
  out.a = 100 * (1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short);
  out.b = 100 * (0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short);
}

/** The result is linear light and can lie a little outside 0 to 1. */
function fromOklab(l: number, a: number, b: number, out: { b: number; g: number; r: number }) {
  const long = ((l + 0.3963377774 * a + 0.2158037573 * b) / 100) ** 3;
  const medium = ((l - 0.1055613458 * a - 0.0638541728 * b) / 100) ** 3;
  const short = ((l - 0.0894841775 * a - 1.291485548 * b) / 100) ** 3;
  out.r = 4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short;
  out.g = -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short;
  out.b = -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short;
}

function toByte(linear: number) {
  const share = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, share)) * 255);
}
