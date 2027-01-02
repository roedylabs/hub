/** The focus where its element goes with a change of the page (`keepFocus`). */
import { tick } from 'svelte';

/**
 * Keeps the focus on the page when a change takes away the element that has it, such as the card with "Try again" once
 * the page has loaded after all: if the focus is inside `from` and lost afterwards, `to` takes it, a heading or a text
 * for a screen reader to read on from and for the next Tab. The page stays where it is scrolled to. Nothing happens if
 * the element stays, or if something else has the focus by then.
 *
 * To be called before the change shows, from an `$effect.pre` that reads what it depends on.
 */
export function keepFocus(from: Element | null | undefined, to: () => HTMLElement | null | undefined): void {
  if (!from?.contains(document.activeElement)) return;
  void tick().then(() => {
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected) return;
    const next = to();
    if (!next) return;
    if (!next.hasAttribute('tabindex')) next.tabIndex = -1;
    next.focus({ preventScroll: true });
  });
}
