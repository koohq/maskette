// Loads a version's pixels for a correction made on this screen, and encodes the result.

import { createSizedCanvas, requireContext } from "../editor/deformation/eyeSymmetry";

export function loadImageElement(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const abort = () => {
      image.onload = null;
      image.onerror = null;
      reject(new DOMException("Loading the version was cancelled", "AbortError"));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    image.onload = () => {
      signal?.removeEventListener("abort", abort);
      resolve(image);
    };
    image.onerror = () => {
      signal?.removeEventListener("abort", abort);
      reject(new Error("Unable to load the version's image"));
    };
    // The API is another origin than the screen; it answers with CORS, so the canvas stays readable.
    image.crossOrigin = "anonymous";
    image.src = url;
  });
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error("Unable to encode the corrected image"));
    }, "image/png");
  });
}

/** The pixels of the picture at an address. */
export async function loadImagePixels(url: string, signal?: AbortSignal): Promise<ImageData> {
  const image = await loadImageElement(url, signal);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const context = requireContext(createSizedCanvas(width, height));
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}
