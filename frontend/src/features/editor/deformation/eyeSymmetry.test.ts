import { describe, expect, it } from "vitest";
import {
  analyzeEyeSymmetry,
  drawEyeSymmetry,
  type EyeSymmetryPlan,
  eyeSymmetryThresholds,
  irisColour,
  irisColoursDiffer,
  isHeadTilted,
  isOneEyeClosed,
} from "./eyeSymmetry";
import { createDefaultLandmarks, type EyeRegion, type ManualLandmarks } from "./landmarks";

function symmetricLandmarks(overrides: Partial<ManualLandmarks> = {}): ManualLandmarks {
  return { ...createDefaultLandmarks(1, 1), ...overrides };
}

function eyeRegion(radiusX: number, radiusY = 0.05): EyeRegion {
  return { radiusBottomY: radiusY, radiusTopY: radiusY, radiusX, radiusY };
}

type RecordedCall = { args: unknown[]; type: string };

function createFakeContext() {
  const calls: RecordedCall[] = [];
  const record =
    (type: string) =>
    (...args: unknown[]) => {
      calls.push({ args, type });
    };
  return {
    calls,
    arc: record("arc"),
    beginPath: record("beginPath"),
    clearRect: record("clearRect"),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    drawImage: record("drawImage"),
    fill: record("fill"),
    fillStyle: "",
    globalCompositeOperation: "source-over",
    restore: record("restore"),
    save: record("save"),
    scale: record("scale"),
    translate: record("translate"),
  };
}

/**
 * The offscreen patch and mask canvases log into their own context, so the assertions below see only the calls that
 * land on the image being corrected.
 */
function createRenderTarget() {
  const context = createFakeContext();
  const offscreen = createFakeContext();
  const createCanvas = (width: number, height: number) =>
    ({ getContext: () => offscreen, height, width }) as unknown as HTMLCanvasElement;
  return { context, createCanvas, offscreen };
}

/** RGBA pixels: `coloured` of them in one colour, the rest white. */
function pixels(total: number, coloured: number, rgb: [number, number, number]) {
  const data = new Uint8ClampedArray(total * 4);
  for (let index = 0; index < total; index += 1) {
    const [red, green, blue] = index < coloured ? rgb : [255, 255, 255];
    data.set([red, green, blue, 255], index * 4);
  }
  return data;
}

