import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import type { EyeSymmetryPlan } from "../editor/deformation/eyeSymmetry";
import { createDefaultLandmarks, type ManualLandmarks } from "../editor/deformation/landmarks";
import { correctEyeSymmetry, eyeSymmetryNote, supportsEyeSymmetryCorrection } from "./eyeSymmetryCorrection";

vi.mock("../editor/deformation/animeLandmarkDetector", () => ({
  detectAnimeLandmarks: vi.fn(),
}));

const imageWidth = 800;
const imageHeight = 1100;

class FakeImage {
  crossOrigin: string | null = null;
  height = imageHeight;
  naturalHeight = imageHeight;
  naturalWidth = imageWidth;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;
  width = imageWidth;

  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

const unevenEyes = { leftEye: { x: 0.42, y: 0.4 }, rightEye: { x: 0.58, y: 0.46 } };

function landmarks(overrides: Partial<ManualLandmarks> = {}): ManualLandmarks {
  return { ...createDefaultLandmarks(1, 1), ...overrides };
}

/** The colour each iris sample reads, in the order they are taken: left eye, then right. */
let irisSamples: Array<[number, number, number]> = [];

function samplePixels() {
  const rgb = irisSamples.shift() ?? [40, 90, 220];
  const data = new Uint8ClampedArray(32 * 32 * 4);
  for (let index = 0; index < 32 * 32; index += 1) data.set([...rgb, 255], index * 4);
  return { data };
}

function fakeContext() {
  return {
    arc: () => undefined,
    beginPath: () => undefined,
    clearRect: () => undefined,
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    drawImage: () => undefined,
    fill: () => undefined,
    fillStyle: "",
    getImageData: samplePixels,
    globalCompositeOperation: "source-over",
    restore: () => undefined,
    save: () => undefined,
    scale: () => undefined,
    translate: () => undefined,
  };
}

/**
 * `scores` lowers the confidence of single detector points (2 is the chin); the rest are fully trusted. `at` places
 * points, in image pixels.
 */
function detect(
  controls: ManualLandmarks | null,
  scores: Record<number, number> = {},
  at: (index: number) => { x: number; y: number } = () => ({ x: 0, y: 0 }),
) {
  const points = Array.from({ length: 28 }, (_, index) => ({ index, score: scores[index] ?? 1, ...at(index) }));
  vi.mocked(detectAnimeLandmarks).mockResolvedValue(
    (controls ? { controls, debug: { points }, details: [] } : null) as never,
  );
}

const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

beforeEach(() => {
  irisSamples = [];
  vi.stubGlobal("Image", FakeImage);
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => fakeContext(),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
    configurable: true,
    value: (callback: BlobCallback) => callback(new Blob(["corrected"], { type: "image/png" })),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: originalGetContext });
  Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", { configurable: true, value: originalToBlob });
});

describe("eye symmetry correction roles", () => {
  it("covers the generated stage roles only", () => {
    expect(supportsEyeSymmetryCorrection("design")).toBe(true);
    expect(supportsEyeSymmetryCorrection("design_turnaround")).toBe(true);
    expect(supportsEyeSymmetryCorrection("front")).toBe(true);
    expect(supportsEyeSymmetryCorrection("turnaround")).toBe(true);
    expect(supportsEyeSymmetryCorrection("reference")).toBe(false);
    expect(supportsEyeSymmetryCorrection(undefined)).toBe(false);
  });

  it("never rewrites a role it does not own", async () => {
    detect(landmarks(unevenEyes));

    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "reference" })).resolves.toBeNull();
    expect(detectAnimeLandmarks).not.toHaveBeenCalled();
  });
});

