import { type Detection, FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import * as ort from "onnxruntime-web/wasm";
import ortWasmThreadedUrl from "../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";
import { publicUrl } from "../../../ui/publicUrl";
import {
  type DetectedPoint,
  decodeHrnetHeatmaps,
  expandFaceBox,
  type FaceBox,
  isFaceUpright,
  mapAnimePointsToManualLandmarks,
  normalizeAnimeDetailPoints,
  refitFaceBox,
} from "./animeLandmarkMapping";
import type { LandmarkPoint, ManualLandmarks } from "./landmarks";

const mediaPipeWasmUrl = publicUrl("/mediapipe-wasm");
const mediaPipeFaceModelUrl = publicUrl("/models/blaze_face_short_range.tflite");
const hrnetModelUrl = publicUrl("/models/anime-face-hrnetv2-int8.onnx");
const modelSize = 256;
/**
 * The face detector's own ranking is not trusted: on flat illustrations it prefers hair. Several boxes are tried until
 * the landmark model fits one well enough; single-face mode tries them all and takes the best.
 */
const maxFaceCandidates = 4;
const minLandmarkQuality = 0.45;
/**
 * From here on a fit is clear: no other box is tried, and an upside-down face is believed. Hair read as an upside-down
 * face reached 0.51 at most, and pictures that really were turned over mostly 0.7-0.9.
 */
const clearLandmarkQuality = 0.6;
const ambiguousQuality = 0.8;
/** The first refit can still cut the chin off when an eye was read a little to one side; the second one corrects that. */
const maxRefits = 2;
const imageNetMean = [0.485, 0.456, 0.406] as const;
const imageNetStd = [0.229, 0.224, 0.225] as const;

let faceDetectorPromise: Promise<FaceDetector> | null = null;
let ortPromise: Promise<typeof ort> | null = null;
const hrnetSessionPromises = new Map<string, Promise<HrnetRuntime>>();
let hrnetRunQueue: Promise<unknown> = Promise.resolve();

type OrtModule = typeof ort;
type HrnetProvider = "wasm";

type HrnetRuntime = {
  provider: HrnetProvider;
  session: ort.InferenceSession;
};

export type AnimeLandmarkDebugBox = FaceBox & {
  score?: number;
};

export type AnimeLandmarkDebugInfo = {
  detectionMs: number;
  faceBox: AnimeLandmarkDebugBox;
  hrnetBox: AnimeLandmarkDebugBox;
  hrnetProvider: HrnetProvider;
  imageHeight: number;
  imageWidth: number;
  points: Array<DetectedPoint & { index: number }>;
  /** Every face box that was tried, with how well the landmark model fitted it. */
  candidates?: Array<{ box: FaceBox; detectorScore: number; quality: number }> | undefined;
};

export type AnimeLandmarkDetection = {
  controls: ManualLandmarks;
  debug: AnimeLandmarkDebugInfo;
  details: LandmarkPoint[];
};

export type AnimeFaceBoxDetection = {
  box: FaceBox;
  imageHeight: number;
  imageWidth: number;
  score: number;
  usedFallback: boolean;
};

function getImageSize(image: HTMLImageElement) {
  return {
    height: image.naturalHeight || image.height || 1,
    width: image.naturalWidth || image.width || 1,
  };
}

function detectionScore(detection: Detection) {
  return detection.categories?.[0]?.score ?? 0;
}

function detectionToBox(detection: Detection): FaceBox | null {
  const box = detection.boundingBox;
  if (!box || box.width <= 0 || box.height <= 0) return null;

  return {
    height: box.height,
    width: box.width,
    x: box.originX,
    y: box.originY,
  };
}

function rankFaceBoxes(detections: readonly Detection[]) {
  return detections
    .map((detection) => ({ box: detectionToBox(detection), score: detectionScore(detection) }))
    .filter((entry): entry is { box: FaceBox; score: number } => Boolean(entry.box))
    .sort(
      (left, right) => right.score * right.box.width * right.box.height - left.score * left.box.width * left.box.height,
    );
}

function pickFaceBox(detections: readonly Detection[]) {
  return rankFaceBoxes(detections)[0] ?? null;
}

function overlap(a: FaceBox, b: FaceBox) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / Math.min(a.width * a.height, b.width * b.height);
}

/** Drop boxes that mostly lie inside a better ranked one: the detector often reports one face several times. */
function distinctFaceBoxes(ranked: ReturnType<typeof rankFaceBoxes>) {
  const kept: typeof ranked = [];
  for (const entry of ranked) {
    if (kept.length >= maxFaceCandidates) break;
    if (kept.every((other) => overlap(entry.box, other.box) < 0.6)) kept.push(entry);
  }
  return kept;
}

