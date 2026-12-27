import { afterEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ detect: vi.fn(), run: vi.fn(), session: vi.fn(), face: vi.fn() }));
vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: vi.fn().mockResolvedValue({}) },
  FaceDetector: { createFromOptions: mock.face },
}));
vi.mock("onnxruntime-web/wasm", () => ({
  env: { wasm: {} },
  InferenceSession: { create: mock.session },
  Tensor: class {},
}));
afterEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
async function prepare(detections: unknown[]) {
  mock.detect.mockReturnValue({ detections });
  mock.face.mockResolvedValue({ detect: mock.detect });
  mock.session.mockResolvedValue({ inputNames: ["input"], outputNames: ["output"], run: mock.run });
  const image = new Image();
  Object.defineProperty(image, "naturalWidth", { value: 640 });
  Object.defineProperty(image, "naturalHeight", { value: 480 });
  const implementation = await import("./animeLandmarkDetector");
  return { image, ...implementation };
}
const face = { boundingBox: { originX: 180, originY: 80, width: 240, height: 300 }, categories: [{ score: 0.9 }] };
it("finding no face never reaches landmark inference", async () => {
  const { image, detectAnimeLandmarks } = await prepare([]);
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).resolves.toBeNull();
  expect(mock.run).not.toHaveBeenCalled();
});
it("a detector failure cannot enable the centered-crop editor fallback", async () => {
  const { image, detectAnimeLandmarks } = await prepare([]);
  mock.face.mockRejectedValue(new Error("face model unavailable"));
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).resolves.toBeNull();
  expect(mock.run).not.toHaveBeenCalled();
});
it("the face detector gets a plain canvas, not MediaPipe's default OffscreenCanvas", async () => {
  // WebKitGTK cannot make WebGL on an OffscreenCanvas, and MediaPipe needs WebGL even on the CPU.
  const { image, detectAnimeLandmarks } = await prepare([]);
  await detectAnimeLandmarks(image, new AbortController().signal, true);
  expect(mock.face).toHaveBeenCalledTimes(1);
  expect(mock.face.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ canvas: expect.any(HTMLCanvasElement) }));
});
it("a single detected face reaches landmark inference", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  // getContext is overloaded and spyOn types it by its last (webgpu) signature, so the 2D stub is cast through never.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }),
  } as unknown as never);
  mock.run.mockRejectedValue(new Error("inference reached"));
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).rejects.toThrow("inference reached");
  expect(mock.run).toHaveBeenCalledTimes(1);
});
const heatmaps = (peak: number) => {
  const data = new Float32Array(28 * 64 * 64);
  for (let joint = 0; joint < 28; joint += 1) data[joint * 64 * 64 + 32 * 64 + 32] = peak;
  return { output: { data } };
};
function stubCanvas() {
  // getContext is overloaded and spyOn types it by its last (webgpu) signature, so the 2D stub is cast through never.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }),
  } as unknown as never);
}
it("a false hit the detector prefers loses to the box the landmark model fits better", async () => {
  const hair = { boundingBox: { originX: 40, originY: 10, width: 200, height: 200 }, categories: [{ score: 0.9 }] };
  const real = { boundingBox: { originX: 300, originY: 260, width: 200, height: 200 }, categories: [{ score: 0.3 }] };
  const { image, detectAnimeLandmarks } = await prepare([hair, real]);
  stubCanvas();
  mock.run.mockResolvedValueOnce(heatmaps(0.1)).mockResolvedValueOnce(heatmaps(0.9));
  const result = await detectAnimeLandmarks(image, new AbortController().signal, true);
  expect(mock.run).toHaveBeenCalledTimes(2);
  expect(result?.debug.faceBox).toMatchObject({ x: 300, y: 260 });
});
it("a box the landmark model cannot fit is not accepted", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run.mockResolvedValue(heatmaps(0.1));
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).resolves.toBeNull();
});
it("two separate faces that both fit well stay ambiguous", async () => {
  const other = { boundingBox: { originX: 500, originY: 80, width: 120, height: 150 }, categories: [{ score: 0.8 }] };
  const { image, detectAnimeLandmarks } = await prepare([
    { ...face, boundingBox: { originX: 20, originY: 80, width: 240, height: 300 } },
    other,
  ]);
  stubCanvas();
  mock.run.mockResolvedValue(heatmaps(0.95));
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).resolves.toBeNull();
});
/**
 * Heat maps of a face with its eyes 20 cells apart and the mouth and the chin (2) below them; every point but the chin
 * peaks at `peak`. Turned over, the eyes swap sides and the mouth and the chin are above them.
 */
