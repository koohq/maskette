import { type BrowLandmark, imageAspect, type LandmarkPoint, type ManualLandmarks } from "./landmarks";

export type FaceBox = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type DetectedPoint = {
  score: number;
  x: number;
  y: number;
};

/**
 * Landmarks the detector trusts less than this are guesses. A point outside the detector's crop still gets a position,
 * on the crop's edge. Measured on 38 detected faces: a chin, a jaw point or an eye that landed right read 0.49 or more,
 * a chin or an eye the crop had cut off 0.04-0.24.
 */
export const minTrustedScore = 0.4;

const heatmapSize = 64;
const animeLandmarkCount = 28;
/** The face outline from one cheek over the chin (2) to the other cheek. */
const outlineIndexes = [0, 1, 2, 3, 4] as const;
const leftEyeContourIndexes = [11, 12, 13, 14, 15, 16] as const;
const rightEyeContourIndexes = [17, 18, 19, 20, 21, 22] as const;
const mouthContourIndexes = [24, 25, 26, 27] as const;
const browGroupIndexes = [
  [5, 6, 7],
  [8, 9, 10],
] as const;
const controlLandmarkSourceIndexes = new Set([1, 2, 3, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 25, 26, 27]);

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function meanScore(points: readonly DetectedPoint[], indexes: readonly number[]) {
  const scored = indexes.map((index) => points[index]).filter(isDefined);
  if (scored.length === 0) return 0;
  return scored.reduce((sum, point) => sum + point.score, 0) / scored.length;
}

/**
 * Mean heat-map score of each eye's contour points: how much the detector trusts that eye. A partly hidden or
 * foreshortened eye scores lower, which makes it the wrong source when one eye is mirrored onto the other.
 */
export function eyeLandmarkConfidences(points: readonly DetectedPoint[]): { left: number; right: number } {
  return { left: meanScore(points, leftEyeContourIndexes), right: meanScore(points, rightEyeContourIndexes) };
}

/**
 * How much the detector trusts the landmarks the face centreline is read from. The jaw is read as the middle of its two
 * points, so it is only as good as the worse one.
 */
export function faceAxisConfidences(points: readonly DetectedPoint[]): { chin: number; jaw: number; mouth: number } {
  return {
    chin: points[2]?.score ?? 0,
    jaw: Math.min(points[1]?.score ?? 0, points[3]?.score ?? 0),
    mouth: meanScore(points, mouthContourIndexes),
  };
}

/**
 * How open each eye is drawn: the height of its contour points over their width. A closed eye (a wink) is a flat line.
 * Read from the raw contour, because the eye regions above have a minimum size and stay round for a closed eye.
 */
export function eyeOpenness(points: readonly DetectedPoint[]): { left: number; right: number } {
  const openness = (indexes: readonly number[]) => {
    const eyePoints = indexes.map((index) => points[index]).filter(isDefined);
    if (eyePoints.length < 2) return 0;
    const xs = eyePoints.map((point) => point.x);
    const ys = eyePoints.map((point) => point.y);
    const width = Math.max(...xs) - Math.min(...xs);
    return width > 0 ? (Math.max(...ys) - Math.min(...ys)) / width : 0;
  };

  return { left: openness(leftEyeContourIndexes), right: openness(rightEyeContourIndexes) };
}

function median(values: readonly number[]) {
  if (values.length === 0) return 0;

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  // Both indexes are inside the non-empty array; the fallbacks only satisfy the index checks.
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + upper) / 2 : upper;
}

function pickStableEyeCenterPoints(points: readonly DetectedPoint[]) {
  if (points.length <= 5) return points;

  const ys = points.map((point) => point.y);
  const medianY = median(ys);
  const deviations = ys.map((y) => Math.abs(y - medianY));
  const medianDeviation = median(deviations);
  const maxAllowedDeviation = Math.max(12, medianDeviation * 3.5);
  const filtered = points.filter((point) => Math.abs(point.y - medianY) <= maxAllowedDeviation);

  return filtered.length >= 4 ? filtered : points;
}

function deriveEyeCenter(points: readonly DetectedPoint[]) {
  if (points.length === 0) return { x: 0, y: 0 };

  const stablePoints = pickStableEyeCenterPoints(points);
  const xs = stablePoints.map((point) => point.x);
  const ys = stablePoints.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
  };
}

