// Reads a picture file edited in another app, so it can be saved as a version.

import { AgentApiError } from "../agent/agentApi";
import { createSizedCanvas, requireContext } from "../editor/deformation/eyeSymmetry";
import { canvasToPngBlob } from "./versionPixels";

export type PictureFile = { height: number; image: Blob; width: number };

/**
 * The file as an opaque PNG of its full size, looking the way the browser shows it: turned as a photo says it should be
 * and with its color profile applied, neither of which the backend reads. Transparent parts become white, like the
 * background of a design.
 */
export async function readPictureFile(file: Blob): Promise<PictureFile> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // The backend's own code for a file that is no picture, worded by `apiErrorText`.
    throw new AgentApiError("image_invalid", 400);
  }
  try {
    const { height, width } = bitmap;
    const canvas = createSizedCanvas(width, height);
    const context = requireContext(canvas);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0);
    return { height, image: await canvasToPngBlob(canvas), width };
  } finally {
    bitmap.close();
  }
}
