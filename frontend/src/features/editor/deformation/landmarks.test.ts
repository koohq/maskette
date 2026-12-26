import { describe, expect, it } from "vitest";
import {
  arePlaceholderLandmarks,
  createDefaultLandmarks,
  createPlaceholderLandmarks,
  normalizeLandmarks,
  resolveBrowLandmarks,
  setManualLandmarkPoint,
} from "./landmarks";
import { createEmptyRecipe, normalizeEditRecipe } from "./recipe";

describe("editor landmarks", () => {
  it("creates default face anchors from established editor proportions", () => {
    const width = 1000;
    const height = 800;
    const landmarks = createDefaultLandmarks(width, height);

    expect(landmarks.leftEye.x).toBeCloseTo(width * 0.42);
    expect(landmarks.leftEye.y).toBeCloseTo(height * 0.42);
    expect(landmarks.rightEye.x).toBeCloseTo(width * 0.58);
    expect(landmarks.rightEye.y).toBeCloseTo(height * 0.42);
    expect(landmarks.chin.x).toBeCloseTo(width * 0.5);
    expect(landmarks.chin.y).toBeCloseTo(height * 0.7);
    expect(landmarks.jawLeft.x).toBeCloseTo(width * 0.39);
    expect(landmarks.jawLeft.y).toBeCloseTo(height * 0.6);
    expect(landmarks.jawRight.x).toBeCloseTo(width * 0.61);
    expect(landmarks.jawRight.y).toBeCloseTo(height * 0.6);
  });

  it("preserves fractional default face anchors from established editor proportions", () => {
    const width = 101;
    const height = 103;
    const landmarks = createDefaultLandmarks(width, height);

    expect(landmarks.leftEye.x).toBeCloseTo(width * 0.42);
    expect(landmarks.leftEye.y).toBeCloseTo(height * 0.42);
    expect(landmarks.rightEye.x).toBeCloseTo(width * 0.58);
    expect(landmarks.rightEye.y).toBeCloseTo(height * 0.42);
    expect(landmarks.chin.x).toBeCloseTo(width * 0.5);
    expect(landmarks.chin.y).toBeCloseTo(height * 0.7);
    expect(landmarks.jawLeft.x).toBeCloseTo(width * 0.39);
    expect(landmarks.jawLeft.y).toBeCloseTo(height * 0.6);
    expect(landmarks.jawRight.x).toBeCloseTo(width * 0.61);
    expect(landmarks.jawRight.y).toBeCloseTo(height * 0.6);
  });

  it("normalizes manual landmarks into image-relative coordinates", () => {
    const normalized = normalizeLandmarks(createDefaultLandmarks(1000, 800), 1000, 800);

    expect(normalized.leftEye).toEqual({ x: 0.42, y: 0.42 });
    expect(normalized.rightEye).toEqual({ x: 0.58, y: 0.42 });
    expect(normalized.chin).toEqual({ x: 0.5, y: 0.7 });
    expect(normalized.jawLeft).toEqual({ x: 0.39, y: 0.6 });
    expect(normalized.jawRight).toEqual({ x: 0.61, y: 0.6 });
  });

  it("estimates the brows at the same height over the eyes on any image shape", () => {
    const heightInEyeDistances = (width: number, height: number) => {
      const landmarks = createPlaceholderLandmarks(width, height);
      const brow = resolveBrowLandmarks(landmarks).left.inner;
      return ((landmarks.leftEye.y - brow.y) * height) / ((landmarks.rightEye.x - landmarks.leftEye.x) * width);
    };

    expect(heightInEyeDistances(800, 1100)).toBeCloseTo(0.45);
    expect(heightInEyeDistances(1000, 1000)).toBeCloseTo(0.45);
    expect(heightInEyeDistances(1536, 1024)).toBeCloseTo(0.45);
  });

  it("keeps the estimated brows of an edit saved without the image shape", () => {
    const saved = createDefaultLandmarks(1, 1);
    const reopened = normalizeEditRecipe({ ...createEmptyRecipe(), landmarks: saved }).landmarks!;

    expect(reopened.imageAspect).toBeUndefined();
    expect(resolveBrowLandmarks(reopened).left.inner.y).toBeCloseTo(0.42 - 0.16 * 0.45);
  });

  it("keeps the image shape when an edit is saved and reopened", () => {
    const landmarks = createPlaceholderLandmarks(800, 1100);
    const reopened = normalizeEditRecipe(JSON.parse(JSON.stringify({ ...createEmptyRecipe(), landmarks }))).landmarks!;

    expect(reopened.imageAspect).toBe(1.375);
  });

  it("tells untouched placeholders from landmarks that were found or moved", () => {
    const placeholders = createPlaceholderLandmarks(800, 1100);

    expect(arePlaceholderLandmarks(placeholders)).toBe(true);
    // An edit saved while no face was found, before the image shape was recorded.
    expect(arePlaceholderLandmarks(createDefaultLandmarks(1, 1))).toBe(true);
    expect(arePlaceholderLandmarks(setManualLandmarkPoint(placeholders, "chin", { x: 0.5, y: 0.8 }))).toBe(false);
    expect(arePlaceholderLandmarks(setManualLandmarkPoint(placeholders, "leftBrowPeak", { x: 0.4, y: 0.3 }))).toBe(
      false,
    );
  });
});