/** The middle of the line through both eyes, or null when an eye has no points. */
function middleOfEyes(points: readonly DetectedPoint[]) {
  const [left, right] = [leftEyeContourIndexes, rightEyeContourIndexes].map((indexes) =>
    indexes.map((index) => points[index]).filter(isDefined),
  );
  if (!left?.length || !right?.length) return null;
  const leftEye = deriveEyeCenter(left);
  const rightEye = deriveEyeCenter(right);
  return { leftEye, rightEye, x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
}

/** The chin sits below the eyes. Hair over the forehead can pass for a chin, and then it is read above them. */
function isChinBelowEyes(points: readonly DetectedPoint[]) {
  const eyes = middleOfEyes(points);
  const chin = points[2];
  return Boolean(eyes && chin && chin.y > eyes.y);
}

/**
 * Whether the points read as a face the right way up: the left eye on the left, the mouth and the chin below the eyes.
 *
 * The landmark model also knows faces that are upside down. In a crop that sits too high it can take the rounded top of
 * the hair for the chin and the ornaments on the forehead for the mouth, while the eyes still land on the eyes.
 */
export function isFaceUpright(points: readonly DetectedPoint[]): boolean {
  const eyes = middleOfEyes(points);
  const mouth = mouthContourIndexes.map((index) => points[index]).filter(isDefined);
  if (!eyes || mouth.length === 0) return false;
  const mouthY = mouth.reduce((sum, point) => sum + point.y, 0) / mouth.length;
  return eyes.leftEye.x < eyes.rightEye.x && mouthY > eyes.y && isChinBelowEyes(points);
}

/**
 * How far three lines of the face lean, in degrees: the line through both eyes, the line through both mouth corners,
 * and the line from the middle of the eyes to the mouth (against the vertical). Positive is clockwise as the viewer
 * sees it, so on a tilted head all three lean the same way. Null when the eyes or the mouth were not found.
 */
export function faceLean(points: readonly DetectedPoint[]): { eyes: number; mouth: number; axis: number } | null {
  const { left: leftScore, right: rightScore } = eyeLandmarkConfidences(points);
  if (Math.min(leftScore, rightScore, meanScore(points, mouthContourIndexes)) < minTrustedScore) return null;

  const pick = (indexes: readonly number[]) => indexes.map((index) => points[index]).filter(isDefined);
  const byX = (left: LandmarkPoint, right: LandmarkPoint) => left.x - right.x;
  const [leftEye, rightEye] = [pick(leftEyeContourIndexes), pick(rightEyeContourIndexes)]
    .map(deriveEyeCenter)
    .sort(byX);
  const mouth = pick(mouthContourIndexes).sort(byX);
  const leftCorner = mouth[0];
  const rightCorner = mouth[mouth.length - 1];
  if (!(leftEye && rightEye && leftCorner && rightCorner)) return null;

  const degrees = (rise: number, run: number) => (Math.atan2(rise, run) * 180) / Math.PI;
  return {
    eyes: degrees(rightEye.y - leftEye.y, rightEye.x - leftEye.x),
    mouth: degrees(rightCorner.y - leftCorner.y, rightCorner.x - leftCorner.x),
    axis: degrees(
      (leftEye.x + rightEye.x) / 2 - (leftCorner.x + rightCorner.x) / 2,
      (leftCorner.y + rightCorner.y) / 2 - (leftEye.y + rightEye.y) / 2,
    ),
  };
}

function deriveMouthPoints(
  points: readonly DetectedPoint[],
  leftEye: LandmarkPoint,
  rightEye: LandmarkPoint,
  chin: LandmarkPoint,
) {
  const mouthPoints = mouthContourIndexes.map((index) => points[index]).filter(isDefined);
  const eyeCenter = {
    x: (leftEye.x + rightEye.x) / 2,
    y: (leftEye.y + rightEye.y) / 2,
  };

  const sortedByX = [...mouthPoints].sort((left, right) => left.x - right.x);
  const left = sortedByX[0];
  const right = sortedByX[sortedByX.length - 1];
  if (mouthPoints.length >= 2 && left && right) {
    const center = {
      x: mouthPoints.reduce((sum, point) => sum + point.x, 0) / mouthPoints.length,
      y: mouthPoints.reduce((sum, point) => sum + point.y, 0) / mouthPoints.length,
    };

    return { center, left, right };
  }

  const faceHeight = Math.max(1, Math.abs(chin.y - eyeCenter.y));
  const eyeDistance = Math.max(1, Math.abs(rightEye.x - leftEye.x));
  const center = {
    x: (eyeCenter.x + chin.x) / 2,
    y: eyeCenter.y + faceHeight * 0.52,
  };
  const halfWidth = eyeDistance * 0.18;

  return {
    center,
    left: { score: 0, x: center.x - halfWidth, y: center.y },
    right: { score: 0, x: center.x + halfWidth, y: center.y },
  };
}

function deriveEyePatchRegion(
  points: readonly DetectedPoint[],
  indexes: readonly number[],
  imageWidth: number,
  imageHeight: number,
  eyeDistance: number,
) {
  const eyePoints = indexes.map((index) => points[index]).filter(isDefined);
  const stablePoints = pickStableEyeCenterPoints(eyePoints);
  const center = deriveEyeCenter(eyePoints);
  const ys = eyePoints.map((point) => point.y);
  const stableXs = stablePoints.map((point) => point.x);
  const stableYs = stablePoints.map((point) => point.y);
  const pointRadiusX = (Math.max(...stableXs) - Math.min(...stableXs)) * 0.68;
  const pointRadiusY = Math.max(
    center.y - Math.min(...ys),
    Math.max(...ys) - center.y,
    (Math.max(...stableYs) - Math.min(...stableYs)) * 0.72,
  );
  const radiusY = clamp(Math.max(pointRadiusY, eyeDistance * 0.13) / Math.max(1, imageHeight), 0.028, 0.13);

  return {
    radiusX: Number(clamp(Math.max(pointRadiusX, eyeDistance * 0.22) / Math.max(1, imageWidth), 0.05, 0.17).toFixed(4)),
    radiusBottomY: Number(radiusY.toFixed(4)),
    radiusTopY: Number(radiusY.toFixed(4)),
    radiusY: Number(radiusY.toFixed(4)),
  };
}

function normalizePoint(point: { x: number; y: number }, imageWidth: number, imageHeight: number) {
  const safeWidth = Math.max(1, imageWidth);
  const safeHeight = Math.max(1, imageHeight);

  return {
    x: Number(clamp(point.x / safeWidth, 0, 1).toFixed(4)),
    y: Number(clamp(point.y / safeHeight, 0, 1).toFixed(4)),
  };
}

export function expandFaceBox(box: FaceBox, imageWidth: number, imageHeight: number, padding = 1.18): FaceBox {
  const safePadding = Math.max(1, padding);
  const size = Math.max(box.width, box.height) * safePadding;
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;

  return {
    height: size,
    width: size,
    x: clamp(centerX - size / 2, -size * 0.25, imageWidth - size * 0.75),
    y: clamp(centerY - size / 2, -size * 0.25, imageHeight - size * 0.75),
  };
}

/**
 * Where a face sits around its eyes, in eye distances. Measured on the crops of generated faces that fitted well: they
 * were 2.1-2.5 eye distances wide once padded by `expandFaceBox`, and centred 0.1-0.25 below the eyes.
 */
const refitBoxSize = 2;
const refitCentreBelowEyes = 0.18;
const mouthBelowEyes = 0.62;

/**
 * A better face box for landmarks the crop cut off, or null when nothing was cut off or too little was found to tell.
 *
 * The face detector is made for photos and can box a drawn face too small or to one side. The chin or an eye then lies
 * outside the crop, but the eyes and the mouth that were found still say where the whole face is. A crop that sits low
 * loses the brows the same way. A chin read above the eyes counts as cut off however sure the model is of it: it was read
 * on the hair or on an ornament.
 */
export function refitFaceBox(points: readonly DetectedPoint[]): FaceBox | null {
  if (points.length < animeLandmarkCount) return null;
  const eyes = [leftEyeContourIndexes, rightEyeContourIndexes].map((indexes) => ({
    center: deriveEyeCenter(indexes.map((index) => points[index]).filter(isDefined)),
    trusted: meanScore(points, indexes) >= minTrustedScore,
  }));
  const wholeFaceFound =
    isChinBelowEyes(points) &&
    [...outlineIndexes, ...browGroupIndexes.flat()].every((index) => (points[index]?.score ?? 0) >= minTrustedScore);
  const trustedEyes = eyes.filter((eye) => eye.trusted).map((eye) => eye.center);
  const [first, second] = trustedEyes;
  if (!first || (second && wholeFaceFound)) return null;

  let center = { x: 0, y: 0 };
  let eyeDistance = 0;
  if (second) {
    center = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    eyeDistance = Math.abs(second.x - first.x);
  } else {
    if (meanScore(points, mouthContourIndexes) < minTrustedScore) return null;
    const mouth = mouthContourIndexes.map((index) => points[index]).filter(isDefined);
    const mouthY = mouth.reduce((sum, point) => sum + point.y, 0) / mouth.length;
    center = { x: mouth.reduce((sum, point) => sum + point.x, 0) / mouth.length, y: first.y };
    eyeDistance = (mouthY - first.y) / mouthBelowEyes;
  }
  if (!(eyeDistance > 1)) return null;

  const size = eyeDistance * refitBoxSize;
  return {
    height: size,
    width: size,
    x: center.x - size / 2,
    y: center.y + eyeDistance * refitCentreBelowEyes - size / 2,
  };
}

export function decodeHrnetHeatmaps(data: Float32Array, box: FaceBox): DetectedPoint[] {
  const points: DetectedPoint[] = [];
  const planeSize = heatmapSize * heatmapSize;
  // A read past the end stays NaN, as `undefined` arithmetic was before the index checks.
  const at = (index: number) => data[index] ?? Number.NaN;

  for (let joint = 0; joint < animeLandmarkCount; joint += 1) {
    let max = Number.NEGATIVE_INFINITY;
    let index = 0;
    const base = joint * planeSize;

    for (let offset = 0; offset < planeSize; offset += 1) {
      const value = at(base + offset);
      if (value > max) {
        max = value;
        index = offset;
      }
    }

    const peakX = index % heatmapSize;
    const peakY = Math.floor(index / heatmapSize);
    let x = peakX;
    let y = peakY;

    if (peakX > 0 && peakX < heatmapSize - 1) {
      x += Math.sign(at(base + peakY * heatmapSize + peakX + 1) - at(base + peakY * heatmapSize + peakX - 1)) * 0.25;
    }
    if (peakY > 0 && peakY < heatmapSize - 1) {
      y +=
        Math.sign(at(base + (peakY + 1) * heatmapSize + peakX) - at(base + (peakY - 1) * heatmapSize + peakX)) * 0.25;
    }

    points.push({
      score: max,
      x: box.x + ((x + 0.5) / heatmapSize) * box.width,
      y: box.y + ((y + 0.5) / heatmapSize) * box.height,
    });
  }

  return points;
}

export function mapAnimePointsToManualLandmarks(
  points: readonly DetectedPoint[],
  imageWidth: number,
  imageHeight: number,
  _faceBox?: FaceBox,
): ManualLandmarks | null {
  if (points.length < animeLandmarkCount) return null;

  const leftEyePoints = leftEyeContourIndexes.map((index) => points[index]).filter(isDefined);
  const rightEyePoints = rightEyeContourIndexes.map((index) => points[index]).filter(isDefined);
  const leftEye = deriveEyeCenter(leftEyePoints);
  const rightEye = deriveEyeCenter(rightEyePoints);
  const eyeDistance = Math.max(1, Math.abs(rightEye.x - leftEye.x));
  const eyeRegions = {
    left: deriveEyePatchRegion(points, leftEyeContourIndexes, imageWidth, imageHeight, eyeDistance),
    right: deriveEyePatchRegion(points, rightEyeContourIndexes, imageWidth, imageHeight, eyeDistance),
  };

  const chin = points[2];
  const jawLeft = points[1];
  const jawRight = points[3];

  if (!chin || !jawLeft || !jawRight) return null;
  const mouth = deriveMouthPoints(points, leftEye, rightEye, chin);
  const brows = deriveBrows(points, leftEye, rightEye, imageWidth, imageHeight);

  return {
    leftEye: normalizePoint(leftEye, imageWidth, imageHeight),
    rightEye: normalizePoint(rightEye, imageWidth, imageHeight),
    chin: normalizePoint(chin, imageWidth, imageHeight),
    jawLeft: normalizePoint(jawLeft, imageWidth, imageHeight),
    jawRight: normalizePoint(jawRight, imageWidth, imageHeight),
    mouthCenter: normalizePoint(mouth.center, imageWidth, imageHeight),
    mouthLeft: normalizePoint(mouth.left, imageWidth, imageHeight),
    mouthRight: normalizePoint(mouth.right, imageWidth, imageHeight),
    eyeRegions,
    ...(brows ? { brows } : {}),
    imageAspect: imageAspect(imageWidth, imageHeight),
  };
}

/**
 * How much higher than the other a brow can sit before it counts as misread, in eye distances. The brows of 166 stored
 * faces differed by 0.11 at most, apart from one read on a hair pin (0.21 and 0.30 in its two copies).
 */
const maxBrowHeightDifference = 0.14;

/**
 * The brow that was read on something above it, or null. The hair over the brows holds pins, ribbons and partings, so a
 * misread brow is the higher one: that held for all 15 brows misread after a pin was drawn over them.
 *
 * The difference has to show against the line through the eyes and against the horizontal. The first alone is wrong when
 * the eyes are the uneven pair, the second alone on a tilted head.
 */
function findMisreadBrow(
  brows: { left: readonly DetectedPoint[]; right: readonly DetectedPoint[] },
  leftEye: LandmarkPoint,
  rightEye: LandmarkPoint,
): "left" | "right" | null {
  const eyeLine = { x: rightEye.x - leftEye.x, y: rightEye.y - leftEye.y };
  const eyeDistance = Math.hypot(eyeLine.x, eyeLine.y);
  if (!(eyeDistance > 1)) return null;

  const center = (points: readonly DetectedPoint[]) => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  });
  const left = center(brows.left);
  const right = center(brows.right);
  // Positive when the left brow is the higher one.
  const level = (right.y - left.y) / eyeDistance;
  const alongEyes = ((right.y - left.y) * eyeLine.x - (right.x - left.x) * eyeLine.y) / eyeDistance ** 2;
  if (Math.min(level, alongEyes) > maxBrowHeightDifference) return "left";
  if (Math.max(level, alongEyes) < -maxBrowHeightDifference) return "right";
  return null;
}