type CentredBoxShape = { centreY: number; height: number; width: number };

/**
 * Centred boxes for when the detector finds no face, best guess first; the sizes and the centre are shares of the
 * picture. Tall hair and ribbons push the face below the middle of the head, and a crop that sits too high takes them
 * in: it reads a ribbon as an eye, or the whole face upside down. The first box is where the faces of 142 generated
 * heads were: centred 60% down, 53% of the width and 38% of the height. The second one stays for a face that fills more
 * of the picture.
 */
const centredBoxShapes: readonly [CentredBoxShape, ...CentredBoxShape[]] = [
  { centreY: 0.6, height: 0.46, width: 0.55 },
  { centreY: 0.43, height: 0.68, width: 0.78 },
];

function createCentredFaceBox(area: FaceBox, shape: CentredBoxShape): { box: FaceBox; score: number } {
  const width = Math.max(1, area.width);
  const height = Math.max(1, area.height);
  const size = Math.min(width * shape.width, height * shape.height);

  return {
    box: {
      height: size,
      width: size,
      x: area.x + (width - size) / 2,
      y: area.y + Math.max(0, height * shape.centreY - size / 2),
    },
    score: 0,
  };
}

/** Whether a detected face box belongs to the region, judged by where its centre falls. */
function isBoxInsideRegion(box: FaceBox, region: FaceBox) {
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  return (
    centerX >= region.x &&
    centerX <= region.x + region.width &&
    centerY >= region.y &&
    centerY <= region.y + region.height
  );
}

async function getFaceDetector() {
  faceDetectorPromise ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(mediaPipeWasmUrl);
    return FaceDetector.createFromOptions(vision, {
      baseOptions: {
        delegate: "CPU",
        modelAssetPath: mediaPipeFaceModelUrl,
      },
      // MediaPipe needs a WebGL context even on the CPU, and by default makes it on an OffscreenCanvas. WebKitGTK
      // (the Linux webview) has no WebGL there, so the detector failed to start; a plain canvas works everywhere.
      canvas: document.createElement("canvas"),
      minDetectionConfidence: 0.15,
      runningMode: "IMAGE",
    });
  })().catch((error: unknown) => {
    faceDetectorPromise = null;
    throw error;
  });

  return faceDetectorPromise;
}

async function getOrt() {
  ortPromise ??= Promise.resolve()
    .then(() => {
      ort.env.wasm.numThreads = 1;
      (ort.env.wasm as unknown as { wasmPaths: { wasm: string } }).wasmPaths = {
        wasm: ortWasmThreadedUrl,
      };
      return ort;
    })
    .catch((error: unknown) => {
      ortPromise = null;
      throw error;
    });

  return ortPromise;
}

async function getHrnetSession(modelUrl = hrnetModelUrl) {
  let sessionPromise = hrnetSessionPromises.get(modelUrl);
  if (!sessionPromise) {
    sessionPromise = (async (): Promise<HrnetRuntime> => {
      const ortRuntime = await getOrt();
      const session = await ortRuntime.InferenceSession.create(modelUrl, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      console.info("Anime landmark HRNet initialized with wasm");
      return { provider: "wasm", session };
    })().catch((error: unknown) => {
      hrnetSessionPromises.delete(modelUrl);
      console.warn("Anime landmark HRNet wasm initialization failed", error);
      throw error;
    });
    hrnetSessionPromises.set(modelUrl, sessionPromise);
  }

  return sessionPromise;
}

export async function warmupAnimeLandmarkDetector() {
  await Promise.allSettled([getFaceDetector(), getOrt(), getHrnetSession()]);
}

export const warmupAnimeLandmarkModels = warmupAnimeLandmarkDetector;

function preprocessCrop(image: HTMLImageElement, box: FaceBox, ort: OrtModule) {
  const canvas = document.createElement("canvas");
  canvas.width = modelSize;
  canvas.height = modelSize;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Unable to create landmark crop canvas");
  }

  const { height: imageHeight, width: imageWidth } = getImageSize(image);
  const srcX = Math.max(0, box.x);
  const srcY = Math.max(0, box.y);
  const srcRight = Math.min(imageWidth, box.x + box.width);
  const srcBottom = Math.min(imageHeight, box.y + box.height);
  const srcWidth = Math.max(1, srcRight - srcX);
  const srcHeight = Math.max(1, srcBottom - srcY);
  const dstX = ((srcX - box.x) / box.width) * modelSize;
  const dstY = ((srcY - box.y) / box.height) * modelSize;
  const dstWidth = (srcWidth / box.width) * modelSize;
  const dstHeight = (srcHeight / box.height) * modelSize;

  context.fillStyle = "#fff";
  context.fillRect(0, 0, modelSize, modelSize);
  context.drawImage(image, srcX, srcY, srcWidth, srcHeight, dstX, dstY, dstWidth, dstHeight);

  const pixels = context.getImageData(0, 0, modelSize, modelSize).data;
  const input = new Float32Array(3 * modelSize * modelSize);

  for (let y = 0; y < modelSize; y += 1) {
    for (let x = 0; x < modelSize; x += 1) {
      const pixelOffset = (y * modelSize + x) * 4;
      const tensorOffset = y * modelSize + x;
      const planeSize = modelSize * modelSize;
      // getImageData returns modelSize² RGBA pixels, so every read below is in range.
      const red = (pixels[pixelOffset] ?? 0) / 255;
      const green = (pixels[pixelOffset + 1] ?? 0) / 255;
      const blue = (pixels[pixelOffset + 2] ?? 0) / 255;
      input[tensorOffset] = (red - imageNetMean[0]) / imageNetStd[0];
      input[planeSize + tensorOffset] = (green - imageNetMean[1]) / imageNetStd[1];
      input[2 * planeSize + tensorOffset] = (blue - imageNetMean[2]) / imageNetStd[2];
    }
  }

  return new ort.Tensor("float32", input, [1, 3, modelSize, modelSize]);
}

