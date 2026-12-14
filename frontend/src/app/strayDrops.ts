/**
 * Refuses a drag that no part of the page takes, so the cursor shows it as
 * not allowed and the WebView's own default never acts on the drop.
 *
 * The desktop window hands file drops to the page, where the workspace takes
 * images as references. A drop target says it takes a drag by cancelling its
 * `dragover`; anywhere else, the WebView would show a copy cursor for a drop
 * that does nothing.
 */
export function refuseStrayDrops(target: Window): () => void {
  function onDragOver(event: DragEvent) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  }
  function onDrop(event: DragEvent) {
    event.preventDefault();
  }
  target.addEventListener("dragover", onDragOver);
  target.addEventListener("drop", onDrop);
  return () => {
    target.removeEventListener("dragover", onDragOver);
    target.removeEventListener("drop", onDrop);
  };
}
