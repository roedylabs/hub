/**
 * A dialog in a window too low for it: a phone held sideways or with its
 * keyboard open, a small window, large text. It is then as high as the window
 * lets it, all of it scrolls (`tight`), and its buttons stay at its lower edge.
 * As long as it fits, nothing scrolls and nothing is cut off at its edges:
 * shadows and focus rings reach over them.
 *
 * The component gives the dialog its largest height and marks its parts; how
 * they look while it is `tight` is in its styles (`SettingsDialog`,
 * `ConfirmDialog`, the hub's "No connection"):
 *
 * - `{@attach low.room}` on what scrolls, with one child that holds everything.
 *   The buttons are in there too, so that the arrow keys scroll it from them.
 * - `{@attach low.buttons}` on the buttons at its end, `position: sticky` while
 *   it is `tight`. In windows so low that they would leave no room they may be
 *   `static` and scroll as well: one that has the focus ring then shows.
 * - `{@attach low.field}` on a field above them: while it has the focus, it
 *   shows.
 *
 * All of them get the focus without scrolling (a sheet still lies below the
 * window then).
 */
import { tick, untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

/**
 * What a field or a button keeps free above and under it when it is scrolled into view, as far as there is room: its
 * ring, the field's label, and the strip above the buttons.
 */
const GAP = 24;

export class DialogRoom {
  /** The window is too low for all of the dialog. */
  tight = $state(false);

  #room: HTMLElement | null = null;
  #buttons: HTMLElement | null = null;
  #field: HTMLElement | null = null;

  readonly room: Attachment<HTMLElement> = (room) => {
    this.#room = room;
    const all = room.firstElementChild;
    if (!(all instanceof HTMLElement) || typeof ResizeObserver !== 'function') return;
    const measure = () => {
      const tight = all.offsetHeight > room.clientHeight + 1;
      this.tight = tight;
      // The keyboard has just opened: the field it is for goes on showing, once the room scrolls.
      if (tight) void tick().then(this.#show);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    // With its padding, which goes to the buttons while it is `tight`: what is measured stays the same then.
    observer.observe(all, { box: 'border-box' });
    measure();
    return () => observer.disconnect();
  };

  readonly buttons: Attachment<HTMLElement> = (buttons) => {
    this.#buttons = buttons;
    buttons.addEventListener('focusin', this.#show);
    return () => {
      this.#buttons = null;
      buttons.removeEventListener('focusin', this.#show);
    };
  };

  readonly field: Attachment<HTMLElement> = (field) => {
    this.#field = field;
    field.addEventListener('focus', this.#show);
    // Typed in again after it was scrolled away: the browser does not know that the buttons cover it.
    field.addEventListener('input', this.#show);
    return () => {
      this.#field = null;
      field.removeEventListener('focus', this.#show);
      field.removeEventListener('input', this.#show);
    };
  };

  /**
   * Scrolls the room, and nothing else, as little as it takes to show what has the focus, wherever it was scrolled to:
   * the field above the buttons, or one of these where they scroll as well. Without its ring, after a press, a button
   * stays where it is: the dialog then starts with its title, and nothing moves under the finger. All by the layout
   * alone, since the dialog may still pop up or glide in. An effect that puts the focus there runs it as well, and is not
   * to run again, focus and all, when `tight` changes.
   */
  readonly #show = (): void => {
    const [room, field, buttons] = [this.#room, this.#field, this.#buttons];
    if (!untrack(() => this.tight) || !room) return;
    const sticky = !!buttons && getComputedStyle(buttons).position === 'sticky';
    const at = field?.matches(':focus') ? field : sticky ? null : buttons?.querySelector<HTMLElement>(':focus-visible');
    if (!at) return;
    const height = room.clientHeight - (sticky ? buttons.offsetHeight : 0);
    const gap = Math.min(GAP, Math.max(0, (height - at.offsetHeight) / 2));
    const top = at.offsetTop - room.offsetTop;
    const [first, last] = [top + at.offsetHeight + gap - height, top - gap];
    room.scrollTop = Math.max(first, Math.min(room.scrollTop, last));
  };
}
