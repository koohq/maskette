// How the app writes its keyboard shortcuts in tooltips. macOS writes the Command and Shift keys as symbols, in its
// own order (⇧⌘Z); Windows and Linux write Ctrl+Z. The keys themselves take Ctrl or Command on every system.

export type Shortcut = "save" | "undo" | "redo";

const APPLE_LABELS: Record<Shortcut, string> = { save: "⌘S", undo: "⌘Z", redo: "⇧⌘Z" };
const OTHER_LABELS: Record<Shortcut, string> = { save: "Ctrl+S", undo: "Ctrl+Z", redo: "Ctrl+Y / Ctrl+Shift+Z" };

/** `navigator.platform` rather than the user agent: WebKit can dress its user agent up as another system's. */
export function isApplePlatform(platform: string = navigator.platform) {
  return /^(Mac|iPhone|iPad)/.test(platform);
}

export function shortcutLabel(shortcut: Shortcut, apple: boolean = isApplePlatform()) {
  return (apple ? APPLE_LABELS : OTHER_LABELS)[shortcut];
}
