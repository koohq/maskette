import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import type { DesignImage } from "../agent/agentApi";
import { detectAnimeLandmarks } from "../editor/deformation/animeLandmarkDetector";
import { CompareView } from "./CompareView";

vi.mock("../editor/deformation/animeLandmarkDetector", () => ({ detectAnimeLandmarks: vi.fn() }));

const eyes = { controls: { leftEye: { x: 0.4, y: 0.5 }, rightEye: { x: 0.6, y: 0.5 } } };
const noFace = "顔を検出できませんでした。「左右を連動」をオフにして、位置と大きさを合わせてください。";

/** Every test gets its own project: a picture is measured once per address. */
let project = 0;

function reference(id: string, kind: string) {
  return { file_name: `${id}.png`, id, key: id, kind, note: "", url: `/refs/${project}/${id}.png` };
}

function version(id: string, role: string) {
  return { id, role } as DesignImage;
}

function open(props: Partial<Parameters<typeof CompareView>[0]> = {}) {
  const onClose = vi.fn();
  render(
    <CompareView
      initialVersionId="front-1"
      onClose={onClose}
      projectId={`p${project}`}
      references={[reference("closeup", "supplemental"), reference("main", "front")]}
      versions={[version("design-1", "design"), version("front-1", "front")]}
      {...props}
    />,
  );
  return onClose;
}

const picture = (name: string) => screen.findByRole("img", { name });
const transform = async (name: string) => (await picture(name)).style.transform;
const MAIN = "正面 · main.png";
const FRONT = "front-1 · マスク正面図";

describe("CompareView", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    project += 1;
    vi.mocked(detectAnimeLandmarks).mockResolvedValue(eyes as never);
    class FakeImage {
      naturalHeight = 1100;
      naturalWidth = 800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        queueMicrotask(() => (value.includes("broken") ? this.onerror?.() : this.onload?.()));
      }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens on the main reference and the given version, without its watermark", async () => {
    open();
    expect((await picture(MAIN)).getAttribute("src")).toBe(`/refs/${project}/main.png`);
    expect((await picture(FRONT)).getAttribute("src")).toBe(
      `/api/agent/conversations/p${project}/versions/front-1/source`,
    );
    expect(screen.queryByText(noFace)).toBeNull();
  });

  it("shows another reference and another version when they are chosen", async () => {
    open();
    await picture(FRONT);
    fireEvent.change(screen.getByRole("combobox", { name: "参考画像" }), { target: { value: "closeup" } });
    fireEvent.change(screen.getByRole("combobox", { name: "バージョン" }), { target: { value: "design-1" } });
    await picture("補足 · closeup.png");
    await picture("design-1 · 設定画");
  });

  it("moves both pictures together until they are unlinked, then only one", async () => {
    open();
    const pane = await screen.findByRole("group", { name: MAIN });
    const start = [await transform(MAIN), await transform(FRONT)];

    fireEvent.keyDown(pane, { key: "ArrowLeft" });
    const together = [await transform(MAIN), await transform(FRONT)];
    expect(together[0]).not.toBe(start[0]);
    expect(together[1]).not.toBe(start[1]);

    fireEvent.click(screen.getByRole("checkbox", { name: "左右を連動" }));
    fireEvent.wheel(pane, { deltaY: -100 });
    fireEvent.pointerDown(pane, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(pane, { clientX: 40, clientY: 25, pointerId: 1 });
    fireEvent.pointerUp(pane, { pointerId: 1 });
    expect(await transform(MAIN)).not.toBe(together[0]);
    expect(await transform(FRONT)).toBe(together[1]);

    fireEvent.click(screen.getByRole("button", { name: "表示をリセット" }));
    expect([await transform(MAIN), await transform(FRONT)]).toEqual(start);
    expect(screen.getByRole("checkbox", { name: "左右を連動" })).toBeChecked();
  });

  it("levels the reference only, so uneven eyes in the version stay visible", async () => {
    const uneven = { controls: { leftEye: { x: 0.4, y: 0.5 }, rightEye: { x: 0.6, y: 0.53 } } };
    vi.mocked(detectAnimeLandmarks).mockResolvedValue(uneven as never);
    open();
    expect(await transform(MAIN)).not.toContain("rotate(0rad)");
    expect(await transform(FRONT)).toContain("rotate(0rad)");
    fireEvent.click(screen.getByRole("checkbox", { name: "傾きをそろえる" }));
    expect(await transform(MAIN)).toContain("rotate(0rad)");
  });

  it("does not move a picture after the button is let go", async () => {
    open();
    const pane = await screen.findByRole("group", { name: MAIN });
    fireEvent.pointerDown(pane, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(pane, { pointerId: 1 });
    const before = await transform(MAIN);
    fireEvent.pointerMove(pane, { clientX: 90, clientY: 90, pointerId: 1 });
    expect(await transform(MAIN)).toBe(before);
  });

  it("says when no face was found, until the picture is lined up by hand", async () => {
    // The reference is the first picture asked for.
    vi.mocked(detectAnimeLandmarks)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(eyes as never);
    open();
    await screen.findByText(noFace);
    await picture(MAIN);

    fireEvent.click(screen.getByRole("checkbox", { name: "左右を連動" }));
    fireEvent.keyDown(screen.getByRole("group", { name: MAIN }), { key: "+" });
    expect(screen.queryByText(noFace)).toBeNull();
  });

  it("still shows the pictures when the detector fails", async () => {
    vi.mocked(detectAnimeLandmarks).mockRejectedValue(new Error("no model"));
    open();
    await picture(MAIN);
    await picture(FRONT);
    expect(screen.getAllByText(noFace)).toHaveLength(2);
  });

  it("says so when a picture cannot be loaded, and shows the other", async () => {
    open({ references: [reference("broken", "front")] });
    await screen.findByText("画像を読み込めませんでした。比較画面を開き直してください。");
    await picture(FRONT);
  });

  it("mentions edits that are not in the picture, for that version only", async () => {
    open({ unsavedVersionId: "front-1" });
    const note = /編集中の内容は保存すると表示されます。/;
    expect(screen.getByText(note)).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "バージョン" }), { target: { value: "design-1" } });
    expect(screen.queryByText(note)).toBeNull();
  });

  it("closes with Escape and with its button", async () => {
    const onClose = open();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "参考画像と比較" }), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
});
