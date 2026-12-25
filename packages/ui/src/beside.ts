/**
 * What closes an open popup from outside: a click, the context menu or the
 * focus beside it (`closeBeside`), and what counts as beside it (`beside`).
 */
import type { Attachment } from 'svelte/attachments';
import { on } from 'svelte/events';

/**
 * Whether `target` lies beside `root`, an open popup with its toggle: the focus or a click there closes it. Not in a
 * dialog laid over the page ("No connection") or on the ground around it: the popup waits under it and gets the focus
 * back. In a dialog of its own, the rest of that dialog lies beside it.
 */
export function beside(root: Element | null | undefined, target: EventTarget | null): boolean {
  if (!root || !(target instanceof Element) || root.contains(target)) return false;
  const dialog = target.closest('[aria-modal="true"]') ?? target.querySelector('[aria-modal="true"]');
  return !dialog || dialog.contains(root);
}

/**
 * `{@attach closeBeside(close)}` on the element around a popup and its toggle, or on the popup itself with its
 * `toggle` elsewhere in the page: a click, the context menu or the focus beside both calls `close`.
 */
export function closeBeside(
  close: () => void,
  toggle: () => Element | null | undefined = () => null,
): Attachment<HTMLElement> {
  return (popup) => {
    /**
     * While a press moves the focus: that alone does not close the popup, only what the press comes to, its click or
     * the context menu. An open list at the end of the page makes it longer, so closing sooner would move the page
     * under the pointer, and the click would miss its control or reach another one.
     */
    let pressing = false;
    const press = () => {
      pressing = true;
      // The focus moves right with the press. Its release is nothing to wait for: the page may never hear of it (a
      // drag, the context menu).
      setTimeout(() => (pressing = false));
    };
    const leave = (event: Event) => {
      if (beside(popup, event.target) && !toggle()?.contains(event.target as Element)) close();
    };
    const page = popup.ownerDocument;
    const listeners = [
      on(page, 'mousedown', press, { capture: true }),
      on(page, 'click', leave, { capture: true }),
      on(page, 'contextmenu', leave, { capture: true }),
      on(page, 'focusin', (event) => {
        if (!pressing) leave(event);
      }),
    ];
    return () => listeners.forEach((off) => off());
  };
}
