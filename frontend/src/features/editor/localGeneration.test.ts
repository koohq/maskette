import { afterEach, describe, expect, it, vi } from "vitest";
import { exportLocalMaskBlob, type LocalMaskStroke, maskAreaOf, maskAreaPoints } from "./localGeneration";

const image = { height: 1100, width: 800 };

function mockCanvas() {
  const calls: Array<[name: string, ...args: number[]]> = [];
  const context = {
    arc: (x: number, y: number, radius: number) => calls.push(["arc", x, y, radius]),
    beginPath: () => undefined,
    clearRect: () => undefined,
    fill: () => undefined,
    fillRect: (...args: number[]) => calls.push(["fillRect", ...args]),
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
