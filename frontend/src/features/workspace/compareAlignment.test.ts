import { describe, expect, it } from "vitest";
import {
  type Frame,
  faceArea,
  frameFromArea,
  frameFromEyes,
  imagePoint,
  type Point,
  panFrame,
  panView,
  presetView,
  type View,
  zoomFrame,
  zoomView,
} from "./compareAlignment";

const pane = { height: 600, width: 620 };

/** Where an image pixel shows, from the middle of the pane: what `imageTransform` tells the browser to draw. */
function onScreen(frame: Frame, view: View, pixel: Point, level = true): Point {
  const angle = level ? -frame.lean : 0;
  const x = pixel.x - frame.anchor.x;
  const y = pixel.y - frame.anchor.y;
  const scale = view.scale / frame.unit;
  return {
    x: (x * Math.cos(angle) - y * Math.sin(angle)) * scale - view.x * view.scale,
    y: (x * Math.sin(angle) + y * Math.cos(angle)) * scale - view.y * view.scale,
  };
}

function expectPoint(actual: Point, expected: Point) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

// A generated front view with level eyes, and a drawing with a small face leaning by 3:4.
const versionSize = { height: 1100, width: 800 };
const versionEyes = { left: { x: 300, y: 600 }, right: { x: 500, y: 600 } };
const version = frameFromEyes(
  { leftEye: { x: 300 / 800, y: 600 / 1100 }, rightEye: { x: 500 / 800, y: 600 / 1100 } },
  versionSize,
  faceArea(versionSize, "front"),
);
const drawingSize = { height: 1000, width: 1000 };
const drawingEyes = { left: { x: 400, y: 300 }, right: { x: 480, y: 360 } };
const drawing = frameFromEyes(
  { leftEye: { x: 0.4, y: 0.3 }, rightEye: { x: 0.48, y: 0.36 } },
  drawingSize,
  faceArea(drawingSize),
);

describe("lining up two faces", () => {
  it("shows the eyes of both pictures at the same place and level", () => {
    for (const preset of ["whole", "eyes"] as const) {
      const view = presetView(preset, version, pane);
      expectPoint(onScreen(drawing, view, drawingEyes.left), onScreen(version, view, versionEyes.left));
      expectPoint(onScreen(drawing, view, drawingEyes.right), onScreen(version, view, versionEyes.right));
    }
  });

  it("keeps the lean of the drawing when it is not levelled, at the same size", () => {
    const view = presetView("eyes", version, pane);
    const left = onScreen(drawing, view, drawingEyes.left, false);
    const right = onScreen(drawing, view, drawingEyes.right, false);
    expect((right.y - left.y) / (right.x - left.x)).toBeCloseTo(0.75, 6);
    expect(Math.hypot(right.x - left.x, right.y - left.y)).toBeCloseTo(view.scale, 6);
  });

  it("does not turn a face that is level up to the accuracy of the detection", () => {
    const size = { height: 1000, width: 1000 };
    const at = (y: number) =>
      frameFromEyes({ leftEye: { x: 0.4, y: 0.5 }, rightEye: { x: 0.6, y } }, size, faceArea(size)).lean;
    expect(at(0.505)).toBe(0);
    expect(at(0.495)).toBe(0);
    expect(at(0.52)).toBeCloseTo(Math.atan2(20, 200), 6);
  });

  it("fits the whole version into the pane", () => {
    const view = presetView("whole", version, pane);
    expectPoint(onScreen(version, view, { x: 400, y: 0 }), { x: 0, y: -300 });
    expectPoint(onScreen(version, view, { x: 400, y: 1100 }), { x: 0, y: 300 });
  });

  it("fits the front view of a four-view sheet, not all four heads", () => {
    const size = { height: 1024, width: 1536 };
    const area = faceArea(size, "turnaround");
    expect(area.width).toBeLessThan(size.width / 3);
    const sheet = frameFromEyes({ leftEye: { x: 0.09, y: 0.5 }, rightEye: { x: 0.17, y: 0.5 } }, size, area);
    const view = presetView("whole", sheet, pane);
    expectPoint(onScreen(sheet, view, { x: area.width / 2, y: 512 }), { x: 0, y: 0 });
    expect((view.scale / sheet.unit) * area.width).toBeLessThanOrEqual(pane.width);
  });

  it("shows a picture without a face whole, next to a whole head", () => {
    const portrait = frameFromArea({ height: 1800, width: 900, x: 0, y: 0 });
    const typical = frameFromArea({ height: 1100, width: 800, x: 0, y: 0 });
    const view = presetView("whole", typical, pane);
    const top = onScreen(portrait, view, { x: 450, y: 0 });
    const bottom = onScreen(portrait, view, { x: 450, y: 1800 });
    expect(top.x).toBeCloseTo(0, 6);
    expect(top.y).toBeGreaterThanOrEqual(-pane.height / 2 - 1);
    expect(bottom.y).toBeLessThanOrEqual(pane.height / 2 + 1);
  });
});

describe("moving and zooming", () => {
  const view = presetView("eyes", version, pane);
  const pointer = { x: 120, y: -80 };

  it("moves both pictures by the distance dragged", () => {
    const moved = panView(view, { x: 30, y: -12 });
    for (const [frame, eye] of [
      [version, versionEyes.left],
      [drawing, drawingEyes.left],
    ] as const) {
      const before = onScreen(frame, view, eye);
      expectPoint(onScreen(frame, moved, eye), { x: before.x + 30, y: before.y - 12 });
    }
  });

  it("zooms both pictures around the pointer", () => {
    const zoomed = zoomView(view, 2, pointer);
    const before = onScreen(version, view, versionEyes.right);
    expectPoint(onScreen(version, zoomed, versionEyes.right), {
      x: pointer.x + (before.x - pointer.x) * 2,
      y: pointer.y + (before.y - pointer.y) * 2,
    });
  });

  it.each([true, false])("finds the pixel under a place of the pane (levelled: %s)", (level) => {
    expectPoint(imagePoint(drawing, view, onScreen(drawing, view, drawingEyes.right, level), level), drawingEyes.right);
  });

  it("stops at a smallest and a largest size without drifting away", () => {
    let far = view;
    for (let i = 0; i < 50; i += 1) far = zoomView(far, 0.5, pointer);
    expect(far.scale).toBeGreaterThan(1);
    expectPoint(panView(zoomView(far, 0.5, pointer), { x: 0, y: 0 }), far);
  });

  // The leaning drawing, levelled and as it is: the distances are the screen's, not the turned picture's.
  it.each([true, false])("moves and zooms one picture on the screen (levelled: %s)", (level) => {
    const before = onScreen(drawing, view, drawingEyes.right, level);
    const moved = panFrame(drawing, view, { x: 25, y: 40 }, level);
    expectPoint(onScreen(moved, view, drawingEyes.right, level), { x: before.x + 25, y: before.y + 40 });

    const zoomed = zoomFrame(drawing, view, 1.5, level, pointer);
    expectPoint(onScreen(zoomed, view, drawingEyes.right, level), {
      x: pointer.x + (before.x - pointer.x) * 1.5,
      y: pointer.y + (before.y - pointer.y) * 1.5,
    });
  });
});
