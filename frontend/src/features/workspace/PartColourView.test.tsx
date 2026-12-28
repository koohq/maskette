import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import type { DesignImage } from "../agent/agentApi";
import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import { PartColourView } from "./PartColourView";
import { canvasToPngBlob, loadImagePixels } from "./versionPixels";

vi.mock("../editor/deformation/animeLandmarkDetector", () => ({ detectAnimeLandmarks: vi.fn() }));
vi.mock("./versionPixels", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./versionPixels")>()),
  canvasToPngBlob: vi.fn(),
  loadImagePixels: vi.fn(),
}));

const width = 80;
const height = 110;
const DESIGN = "design-1 · 設定画";
const FRONT = "front-1 · マスク正面図";
const png = new Blob(["png"], { type: "image/png" });
const putImageData = vi.fn();

/** Every test gets its own project: a picture is measured once per address. */
let project = 0;

/** jsdom has no canvas, and so no ImageData either. */
class FakeImageData {
  data: Uint8ClampedArray;
  constructor(
    public width: number,
    public height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

function plain(...colour: [number, number, number]) {
  const pixels = new FakeImageData(width, height);
  for (let at = 0; at < pixels.data.length; at += 4) pixels.data.set([...colour, 255], at);
  return pixels as ImageData;
}

/** The colour of the front view as it is shown now, some pixels right of its middle; the middle of the pane shows that. */
function shownColour(right = 0) {
  const { data } = (putImageData.mock.lastCall ?? [])[0] as ImageData;
  const at = (55 * width + 40 + right) * 4;
  return [...data.slice(at, at + 3)];
}

async function open(onSave = vi.fn().mockResolvedValue(undefined)) {
  const onClose = vi.fn();
  render(
    <PartColourView
      design={{ id: "design-1", role: "design" } as DesignImage}
      front={{ id: "front-1", role: "front" } as DesignImage}
      onClose={onClose}
      onSave={onSave}
      projectId={`p${project}`}
    />,
  );
  await screen.findByRole("img", { name: FRONT });
  return { onClose, onSave };
}

const pane = (name: string) => screen.getByRole("group", { name });
const button = (name: string) => screen.getByRole("button", { name });

function click(name: string) {
  fireEvent.pointerDown(pane(name), { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  fireEvent.pointerUp(pane(name), { clientX: 0, clientY: 0, pointerId: 1 });
}

const teal: [number, number, number] = [60, 170, 160];
const brown: [number, number, number] = [150, 110, 80];

describe("PartColourView", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    project += 1;
    vi.mocked(detectAnimeLandmarks).mockResolvedValue({
      controls: { leftEye: { x: 0.4, y: 0.5 }, rightEye: { x: 0.6, y: 0.5 } },
    } as never);
    vi.mocked(loadImagePixels).mockImplementation(async (url) => plain(...(url.includes("design-1") ? teal : brown)));
    vi.mocked(canvasToPngBlob).mockResolvedValue(png);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ putImageData } as never);
    class FakeImage {
      naturalHeight = height;
      naturalWidth = width;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("ImageData", FakeImageData);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    putImageData.mockReset();
  });

  it("paints nothing until a colour was picked on the design", async () => {
    await open();
    expect(screen.getByRole("img", { name: "未選択" })).toBeInTheDocument();
    click(FRONT);
    expect(shownColour()).toEqual(brown);
    expect(button("新しいバージョンとして保存")).toBeDisabled();
  });

  it("gives a painted part the picked colour, and takes strokes back and does them again", async () => {
    await open();
    click(DESIGN);
    expect(screen.getByRole("img", { name: "rgb(60 170 160)" })).toBeInTheDocument();
    click(FRONT);
    const painted = shownColour();
    expect((painted[1] ?? 0) - (painted[0] ?? 0)).toBeGreaterThan(60);

    fireEvent.click(button("元に戻す"));
    expect(shownColour()).toEqual(brown);
    expect(button("新しいバージョンとして保存")).toBeDisabled();
    fireEvent.keyDown(pane(FRONT), { ctrlKey: true, key: "y" });
    expect(shownColour()).toEqual(painted);
    fireEvent.keyDown(pane(FRONT), { ctrlKey: true, key: "z" });
    expect(shownColour()).toEqual(brown);
  });

  it("works with the keyboard: Enter picks and paints at the middle", async () => {
    await open();
    fireEvent.keyDown(pane(DESIGN), { key: "Enter" });
    fireEvent.keyDown(pane(FRONT), { key: "Enter" });
    expect(shownColour()).not.toEqual(brown);
  });

  it("follows the sliders after painting, for the last picked colour only", async () => {
    await open();
    click(DESIGN);
    click(FRONT);
    fireEvent.change(screen.getByRole("slider", { name: "色味の合わせ具合" }), { target: { value: "0" } });
    fireEvent.change(screen.getByRole("slider", { name: "明るさの合わせ具合" }), { target: { value: "0" } });
    expect(shownColour()).toEqual(brown);

    click(DESIGN);
    fireEvent.change(screen.getByRole("slider", { name: "色味の合わせ具合" }), { target: { value: "100" } });
    expect(shownColour()).toEqual(brown);
    click(FRONT);
    expect(shownColour()).not.toEqual(brown);
  });

  it("changes how much of the painted area counts as the part", async () => {
    vi.mocked(loadImagePixels).mockImplementation(async (url) => {
      const pixels = plain(...(url.includes("design-1") ? teal : brown));
      // A darker part of the same hue beside the middle.
      if (!url.includes("design-1")) pixels.data.set([96, 70, 51, 255], (55 * width + 46) * 4);
      return pixels;
    });
    await open();
    click(DESIGN);
    click(FRONT);
    expect(shownColour(6)).not.toEqual([96, 70, 51]);
    fireEvent.change(screen.getByRole("slider", { name: "似た色の範囲" }), { target: { value: "10" } });
    expect(shownColour(6)).toEqual([96, 70, 51]);
    expect(shownColour()).not.toEqual(brown);
  });

  it("moves both pictures when the design is dragged, without picking a colour", async () => {
    await open();
    const transforms = () => [
      screen.getByRole("img", { name: DESIGN }).style.transform,
      screen.getByRole("img", { name: FRONT }).style.transform,
    ];
    const before = transforms();
    fireEvent.pointerDown(pane(DESIGN), { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(pane(DESIGN), { clientX: 30, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(pane(DESIGN), { clientX: 30, clientY: 10, pointerId: 1 });
    const after = transforms();
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(screen.getByRole("img", { name: "未選択" })).toBeInTheDocument();
  });

  it("saves the painted picture and keeps its keys from the editor behind it", async () => {
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    const { onSave } = await open();
    click(DESIGN);
    click(FRONT);
    fireEvent.keyDown(pane(FRONT), { ctrlKey: true, key: "s" });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(png));
    expect(behind).not.toHaveBeenCalled();
    window.removeEventListener("keydown", behind);
  });

  it("asks before painting is thrown away, and closes at once without any", async () => {
    const { onClose } = await open();
    click(DESIGN);
    click(FRONT);
    fireEvent.keyDown(pane(FRONT), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(button("キャンセル"));
    fireEvent.click(button("元に戻す"));
    fireEvent.click(button("閉じる"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says so when a picture cannot be read", async () => {
    vi.mocked(loadImagePixels).mockRejectedValue(new Error("broken"));
    render(
      <PartColourView
        design={{ id: "design-1", role: "design" } as DesignImage}
        front={{ id: "front-1", role: "front" } as DesignImage}
        onClose={vi.fn()}
        onSave={vi.fn()}
        projectId={`p${project}`}
      />,
    );
    await screen.findByText("画像を読み込めませんでした。この画面を開き直してください。");
  });
});
