// Loads a picture for the compare view and finds its face. Everything runs on this screen: nothing is generated or sent.

import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import { type Frame, faceArea, frameFromArea, frameFromEyes, type Size } from "./compareAlignment";
import { loadImageElement } from "./versionPixels";

export type LocatedPicture = Size & {
  /** Whether the frame comes from the eyes; without a face it only puts the whole picture in view. */
  faceFound: boolean;
  frame: Frame;
};

/** Pictures never change under their address, so each is measured once while the app runs. */
const located = new Map<string, LocatedPicture>();

export function locatedPicture(url: string): LocatedPicture | undefined {
  return located.get(url);
}

/** Rejects when the picture itself cannot be loaded. A failing detector only means that no face was found. */
export async function locatePicture(url: string, role?: string, signal?: AbortSignal): Promise<LocatedPicture> {
  const known = located.get(url);
  if (known) return known;

  const image = await loadImageElement(url, signal);
  const size = { height: image.naturalHeight || image.height, width: image.naturalWidth || image.width };
  const area = faceArea(size, role);
  let detection: Awaited<ReturnType<typeof detectAnimeLandmarks>> = null;
  try {
    // The editor's detection, not the eye correction's strict one: that finds no face below horns or a large hat, and
    // here a wrong guess only puts a picture in the wrong place, where the user can move it.
    detection = await detectAnimeLandmarks(image, signal, false, area.width < size.width ? area : undefined);
  } catch (error) {
    signal?.throwIfAborted();
    console.warn("Finding the face for the comparison failed", error);
  }
  const picture: LocatedPicture = {
    ...size,
    faceFound: detection !== null,
    frame: detection ? frameFromEyes(detection.controls, size, area) : frameFromArea(area),
  };
  located.set(url, picture);
  return picture;
}
