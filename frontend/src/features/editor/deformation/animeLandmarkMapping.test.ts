import { describe, expect, it } from "vitest";
import {
  type DetectedPoint,
  decodeHrnetHeatmaps,
  expandFaceBox,
  eyeOpenness,
  faceAxisConfidences,
  faceLean,
  isFaceUpright,
  mapAnimePointsToManualLandmarks,
  normalizeAnimeDetailPoints,
  refitFaceBox,
} from "./animeLandmarkMapping";

describe("anime landmark mapping", () => {
  it("expands MediaPipe face boxes into a square HRNet crop", () => {
    const box = expandFaceBox({ height: 120, width: 180, x: 300, y: 260 }, 900, 700, 1.3);

    expect(box.width).toBeCloseTo(234);
    expect(box.height).toBeCloseTo(234);
    expect(box.x).toBeCloseTo(273);
    expect(box.y).toBeCloseTo(203);
  });

  it("decodes 28 HRNet heatmaps back into image-space points", () => {
    const heatmaps = new Float32Array(28 * 64 * 64);
    for (let joint = 0; joint < 28; joint += 1) {
      heatmaps[joint * 64 * 64 + 20 * 64 + 30] = 1;
    }

    const points = decodeHrnetHeatmaps(heatmaps, { height: 256, width: 256, x: 100, y: 50 });

    expect(points).toHaveLength(28);
    expect(points[0]!.x).toBeCloseTo(222);
    expect(points[0]!.y).toBeCloseTo(132);
  });

  it("maps anime detector points into editor landmarks", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, (_, index) => ({
      score: 1,
      x: 100 + index * 10,
      y: 200 + index * 5,
    }));

    const { brows: _brows, ...landmarks } = mapAnimePointsToManualLandmarks(points, 1000, 800)!;

    expect(landmarks).toEqual({
      leftEye: { x: 0.235, y: 0.3344 },
      rightEye: { x: 0.295, y: 0.3719 },
      chin: { x: 0.12, y: 0.2625 },
      jawLeft: { x: 0.11, y: 0.2562 },
      jawRight: { x: 0.13, y: 0.2687 },
      mouthCenter: { x: 0.355, y: 0.4094 },
      mouthLeft: { x: 0.34, y: 0.4 },
      mouthRight: { x: 0.37, y: 0.4188 },
      eyeRegions: {
        left: { radiusBottomY: 0.028, radiusTopY: 0.028, radiusX: 0.05, radiusY: 0.028 },
        right: { radiusBottomY: 0.028, radiusTopY: 0.028, radiusX: 0.05, radiusY: 0.028 },
      },
      imageAspect: 0.8,
    });
  });

  it("uses HRNet jaw and chin points instead of synthetic MediaPipe face-box controls", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, (_, index) => ({
      score: 1,
      x: 200 + index * 4,
      y: 120 + index * 20,
    }));

    const { brows: _brows, ...landmarks } = mapAnimePointsToManualLandmarks(points, 1000, 1000, {
      height: 500,
      width: 420,
      x: 280,
      y: 180,
    })!;

    expect(landmarks).toEqual({
      leftEye: { x: 0.254, y: 0.39 },
      rightEye: { x: 0.278, y: 0.51 },
      jawLeft: { x: 0.204, y: 0.14 },
      jawRight: { x: 0.212, y: 0.18 },
      chin: { x: 0.208, y: 0.16 },
      mouthCenter: { x: 0.302, y: 0.63 },
      mouthLeft: { x: 0.296, y: 0.6 },
      mouthRight: { x: 0.308, y: 0.66 },
      eyeRegions: {
        left: { radiusBottomY: 0.072, radiusTopY: 0.072, radiusX: 0.05, radiusY: 0.072 },
        right: { radiusBottomY: 0.072, radiusTopY: 0.072, radiusX: 0.05, radiusY: 0.072 },
      },
      imageAspect: 1,
    });
  });

  it("orders each brow from the face center outward and pairs it with the nearer eye", () => {
    const points = faceWithBrows();
    // Swap the detector brow groups: assignment must follow the eyes, not the index order.
    const swaps: Array<[number, number]> = [
      [5, 8],
      [6, 9],
      [7, 10],
    ];
    swaps.forEach(([a, b]) => {
      [points[a], points[b]] = [points[b]!, points[a]!];
    });

    const brows = mapAnimePointsToManualLandmarks(points, 1000, 1000)?.brows;

    expect(brows).toEqual({
      left: { inner: { x: 0.45, y: 0.3 }, peak: { x: 0.4, y: 0.29 }, outer: { x: 0.33, y: 0.3 } },
      right: { inner: { x: 0.55, y: 0.3 }, peak: { x: 0.6, y: 0.29 }, outer: { x: 0.67, y: 0.3 } },
    });
  });

  it("leaves brows to the eye-based estimate when a brow point is at or below the eyes", () => {
    const points = faceWithBrows();
    points[9] = { score: 1, x: 600, y: 420 };

    expect(mapAnimePointsToManualLandmarks(points, 1000, 1000)?.brows).toBeUndefined();
  });

  describe("a brow read on a hair ornament", () => {
    const browsOf = (points: DetectedPoint[]) => mapAnimePointsToManualLandmarks(points, 1000, 1000)?.brows;
    const raise = (points: DetectedPoint[], indexes: readonly number[], by: number) =>
      points.map((point, index) => (indexes.includes(index) ? { ...point, y: point.y - by } : point));
    const lean = (points: DetectedPoint[], degrees: number) => {
      const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
      return points.map(({ score, x, y }) => ({
        score,
        x: 500 + (x - 500) * cos - (y - 500) * sin,
        y: 500 + (x - 500) * sin + (y - 500) * cos,
      }));
    };
    const [leftBrow, rightBrow, leftEye] = [
      [5, 6, 7],
      [8, 9, 10],
      [11, 12, 13, 14, 15, 16],
    ];

    // The eyes are 200 px apart, so 60 px is 0.3 eye distances. The face is symmetric: the mirrored brow is the real one.
    it.each([
      ["left", leftBrow],
      ["right", rightBrow],
    ])("takes the mirrored place of the other brow (%s)", (_side, brow) => {
      expect(browsOf(raise(faceWithBrows(), brow!, 60))).toEqual(browsOf(faceWithBrows()));
    });

    it("is mirrored along the face on a tilted head", () => {
      const brows = browsOf(lean(raise(faceWithBrows(), leftBrow!, 60), 10));
      const expected = browsOf(lean(faceWithBrows(), 10));
      expect(brows?.right).toEqual(expected?.right);
      for (const part of ["inner", "outer", "peak"] as const) {
        expect(brows?.left[part].x).toBeCloseTo(expected!.left[part].x, 2);
        expect(brows?.left[part].y).toBeCloseTo(expected!.left[part].y, 2);
      }
    });

    it("is not assumed for a small difference", () => {
      const brows = browsOf(raise(faceWithBrows(), leftBrow!, 22));
      expect(brows?.left.inner.y).toBeCloseTo(0.278);
      expect(brows?.right.inner.y).toBeCloseTo(0.3);
    });

    it("is not assumed on a tilted head, where the brows follow the eyes", () => {
      const brows = browsOf(lean(faceWithBrows(), 12));
      expect(brows!.right.inner.y - brows!.left.inner.y).toBeGreaterThan(0.02);
      expect(brows!.right.outer.y - brows!.left.outer.y).toBeGreaterThan(0.06);
    });

    it("is not assumed when the eyes are the uneven pair", () => {
      expect(browsOf(raise(faceWithBrows(), leftEye!, 40))).toEqual(browsOf(faceWithBrows()));
    });
  });

  it("derives wider eye patch regions from reliable HRNet eye contour points", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({
      score: 1,
      x: 500,
      y: 500,
    }));
    [11, 12, 13, 14, 15, 16].forEach((index, offset) => {
      points[index] = {
        score: 1,
        x: 340 + offset * 28,
        y: 360 + (offset % 2) * 60,
      };
    });
    [17, 18, 19, 20, 21, 22].forEach((index, offset) => {
      points[index] = {
        score: 1,
        x: 560 + offset * 28,
        y: 360 + (offset % 2) * 60,
      };
    });

    const landmarks = mapAnimePointsToManualLandmarks(points, 1000, 1000);

    expect(landmarks?.eyeRegions?.left.radiusX).toBeGreaterThan(0.05);
    expect(landmarks?.eyeRegions?.left.radiusY).toBeGreaterThan(0.035);
    expect(landmarks?.eyeRegions?.left.radiusTopY).toBe(landmarks?.eyeRegions?.left.radiusBottomY);
    expect(landmarks?.eyeRegions?.right).toEqual(landmarks?.eyeRegions?.left);
  });

  it("uses the geometric center of five stable eye points for each eye anchor", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({
      score: 1,
      x: 500,
      y: 500,
    }));
    const leftEye: Array<[number, number]> = [
      [100, 100],
      [140, 100],
      [180, 115],
      [100, 160],
      [140, 420],
      [180, 160],
    ];
    const rightEye: Array<[number, number]> = [
      [620, 180],
      [660, 180],
      [700, 195],
      [620, 240],
      [660, 460],
      [700, 240],
    ];

    [11, 12, 13, 14, 15, 16].forEach((index, offset) => {
      points[index] = { score: 1, x: leftEye[offset]![0], y: leftEye[offset]![1] };
    });
    [17, 18, 19, 20, 21, 22].forEach((index, offset) => {
      points[index] = { score: 1, x: rightEye[offset]![0], y: rightEye[offset]![1] };
    });

    const landmarks = mapAnimePointsToManualLandmarks(points, 1000, 1000);

    expect(landmarks?.leftEye).toEqual({ x: 0.14, y: 0.13 });
    expect(landmarks?.rightEye).toEqual({ x: 0.66, y: 0.21 });
  });

  it("derives centered elliptical eye regions instead of offset circular regions", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({
      score: 1,
      x: 500,
      y: 500,
    }));
    [11, 12, 13, 14, 15, 16].forEach((index, offset) => {
      points[index] = {
        score: 1,
        x: 300 + offset * 24,
        y: 360 + (offset % 2) * 22,
      };
    });
    [17, 18, 19, 20, 21, 22].forEach((index, offset) => {
      points[index] = {
        score: 1,
        x: 560 + offset * 24,
        y: 360 + (offset % 2) * 22,
      };
    });

    const landmarks = mapAnimePointsToManualLandmarks(points, 1000, 1000);
    const leftRegion = landmarks?.eyeRegions?.left;

    expect(leftRegion?.radiusX).toBeGreaterThan(leftRegion?.radiusY ?? 0);
    expect(leftRegion?.radiusTopY).toBe(leftRegion?.radiusBottomY);
  });

  it("keeps non-control HRNet points as secondary debug landmarks", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, (_, index) => ({
      score: 1,
      x: 100 + index * 10,
      y: 200 + index * 5,
    }));

    const details = normalizeAnimeDetailPoints(points, 1000, 800);

    expect(details).toHaveLength(9);
    expect(details[0]).toEqual({ x: 0.1, y: 0.25 });
    expect(details.some((point) => point.x === 0.11)).toBe(false);
    expect(details.some((point) => point.x === 0.22)).toBe(false);
  });
});

