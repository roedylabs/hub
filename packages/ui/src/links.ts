/**
 * Links that the app opens itself: a plain click (main button, no modifier
 * key) runs `open` – the app's own navigation – in place of the browser's;
 * Ctrl/Cmd/Shift/Alt-click and the middle button keep the browser's (new tab,
 * new window). The link keeps its `href`, so that it is a link for screen
 * readers and the context menu.
 */
export function plainClick(open: (() => void) | undefined): (event: MouseEvent) => void {
  return (event) => {
    if (!open || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  };
}
