const TEXT_INPUT_TYPES = new Set(["email", "number", "password", "search", "tel", "text", "url"]);

/**
 * Keeps the WebView's own right-click menu (back, reload, save as, print) from
 * opening over the app, where its entries act on the page as a web page and a
 * reload would interrupt the work on screen.
 *
 * Text fields keep it, for copy and paste. A part of the page that opens a
 * menu of its own handles the event itself and is not affected.
 */
export function refuseStrayContextMenus(target: Window): () => void {
  function onContextMenu(event: MouseEvent) {
    if (isTextField(event.target)) return;
    event.preventDefault();
  }
  target.addEventListener("contextmenu", onContextMenu);
  return () => target.removeEventListener("contextmenu", onContextMenu);
}

function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type);
}