describe("eye symmetry plan", () => {
  it("leaves an already symmetric eye pair alone", () => {
    expect(analyzeEyeSymmetry(symmetricLandmarks())).toBeNull();
  });

  it("ignores a difference inside the detection tolerance", () => {
    const withinTolerance = eyeSymmetryThresholds.heightDelta * 0.5;
    const landmarks = symmetricLandmarks({
      leftEye: { x: 0.42, y: 0.42 },
      rightEye: { x: 0.58, y: 0.42 + withinTolerance },
    });

    expect(analyzeEyeSymmetry(landmarks)).toBeNull();
  });

  it("levels the pair on their shared mean height, mirrored across its own midpoint", () => {
    const plan = analyzeEyeSymmetry(
      symmetricLandmarks({ leftEye: { x: 0.42, y: 0.4 }, rightEye: { x: 0.58, y: 0.46 } }),
    );

    expect(plan).not.toBeNull();
    expect(plan?.eyeY).toBeCloseTo(0.43, 4);
    expect(plan?.axisX).toBeCloseTo(0.5, 4);
    expect(plan?.halfSpacing).toBeCloseTo(0.08, 4);
    expect(plan?.heightDelta).toBeCloseTo(0.06, 4);
    // No detected eye region: the patch falls back to a share of the eye distance and never crosses the centreline.
    expect(plan?.patchHalfWidth).toBeLessThanOrEqual(0.08 * eyeSymmetryThresholds.patchShareOfSpacing);
    expect(plan?.master).toBe("left");
    expect(plan?.masterCenter).toEqual({ x: 0.42, y: 0.4 });
    // What the version note reports: the right eye sat lower, and the pair was centred.
    expect(plan?.lowerEye).toBe("right");
    expect(plan?.centreOffset).toBeNull();
  });

  it("makes the patch tall enough to cover a large difference in height", () => {
    const plan = analyzeEyeSymmetry(
      symmetricLandmarks({ leftEye: { x: 0.42, y: 0.36 }, rightEye: { x: 0.58, y: 0.5 } }),
    );

    expect(plan?.heightDelta).toBeCloseTo(0.14, 4);
    expect(plan?.patchHalfHeight).toBeGreaterThanOrEqual(0.07);
  });

  it("keeps the original lid line inside the patch's unfaded core, so it cannot show through", () => {
    // Measured on a generated front view with the right eye moved 31 px down (1100 px tall).
    const region = eyeRegion(0.0695, 0.037);
    const landmarks = symmetricLandmarks({
      leftEye: { x: 0.3902, y: 0.4578 },
      rightEye: { x: 0.621, y: 0.4864 },
      eyeRegions: { left: eyeRegion(0.0641, 0.037), right: region },
    });

    const plan = analyzeEyeSymmetry(landmarks, { left: 0.94, right: 0.95 });

    expect(plan).not.toBeNull();
    if (!plan) return;
    const core = plan.patchHalfHeight * (1 - eyeSymmetryThresholds.feather);
    // Each original lid sits half the height difference from the levelled eye, its lashes beyond the region.
    const originalLidReach = plan.heightDelta / 2 + 0.037 * eyeSymmetryThresholds.lashReach;
    expect(core).toBeGreaterThanOrEqual(originalLidReach - 1e-4);
    // The shape that looked clean when replayed on that image: about 1.3 times the old patch height.
    expect(plan.patchHalfHeight * 1100).toBeGreaterThan(105);
    expect(plan.patchHalfHeight * 1100).toBeLessThan(118);
  });

  it("mirrors the eye the detector trusts most", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.42, y: 0.4 }, rightEye: { x: 0.58, y: 0.46 } });

    expect(analyzeEyeSymmetry(landmarks, { left: 0.98, right: 0.89 })?.master).toBe("left");
    expect(analyzeEyeSymmetry(landmarks, { left: 0.89, right: 0.98 })?.master).toBe("right");
  });

  it("gives up when one eye is only a guess", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.42, y: 0.4 }, rightEye: { x: 0.58, y: 0.46 } });

    // Measured where the detector's crop had cut one eye off.
    expect(analyzeEyeSymmetry(landmarks, { left: 0.89, right: 0.24 })).toBeNull();
  });

  it("leaves a face alone when one eye is hidden under the bangs or an eye patch", () => {
    // Measured on an 800x1100 generated design whose bangs cover the right eye: the visible eye was mirrored onto the
    // hair. The openness reads like two open eyes.
    const design = symmetricLandmarks({ leftEye: { x: 0.4457, y: 0.5229 }, rightEye: { x: 0.7058, y: 0.5312 } });
    const openness = { left: 0.64, right: 0.73 };
    expect(analyzeEyeSymmetry(design, { left: 0.97, right: 0.57 }, openness)).toBeNull();

    // Its front view, 50 px apart in height.
    const front = symmetricLandmarks({ leftEye: { x: 0.449, y: 0.5111 }, rightEye: { x: 0.7063, y: 0.5568 } });
    expect(analyzeEyeSymmetry(front, { left: 0.97, right: 0.72 })).toBeNull();

    // The best read of 133 eyes covered by hand, with hair or an eye patch.
    expect(analyzeEyeSymmetry(design, { left: 0.95, right: 0.875 })).toBeNull();

    // The same eyes, both seen, are an uneven pair; the worst read of 59 eyes moved by hand is still enough.
    expect(analyzeEyeSymmetry(design, { left: 0.95, right: 0.914 }, openness)).not.toBeNull();
  });

  it("mirrors the larger eye when the confidence says nothing", () => {
    const plan = analyzeEyeSymmetry(
      symmetricLandmarks({
        leftEye: { x: 0.42, y: 0.42 },
        rightEye: { x: 0.58, y: 0.46 },
        eyeRegions: { left: eyeRegion(0.03, 0.03), right: eyeRegion(0.08, 0.08) },
      }),
      { left: 0.93, right: 0.95 },
    );

    expect(plan?.master).toBe("right");
    // The larger master region sets the patch size, still capped before the centreline.
    expect(plan?.patchHalfWidth).toBeCloseTo(0.08 * eyeSymmetryThresholds.patchShareOfSpacing, 4);
  });

  it("corrects a pair that is not centred on the face midline", () => {
    const plan = analyzeEyeSymmetry(
      symmetricLandmarks({ leftEye: { x: 0.36, y: 0.42 }, rightEye: { x: 0.6, y: 0.42 } }),
    );

    expect(plan?.spacingDelta).toBeCloseTo(1 / 6, 3);
    expect(plan?.axisX).toBeCloseTo(0.5, 4);
    // The pair sat left of the face centreline, at one height.
    expect(plan?.centreOffset).toBeCloseTo(-0.02, 4);
    expect(plan?.lowerEye).toBeNull();
  });

  it("keeps a centred pair in place across the face while levelling it", () => {
    // The jaw points sit under the hair and put the face centreline a little beside the eyes.
    const plan = analyzeEyeSymmetry(
      symmetricLandmarks({
        jawLeft: { x: 0.343, y: 0.505 },
        jawRight: { x: 0.7095, y: 0.4867 },
        leftEye: { x: 0.42, y: 0.4 },
        rightEye: { x: 0.6, y: 0.44 },
      }),
    );

    expect(plan).not.toBeNull();
    expect(plan?.spacingDelta).toBeLessThan(eyeSymmetryThresholds.spacingDelta);
    expect(plan?.axisX).toBeCloseTo(0.51, 4);
    // Each corrected eye lands where the detected one was across the face; only its height changes.
    expect((plan?.axisX ?? 0) - (plan?.halfSpacing ?? 0)).toBeCloseTo(0.42, 4);
    expect((plan?.axisX ?? 0) + (plan?.halfSpacing ?? 0)).toBeCloseTo(0.6, 4);
  });

  it("leaves a level, centred pair alone when the chin landed beside the face", () => {
    // Measured on an 800x1100 generated design: the detector's crop ended above the chin, so the chin was placed on the
    // crop's corner. Averaged with the mouth and the jaw, it moved both eyes 44 px to the right.
    const landmarks = symmetricLandmarks({
      chin: { x: 0.655, y: 0.6009 },
      jawLeft: { x: 0.33, y: 0.5927 },
      jawRight: { x: 0.65, y: 0.6173 },
      mouthCenter: { x: 0.505, y: 0.6118 },
      leftEye: { x: 0.3721, y: 0.5052 },
      rightEye: { x: 0.6188, y: 0.5038 },
      eyeRegions: { left: eyeRegion(0.0824, 0.0306), right: eyeRegion(0.0544, 0.032) },
    });
    const eyes = { left: 0.96, right: 0.75 };
    const openness = { left: 0.7, right: 1.22 };

    expect(analyzeEyeSymmetry(landmarks, eyes, openness, { chin: 0.04, jaw: 0.49, mouth: 0.98 })).toBeNull();
    // The mouth and the jaw contradict it, so it stays alone even if the detector had trusted that chin.
    expect(analyzeEyeSymmetry(landmarks, eyes, openness, { chin: 0.9, jaw: 0.9, mouth: 0.98 })).toBeNull();
  });

  it("needs two trusted landmarks to call a pair off-centre", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.36, y: 0.42 }, rightEye: { x: 0.6, y: 0.42 } });

    expect(analyzeEyeSymmetry(landmarks, undefined, undefined, { chin: 0.1, jaw: 0.9, mouth: 0.9 })).not.toBeNull();
    expect(analyzeEyeSymmetry(landmarks, undefined, undefined, { chin: 0.1, jaw: 0.2, mouth: 0.9 })).toBeNull();
  });

  it("falls back to the eye midpoint when the landmarks disagree about the face axis", () => {
    const landmarks = symmetricLandmarks({
      chin: { x: 0.9, y: 0.7 },
      jawLeft: { x: 0.9, y: 0.6 },
      jawRight: { x: 0.92, y: 0.6 },
      mouthCenter: { x: 0.9, y: 0.57 },
      leftEye: { x: 0.42, y: 0.4 },
      rightEye: { x: 0.58, y: 0.46 },
    });

    expect(analyzeEyeSymmetry(landmarks)?.axisX).toBeCloseTo(0.5, 4);
  });

  it("gives up on landmarks too close together to hold two eyes", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.5, y: 0.4 }, rightEye: { x: 0.51, y: 0.46 } });

    expect(analyzeEyeSymmetry(landmarks)).toBeNull();
  });

  it("keeps a wink: one closed eye is meant, not a mistake", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.42, y: 0.42 }, rightEye: { x: 0.58, y: 0.44 } });
    // Contour openness measured on a generated front view with one eye redrawn closed.
    const wink = { left: 0.76, right: 0.19 };

    expect(isOneEyeClosed(wink)).toBe(true);
    expect(analyzeEyeSymmetry(landmarks, undefined, wink)).toBeNull();
    // The same uneven pair with both eyes open is corrected.
    expect(analyzeEyeSymmetry(landmarks, undefined, { left: 0.79, right: 0.72 })).not.toBeNull();
  });

  it("keeps a tilted head: its eyes are level with the rest of the face", () => {
    const landmarks = symmetricLandmarks({ leftEye: { x: 0.42, y: 0.44 }, rightEye: { x: 0.58, y: 0.42 } });
    const analyze = (lean: { eyes: number; mouth: number; axis: number } | null) =>
      analyzeEyeSymmetry(landmarks, undefined, undefined, undefined, lean);

    // The most and the least tilted of the generated faces measured.
    expect(analyze({ eyes: -10.7, mouth: -8.7, axis: -10.7 })).toBeNull();
    expect(analyze({ eyes: -4.7, mouth: -3.2, axis: -2.3 })).toBeNull();
    // One eye out of line on an upright face, a crooked smile included, is still corrected.
    expect(analyze({ eyes: -9.8, mouth: 0, axis: -2 })).not.toBeNull();
    expect(analyze({ eyes: -9.8, mouth: -8, axis: -1 })).not.toBeNull();
    // So is a pair that leans against the rest of the face, or one whose mouth was not found.
    expect(analyze({ eyes: -9.8, mouth: 8, axis: 8 })).not.toBeNull();
    expect(analyze(null)).not.toBeNull();
  });

  it("still centres a level pair on a face that leans", () => {
    const offCentre = symmetricLandmarks({ leftEye: { x: 0.46, y: 0.42 }, rightEye: { x: 0.62, y: 0.42 } });

    expect(analyzeEyeSymmetry(offCentre, undefined, undefined, undefined, { eyes: 0.5, mouth: 3, axis: 9 })).toEqual(
      analyzeEyeSymmetry(offCentre),
    );
    expect(analyzeEyeSymmetry(offCentre)?.centreOffset).toBeCloseTo(0.04, 2);
    expect(isHeadTilted({ eyes: 0, mouth: 0, axis: 0 })).toBe(false);
  });

  it("leaves a level, centred pair alone however different the eye regions read", () => {
    const landmarks = symmetricLandmarks({
      leftEye: { x: 0.42, y: 0.42 },
      rightEye: { x: 0.58, y: 0.42 },
      eyeRegions: { left: eyeRegion(0.05, 0.05), right: eyeRegion(0.04, 0.035) },
    });

    expect(isOneEyeClosed({ left: 0.75, right: 0.69 })).toBe(false);
    expect(analyzeEyeSymmetry(landmarks, undefined, { left: 0.75, right: 0.69 })).toBeNull();
  });

  it("leaves alone the level pairs of two generated faces whose regions read about 20% apart", () => {
    // Measured on two 800x1100 generated images whose eyes look level and the same size: the regions follow wherever
    // the contour points land (on the front view, a strand of hair covers one eye's outer corner).
    const frontView = symmetricLandmarks({
      chin: { x: 0.5082, y: 0.5881 },
      jawLeft: { x: 0.343, y: 0.5055 },
      jawRight: { x: 0.7095, y: 0.4867 },
      mouthCenter: { x: 0.5095, y: 0.5252 },
      leftEye: { x: 0.3894, y: 0.4191 },
      rightEye: { x: 0.6295, y: 0.4172 },
      eyeRegions: { left: eyeRegion(0.0843, 0.0378), right: eyeRegion(0.0737, 0.0351) },
    });
    const design = symmetricLandmarks({
      chin: { x: 0.5024, y: 0.7781 },
      jawLeft: { x: 0.3377, y: 0.7033 },
      jawRight: { x: 0.7274, y: 0.6891 },
      mouthCenter: { x: 0.5056, y: 0.7022 },
      leftEye: { x: 0.3793, y: 0.58 },
      rightEye: { x: 0.6573, y: 0.58 },
      eyeRegions: { left: eyeRegion(0.0612, 0.0512), right: eyeRegion(0.0821, 0.0478) },
    });

    expect(analyzeEyeSymmetry(frontView, { left: 0.96, right: 0.97 }, { left: 0.58, right: 0.62 })).toBeNull();
    expect(analyzeEyeSymmetry(design, { left: 0.81, right: 0.92 }, { left: 1.18, right: 0.76 })).toBeNull();
  });

  it("does not take a missing contour for a closed eye", () => {
    expect(isOneEyeClosed({ left: 0, right: 0 })).toBe(false);
  });
});

