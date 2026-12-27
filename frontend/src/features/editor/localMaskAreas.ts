import {
  createDefaultLandmarks,
  type LandmarkPoint,
  type ManualLandmarks,
  resolveBrowLandmarks,
} from "./deformation/landmarks";

/** The parts of the face the area buttons can paint. */
export type MaskAreaPart = "eyes" | "brows" | "mouth";

/** A rectangle in whole image pixels. */
export type MaskArea = { height: number; left: number; top: number; width: number };

export type ImageSize = { height: number; width: number };

export type MaskAreaProblem = "incomplete" | "empty" | "outside";

type Box = { bottom: number; left: number; right: number; top: number };

/**
 * How far past the drawn part an area reaches, in image pixels. "Blend into surroundings" keeps about half of the old
 * picture at the painted edge and still shows some of it further in: old lashes 8 px inside the edge stayed as a gray
 * band, at 25 px they were gone.
 */
export const defaultAreaMargin = 25;
export const maxAreaMargin = 80;

/**
 * The part of the margin the eyes keep even where a brow or the nose is closer than that. Low brows would otherwise
 * leave the old lashes at the very edge of the area.
 */
const keptEyeMargin = 16;

/**
 * The upper lash line lies at the top of a detected eye region, but the lower lid well inside its bottom. Both and the
 * reach to the side, for lashes drawn past the outer corner, were read off 38 generated faces.
 */
const lowerLidShare = 0.75;
const lashReachShare = 1.15;

/** Shares of the eye distance, for eyes that were placed by hand and have no detected region. */
const handPlacedEye = { radiusX: 0.3, radiusY: 0.22 } as const;

/** Landmarks run along the middle of a drawn line; this is half of its thickness, as a share of the eye distance. */
const halfLineShare = 0.025;

/** Where the nose is between the eyes and the mouth. */
const noseShare = 0.5;

const partPoints = {
  eyes: ["leftEye", "rightEye"],
  // Brows without their own landmarks are estimated from the eyes.
  brows: ["leftEye", "rightEye"],
  mouth: ["mouthLeft", "mouthCenter", "mouthRight"],
} as const satisfies Record<MaskAreaPart, ReadonlyArray<keyof ManualLandmarks>>;

/**
 * Whether the landmarks say where the part is. Without a detected face they start at fixed points of the picture; a
 * part counts once all of its own points have been moved from there.
 */
export function isPartLocated(
  landmarks: ManualLandmarks | undefined,
  part: MaskAreaPart,
): landmarks is ManualLandmarks {
  if (!landmarks) return false;
  const placeholders = createDefaultLandmarks(1, 1);
  return partPoints[part].every(
    (key) => landmarks[key].x !== placeholders[key].x || landmarks[key].y !== placeholders[key].y,
  );
}

/** The area to paint for a part of the face, or null when the landmarks do not say where it is. */
export function measurePartArea(
  landmarks: ManualLandmarks | undefined,
  part: MaskAreaPart,
  margin: number,
  image: ImageSize,
): MaskArea | null {
  if (!isPartLocated(landmarks, part)) return null;

  if (part === "mouth") return toArea(grow(mouthBox(landmarks, image), margin), image);

  const eyes = eyesBox(landmarks, image);
  const brows = browsBox(landmarks, image);
  if (part === "brows") {
    const box = grow(brows, margin);
    return toArea({ ...box, bottom: Math.max(brows.bottom, Math.min(box.bottom, eyes.top)) }, image);
  }

  const box = grow(eyes, margin);
  const kept = grow(eyes, Math.min(margin, keptEyeMargin));
  return toArea(
    {
      ...box,
      top: Math.min(kept.top, Math.max(box.top, brows.bottom)),
      bottom: Math.max(kept.bottom, Math.min(box.bottom, noseLine(landmarks, image))),
    },
    image,
  );
}

export type MaskAreaFields = Record<keyof MaskArea, string>;

export type ParsedMaskArea =
  | { area: MaskArea; problem: null; wrongFields: readonly [] }
  | { area: null; problem: MaskAreaProblem; wrongFields: ReadonlyArray<keyof MaskArea> };

/** A whole number as typed, or NaN. Full-width digits, which a Japanese or Chinese IME types, count too. */
function readPixels(text: string) {
  const plain = text.normalize("NFKC").trim();
  return /^-?\d+$/.test(plain) ? Number(plain) : Number.NaN;
}

/** What a field holds after a step up or down; an empty one counts from 0. Null when it holds no number to step. */
export function stepPixels(text: string, by: number): string | null {
  const pixels = text.trim() === "" ? 0 : readPixels(text);
  return Number.isNaN(pixels) ? null : String(pixels + by);
}