/**
 * Finds the face landmarks, or null when the landmark model fits no face. `regionOfInterest` (image pixels) pins the
 * search to one part of the image: a four-view sheet holds four heads, and only its front view is wanted.
 */
export function detectAnimeLandmarks(
  image: HTMLImageElement,
  signal?: AbortSignal,
  requireSingleFace = false,
  regionOfInterest?: FaceBox,
): Promise<AnimeLandmarkDetection | null> {
  return detectAnimeLandmarksWithModel(image, hrnetModelUrl, signal, requireSingleFace, regionOfInterest);
}

export async function detectAnimeFaceBox(image: HTMLImageElement): Promise<AnimeFaceBoxDetection | null> {
  const { height, width } = getImageSize(image);
  if (width <= 1 || height <= 1) return null;

  let faceEntry: { box: FaceBox; score: number } | null = null;
  try {
    const faceDetector = await getFaceDetector();
    faceEntry = pickFaceBox(faceDetector.detect(image).detections);
  } catch (error: unknown) {
    console.warn("Anime face detector failed, using centered face crop", error);
  }

  const usedFallback = !faceEntry;
  faceEntry ??= createCentredFaceBox({ height, width, x: 0, y: 0 }, centredBoxShapes[0]);
  return {
    box: faceEntry.box,
    imageHeight: height,
    imageWidth: width,
    score: faceEntry.score,
    usedFallback,
  };
}

function firstName(names: readonly string[], kind: "input" | "output"): string {
  const [name] = names;
  if (name === undefined) throw new Error(`The HRNet landmark model has no ${kind}`);
  return name;
}