describe("iris colours", () => {
  it("reads the hue of the coloured pixels and ignores white and dark ones", () => {
    const blue = irisColour(pixels(100, 40, [40, 90, 220]));

    expect(blue.colouredShare).toBeCloseTo(0.4, 4);
    expect(blue.hue).toBeGreaterThan(200);
    expect(blue.hue).toBeLessThan(240);
    expect(irisColour(pixels(100, 40, [20, 20, 20])).colouredShare).toBe(0);
  });

  it("tells two different eye colours apart", () => {
    const blue = irisColour(pixels(100, 40, [40, 90, 220]));
    const gold = irisColour(pixels(100, 40, [230, 170, 30]));

    expect(irisColoursDiffer(blue, gold)).toBe(true);
  });

  it("treats close shades of one colour as the same", () => {
    const blue = irisColour(pixels(100, 40, [40, 90, 220]));
    const deeperBlue = irisColour(pixels(100, 30, [30, 60, 200]));

    expect(irisColoursDiffer(blue, deeperBlue)).toBe(false);
  });

  it("wraps around the red end of the hue circle", () => {
    const red = irisColour(pixels(100, 40, [220, 30, 40]));
    const crimson = irisColour(pixels(100, 40, [220, 40, 30]));

    expect(irisColoursDiffer(red, crimson)).toBe(false);
  });

  it("tells a coloured iris from a grey or black one, but not two dark ones", () => {
    const blue = irisColour(pixels(100, 40, [40, 90, 220]));
    const black = irisColour(pixels(100, 40, [15, 15, 15]));

    expect(irisColoursDiffer(blue, black)).toBe(true);
    expect(irisColoursDiffer(black, irisColour(pixels(100, 40, [30, 30, 30])))).toBe(false);
  });
});

