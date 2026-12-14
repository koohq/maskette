import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refuseStrayDrops } from "./strayDrops";

function dragEvent(type: "dragover" | "drop") {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { dropEffect: "copy" };
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  return { event, dataTransfer };
}

describe("refuseStrayDrops", () => {
  let target: HTMLDivElement;
  let release: () => void;

  beforeEach(() => {
    target = document.createElement("div");
    document.body.append(target);
    release = refuseStrayDrops(window);
  });
  afterEach(() => {
    release();
    target.remove();
  });

  it("refuses a drag that no drop target takes", () => {
    const { event, dataTransfer } = dragEvent("dragover");
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe("none");
  });

  it("leaves a drag to the drop target that takes it", () => {
    target.addEventListener("dragover", (event) => event.preventDefault());
    const { event, dataTransfer } = dragEvent("dragover");
    target.dispatchEvent(event);
    expect(dataTransfer.dropEffect).toBe("copy");
  });

  it("keeps the WebView's default from acting on a drop", () => {
    const { event } = dragEvent("drop");
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