describe("face box refit", () => {
  // The detector's points on an 800x1100 generated design whose face was boxed too small and too high: the crop ended
  // above the chin (2) and cut the right cheek (4) off. The chin is drawn at about 401, 740.
  const cutOff: Array<[number, number, number]> = [
    [193, 563, 0.86],
    [264, 652, 0.49],
    [524, 661, 0.04],
    [520, 679, 0.57],
    [306, 339, 0.03],
    [235, 474, 0.95],
    [279, 447, 0.91],
    [327, 441, 1],
    [505, 456, 0.3],
    [517, 468, 0.36],
    [524, 477, 0.15],
    [249, 545, 0.93],
    [291, 522, 0.95],
    [346, 530, 0.91],
    [285, 587, 0.97],
    [312, 590, 1.06],
    [336, 578, 0.97],
    [466, 530, 0.94],
    [511, 519, 0.74],
    [524, 547, 0.06],
    [475, 581, 0.9],
    [496, 590, 0.99],
    [514, 590, 0.85],
    [404, 625, 0.97],
    [380, 670, 0.95],
    [404, 676, 0.99],
    [428, 670, 0.99],
    [404, 676, 1.01],
  ];
  const measured = (scoreOf: (index: number, score: number) => number = (_, score) => score): DetectedPoint[] =>
    cutOff.map(([x, y, score], index) => ({ score: scoreOf(index, score), x, y }));
  const isRightEye = (index: number) => index >= 17 && index <= 22;

  function expectWholeFace(box: ReturnType<typeof refitFaceBox>) {
    expect(box).not.toBeNull();
    if (!box) return;
    const crop = expandFaceBox(box, 800, 1100);
    // Centred on the face, with room below the chin.
    expect(Math.abs(crop.x + crop.width / 2 - 401)).toBeLessThan(10);
    expect(crop.y + crop.height).toBeGreaterThan(760);
    expect(crop.y + crop.height).toBeLessThan(880);
  }

  it("moves the box around the eyes when the crop cut the chin off", () => {
    expectWholeFace(refitFaceBox(measured()));
  });

  it("uses the mouth in place of an eye that was cut off", () => {
    expectWholeFace(refitFaceBox(measured((index, score) => (isRightEye(index) ? 0.2 : score))));
  });

  it("leaves a face alone when its outline and both eyes were found", () => {
    expect(refitFaceBox(measured(() => 0.9))).toBeNull();
  });

  it("gives up when too little of the face was found", () => {
    expect(refitFaceBox(measured(() => 0.2))).toBeNull();
    // One eye alone does not say how large the face is.
    expect(refitFaceBox(measured((index) => (index >= 11 && index <= 16 ? 0.9 : 0.2)))).toBeNull();
    expect(refitFaceBox([])).toBeNull();
  });
});

