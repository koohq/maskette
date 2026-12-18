import { describe, expect, it } from "vitest";
import { translateLiteralString } from "../i18n/literalTranslations";
import { isApplePlatform, shortcutLabel } from "./shortcuts";

describe("shortcut labels", () => {
  it("tells macOS from Windows and Linux by navigator.platform", () => {
    expect(isApplePlatform("MacIntel")).toBe(true);
    expect(isApplePlatform("Win32")).toBe(false);
    expect(isApplePlatform("Linux x86_64")).toBe(false);
    expect(isApplePlatform("")).toBe(false);
  });

  it("writes the keys with symbols on macOS and with Ctrl elsewhere", () => {
    expect([shortcutLabel("save", true), shortcutLabel("undo", true), shortcutLabel("redo", true)]).toEqual([
      "⌘S",
      "⌘Z",
      "⇧⌘Z",
    ]);
    expect([shortcutLabel("save", false), shortcutLabel("undo", false), shortcutLabel("redo", false)]).toEqual([
      "Ctrl+S",
      "Ctrl+Z",
      "Ctrl+Y / Ctrl+Shift+Z",
    ]);
  });

  it("translates the name in front of the keys and leaves the keys as they are", () => {
    expect(translateLiteralString(`撤销 ${shortcutLabel("undo", true)}`, "ja")).toBe("元に戻す ⌘Z");
    expect(translateLiteralString(`重做 ${shortcutLabel("redo", true)}`, "en")).toBe("Redo ⇧⌘Z");
    expect(translateLiteralString(`重做 ${shortcutLabel("redo", false)}`, "ja")).toBe("やり直し Ctrl+Y / Ctrl+Shift+Z");
    expect(translateLiteralString(`撤销 ${shortcutLabel("undo", false)}`, "zh-CN")).toBe("撤销 Ctrl+Z");
  });
});