describe("eye symmetry correction", () => {
  it("returns corrected pixels for an uneven pair", async () => {
    detect(landmarks(unevenEyes));

    const correction = await correctEyeSymmetry({ imageUrl: "/source.png", role: "front" });

    expect(correction?.plan.eyeY).toBeCloseTo(0.43, 4);
    expect(correction?.plan.master).toBe("left");
    expect(correction?.width).toBe(imageWidth);
    expect(correction?.height).toBe(imageHeight);
    await expect(correction?.blob.text()).resolves.toBe("corrected");
    // Strict single-face detection, so a weak fit is rejected instead of guessed.
    expect(detectAnimeLandmarks).toHaveBeenCalledWith(expect.anything(), undefined, true, undefined);
    // The API is another origin: the image is loaded with CORS so its pixels can be read.
    const [loaded] = vi.mocked(detectAnimeLandmarks).mock.calls[0] ?? [];
    expect((loaded as unknown as FakeImage | undefined)?.crossOrigin).toBe("anonymous");
  });

  it("pins the detection to the front panel of a four-view sheet", async () => {
    detect(landmarks(unevenEyes));

    await correctEyeSymmetry({ imageUrl: "/source.png", role: "turnaround" });

    expect(detectAnimeLandmarks).toHaveBeenCalledWith(expect.anything(), undefined, true, {
      height: imageHeight,
      width: imageWidth * 0.26,
      x: 0,
      y: 0,
    });
  });

  it("leaves two different eye colours alone", async () => {
    detect(landmarks(unevenEyes));
    irisSamples = [
      [40, 90, 220],
      [230, 170, 30],
    ];

    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "front" })).resolves.toBeNull();
  });

  it("does not draw a second eye where one is hidden", async () => {
    const hiddenRightEye = Object.fromEntries([17, 18, 19, 20, 21, 22].map((index) => [index, 0.72]));
    detect(landmarks(unevenEyes), hiddenRightEye);

    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.toBeNull();
  });

  it("leaves a tilted head alone, and corrects the same eyes on an upright one", async () => {
    // Eyes 11-16 and 17-22, mouth 24-27: the left eye 66 px higher than the right one, 128 px apart.
    const face = (mouthTilt: number, mouthX: number) => (index: number) => {
      const spread = { x: ((index * 7) % 5) * 8, y: ((index * 3) % 4) * 8 };
      if (index >= 11 && index <= 16) return { x: 320 + spread.x, y: 424 + spread.y };
      if (index >= 17 && index <= 22) return { x: 448 + spread.x, y: 490 + spread.y };
      return { x: mouthX + (index - 24) * 20, y: 600 + (index - 24) * mouthTilt };
    };

    detect(landmarks(unevenEyes), {}, face(9, 300));
    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.toBeNull();

    detect(landmarks(unevenEyes), {}, face(0, 370));
    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.not.toBeNull();
  });

  it("does nothing when the eye pair is already symmetric", async () => {
    detect(landmarks());

    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.toBeNull();
  });

  it("does not move a level pair because of a chin the detector did not find", async () => {
    // Even when the jaw, hidden under the hair, leans the same way as the guessed chin.
    const guessedChin = { chin: { x: 0.56, y: 0.6 }, jawLeft: { x: 0.39, y: 0.6 }, jawRight: { x: 0.65, y: 0.6 } };
    const face = landmarks({ ...guessedChin, mouthCenter: { x: 0.52, y: 0.57 } });

    detect(face, { 2: 0.04, 24: 0.1, 25: 0.1, 26: 0.1, 27: 0.1 });
    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.toBeNull();

    // The same readings, all trusted, do mean an off-centre pair.
    detect(face);
    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.not.toBeNull();
  });

  it("does nothing when no face was found confidently", async () => {
    detect(null);

    await expect(correctEyeSymmetry({ imageUrl: "/source.png", role: "design" })).resolves.toBeNull();
  });

  it("honours an abort that arrives before the correction starts", async () => {
    detect(landmarks(unevenEyes));
    const controller = new AbortController();
    controller.abort();

    await expect(
      correctEyeSymmetry({ imageUrl: "/source.png", role: "front", signal: controller.signal }),
    ).rejects.toThrow();
  });
});

describe("eye symmetry note", () => {
  const size = { height: imageHeight, width: imageWidth };
  const basePlan: EyeSymmetryPlan = {
    axisX: 0.5,
    centreOffset: null,
    eyeY: 0.43,
    halfSpacing: 0.08,
    heightDelta: 0,
    lowerEye: null,
    master: "left",
    masterCenter: { x: 0.42, y: 0.4 },
    patchHalfHeight: 0.06,
    patchHalfWidth: 0.07,
    sizeRatio: 0,
    spacingDelta: 0,
  };
  const ja = i18n.getFixedT("ja");
  const en = i18n.getFixedT("en");

  it("says which eye sat lower, by how many pixels, and which eye replaced which", () => {
    const plan = { ...basePlan, heightDelta: 0.0109, lowerEye: "right" as const };

    expect(eyeSymmetryNote(ja, { ...size, plan })).toBe(
      "自動補正：向かって右の目が左の目より 12 px 低い位置にありました。左の目を左右反転して右の目の位置に重ね、両目の高さをそろえました。",
    );
    expect(eyeSymmetryNote(en, { ...size, plan })).toBe(
      "Automatic correction: the eye on the right sat 12 px lower than the one on the left. The eye on the left was mirrored over the one on the right, so both eyes are now level.",
    );
  });

  it("says how far the pair sat from the middle of the face", () => {
    const plan = { ...basePlan, centreOffset: -0.0225, master: "right" as const };

    expect(eyeSymmetryNote(ja, { ...size, plan })).toBe(
      "自動補正：両目が顔の中心から向かって左へ 18 px 寄っていました。右の目を左右反転して左の目の位置に重ね、両目を右へ 18 px 動かして顔の中心に合わせました。",
    );
  });

  it("gives both reasons when the pair was uneven and off-centre", () => {
    const plan = { ...basePlan, centreOffset: 0.0113, heightDelta: 0.0091, lowerEye: "left" as const };

    expect(eyeSymmetryNote(ja, { ...size, plan })).toBe(
      "自動補正：向かって左の目が右の目より 10 px 低く、両目も顔の中心から右へ 9 px 寄っていました。左の目を左右反転して右の目の位置に重ね、両目の高さをそろえ、左へ 9 px 動かして顔の中心に合わせました。",
    );
  });
});