describe("a face read upside down", () => {
  // Measured on a generated design with ornaments on the forehead. The crop sat too high: the parting of the hair was
  // read as the chin (2), the forehead as the mouth (24-27) and the mouth as the brows (5-10), each eye as the other.
  const turnedOver: Array<[number, number, number]> = [
    [593, 643, 0.63],
    [616, 499, 0.54],
    [449, 303, 0.86],
    [196, 482, 0.51],
    [190, 625, 0.66],
    [547, 740, 0.34],
    [529, 752, 0.38],
    [443, 574, 0.16],
    [414, 835, 0.09],
    [414, 769, 0.3],
    [374, 781, 0.33],
    [552, 660, 0.78],
    [495, 683, 0.32],
    [455, 631, 0.42],
    [535, 637, 0.55],
    [506, 620, 0.32],
    [443, 585, 0.48],
    [340, 666, 0.61],
    [311, 620, 0.33],
    [265, 654, 0.6],
    [345, 625, 0.5],
    [317, 620, 0.37],
    [276, 631, 0.58],
    [288, 545, 0.09],
    [506, 418, 0.73],
    [466, 395, 0.68],
    [414, 378, 0.45],
    [460, 378, 0.66],
  ];
  const points: DetectedPoint[] = turnedOver.map(([x, y, score]) => ({ score, x, y }));
  /** The same face the right way up, as if the model had turned it back around the middle of its eyes. */
  const upright = points.map((point) => ({ ...point, x: 808 - point.x, y: 1272 - point.y }));

  it("is told from one the right way up", () => {
    expect(isFaceUpright(points)).toBe(false);
    expect(isFaceUpright(upright)).toBe(true);
    expect(isFaceUpright([])).toBe(false);
  });

  it("is not upright when only the chin was read above the eyes", () => {
    expect(isFaceUpright(upright.map((point, index) => (index === 2 ? { ...point, y: 356 } : point)))).toBe(false);
  });

  it("still says where the face is by its eyes, although every point of the outline was trusted", () => {
    const box = refitFaceBox(points);
    expect(box).not.toBeNull();
    if (!box) return;
    // The face is drawn from the brows at about 570 down to the chin at 839, centred on 405.
    const crop = expandFaceBox(box, 800, 1100);
    expect(Math.abs(crop.x + crop.width / 2 - 405)).toBeLessThan(10);
    expect(crop.y).toBeLessThan(560);
    expect(crop.y + crop.height).toBeGreaterThan(850);
  });

  it("refits a face whose chin alone was read above the eyes", () => {
    const trusted = upright.map((point) => ({ ...point, score: 0.9 }));
    expect(refitFaceBox(trusted)).toBeNull();
    expect(refitFaceBox(trusted.map((point, index) => (index === 2 ? { ...point, y: 356 } : point)))).not.toBeNull();
  });
});