export async function detectAnimeLandmarksWithModel(
  image: HTMLImageElement,
  modelUrl = hrnetModelUrl,
  signal?: AbortSignal,
  requireSingleFace = false,
  regionOfInterest?: FaceBox,
): Promise<AnimeLandmarkDetection | null> {
  const startedAt = performance.now();
  const { height, width } = getImageSize(image);
  if (width <= 1 || height <= 1) return null;

  signal?.throwIfAborted();
  // Attach rejection handlers to all parallel loads immediately. A failed face
  // detector retains the existing centered-crop fallback; model failure propagates.
  const [faceDetector, ort, hrnetRuntime] = await Promise.all([
    getFaceDetector().catch((error: unknown) => {
      console.warn("Anime face detector failed, using centered landmark crop", error);
      return null;
    }),
    getOrt(),
    getHrnetSession(modelUrl),
  ]);
  signal?.throwIfAborted();
  let ranked: ReturnType<typeof rankFaceBoxes> = [];
  try {
    ranked = faceDetector ? rankFaceBoxes(faceDetector.detect(image).detections) : [];
  } catch (error: unknown) {
    console.warn("Anime face detector failed, using centered landmark crop", error);
  }
  if (regionOfInterest) ranked = ranked.filter((entry) => isBoxInsideRegion(entry.box, regionOfInterest));
  const { session: hrnetSession } = hrnetRuntime;
  const hrnetInputName = firstName(hrnetSession.inputNames, "input");
  const hrnetOutputName = firstName(hrnetSession.outputNames, "output");

  async function fitLandmarks(entry: { box: FaceBox; score: number }) {
    const hrnetBox = expandFaceBox(entry.box, width, height);
    const result = await runHrnetSession(
      hrnetSession,
      {
        [hrnetInputName]: preprocessCrop(image, hrnetBox, ort),
      },
      signal,
    );
    signal?.throwIfAborted();
    const output = result[hrnetOutputName];
    if (!output) throw new Error("The HRNet landmark model returned no output");
    const data = output.data;
    if (!(data instanceof Float32Array)) return null;
    const points = decodeHrnetHeatmaps(data, hrnetBox);
    const controls = mapAnimePointsToManualLandmarks(points, width, height, entry.box);
    if (!controls) return null;
    const quality = points.reduce((sum, point) => sum + point.score, 0) / Math.max(1, points.length);
    return { box: entry.box, detectorScore: entry.score, hrnetBox, points, controls, quality };
  }

  type LandmarkFit = NonNullable<Awaited<ReturnType<typeof fitLandmarks>>>;

  const isFace = ({ points, quality }: LandmarkFit) =>
    quality >= (isFaceUpright(points) ? minLandmarkQuality : clearLandmarkQuality);
  /** A face beats points that are none, such as hair read upside down, even when the model is surer of those. */
  const fitsBetter = (fit: LandmarkFit, other: LandmarkFit) =>
    isFace(fit) === isFace(other) ? fit.quality > other.quality : isFace(fit);

  /** Fits again around the landmarks that were found when the crop cut others off, for as long as that fits better. */
  async function refitLandmarks(first: LandmarkFit): Promise<LandmarkFit> {
    let fit = first;
    for (let round = 0; round < maxRefits; round += 1) {
      const box = refitFaceBox(fit.points);
      const refit = box && (await fitLandmarks({ box, score: fit.detectorScore }));
      if (!refit || !fitsBetter(refit, fit)) break;
      fit = refit;
    }
    return fit;
  }

  const attempts: LandmarkFit[] = [];
  async function tryFaceBox(entry: { box: FaceBox; score: number }) {
    const fit = await fitLandmarks(entry);
    if (fit) attempts.push(await refitLandmarks(fit));
  }
  const foundClearFace = () => attempts.some((fit) => fit.quality >= clearLandmarkQuality);

  for (const entry of distinctFaceBoxes(ranked)) {
    await tryFaceBox(entry);
    // The editor takes the first box that clearly fits; single-face mode looks at all of them for a second face.
    if (!requireSingleFace && foundClearFace()) break;
  }
  // The generated heads are centred, so the middle of the picture is the last guess when every box sits on hair. A
  // region of interest (a four-view sheet holds four heads) has its own middle.
  if (!requireSingleFace || ranked.length > 0) {
    const area = regionOfInterest ?? { height, width, x: 0, y: 0 };
    for (const shape of centredBoxShapes) {
      if (foundClearFace()) break;
      await tryFaceBox(createCentredFaceBox(area, shape));
    }
  }

  const best = attempts.reduce<LandmarkFit | null>(
    (leader, attempt) => (!leader || fitsBetter(attempt, leader) ? attempt : leader),
    null,
  );
  if (!best) return null;
  // A second, separate face that fits nearly as well means the picture holds more than one face.
  if (
    requireSingleFace &&
    attempts.some(
      (other) =>
        other !== best &&
        overlap(other.box, best.box) < 0.1 &&
        other.quality >= ambiguousQuality &&
        other.quality >= best.quality * 0.85,
    )
  )
    return null;
  // Points that fit nowhere are no face. The editor then starts from placeholders and says that it found none.
  if (!isFace(best)) return null;

  return {
    controls: best.controls,
    debug: {
      detectionMs: Math.round(performance.now() - startedAt),
      faceBox: { ...best.box, score: best.detectorScore },
      hrnetBox: best.hrnetBox,
      hrnetProvider: hrnetRuntime.provider,
      imageHeight: height,
      imageWidth: width,
      points: best.points.map((point, index) => ({ ...point, index })),
      candidates: attempts.map(({ box, detectorScore, quality }) => ({ box, detectorScore, quality })),
    },
    details: normalizeAnimeDetailPoints(best.points, width, height),
  };
}

function runHrnetSession(
  session: ort.InferenceSession,
  feeds: Parameters<ort.InferenceSession["run"]>[0],
  signal?: AbortSignal,
) {
  const run = hrnetRunQueue.then(() => {
    signal?.throwIfAborted();
    return session.run(feeds);
  });
  hrnetRunQueue = run.catch(() => undefined);
  return run;
}