/** The points mirrored across the line that swaps the two eyes. */
function mirrorAcrossFace(points: readonly DetectedPoint[], leftEye: LandmarkPoint, rightEye: LandmarkPoint) {
  const across = { x: rightEye.x - leftEye.x, y: rightEye.y - leftEye.y };
  const middle = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
  const lengthSquared = across.x ** 2 + across.y ** 2;
  return points.map((point) => {
    const offset = ((point.x - middle.x) * across.x + (point.y - middle.y) * across.y) / lengthSquared;
    return { ...point, x: point.x - 2 * offset * across.x, y: point.y - 2 * offset * across.y };
  });
}

/**
 * Brows from the two three-point brow groups, assigned to the nearer eye and ordered from the face center. A brow that
 * was read on a hair ornament takes the mirrored place of the other one.
 */
function deriveBrows(
  points: readonly DetectedPoint[],
  leftEye: LandmarkPoint,
  rightEye: LandmarkPoint,
  imageWidth: number,
  imageHeight: number,
): ManualLandmarks["brows"] {
  const groups = browGroupIndexes.map((indexes) => indexes.map((index) => points[index]).filter(isDefined));
  const [first, second] = groups;
  if (!first || !second || groups.some((group) => group.length !== 3)) return undefined;

  const meanX = (group: readonly DetectedPoint[]) => group.reduce((sum, point) => sum + point.x, 0) / group.length;
  const firstIsLeft =
    Math.abs(meanX(first) - leftEye.x) + Math.abs(meanX(second) - rightEye.x) <=
    Math.abs(meanX(first) - rightEye.x) + Math.abs(meanX(second) - leftEye.x);
  const faceCenterX = (leftEye.x + rightEye.x) / 2;
  const toBrow = (group: readonly DetectedPoint[]): BrowLandmark | undefined => {
    const byCenterDistance = [...group].sort((a, b) => Math.abs(a.x - faceCenterX) - Math.abs(b.x - faceCenterX));
    const [inner, middle, outer] = byCenterDistance;
    if (!inner || !middle || !outer) return undefined;
    return {
      inner: normalizePoint(inner, imageWidth, imageHeight),
      outer: normalizePoint(outer, imageWidth, imageHeight),
      peak: normalizePoint(middle, imageWidth, imageHeight),
    };
  };
  // A brow point at or below the eye line is a misdetection; the eye-based estimate is safer then.
  const eyeY = Math.min(leftEye.y, rightEye.y);
  if (groups.some((group) => group.some((point) => point.y >= eyeY))) return undefined;

  const sides = firstIsLeft ? { left: first, right: second } : { left: second, right: first };
  const misread = findMisreadBrow(sides, leftEye, rightEye);
  const left = toBrow(misread === "left" ? mirrorAcrossFace(sides.right, leftEye, rightEye) : sides.left);
  const right = toBrow(misread === "right" ? mirrorAcrossFace(sides.left, leftEye, rightEye) : sides.right);
  return left && right ? { left, right } : undefined;
}

export function normalizeAnimeDetailPoints(
  points: readonly DetectedPoint[],
  imageWidth: number,
  imageHeight: number,
): LandmarkPoint[] {
  if (points.length < animeLandmarkCount) return [];

  return points
    .map((point, index) => ({ index, point }))
    .filter(({ index }) => !controlLandmarkSourceIndexes.has(index))
    .map(({ point }) => normalizePoint(point, imageWidth, imageHeight));
}