describe("face axis confidences", () => {
  it("reads the jaw as its worse point and the mouth as the mean of its contour", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({ score: 1, x: 0, y: 0 }));
    const score = (index: number, value: number) => points.splice(index, 1, { score: value, x: 0, y: 0 });
    score(1, 0.5);
    score(2, 0.04);
    score(3, 0.6);
    score(24, 0.6);

    const confidences = faceAxisConfidences(points);
    expect(confidences.chin).toBe(0.04);
    expect(confidences.jaw).toBe(0.5);
    expect(confidences.mouth).toBeCloseTo(0.9, 4);
    expect(faceAxisConfidences([])).toEqual({ chin: 0, jaw: 0, mouth: 0 });
  });
});

describe("face lean", () => {
  /** A detection from its eye (11-22), nose (23) and mouth (24-27) points, in image pixels. */
  function face(eyesNoseMouth: Array<[number, number]>, score = 1): DetectedPoint[] {
    const outline = Array.from({ length: 11 }, () => ({ score: 1, x: 0, y: 0 }));
    return [...outline, ...eyesNoseMouth.map(([x, y]) => ({ score, x, y }))];
  }

  // Found on a generated design whose head is tilted.
  const tilted: Array<[number, number]> = [
    ...([
      [250, 439],
      [285, 419],
      [336, 429],
      [281, 463],
      [305, 463],
      [329, 453],
    ] as Array<[number, number]>),
    ...([
      [433, 408],
      [477, 384],
      [519, 391],
      [453, 429],
      [477, 429],
      [498, 426],
    ] as Array<[number, number]>),
    ...([
      [388, 494],
      [374, 546],
      [405, 549],
      [439, 536],
      [405, 549],
    ] as Array<[number, number]>),
  ];
  // Found on a generated front view whose right eye was moved down by hand.
  const uneven: Array<[number, number]> = [
    ...([
      [276, 499],
      [308, 474],
      [352, 489],
      [292, 530],
      [317, 534],
      [342, 527],
    ] as Array<[number, number]>),
    ...([
      [456, 524],
      [506, 505],
      [538, 530],
      [462, 556],
      [494, 565],
      [522, 565],
    ] as Array<[number, number]>),
    ...([
      [408, 568],
      [364, 615],
      [402, 622],
      [440, 615],
      [402, 622],
    ] as Array<[number, number]>),
  ];

  it("leans every line the same way on a tilted head", () => {
    const lean = faceLean(face(tilted));
    expect(lean?.eyes).toBeCloseTo(-10.7, 0);
    expect(lean?.mouth).toBeCloseTo(-8.7, 0);
    expect(lean?.axis).toBeCloseTo(-10.7, 0);
  });

  it("leans the eye line alone when one eye sits lower on an upright face", () => {
    const lean = faceLean(face(uneven));
    expect(lean?.eyes).toBeCloseTo(9.8, 0);
    expect(lean?.mouth).toBe(0);
    expect(Math.abs(lean?.axis ?? 90)).toBeLessThan(3);
  });

  it("says nothing about a face it did not find", () => {
    expect(faceLean(face(tilted, 0.1))).toBeNull();
    expect(faceLean([])).toBeNull();
  });
});

