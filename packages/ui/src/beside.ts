/**
 * An open popup closes once the user goes on elsewhere (`closeOnOutside`, the
 * package's export), and what counts as elsewhere: beside it (`beside`).
 */
import type { Attachment } from 'svelte/attachments';
import { on } from 'svelte/events';

const MODAL = '[aria-modal="true"]';

/** Whether a dialog shows, and does not wait closed in the page. */
const shows = (dialog: Element) =>
  typeof dialog.checkVisibility !== 'function' || dialog.checkVisibility({ visibilityProperty: true });

/**
 * Whether `target` lies beside `root`, an open popup with its toggle: the focus or a click there closes it. Not in a
 * dialog laid over the page ("No connection") or on the ground around it: the popup waits under it and gets the focus
 * back. In a dialog of its own, the rest of that dialog lies beside it.
 */
export function beside(root: Element | null | undefined, target: EventTarget | null): boolean {
  if (!root || !(target instanceof Element) || root.contains(target)) return false;
  const dialog = target.closest(MODAL) ?? [...target.querySelectorAll(MODAL)].find(shows);
  return !dialog || dialog.contains(root);
}

/**
 * Closes an open popup (a menu, a list) once the user goes on elsewhere in the page: with a click or the context menu
 * outside it, which still do what they are for, or when the focus moves on (Tab, a shortcut). It stays open when the
 * window loses the focus, when a finger scrolls the page, and under a modal dialog laid over the page
 * (`aria-modal="true"`, "No connection").
 *
 * `{@attach closeOnOutside(close)}` goes on an element around the popup and the button that opens it; neither counts as
 * outside. With the button elsewhere in the page it goes on the popup itself, and `toggle` returns that button: a click
 * on it is left to it. `close` is also called while the popup is closed, if the element stays in the page.
 */
export function closeOnOutside(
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
