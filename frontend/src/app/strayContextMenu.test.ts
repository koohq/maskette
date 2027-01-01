import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refuseStrayContextMenus } from "./strayContextMenu";

function rightClick(target: Element) {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function add<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

describe("refuseStrayContextMenus", () => {
  let release: () => void;

  beforeEach(() => {
    release = refuseStrayContextMenus(window);
  });
  afterEach(() => {
    release();
    document.body.replaceChildren();
  });

  it("keeps the WebView's menu from opening outside text fields", () => {
    expect(rightClick(document.body).defaultPrevented).toBe(true);
    expect(rightClick(add("div")).defaultPrevented).toBe(true);
    expect(rightClick(add("img")).defaultPrevented).toBe(true);
    expect(rightClick(add("button")).defaultPrevented).toBe(true);
  });

  it("leaves the menu to text fields, for copy and paste", () => {
    expect(rightClick(add("textarea")).defaultPrevented).toBe(false);
    expect(rightClick(add("input")).defaultPrevented).toBe(false);
    expect(rightClick(add("input", { type: "password" })).defaultPrevented).toBe(false);
    expect(rightClick(add("input", { type: "number" })).defaultPrevented).toBe(false);
  });

  it("does not take an input without text for a text field", () => {
    expect(rightClick(add("input", { type: "checkbox" })).defaultPrevented).toBe(true);
    expect(rightClick(add("input", { type: "range" })).defaultPrevented).toBe(true);
  });

  it("stops when released", () => {
    release();
    expect(rightClick(add("div")).defaultPrevented).toBe(false);
  });
});