/** Reads the four number fields as typed. An area counts only when all of it lies inside the picture. */
export function parseMaskArea(fields: MaskAreaFields, image: ImageSize): ParsedMaskArea {
  const area: MaskArea = {
    left: readPixels(fields.left),
    top: readPixels(fields.top),
    width: readPixels(fields.width),
    height: readPixels(fields.height),
  };
  const wrong = (isWrong: (key: keyof MaskArea) => boolean) =>
    (["left", "top", "width", "height"] as const).filter(isWrong);

  const unreadable = wrong((key) => Number.isNaN(area[key]));
  if (unreadable.length > 0) return { area: null, problem: "incomplete", wrongFields: unreadable };

  const empty = wrong((key) => (key === "width" || key === "height") && area[key] < 1);
  if (empty.length > 0) return { area: null, problem: "empty", wrongFields: empty };

  const outside = wrong((key) => {
    if (key === "left") return area.left < 0 || area.left >= image.width;
    if (key === "top") return area.top < 0 || area.top >= image.height;
    if (key === "width") return area.left + area.width > image.width;
    return area.top + area.height > image.height;
  });
  if (outside.length > 0) return { area: null, problem: "outside", wrongFields: outside };

  return { area, problem: null, wrongFields: [] };
}

export function isSameArea(a: MaskArea | null, b: MaskArea | null) {
  return (
    a !== null && b !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
  );
}

function eyesBox(landmarks: ManualLandmarks, image: ImageSize): Box {
  const distance = eyeDistance(landmarks, image);
  return around(
    (["left", "right"] as const).map((side) => {
      const eye = toPixels(side === "left" ? landmarks.leftEye : landmarks.rightEye, image);
      const region = landmarks.eyeRegions?.[side];
      const radiusX = region ? region.radiusX * image.width : distance * handPlacedEye.radiusX;
      const radiusTop = region ? region.radiusTopY * image.height : distance * handPlacedEye.radiusY;
      const radiusBottom = region ? region.radiusBottomY * image.height : distance * handPlacedEye.radiusY;
      return {
        left: eye.x - radiusX * lashReachShare,
        right: eye.x + radiusX * lashReachShare,
        top: eye.y - radiusTop,
        bottom: eye.y + radiusBottom * lowerLidShare,
      };
    }),
  );
}

function browsBox(landmarks: ManualLandmarks, image: ImageSize): Box {
  const { left, right } = resolveBrowLandmarks(landmarks);
  const points = [left.inner, left.peak, left.outer, right.inner, right.peak, right.outer];
  return grow(
    around(points.map((point) => pointBox(toPixels(point, image)))),
    eyeDistance(landmarks, image) * halfLineShare,
  );
}

/**
 * The landmarks keep the corners and the mean of the mouth's four outline points, not its lower edge. The mean lies a
 * quarter of the way from the corners to where the lips open to, so an open mouth can be told from it.
 */
function mouthBox(landmarks: ManualLandmarks, image: ImageSize): Box {
  const corners = [landmarks.mouthLeft, landmarks.mouthRight].map((point) => toPixels(point, image));
  const cornerY = corners.reduce((sum, point) => sum + point.y, 0) / corners.length;
  const opening = (toPixels(landmarks.mouthCenter, image).y - cornerY) * 4;
  // A center that was moved by hand says less; the mouth still ends well above the chin.
  const lowest = cornerY + Math.max(0, landmarks.chin.y * image.height - cornerY) * 0.6;
  const lips = { x: corners[0]?.x ?? 0, y: Math.min(cornerY + opening, Math.max(cornerY, lowest)) };
  return grow(around([...corners, lips].map(pointBox)), eyeDistance(landmarks, image) * halfLineShare);
}

/** The height of the nose, or the bottom of the picture while the mouth has no place yet. */
function noseLine(landmarks: ManualLandmarks, image: ImageSize) {
  if (!isPartLocated(landmarks, "mouth")) return image.height;
  const eyeY = (landmarks.leftEye.y + landmarks.rightEye.y) / 2;
  return (eyeY + (landmarks.mouthCenter.y - eyeY) * noseShare) * image.height;
}

function eyeDistance(landmarks: ManualLandmarks, image: ImageSize) {
  return Math.abs(landmarks.rightEye.x - landmarks.leftEye.x) * image.width;
}

function toPixels(point: LandmarkPoint, image: ImageSize): LandmarkPoint {
  return { x: point.x * image.width, y: point.y * image.height };
}

function pointBox(point: LandmarkPoint): Box {
  return { bottom: point.y, left: point.x, right: point.x, top: point.y };
}

function around(boxes: readonly Box[]): Box {
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    top: Math.min(...boxes.map((box) => box.top)),
    right: Math.max(...boxes.map((box) => box.right)),
    bottom: Math.max(...boxes.map((box) => box.bottom)),
  };
}

function grow(box: Box, by: number): Box {
  return { left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by };
}

/** Whole pixels inside the picture, or null when nothing of the box is. */
function toArea(box: Box, image: ImageSize): MaskArea | null {
  const left = Math.max(0, Math.round(box.left));
  const top = Math.max(0, Math.round(box.top));
  const width = Math.min(image.width, Math.round(box.right)) - left;
  const height = Math.min(image.height, Math.round(box.bottom)) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}
