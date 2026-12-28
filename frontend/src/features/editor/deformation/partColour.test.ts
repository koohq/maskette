import { describe, expect, it } from "vitest";
import { type Oklab, toOklab } from "./oklab";
import {
  type PartPaint,
  type PartPixels,
  type PartStroke,
  partColourCss,
  pickPartColour,
  recolourParts,
} from "./partColour";

type Rgb = [number, number, number];

const width = 120;
const height = 80;
const hair: Rgb = [232, 214, 190];
const copper: Rgb = [176, 128, 76];
const copperShade: Rgb = [112, 80, 46];
const gold: Rgb = [235, 208, 112];
const line: Rgb = [40, 24, 20];
const shine: Rgb = [255, 255, 255];

/** Hair all over, with an ornament at x 40 to 80, y 20 to 60, whose lower half may lie in shade. */
function picture(ornament: Rgb, shade: Rgb = ornament): PartPixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x >= 40 && x < 80 && y >= 20 && y < 60;
      data.set([...(inside ? (y < 40 ? ornament : shade) : hair), 255], (y * width + x) * 4);
    }
  }
  return { data, height, width };
}

function colourAt({ data }: PartPixels, x: number, y: number): Rgb {
  const at = (y * width + x) * 4;
  return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
}

function lab([red, green, blue]: Rgb): Oklab {
  const out = { a: 0, b: 0, l: 0 };
  toOklab(red, green, blue, out);
  return out;
}

const hue = (colour: Rgb) => (Math.atan2(lab(colour).b, lab(colour).a) * 180) / Math.PI;

/** Over the whole ornament and well into the hair on both sides. */
const loose: PartStroke = { points: [30, 90, 90, 30].map((x, index) => ({ x, y: index < 2 ? 30 : 50 })), radius: 14 };
const onOrnament: PartStroke = { ...loose, points: [{ x: 60, y: 30 }, ...loose.points] };

/** Paints the whole ornament in gold, unless told otherwise. */
function recolour(front: PartPixels, paint: Partial<PartPaint> = {}, ...later: Array<Partial<PartPaint>>) {
  const out: PartPixels = { ...front, data: new Uint8ClampedArray(front.data.length) };
  recolourParts(
    front,
    [paint, ...later].map((each) => ({
      light: 1,
      range: 1,
      strokes: [onOrnament],
      target: lab(gold),
      tint: 1,
      ...each,
    })),
    out,
  );
  return out;
}

function expectClose(actual: Rgb, wanted: Rgb, within = 3) {
  actual.forEach((channel, index) => {
    expect(Math.abs(channel - (wanted[index] ?? 0))).toBeLessThanOrEqual(within);
  });
}

