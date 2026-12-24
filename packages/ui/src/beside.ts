/**
 * Whether `target` lies beside `root`, an open popup with its toggle: the focus or a click there closes it. Not in a
 * dialog laid over the page ("No connection"), under which the popup waits and which gives the focus back to it; in a
 * dialog of its own, the rest of that dialog lies beside it.
 */
export function beside(root: Element | null | undefined, target: EventTarget | null): boolean {
  if (!root || !(target instanceof Element) || root.contains(target)) return false;
  const dialog = target.closest('[aria-modal="true"]');
  return !dialog || dialog.contains(root);
}