describe("eye openness", () => {
  it("reads how open each eye is from its contour points", () => {
    const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({ score: 1, x: 0, y: 0 }));
    // Contour points of the two open eyes found on a generated front view (image pixels).
    const leftEye = [
      [274, 501],
      [306, 476],
      [350, 488],
      [290, 532],
      [318, 532],
      [347, 526],
    ];
    const rightEye = [
      [457, 491],
      [504, 476],
      [539, 501],
      [460, 523],
      [491, 532],
      [520, 532],
    ];
    leftEye.forEach(([x = 0, y = 0], index) => {
      points[11 + index] = { score: 1, x, y };
    });
    rightEye.forEach(([x = 0, y = 0], index) => {
      points[17 + index] = { score: 1, x, y };
    });

    const open = eyeOpenness(points);
    expect(open.left).toBeCloseTo(56 / 76, 2);
    expect(open.right).toBeCloseTo(56 / 82, 2);
    expect(eyeOpenness([])).toEqual({ left: 0, right: 0 });
  });
});

function faceWithBrows(): DetectedPoint[] {
  const points: DetectedPoint[] = Array.from({ length: 28 }, () => ({ score: 1, x: 500, y: 600 }));
  points[1] = { score: 1, x: 320, y: 560 };
  points[2] = { score: 1, x: 500, y: 700 };
  points[3] = { score: 1, x: 680, y: 560 };
  [11, 12, 13, 14, 15, 16].forEach((index, offset) => {
    points[index] = { score: 1, x: 340 + offset * 24, y: 380 + (offset % 2) * 40 };
  });
  [17, 18, 19, 20, 21, 22].forEach((index, offset) => {
    points[index] = { score: 1, x: 540 + offset * 24, y: 380 + (offset % 2) * 40 };
  });
  points[5] = { score: 1, x: 330, y: 300 };
  points[6] = { score: 1, x: 400, y: 290 };
  points[7] = { score: 1, x: 450, y: 300 };
  points[8] = { score: 1, x: 550, y: 300 };
  points[9] = { score: 1, x: 600, y: 290 };
  points[10] = { score: 1, x: 670, y: 300 };
  return points;
}