describe("recolouring a painted part", () => {
  it("gives the part the picked colour and leaves the hair under a loose stroke as it was", () => {
    const front = picture(copper);
    const result = recolour(front);
    expectClose(colourAt(result, 60, 30), gold);
    expect(colourAt(result, 34, 30)).toEqual(hair);
    expect(colourAt(result, 88, 50)).toEqual(hair);
    expect(colourAt(result, 5, 5)).toEqual(hair);
  });

  it("changes nothing outside the paint, also where the colour is the same", () => {
    const front = picture(copper);
    const result = recolour(front, { strokes: [{ points: [{ x: 50, y: 40 }], radius: 6 }] });
    expectClose(colourAt(result, 50, 40), gold);
    expect(colourAt(result, 70, 40)).toEqual(copper);
  });

  it("fades out where the part goes on without paint, and nowhere else", () => {
    const front = picture(copper);
    // The left half of the ornament, and past its left, upper and lower edges.
    const half: PartStroke = { points: [{ x: 45, y: 40 }], radius: 20 };
    const result = recolour(front, { strokes: [half] });
    const green = Array.from({ length: 26 }, (_, index) => colourAt(result, 40 + index, 40)[1]);
    expectClose(colourAt(result, 40, 40), gold);
    expect(green.at(-1)).toBe(copper[1]);
    const steps = green.slice(1).map((value, index) => (green[index] ?? 0) - value);
    // From gold to copper is 80; the outline of a brush would take all of it at once.
    expect(Math.max(...steps)).toBeLessThan(15);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);

    // Going on over the rest takes the seam away again.
    const both = recolour(front, { strokes: [half, { points: [{ x: 60, y: 40 }], radius: 40 }] });
    expectClose(colourAt(both, 60, 40), gold);
  });

  it("takes a darker part of the same hue along, or leaves it, as the range says", () => {
    const front = picture(copper, copperShade);
    expect(colourAt(recolour(front, { range: 0.3 }), 60, 50)).toEqual(copperShade);
    expectClose(colourAt(recolour(front, { range: 0.3 }), 60, 30), gold);
    expect(colourAt(recolour(front, { range: 1 }), 60, 50)).not.toEqual(copperShade);
  });

  it("keeps the shaded side darker, in the new hue", () => {
    const front = picture(copper, copperShade);
    const result = recolour(front, { light: 0 });
    const lit = colourAt(result, 60, 30);
    const shaded = colourAt(result, 60, 50);
    expect(lab(shaded).l).toBeCloseTo(lab(copperShade).l, 0);
    expect(lab(lit).l - lab(shaded).l).toBeGreaterThan(12);
    expect(Math.abs(hue(lit) - hue(gold))).toBeLessThan(4);
    expect(Math.abs(hue(shaded) - hue(gold))).toBeLessThan(4);
  });

  it("goes only as far as asked", () => {
    const front = picture(copper);
    expect(colourAt(recolour(front, { light: 0, tint: 0 }), 60, 30)).toEqual(copper);
    const half = lab(colourAt(recolour(front, { light: 0.5 }), 60, 30));
    expect(half.l).toBeCloseTo((lab(copper).l + lab(gold).l) / 2, 0);
  });

  it("starts from the picture as it was, so painting twice changes no more than once", () => {
    const front = picture(copper, copperShade);
    expect(recolour(front, { strokes: [onOrnament, onOrnament] }).data).toEqual(recolour(front).data);
  });

  it("puts a later colour over an earlier one", () => {
    const front = picture(copper);
    const result = recolour(front, {}, { strokes: [{ points: [{ x: 50, y: 40 }], radius: 6 }], target: lab(line) });
    expectClose(colourAt(result, 50, 40), line, 6);
    expectClose(colourAt(result, 70, 40), gold);
  });

  it("darkens and lightens nearly black parts without colouring their noise", () => {
    const front = picture([12, 9, 10]);
    const [red, green, blue] = colourAt(recolour(front, { target: lab([120, 120, 120]) }), 60, 30);
    expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(12);
    expectClose(colourAt(recolour(picture(copper), { target: lab([12, 9, 10]) }), 60, 30), [12, 9, 10], 6);
  });

  it("ignores a stroke that begins outside the picture", () => {
    const front = picture(copper);
    expect(recolour(front, { strokes: [{ points: [{ x: -5, y: 30 }], radius: 60 }] }).data).toEqual(front.data);
  });
});

describe("picking a colour on the design", () => {
  it("takes the flat colour around the spot, not the outline or the highlight beside it", () => {
    const design = picture(gold);
    for (let y = 20; y < 60; y++) {
      design.data.set([...line, 255], (y * width + 57) * 4);
      design.data.set([...shine, 255], (y * width + 63) * 4);
    }
    const picked = pickPartColour(design, { x: 60, y: 30 });
    expect(picked).not.toBeNull();
    expectClose((picked ? partColourCss(picked) : "").match(/\d+/g)?.map(Number) as Rgb, gold, 1);
  });

  it("still reads a line that is thinner than the spot", () => {
    const design = picture(gold);
    for (let x = 0; x < 4; x++) design.data.set([...line, 255], (30 * width + 58 + x) * 4);
    expect(pickPartColour(design, { x: 60, y: 30 })).not.toBeNull();
  });

  it("finds none outside the picture", () => {
    expect(pickPartColour(picture(gold), { x: width, y: 5 })).toBeNull();
    expect(pickPartColour(picture(gold), { x: 5, y: -1 })).toBeNull();
  });
});
