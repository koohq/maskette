import { describe, expect, it } from "vitest";
import { animeFaceLandmarks, animeFaceSize } from "./deformation/fixtures/animeFace";
import { createPlaceholderLandmarks, type ManualLandmarks, setManualLandmarkPoint } from "./deformation/landmarks";
import {
  defaultAreaMargin,
  isPartLocated,
  type MaskArea,
  measurePartArea,
  parseMaskArea,
  stepPixels,
} from "./localMaskAreas";

const image = animeFaceSize;
const point = (x: number, y: number) => ({ x: x / image.width, y: y / image.height });

function edges(area: MaskArea | null) {
  if (!area) throw new Error("nothing was measured");
  return { left: area.left, top: area.top, right: area.left + area.width, bottom: area.top + area.height };
}

function measure(part: "eyes" | "brows" | "mouth", margin = defaultAreaMargin, landmarks = animeFaceLandmarks) {
  return edges(measurePartArea(landmarks, part, margin, image));
}

/** The portrait with its brows moved down until they almost touch the lashes (at 636 px). */
function withLowBrows(y: number): ManualLandmarks {
  const brow = (inner: number, outer: number) => ({
    inner: point(inner, y),
    peak: point((inner + outer) / 2, y),
    outer: point(outer, y),
  });
  return { ...animeFaceLandmarks, brows: { left: brow(347, 234), right: brow(507, 624) } };
}

describe("measurePartArea", () => {
  it("covers both eyes with one area, between the brows and the nose", () => {
    const area = measure("eyes");
    // The lashes reach from the top of the eye regions (615 px) and past their sides (214 to 686 px).
    expect(area.left).toBeLessThan(214 - defaultAreaMargin);
    expect(area.right).toBeGreaterThan(686 + defaultAreaMargin);
    expect(area.top).toBeLessThanOrEqual(615 - 16);
    expect(area.top).toBeGreaterThan(560);
    expect(area.bottom).toBeGreaterThan(686 + 37);
    expect(area.bottom).toBeLessThan(810);
  });

  it("grows with the margin to the sides, but stops below the brows and above the nose", () => {
    const none = measure("eyes", 0);
    const wide = measure("eyes", 80);
    expect(none.left - wide.left).toBe(80);
    expect(wide.right - none.right).toBe(80);
    expect(wide.top).toBeGreaterThan(565);
    expect(wide.bottom).toBeLessThanOrEqual(Math.round((674 + 810) / 2));
  });

  it("keeps room above the lashes where a brow is closer than that", () => {
    const lashes = measure("eyes", 0).top;
    const low = withLowBrows(lashes - 4);
    expect(measure("eyes", 25, low).top).toBe(lashes - 16);
    expect(measure("eyes", 10, low).top).toBe(lashes - 10);
  });

  it("covers both brows and stops above the lashes", () => {
    const area = measure("brows");
    expect(area.left).toBeLessThanOrEqual(234 - defaultAreaMargin);
    expect(area.right).toBeGreaterThanOrEqual(624 + defaultAreaMargin);
    expect(area.top).toBeLessThanOrEqual(525 - defaultAreaMargin);
    expect(area.bottom).toBeGreaterThan(565);
    expect(measure("brows", 80).bottom).toBe(measure("eyes", 0).top);
  });

  it("covers the lips of an open mouth, which the landmarks give only as a mean", () => {
    // Corners at 810 px, lips open down to 850 px: the mean of the four outline points is 820 px.
    const open: ManualLandmarks = {
      ...animeFaceLandmarks,
      mouthLeft: point(425, 810),
      mouthRight: point(499, 810),
      mouthCenter: point(461, 820),
    };
    const area = measure("mouth", 0, open);
    expect(area.top).toBeLessThan(810);
    expect(area.bottom).toBeGreaterThanOrEqual(850);
    expect(area.bottom).toBeLessThan(903);
    expect(measure("mouth", 25, open).left).toBe(area.left - 25);
  });

  it("stays inside the image", () => {
    const area = measure("eyes", 80, {
      ...animeFaceLandmarks,
      leftEye: point(40, 686),
    });
    expect(area.left).toBe(0);
    expect(area.right).toBeLessThanOrEqual(image.width);
  });

  it("measures nothing from landmarks that were not placed", () => {
    const placeholders = createPlaceholderLandmarks(image.width, image.height);
    for (const part of ["eyes", "brows", "mouth"] as const) {
      expect(measurePartArea(undefined, part, 25, image)).toBeNull();
      expect(measurePartArea(placeholders, part, 25, image)).toBeNull();
    }
  });

  it("needs every point of a part moved off its starting place", () => {
    const placeholders = createPlaceholderLandmarks(image.width, image.height);
    const oneEye = setManualLandmarkPoint(placeholders, "leftEye", point(308, 686));
    expect(isPartLocated(oneEye, "eyes")).toBe(false);

    const bothEyes = setManualLandmarkPoint(oneEye, "rightEye", point(598, 662));
    expect(isPartLocated(bothEyes, "eyes")).toBe(true);
    expect(isPartLocated(bothEyes, "mouth")).toBe(false);
    // Eyes placed by hand have no detected region; the area still covers them.
    const area = measure("eyes", 25, bothEyes);
    expect(area.left).toBeLessThan(230);
    expect(area.right).toBeGreaterThan(676);
    expect(area.top).toBeLessThan(620);
    expect(area.bottom).toBeGreaterThan(715);
  });
});

describe("parseMaskArea", () => {
  const size = { height: 1100, width: 800 };
  const parse = (left: string, top: string, width: string, height: string) =>
    parseMaskArea({ left, top, width, height }, size);

  it("reads whole pixels up to the edges of the image", () => {
    expect(parse("0", "0", "800", "1100").area).toEqual({ left: 0, top: 0, width: 800, height: 1100 });
    expect(parse("225", "447", "360", "105").area).toEqual({ left: 225, top: 447, width: 360, height: 105 });
  });

  it("reads full-width digits, and nothing with letters in it", () => {
    expect(parse("２２５", " 447 ", "３60", "105").area).toEqual({ left: 225, top: 447, width: 360, height: 105 });
    expect(parse("225px", "447", "3e2", "105").wrongFields).toEqual(["left", "width"]);
  });

  it("names the fields that keep it from being an area", () => {
    expect(parse("225", "", "360", "1.5")).toEqual({
      area: null,
      problem: "incomplete",
      wrongFields: ["top", "height"],
    });
    expect(parse("225", "447", "0", "105")).toEqual({ area: null, problem: "empty", wrongFields: ["width"] });
    expect(parse("-1", "447", "360", "105")).toEqual({ area: null, problem: "outside", wrongFields: ["left"] });
    expect(parse("441", "996", "360", "105")).toEqual({
      area: null,
      problem: "outside",
      wrongFields: ["width", "height"],
    });
  });
});

describe("stepPixels", () => {
  it("steps a number, and an empty field from 0", () => {
    expect(stepPixels("225", 1)).toBe("226");
    expect(stepPixels("２２５", -1)).toBe("224");
    expect(stepPixels("", 1)).toBe("1");
  });

  it("leaves alone what is not a whole number", () => {
    expect(stepPixels("1.5", 1)).toBeNull();
    expect(stepPixels("abc", -1)).toBeNull();
  });
});
