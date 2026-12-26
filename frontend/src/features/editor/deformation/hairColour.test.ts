import { describe, expect, it } from "vitest";
import {
  applyHairColour,
  type HairPixels,
  hairTintDifference,
  minHairTintDifference,
  planHairColour,
} from "./hairColour";
import { createDefaultLandmarks, type ManualLandmarks } from "./landmarks";

type Rgb = [number, number, number];

const width = 200;
const height = 275;
const white: Rgb = [255, 255, 255];
const skin: Rgb = [250, 226, 214];
const blush: Rgb = [244, 178, 172];
const iris: Rgb = [40, 90, 200];

const landmarks: ManualLandmarks = {
  ...createDefaultLandmarks(1, 1),
  brows: undefined,
  chin: { x: 0.5, y: 0.75 },
  eyeRegions: {
    left: { radiusBottomY: 0.04, radiusTopY: 0.04, radiusX: 0.08, radiusY: 0.04 },
    right: { radiusBottomY: 0.04, radiusTopY: 0.04, radiusX: 0.08, radiusY: 0.04 },
  },
  leftEye: { x: 0.35, y: 0.5 },
  mouthCenter: { x: 0.5, y: 0.68 },
  mouthLeft: { x: 0.46, y: 0.68 },
  mouthRight: { x: 0.54, y: 0.68 },
  rightEye: { x: 0.65, y: 0.5 },
};

/** Points on the test head, in pixels. */
const at = {
  background: [5, 5],
  blush: [72, 158],
  eye: [70, 137],
  fringe: [100, 90],
  ornament: [135, 80],
  shade: [30, 200],
  skin: [100, 165],
} as const satisfies Record<string, readonly [number, number]>;

/** A head seen from the front: hair around a face, a shaded lock at one side and an ornament on the fringe. */
function head(hair: Rgb, ornament: Rgb = hair): HairPixels {
  const data = new Uint8ClampedArray(width * height * 4);
  const shade = hair.map((channel) => Math.round(channel * 0.6)) as Rgb;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const face = y > 115 && Math.hypot((x - 100) / 55, (y - 140) / 66) < 1;
      let colour = white;
      if (x > 20 && x < 180 && y > 40 && y < 230) colour = x < 40 ? shade : hair;
      if (x > 125 && x < 145 && y > 70 && y < 90) colour = ornament;
      if (face) colour = skin;
      if (face && Math.hypot(x - 72, y - 158) < 9) colour = blush;
      if (Math.hypot((x - 70) / 14, (y - 137) / 9) < 1 || Math.hypot((x - 130) / 14, (y - 137) / 9) < 1) colour = iris;
      data.set([...colour, 255], (y * width + x) * 4);
    }
  }
  return { data, height, width };
}

function pixel(pixels: HairPixels, [x, y]: readonly [number, number]): Rgb {
  const index = (y * width + x) * 4;
  return [pixels.data[index] ?? 0, pixels.data[index + 1] ?? 0, pixels.data[index + 2] ?? 0];
}

function plan(design: HairPixels, front: HairPixels) {
  return planHairColour({ landmarks, pixels: design }, { landmarks, pixels: front });
}

function match(design: HairPixels, front: HairPixels) {
  const found = plan(design, front);
  if (!found) throw new Error("no plan");
  applyHairColour(front, landmarks, found);
  return front;
}

function hue([red, green, blue]: Rgb) {
  return ((Math.atan2(Math.sqrt(3) * (green - blue), 2 * red - green - blue) * 180) / Math.PI + 360) % 360;
}

const violet: Rgb = [150, 80, 160];
const magenta: Rgb = [150, 45, 110];

describe("hair colour", () => {
  it("gives hair that came out redder the hue of the design", () => {
    const front = match(head(violet), head(magenta));
    expect(Math.abs(hue(pixel(front, at.fringe)) - hue(violet))).toBeLessThan(8);
    expect(Math.abs(hue(pixel(front, at.shade)) - hue(violet))).toBeLessThan(8);
  });

  it("keeps the photo's light and shade", () => {
    const front = match(head(violet), head(magenta));
    expect(Math.max(...pixel(front, at.fringe))).toBeCloseTo(150, -1);
    expect(Math.max(...pixel(front, at.shade))).toBeCloseTo(90, -1);
  });

  it("changes nothing but the hair", () => {
    const ornament: Rgb = [240, 200, 40];
    const front = match(head(violet, ornament), head(magenta, ornament));
    expect(pixel(front, at.background)).toEqual(white);
    expect(pixel(front, at.skin)).toEqual(skin);
    expect(pixel(front, at.blush)).toEqual(blush);
    expect(pixel(front, at.eye)).toEqual(iris);
    expect(pixel(front, at.ornament)).toEqual(ornament);
  });

  it("moves silver hair that turned lavender back to blue", () => {
    const front = match(head([222, 230, 246]), head([222, 216, 234]));
    const [red, green, blue] = pixel(front, at.fringe);
    expect(green).toBeGreaterThan(red);
    expect(blue).toBeGreaterThan(green);
    expect(pixel(front, at.background)).toEqual(white);
  });

  it("reads hair the colour of skin, not the ribbon on it", () => {
    const cream: Rgb = [240, 226, 218];
    const navy: Rgb = [30, 36, 66];
    const front = match(head(cream, navy), head([226, 208, 190], navy));
    const [red, , blue] = pixel(front, at.fringe);
    expect(red).toBeGreaterThan(blue);
    expect(pixel(front, at.ornament)).toEqual(navy);
    expect(pixel(front, at.skin)).toEqual(skin);
  });

  it("finds no difference between the same colours", () => {
    const found = plan(head(violet), head(violet));
    expect(found && hairTintDifference(found)).toBeLessThan(minHairTintDifference);
  });

  it("does not take two different hair colours for one", () => {
    expect(plan(head([70, 150, 90]), head(magenta))).toBeNull();
  });
});
