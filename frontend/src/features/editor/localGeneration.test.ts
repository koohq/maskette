import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exportLocalMaskBlob,
  hasLocalMaskPaint,
  type LocalMaskStroke,
  maskAreaOf,
  maskAreaPoints,
} from "./localGeneration";

const image = { height: 1100, width: 800 };

function mockCanvas(alpha = 0) {
  const calls: Array<[name: string, ...args: number[]]> = [];
  const context = {
    arc: (x: number, y: number, radius: number) => calls.push(["arc", x, y, radius]),
    beginPath: () => undefined,
    clearRect: () => undefined,
    fill: () => undefined,
    fillRect: (...args: number[]) => calls.push(["fillRect", ...args]),
    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, alpha]) }),
    lineTo: (x: number, y: number) => calls.push(["lineTo", x, y]),
    moveTo: () => undefined,
    stroke: () => undefined,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob(["mask"])));
  return calls;
}

describe("rectangles in the mask", () => {
  afterEach(() => vi.restoreAllMocks());

  it("comes back as the same whole pixels, whatever the shares round to", () => {
    for (let left = 0; left < image.width; left += 7) {
      const area = { left, top: left + 1, width: image.width - left, height: 105 };
      const stroke: LocalMaskStroke = {
        id: "a",
        mode: "brush",
        points: maskAreaPoints(area, image),
        radius: 0,
        shape: "rect",
      };
      expect(maskAreaOf(stroke, image)).toEqual(area);
    }
  });

  it("fills exactly the area in the mask that is sent", async () => {
    const calls = mockCanvas();
    const area = { left: 181, top: 447, width: 419, height: 113 };
    await exportLocalMaskBlob(
      [{ id: "a", mode: "brush", points: maskAreaPoints(area, image), radius: 0, shape: "rect" }],
      image.width,
      image.height,
    );
    expect(calls).toEqual([["fillRect", 181, 447, 419, 113]]);
  });

  it("paints nothing for a rectangle whose numbers do not fit", async () => {
    const calls = mockCanvas();
    await exportLocalMaskBlob([{ id: "a", mode: "brush", points: [], radius: 0, shape: "rect" }], 800, 1100);
    expect(calls).toEqual([]);
  });

  it("still draws strokes from drafts saved before rectangles", async () => {
    const calls = mockCanvas();
    const saved: LocalMaskStroke = {
      id: "local-mask-1",
      mode: "brush",
      points: [
        { x: 0.25, y: 0.5 },
        { x: 0.5, y: 0.5 },
      ],
      radius: 36,
    };
    await exportLocalMaskBlob([saved], image.width, image.height);
    expect(calls).toEqual([
      ["arc", 200, 550, 36],
      ["lineTo", 400, 550],
    ]);
    expect(maskAreaOf(saved, image)).toBeNull();
  });
});

describe("whether anything is painted", () => {
  const eyes: LocalMaskStroke = {
    id: "eyes",
    mode: "brush",
    points: maskAreaPoints({ left: 200, top: 440, width: 400, height: 110 }, { height: 1024, width: 1024 }),
    radius: 0,
    shape: "rect",
  };
  const erased: LocalMaskStroke = { id: "erased", mode: "erase", points: [{ x: 0.5, y: 0.5 }], radius: 36 };

  afterEach(() => vi.restoreAllMocks());

  it("draws the eraser as small as the picture it is checked on", () => {
    const calls = mockCanvas(255);
    // Checked on 256 pixels instead of 1024. At its full 36 pixels the eraser would wipe out the whole area.
    expect(hasLocalMaskPaint([eyes, erased], { height: 1024, width: 1024 })).toBe(true);
    expect(calls).toEqual([
      ["fillRect", 50, 110, 100, 27.5],
      ["arc", 128, 128, 9],
    ]);
  });

  it("says no when the eraser left nothing", () => {
    mockCanvas(0);
    expect(hasLocalMaskPaint([eyes, erased], { height: 1024, width: 1024 })).toBe(false);
  });

  it("needs a stroke that paints", () => {
    expect(hasLocalMaskPaint([], image)).toBe(false);
    expect(hasLocalMaskPaint([{ ...eyes, points: [] }], image)).toBe(false);
    expect(hasLocalMaskPaint([eyes], image)).toBe(true);
  });
});