const faceHeatmaps = (peak: number, chin: number, turnedOver = false) => {
  const data = new Float32Array(28 * 64 * 64);
  const way = turnedOver ? -1 : 1;
  for (let joint = 0; joint < 28; joint += 1) {
    const x = 32 + way * (joint >= 11 && joint <= 16 ? -10 : joint >= 17 && joint <= 22 ? 10 : 0);
    const y = 28 + way * (joint === 2 ? 20 : joint >= 24 ? 12 : 0);
    data[joint * 64 * 64 + y * 64 + x] = joint === 2 ? chin : peak;
  }
  return { output: { data } };
};
for (const singleFace of [true, false]) {
  const mode = singleFace ? "single-face mode" : "the editor";
  it(`a crop that cut the chin off is fitted again around the eyes in ${mode}`, async () => {
    const { image, detectAnimeLandmarks } = await prepare([face]);
    stubCanvas();
    mock.run.mockResolvedValueOnce(faceHeatmaps(0.8, 0.04)).mockResolvedValueOnce(faceHeatmaps(0.95, 0.95));
    const result = await detectAnimeLandmarks(image, new AbortController().signal, singleFace);
    expect(mock.run).toHaveBeenCalledTimes(2);
    // Twice the distance between the eyes: 20 of the 64 cells of a 354 px crop.
    expect(result?.debug.faceBox.width).toBeCloseTo(2 * (20 / 64) * 354, 0);
    expect(result?.debug.points[2]?.score).toBeCloseTo(0.95);
  });
}
it("the first fit stays when the second one is no better", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run.mockResolvedValueOnce(faceHeatmaps(0.8, 0.04)).mockResolvedValueOnce(faceHeatmaps(0.5, 0.5));
  const result = await detectAnimeLandmarks(image, new AbortController().signal, true);
  expect(mock.run).toHaveBeenCalledTimes(2);
  expect(result?.debug.faceBox).toMatchObject({ x: 180, y: 80, width: 240 });
});
it("a face that was found whole is fitted once", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run.mockResolvedValue(faceHeatmaps(0.9, 0.9));
  await detectAnimeLandmarks(image, new AbortController().signal, true);
  expect(mock.run).toHaveBeenCalledTimes(1);
});
it("a chin still cut off after the second fit gets a third, and no more", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  for (const peak of [0.7, 0.8, 0.9, 0.95]) mock.run.mockResolvedValueOnce(faceHeatmaps(peak, 0.04));
  const result = await detectAnimeLandmarks(image, new AbortController().signal, false);
  expect(mock.run).toHaveBeenCalledTimes(3);
  expect(result?.debug.points[0]?.score).toBeCloseTo(0.9);
});
const hairBoxes = [
  { boundingBox: { originX: 40, originY: 10, width: 120, height: 120 }, categories: [{ score: 0.9 }] },
  { boundingBox: { originX: 400, originY: 10, width: 120, height: 120 }, categories: [{ score: 0.5 }] },
];
for (const singleFace of [true, false]) {
  const mode = singleFace ? "single-face mode" : "the editor";
  it(`the middle of the picture is tried when every box sits on hair in ${mode}`, async () => {
    const { image, detectAnimeLandmarks } = await prepare(hairBoxes);
    stubCanvas();
    mock.run
      .mockResolvedValueOnce(heatmaps(0.1))
      .mockResolvedValueOnce(heatmaps(0.2))
      .mockResolvedValueOnce(faceHeatmaps(0.9, 0.9));
    const result = await detectAnimeLandmarks(image, new AbortController().signal, singleFace);
    expect(mock.run).toHaveBeenCalledTimes(3);
    const box = result?.debug.faceBox;
    expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(320);
    expect(result?.debug.candidates?.map(({ quality }) => Number(quality.toFixed(1)))).toEqual([0.1, 0.2, 0.9]);
  });
}
it("a larger, higher box in the middle is tried when the first one does not fit", async () => {
  const { image, detectAnimeLandmarks } = await prepare(hairBoxes);
  stubCanvas();
  for (const peak of [0.1, 0.2, 0.3]) mock.run.mockResolvedValueOnce(heatmaps(peak));
  mock.run.mockResolvedValueOnce(faceHeatmaps(0.9, 0.9));
  const result = await detectAnimeLandmarks(image);
  expect(mock.run).toHaveBeenCalledTimes(4);
  const [first, second] = result?.debug.candidates?.slice(2).map(({ box }) => box) ?? [];
  const middle = (box: typeof first) => (box?.y ?? 0) + (box?.height ?? 0) / 2;
  expect(second?.width).toBeGreaterThan(first?.width ?? 0);
  expect(middle(second)).toBeLessThan(middle(first));
  expect(result?.debug.faceBox).toMatchObject(second ?? {});
});
it("the middle is that of the region of interest", async () => {
  const { image, detectAnimeLandmarks } = await prepare(hairBoxes);
  stubCanvas();
  mock.run.mockResolvedValueOnce(heatmaps(0.1)).mockResolvedValueOnce(faceHeatmaps(0.9, 0.9));
  const panel = { height: 480, width: 160, x: 0, y: 0 };
  const result = await detectAnimeLandmarks(image, new AbortController().signal, true, panel);
  const box = result?.debug.faceBox;
  expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(80);
  expect(box?.width).toBeLessThan(160);
});
it("the editor stops at the first box that fits", async () => {
  const { image, detectAnimeLandmarks } = await prepare([...hairBoxes, face]);
  stubCanvas();
  mock.run.mockResolvedValue(faceHeatmaps(0.9, 0.9));
  await detectAnimeLandmarks(image);
  expect(mock.run).toHaveBeenCalledTimes(1);
});
it("a box that fits only so-so does not keep the editor from trying the others", async () => {
  const { image, detectAnimeLandmarks } = await prepare([...hairBoxes, face]);
  stubCanvas();
  for (const quality of [0.5, 0.2, 0.9]) mock.run.mockResolvedValueOnce(faceHeatmaps(quality, quality));
  const result = await detectAnimeLandmarks(image);
  expect(mock.run).toHaveBeenCalledTimes(3);
  // The largest box is tried first; the last one fits.
  expect(result?.debug.faceBox).toMatchObject({ x: 400, y: 10, width: 120 });
});
it("a so-so fit still counts when no other box fits better", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run.mockResolvedValue(faceHeatmaps(0.2, 0.2)).mockResolvedValueOnce(faceHeatmaps(0.5, 0.5));
  const result = await detectAnimeLandmarks(image);
  expect(result?.debug.faceBox).toMatchObject({ x: 180, y: 80, width: 240 });
});
for (const singleFace of [true, false]) {
  const mode = singleFace ? "single-face mode" : "the editor";
  it(`hair read as an upside-down face loses to a weaker upright one in ${mode}`, async () => {
    const { image, detectAnimeLandmarks } = await prepare([face]);
    stubCanvas();
    mock.run
      .mockResolvedValue(faceHeatmaps(0.1, 0.1))
      .mockResolvedValueOnce(faceHeatmaps(0.5, 0.5, true))
      // Fitted again around the eyes, which finds nothing here; then the middle of the picture.
      .mockResolvedValueOnce(faceHeatmaps(0.1, 0.1))
      .mockResolvedValueOnce(faceHeatmaps(0.48, 0.48));
    const result = await detectAnimeLandmarks(image, new AbortController().signal, singleFace);
    expect(result?.controls.chin.y).toBeGreaterThan(result?.controls.leftEye.y ?? 1);
  });
  it(`an upside-down face that fits only so-so is no face in ${mode}`, async () => {
    const { image, detectAnimeLandmarks } = await prepare([face]);
    stubCanvas();
    mock.run.mockResolvedValue(faceHeatmaps(0.5, 0.5, true));
    await expect(detectAnimeLandmarks(image, new AbortController().signal, singleFace)).resolves.toBeNull();
  });
}
it("a picture that really is upside down keeps its face", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run.mockResolvedValue(faceHeatmaps(0.85, 0.85, true));
  const result = await detectAnimeLandmarks(image);
  expect(result?.controls.chin.y).toBeLessThan(result?.controls.leftEye.y ?? 0);
});
it("a face read upside down is fitted again around its eyes, and turns upright even when the fit is a little weaker", async () => {
  const { image, detectAnimeLandmarks } = await prepare([face]);
  stubCanvas();
  mock.run
    .mockResolvedValue(faceHeatmaps(0.1, 0.1))
    .mockResolvedValueOnce(faceHeatmaps(0.5, 0.5, true))
    .mockResolvedValueOnce(faceHeatmaps(0.48, 0.48));
  const result = await detectAnimeLandmarks(image);
  expect(result?.controls.chin.y).toBeGreaterThan(result?.controls.leftEye.y ?? 1);
  // Twice the distance between the eyes: 20 of the 64 cells of a 354 px crop.
  expect(result?.debug.faceBox.width).toBeCloseTo(2 * (20 / 64) * 354, 0);
});
it("points that fit nowhere are no face, in single-face mode and in the editor", async () => {
  const { image, detectAnimeLandmarks } = await prepare(hairBoxes);
  stubCanvas();
  mock.run.mockResolvedValue(heatmaps(0.1));
  await expect(detectAnimeLandmarks(image, new AbortController().signal, true)).resolves.toBeNull();
  await expect(detectAnimeLandmarks(image)).resolves.toBeNull();
});
