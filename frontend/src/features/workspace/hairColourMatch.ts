// Matches the hair of a front view to the design it was made from: loads both, finds the faces, and returns the
// recoloured pixels. The match is deterministic and costs no image generation.

import type { DesignImage } from "../agent/agentApi";
import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import { createSizedCanvas, type EyeSymmetryCanvasFactory, requireContext } from "../editor/deformation/eyeSymmetry";
import {
  applyHairColour,
  type HairPixels,
  hairTintDifference,
  minHairTintDifference,
  planHairColour,
} from "../editor/deformation/hairColour";
import type { ManualLandmarks } from "../editor/deformation/landmarks";
import { canvasToPngBlob, loadImageElement } from "./versionPixels";

/**
 * The design a front view was made from: the nearest one among the versions it came from, else the approved one (a
 * front view made straight from the references has none among them). Null for every other role.
 */
export function hairColourDesign(
  images: readonly DesignImage[],
  approvedDesignId: string | null | undefined,
  version: DesignImage | null,
): DesignImage | null {
  if (version?.role !== "front") return null;
  const byId = new Map(images.map((image) => [image.id, image]));
  const seen = new Set<string>();
  let current: DesignImage | undefined = version;
  while (current && !seen.has(current.id)) {
    if (current.role === "design") return current;
    seen.add(current.id);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  const approved = approvedDesignId ? byId.get(approvedDesignId) : undefined;
  return approved?.role === "design" ? approved : null;
}

export type HairColourMatch =
  | { blob: Blob; status: "matched" }
  /** The hair already has the design's colour. */
  | { status: "same" }
  /** No face was found, or no hair colour could be read next to it. */
  | { status: "unreadable" };

export async function matchHairColour(options: {
  designUrl: string;
  frontUrl: string;
  createCanvas?: EyeSymmetryCanvasFactory | undefined;
}): Promise<HairColourMatch> {
  const createCanvas = options.createCanvas ?? createSizedCanvas;
  const design = await readPicture(options.designUrl, createCanvas);
  const front = await readPicture(options.frontUrl, createCanvas);
  if (!design || !front) return { status: "unreadable" };
  const plan = planHairColour(design, front);
  if (!plan) return { status: "unreadable" };
  if (hairTintDifference(plan) < minHairTintDifference) return { status: "same" };

  applyHairColour(front.pixels, front.landmarks, plan);
  front.context.putImageData(front.pixels, 0, 0);
  return { blob: await canvasToPngBlob(front.canvas), status: "matched" };
}

type Picture = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  landmarks: ManualLandmarks;
  pixels: HairPixels & ImageData;
};

async function readPicture(url: string, createCanvas: EyeSymmetryCanvasFactory): Promise<Picture | null> {
  const image = await loadImageElement(url);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  // The editor's detection, not the eye correction's strict one: that finds no face below horns or a large hat. The
  // points only say where the hair is, and the user sees the result before using it.
  const detection = await detectAnimeLandmarks(image);
  if (!detection) return null;
  const canvas = createCanvas(width, height);
  const context = requireContext(canvas);
  context.drawImage(image, 0, 0, width, height);
  return { canvas, context, landmarks: detection.controls, pixels: context.getImageData(0, 0, width, height) };
}
