import { ThemeProvider } from "@mui/material/styles";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { kigTheme } from "../../../app/theme";
import i18n from "../../../i18n";
import { animeFaceLandmarks, animeFaceSize } from "../deformation/fixtures/animeFace";
import { createPlaceholderLandmarks, type ManualLandmarks } from "../deformation/landmarks";
import { type LocalMaskStroke, maskAreaOf, maskAreaPoints } from "../localGeneration";
import { defaultAreaMargin, measurePartArea } from "../localMaskAreas";
import { LocalMaskAreaControls } from "./LocalMaskAreaControls";

const image = animeFaceSize;
let strokes: LocalMaskStroke[] = [];
let setStrokes: (strokes: LocalMaskStroke[]) => void = () => undefined;

type HostProps = {
  canPlaceLandmarks?: boolean;
  initial?: LocalMaskStroke[];
  isDetectingLandmarks?: boolean;
  landmarks?: ManualLandmarks | undefined;
};

function Host({ canPlaceLandmarks = true, initial = [], isDetectingLandmarks = false, landmarks }: HostProps) {
  const [current, setCurrent] = useState(initial);
  const [margin, setMargin] = useState(defaultAreaMargin);
  strokes = current;
  setStrokes = setCurrent;
  return (
    <LocalMaskAreaControls
      canPlaceLandmarks={canPlaceLandmarks}
      image={image}
      isDetectingLandmarks={isDetectingLandmarks}
      landmarks={landmarks}
      margin={margin}
      onMarginChange={setMargin}
      onStrokesChange={setCurrent}
      strokes={current}
    />
  );
}

function renderControls(props: HostProps = { landmarks: animeFaceLandmarks }) {
  return render(
    <ThemeProvider theme={kigTheme}>
      <Host {...props} />
    </ThemeProvider>,
  );
}

const field = (key: string) => screen.getByTestId(`local-mask-area-${key}`) as HTMLInputElement;
const type = (key: string, value: string) => fireEvent.change(field(key), { target: { value } });
const typeAll = (left: string, top: string, width: string, height: string) => {
  type("left", left);
  type("top", top);
  type("width", width);
  type("height", height);
};
const shown = () => ["left", "top", "width", "height"].map((key) => field(key).value);
const areas = () => strokes.map((stroke) => maskAreaOf(stroke, image));
const slider = () => screen.getByTestId("local-mask-margin").querySelector("input") as HTMLInputElement;
const eyes = (margin = defaultAreaMargin) => measurePartArea(animeFaceLandmarks, "eyes", margin, image);

