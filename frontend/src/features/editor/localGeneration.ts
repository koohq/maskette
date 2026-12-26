import type { EditRecipe } from "./deformation/recipe";
import type { ImageSize, MaskArea, MaskAreaPart } from "./localMaskAreas";

export type LocalMaskMode = "brush" | "erase";

export type LocalMaskPoint = {
  x: number;
  y: number;
};

export type LocalMaskStroke = {
  id: string;
  mode: LocalMaskMode;
  /** The brush's path, or two opposite corners of a rectangle; none while the numbers of a rectangle do not fit. */
  points: LocalMaskPoint[];
  /** Brush size in image pixels; 0 for a rectangle. */
  radius: number;
  /** Missing on brush strokes, and so on everything in drafts from before rectangles. */
  shape?: "rect" | undefined;
  /** The part of the face a button measured the rectangle from. */
  part?: MaskAreaPart | undefined;
};

export type EditorLocalGeneratePayload = {
  baseImageBlob: Blob;
  editNote: string;
  /** Hard-lock pixels outside the mask instead of blending the edit into its surroundings. */
  lockOutside?: boolean;
  maskImageBlob: Blob;
  recipe: EditRecipe;
  selectedReferenceKeys: string[];
  uploadedReferences: Array<{ description: string; file: File }>;
};

export type EditorLocalReferenceOption = {
  description?: string;
  imageUrl?: string;
  key: string;
  label: string;
};

/** The corners of an area as shares of the image, as strokes keep their points. */
export function maskAreaPoints(area: MaskArea, image: ImageSize): LocalMaskPoint[] {
  return [
    { x: area.left / image.width, y: area.top / image.height },
    { x: (area.left + area.width) / image.width, y: (area.top + area.height) / image.height },
  ];
}

/** The area of a rectangle in whole image pixels, or null for a brush stroke and a rectangle that is not painted. */
export function maskAreaOf(stroke: LocalMaskStroke | undefined, image: ImageSize): MaskArea | null {
  const [start, end] = stroke?.shape === "rect" ? stroke.points : [];
  if (!start || !end) return null;
  const left = Math.round(start.x * image.width);
  const top = Math.round(start.y * image.height);
  return {
    left,
    top,
    width: Math.round(end.x * image.width) - left,
    height: Math.round(end.y * image.height) - top,
  };
}

/** Long side, in pixels, of the small picture that is searched for what the eraser left. */
const paintCheckSize = 256;

export function hasLocalMaskPaint(strokes: readonly LocalMaskStroke[], image: ImageSize) {
  // Only the eraser takes paint away again.
  if (typeof document === "undefined" || !strokes.some((stroke) => stroke.mode === "erase")) {
    return strokes.some((stroke) => stroke.mode === "brush" && stroke.points.length > 0);
  }

  const scale = Math.min(1, paintCheckSize / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  renderLocalMaskStrokes(canvas, strokes, scale);
  const context = canvas.getContext("2d");
  if (!context) return false;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 3; index < data.length; index += 4) {
    if ((data[index] ?? 0) > 0) return true;
  }
  return false;
}

export async function exportLocalMaskBlob(
  strokes: readonly LocalMaskStroke[],
  width: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  renderLocalMaskStrokes(canvas, strokes);
  return canvasToPngBlob(canvas);
}

/** `scale` is the size of the canvas against the image, whose pixels the brush sizes are in. */
function renderLocalMaskStrokes(canvas: HTMLCanvasElement, strokes: readonly LocalMaskStroke[], scale = 1) {
  const context = canvas.getContext("2d");
  if (!context) return;

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.lineCap = "round";
  context.lineJoin = "round";

  for (const stroke of strokes) {
    const start = stroke.points[0];
    if (!start) continue;
    context.globalCompositeOperation = stroke.mode === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = "rgba(255,255,255,1)";
    context.fillStyle = "rgba(255,255,255,1)";
    context.lineWidth = Math.max(1, stroke.radius * 2) * scale;

    if (stroke.shape === "rect") {
      const end = stroke.points[1];
      if (!end) continue;
      const from = toCanvasPoint(start, canvas.width, canvas.height);
      const to = toCanvasPoint(end, canvas.width, canvas.height);
      context.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
      continue;
    }

    const firstPoint = toCanvasPoint(start, canvas.width, canvas.height);
    context.beginPath();
    context.arc(firstPoint.x, firstPoint.y, stroke.radius * scale, 0, Math.PI * 2);
    context.fill();

    if (stroke.points.length > 1) {
      context.beginPath();
      context.moveTo(firstPoint.x, firstPoint.y);
      for (const point of stroke.points.slice(1)) {
        const canvasPoint = toCanvasPoint(point, canvas.width, canvas.height);
        context.lineTo(canvasPoint.x, canvasPoint.y);
      }
      context.stroke();
    }
  }

  context.globalCompositeOperation = "source-over";
}

/** Rounded so that a whole pixel comes back whole from its share: a hair more would paint a faint extra row. */
function toCanvasPoint(point: LocalMaskPoint, width: number, height: number) {
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {
    x: Math.min(width, Math.max(0, round(point.x * width))),
    y: Math.min(height, Math.max(0, round(point.y * height))),
  };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error("Unable to export local mask"));
    }, "image/png");
  });
}
