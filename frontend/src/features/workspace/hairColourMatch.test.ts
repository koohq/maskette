import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignImage } from "../agent/agentApi";
import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import { hairColourDesign, matchHairColour } from "./hairColourMatch";

vi.mock("../editor/deformation/animeLandmarkDetector", () => ({ detectAnimeLandmarks: vi.fn() }));

function version(id: string, role: string, parent: string | null = null): DesignImage {
  return { id, parent_id: parent, role } as DesignImage;
}

describe("the design a front view is matched to", () => {
  const images = [
    version("design-1", "design"),
    version("design-2", "design", "design-1"),
    version("front-1", "front", "design-1"),
    version("front-2", "front", "front-1"),
    version("front-3", "front"),
    version("sheet-1", "design_turnaround", "design-2"),
  ];
  const find = (id: string, approved: string | null) =>
    hairColourDesign(images, approved, images.find((image) => image.id === id) ?? null)?.id;

  it("is the one it was made from, also after an edit and after another design was approved", () => {
    expect(find("front-1", "design-2")).toBe("design-1");
    expect(find("front-2", "design-2")).toBe("design-1");
  });

  it("is the approved one for a front view made from the references", () => {
    expect(find("front-3", "design-2")).toBe("design-2");
    expect(find("front-3", null)).toBeUndefined();
    expect(find("front-3", "sheet-1")).toBeUndefined();
  });

  it("is none for a version that is no front view", () => {
    expect(find("design-2", "design-2")).toBeUndefined();
    expect(hairColourDesign(images, "design-2", null)).toBeNull();
  });
});

describe("matching a version's hair", () => {
  beforeEach(() => {
    class FakeImage {
      naturalHeight = 1100;
      naturalWidth = 800;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("says so when no face is found", async () => {
    vi.mocked(detectAnimeLandmarks).mockResolvedValue(null);
    await expect(matchHairColour({ designUrl: "/design", frontUrl: "/front" })).resolves.toEqual({
      status: "unreadable",
    });
  });
});