describe("LocalMaskAreaControls", () => {
  let previous = "";
  beforeAll(async () => {
    previous = i18n.language;
    await i18n.changeLanguage("ja");
  });
  afterEach(() => cleanup());
  afterAll(async () => {
    await i18n.changeLanguage(previous);
  });

  it("paints a part of the face and shows its numbers", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "両目" }));

    const area = eyes();
    expect(areas()).toEqual([area]);
    expect(shown()).toEqual([area?.left, area?.top, area?.width, area?.height].map(String));
    expect(screen.queryByTestId("local-mask-part-reason")).toBeNull();
  });

  it("paints several parts side by side, and one part only once", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    fireEvent.click(screen.getByRole("button", { name: "口" }));
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    expect(strokes.map((stroke) => stroke.part)).toEqual(["mouth", "eyes"]);
  });

  it("paints over what was erased when the button is pressed again", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    const erased: LocalMaskStroke = { id: "erase", mode: "erase", points: [{ x: 0.5, y: 0.5 }], radius: 30 };
    act(() => setStrokes([...strokes, erased]));
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    expect(strokes.map((stroke) => stroke.mode)).toEqual(["erase", "brush"]);
  });

  it("applies the margin to the area a button painted, until its numbers are changed", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    fireEvent.change(slider(), { target: { value: "40" } });
    expect(areas()).toEqual([eyes(40)]);

    type("left", "100");
    fireEvent.change(slider(), { target: { value: "10" } });
    expect(areas()[0]?.left).toBe(100);
    expect(areas()[0]?.top).toBe(eyes(40)?.top);

    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    expect(areas()).toEqual([eyes(10)]);
  });

  it("does not paint and says why when the landmarks are only the starting points", () => {
    renderControls({ landmarks: createPlaceholderLandmarks(image.width, image.height) });
    for (const name of ["両目", "眉", "口"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    expect(screen.getByTestId("local-mask-part-reason")).toHaveTextContent("キーポイントを認識できなかった");
    // The numbers need no landmarks.
    typeAll("10", "20", "30", "40");
    expect(areas()).toEqual([{ left: 10, top: 20, width: 30, height: 40 }]);
  });

  it("tells a running detection and an image without one apart", () => {
    const { unmount } = renderControls({ isDetectingLandmarks: true });
    expect(screen.getByTestId("local-mask-part-reason")).toHaveTextContent("認識中");
    unmount();
    renderControls({ canPlaceLandmarks: false });
    expect(screen.getByTestId("local-mask-part-reason")).toHaveTextContent("キーポイントを認識しない");
  });

  it("paints the typed rectangle as soon as its numbers fit", () => {
    renderControls();
    type("left", "225");
    expect(areas()).toEqual([null]);
    expect(screen.getByRole("status")).toHaveTextContent("左・上・幅・高さの全てに整数");
    expect(field("top")).toHaveAttribute("aria-invalid", "true");
    expect(field("left")).toHaveAttribute("aria-invalid", "false");

    type("top", "447");
    type("width", "360");
    type("height", "105");
    expect(areas()).toEqual([{ left: 225, top: 447, width: 360, height: 105 }]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("takes the numbers in text fields, and keeps showing what is not a number", () => {
    renderControls();
    // Tools that type through UI Automation look for a text field; a number field is a spin button to them.
    expect(screen.getAllByRole("textbox")).toEqual(["left", "top", "width", "height"].map(field));
    typeAll("２２５", "447", "360", "105");
    expect(areas()).toEqual([{ left: 225, top: 447, width: 360, height: 105 }]);

    type("left", "225px");
    expect(shown()[0]).toBe("225px");
    expect(areas()).toEqual([null]);
    expect(field("left")).toHaveAttribute("aria-invalid", "true");
  });

  it("steps a number with the arrow keys", () => {
    renderControls();
    typeAll("10", "20", "30", "40");
    fireEvent.keyDown(field("left"), { key: "ArrowUp" });
    fireEvent.keyDown(field("height"), { key: "ArrowDown" });
    expect(areas()).toEqual([{ left: 11, top: 20, width: 30, height: 39 }]);

    // Shift selects text, and an IME chooses among its candidates with the arrow keys.
    fireEvent.keyDown(field("left"), { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(field("left"), { isComposing: true, key: "ArrowUp" });
    expect(areas()[0]?.left).toBe(11);
  });

  it("does not paint a rectangle that leaves the image", () => {
    renderControls();
    typeAll("225", "447", "360", "105");
    type("width", "900");
    expect(areas()).toEqual([null]);
    expect(screen.getByRole("status")).toHaveTextContent("幅 883・高さ 1291");
    expect(field("width")).toHaveAttribute("aria-invalid", "true");
  });

  it("changes the numbers in place, under what was erased afterwards", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "両目" }));
    const erased: LocalMaskStroke = { id: "erase", mode: "erase", points: [{ x: 0.5, y: 0.5 }], radius: 30 };
    act(() => setStrokes([...strokes, erased]));
    type("width", "");
    type("width", "500");
    expect(strokes.map((stroke) => stroke.mode)).toEqual(["brush", "erase"]);
    expect(areas()[0]?.width).toBe(500);
  });

  it("adds another rectangle and keeps the first", () => {
    renderControls();
    expect(screen.getByTestId("local-mask-area-another")).toBeDisabled();
    typeAll("10", "20", "30", "40");
    fireEvent.click(screen.getByTestId("local-mask-area-another"));
    expect(shown()).toEqual(["", "", "", ""]);
    expect(field("left")).toHaveFocus();
    typeAll("50", "60", "70", "80");
    expect(areas()).toEqual([
      { left: 10, top: 20, width: 30, height: 40 },
      { left: 50, top: 60, width: 70, height: 80 },
    ]);
  });

  it("empties the fields when the mask is cleared, and the mask when the fields are", () => {
    renderControls();
    typeAll("10", "20", "30", "");
    act(() => setStrokes([]));
    expect(shown()).toEqual(["", "", "", ""]);

    typeAll("10", "20", "30", "40");
    typeAll("", "", "", "");
    expect(strokes).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("goes on with the last rectangle of a restored draft", () => {
    const area = { left: 10, top: 20, width: 30, height: 40 };
    renderControls({
      initial: [
        { id: "old", mode: "brush", points: [{ x: 0.5, y: 0.5 }], radius: 36 },
        { id: "rect", mode: "brush", points: maskAreaPoints(area, image), radius: 0, shape: "rect" },
      ],
      landmarks: animeFaceLandmarks,
    });
    expect(shown()).toEqual(["10", "20", "30", "40"]);
    type("left", "11");
    expect(strokes.map((stroke) => stroke.id)).toEqual(["old", "rect"]);
    expect(areas()[1]?.left).toBe(11);
  });
});