describe("eye symmetry rendering", () => {
  const plan: EyeSymmetryPlan = {
    axisX: 0.5,
    eyeY: 0.43,
    halfSpacing: 0.08,
    patchHalfWidth: 0.07,
    patchHalfHeight: 0.06,
    master: "left",
    masterCenter: { x: 0.4, y: 0.4 },
    heightDelta: 0.06,
    spacingDelta: 0.02,
    sizeRatio: 0,
    lowerEye: "right",
    centreOffset: null,
  };
  const source = { height: 1100, width: 800 } as unknown as CanvasImageSource;

  it("paints the base image and one mirrored copy of the master eye", () => {
    const { context, createCanvas, offscreen } = createRenderTarget();
    drawEyeSymmetry(
      context as unknown as CanvasRenderingContext2D,
      source,
      plan,
      { height: 1100, width: 800 },
      createCanvas,
    );

    expect(context.calls[0]).toEqual({ args: [0, 0, 800, 1100], type: "clearRect" });
    expect(context.calls[1]?.type).toBe("drawImage");
    expect(context.calls[1]?.args[0]).toBe(source);
    expect(context.calls.filter((call) => call.type === "translate").map((call) => call.args)).toEqual([
      [336, 473],
      [464, 473],
    ]);
    // Only the eye opposite the master is mirrored.
    expect(context.calls.filter((call) => call.type === "scale").map((call) => call.args)).toEqual([[-1, 1]]);
    // Base image plus the two pasted patches.
    expect(context.calls.filter((call) => call.type === "drawImage")).toHaveLength(3);
    // The patch is cropped around the master eye, so both corrected eyes keep that eye's own pixels.
    expect(offscreen.calls[0]).toEqual({
      args: [source, 264, 374, 112, 132, 0, 0, 112, 132],
      type: "drawImage",
    });
  });

  it("keeps the master's own side unmirrored when the right eye is the master", () => {
    const { context, createCanvas } = createRenderTarget();
    drawEyeSymmetry(
      context as unknown as CanvasRenderingContext2D,
      source,
      { ...plan, master: "right" },
      { height: 1100, width: 800 },
      createCanvas,
    );

    expect(context.calls.filter((call) => call.type === "scale").map((call) => call.args)).toEqual([[-1, 1]]);
    expect(context.calls.filter((call) => call.type === "translate").map((call) => call.args)).toEqual([
      [336, 473],
      [464, 473],
    ]);
  });
});
