/**
 * Toast above the bar "Unsaved changes": if the page has such a bar
 * (Administration › Email, Maintenance and Banner),
 * every toast sits 12 px above it instead of at its usual place, on the
 * desktop and on mobile.
 *
 * The distance is measured in one place rather than computed per page from
 * fixed sizes: the bar (`DirtyBar`) registers with
 * `{@attach unsavedBar}`, `toastLift.bottom` is then its distance from the
 * bottom edge of the shell plus its height plus 12 px. The toast sits in
 * `.app` (as high as the window) or `.layer` (fixed), both end at the bottom
 * edge of the window or, on phones with one, above the navigation bar: where
 * the shell ends is measured too. It is
 * measured again on size changes of bar, page and window, on
 * scrolling (the bar is `sticky`) and at the end of its fade-in. All of it is
 * in the page's own pixels, which "Font size" makes larger or smaller than
 * the window's (`./zoom.ts`).
 *
 * Any other bar over the bottom of a page registers the same way
 * (`{@attach bottomBar}`: the bar of a selection, canvas "Administration" ›
 * Users). While two show, the toast sits above the higher one; when one
 * goes, it comes down to the other.
 *
 * A toast also lies above an open dialog. On the phone that is a sheet with
 * its buttons at the bottom, where the toast sits (`sheetButtons`): it moves
 * up only where it would cover the sheet's main action, and while a sheet is
 * open the bars of the page under it do not count. On the desktop the dialog
 * stands in the middle of the window, and its buttons come down to the toast
 * only where the dialog is high or the window low (`dialogButtons`): if it
 * would touch one of them, or the field of a word to type above them, it sits
 * 12 px above all of it. For that it is measured itself (`Toast` registers
 * it): a short one fits beside a single button.
 *
 * In a window too low for a dialog the field scrolls, and goes under the
 * buttons (`DialogRoom`): there the toast sits above the buttons alone, and
 * above the field as well while some of it shows, on the phone too. In the
 * lowest ones the buttons scroll as well: a sheet's main action can then come
 * to where Cancel is otherwise, and the toast keeps clear of it like of the
 * field. Where that leaves it no room, as on a phone held sideways with its
 * keyboard, it covers as little of them as it can. Nothing pushes it out of
 * the window: in one that low it rather lies over part of the bar "Unsaved
 * changes" as well.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/toast-lift.svelte.ts`).
 */
import type { Attachment } from 'svelte/attachments';
import { rectOf, zoomOf } from './zoom.ts';

/** Distance between bar and toast. */
export const TOAST_GAP = 12;

/** The toast's usual distance from the bottom edge on the desktop, as in `Toast.svelte`. */
export const TOAST_BOTTOM = 32;
/** The same over a sheet, on the phone. */
const SHEET_TOAST_BOTTOM = 24;

/**
 * Largest distance of the bar from the bottom edge of the window at which it
 * counts as "stuck to the bottom". The fixed layout puts it 16 px
 * below main + 24 px `bottom` = 40 px on the desktop and on the tablet, on
 * mobile 8 px below the panel + 36 px padding + 12 px `bottom` =
 * 56 px. 120 px leaves room for
 * the bottom safe area of some devices (about 34 px) and rounding; if the bar
 * sits higher in the window with short content, the toast stays at its place.
 */
export const BAR_STUCK_MAX = 120;

/** Where a bar stands in the window, from its top edge. */
type Place = Pick<DOMRect, 'top' | 'bottom' | 'height'>;

/**
 * Distance of the toast from the bottom edge for a place with this rectangle
 * (window coordinates); `null` if it is not fully visible. Two pixels below the
 * edge still count as visible: `innerHeight` and `offsetTop` are whole numbers,
 * heights on some phones are not.
 */
function above(rect: Place, viewport: number): number | null {
  if (rect.height <= 0 || rect.top < 0 || rect.bottom > viewport + 2) return null;
  return Math.round(viewport - rect.top + TOAST_GAP);
}

/** The same for a bar; `null` also if it is not stuck to the bottom (then the toast stays at its place). */
export function liftOf(rect: Place, viewport: number): number | null {
  return viewport - rect.bottom > BAR_STUCK_MAX ? null : above(rect, viewport);
}

/** Distance of an element from the edge of the page as laid out, without any `transform`, in whole pixels. */
function laidOut(el: Element | null, side: 'offsetLeft' | 'offsetTop'): number {
  let sum = 0;
  for (let at = el; at instanceof HTMLElement; at = at.offsetParent) sum += at[side];
  return sum;
}

/**
 * Where a dialog's buttons stand once the dialog is in place: its layout alone,
 * without the `transform` and `translate` it pops up or glides in and follows
 * the finger with. A toast that comes together with the dialog is in place at
 * once, and dragging the sheet does not move it. Inside the dialog, which moves
 * as one, the rectangles tell the place, enlarged while it pops up from a
 * little smaller: `offsetTop` is rounded, and rounding there as well would put
 * the toast a pixel off. So would the noise of rectangles in motion
 * (474.50003), hence the thousandths.
 */
function placeOf(el: HTMLElement, dialog = el.offsetParent): Place & Pick<DOMRect, 'left' | 'right'> {
  const shown = rectOf(el);
  if (!dialog) return shown;
  const around = rectOf(dialog);
  // `matrix(0.94, 0, 0, 0.94, 0, 10)`; without a transform, or one that only moves it, 1.
  const scale = Number(/^matrix\(([^,]+)/.exec(getComputedStyle(dialog).transform)?.[1] ?? 1);
  const inside = (distance: number) => Math.round((distance / scale) * 1000) / 1000;
  const left = laidOut(dialog, 'offsetLeft') + inside(shown.left - around.left);
  const top = laidOut(dialog, 'offsetTop') + inside(shown.top - around.top);
  const [width, height] = [inside(shown.width), inside(shown.height)];
  return { left, right: left + width, top, bottom: top + height, height };
}

/** The window's height in the pixels of `el`, like everything that is measured and set here: the page may be zoomed. */
const windowHeight = (el: Element): number => window.innerHeight / zoomOf(el);

/**
 * What a dialog registers, from its lower end up: the element itself, or what is in it while it has no box of its own,
 * the buttons and the field above them (`display: contents`, in a window too low for the dialog).
 */
const partsOf = (row: HTMLElement): HTMLElement[] =>
  getComputedStyle(row).display === 'contents' ? ([...row.children] as HTMLElement[]).reverse() : [row];

/** How far the shell a toast lies in ends above the window: the phone's navigation bar. */
function inset(toast: HTMLElement | undefined): number {
  const shell = toast?.offsetParent;
  return shell ? Math.max(0, windowHeight(shell) - rectOf(shell).bottom) : 0;
}

const nextFrame = (run: () => void): void => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 16);
};

class ToastLift {
  /** Distance of the toast from the bottom edge in px, `null` at its usual place. */
  bottom = $state<number | null>(null);

  #bars = new Set<HTMLElement>();
  /** Buttons of the open sheets, each with whether the toast sits above them. */
  #sheets = new Map<HTMLElement, boolean>();
  /** Buttons of the open dialogs on the desktop. */
  #dialogs = new Set<HTMLElement>();
  /** The toast on show; for a moment two, when one takes the place of another. */
  #toasts = new Set<HTMLElement>();
  #queued = false;
  #observer: ResizeObserver | null = null;
  #schedule = (): void => {
    if (this.#queued) return;
    this.#queued = true;
    nextFrame(() => {
      this.#queued = false;
      this.measure();
    });
  };

  /**
   * Measures all registered bars, the highest one counts; while a sheet is open only its buttons. Where the toast would
   * then touch a button of a dialog, or the field above them, the dialog's count: all of its row, or of the row's parts
   * the first from below over which it touches neither. If there is none, it goes where it covers least of them, rather
   * over the Cancel of a sheet than over anything else.
   */
  measure(): void {
    let best: number | null = null;
    const row = this.#front();
    const toast = [...this.#toasts].at(-1);
    const edge = inset(toast);
    const parts = row ? partsOf(row) : [];
    const [buttons] = parts;
    const sheet = row && this.#sheets.get(row);
    if (sheet === undefined) {
      for (const bar of this.#bars) {
        const lift = liftOf(rectOf(bar), windowHeight(bar));
        if (lift !== null && (best === null || lift > best)) best = lift;
      }
    } else if (sheet && buttons) best = liftOf(placeOf(buttons), windowHeight(buttons));

    // No further up than the window: in low ones it covers part of the bar, or the label of a dialog's field.
    const most = toast ? Math.floor(windowHeight(toast) - toast.offsetHeight) : Infinity;
    if (best !== null) best = Math.min(best, most);

    if (buttons && toast) {
      // Where it stays at its usual place over a sheet, it is meant to cover Cancel there, the last of the buttons, and
      // may touch the action's edge. Where they scroll, the action itself may stand there: it then counts like the field.
      const scrolling = buttons !== row && getComputedStyle(buttons).position !== 'sticky';
      const cancel = [...buttons.querySelectorAll('button')].at(-1);
      const counts = (control: Element) =>
        sheet !== false || control.matches('input') || (scrolling && control !== cancel);
      const covered = (lift: number) => this.#covered(parts, toast, lift, counts);
      const usual = best ?? (sheet === undefined ? TOAST_BOTTOM : SHEET_TOAST_BOTTOM) + edge;
      if (covered(usual)) {
        const lifts = parts.flatMap((part) => {
          const { top, height } = placeOf(part);
          // Its upper edge will do: where all of a dialog scrolls, the lower one may be out of the window.
          return above({ top, bottom: top, height }, windowHeight(part)) ?? [];
        });
        // The first that is free. In the lowest windows, on a phone held sideways with its keyboard, there may be none,
        // at the window's lower edge neither: then the one where it covers least.
        best = [...lifts, edge]
          .map((lift) => Math.min(lift, most))
          .reduce((first, lift) => (covered(lift) < covered(first) ? lift : first));
      }
    }
    this.bottom = best === null ? null : Math.round(best - edge);
  }

  /**
   * How much `toast`, `lift` px above the window's bottom edge, would cover of the controls that count in the parts of a
   * dialog, the buttons and the field above them, in px of their height: over a page's bar it can be past the buttons of
   * a dialog that fills a low window.
   */
  #covered(parts: HTMLElement[], toast: HTMLElement, lift: number, counts: (control: Element) => boolean): number {
    const bottom = windowHeight(toast) - lift;
    const top = bottom - toast.offsetHeight;
    // It is laid out from the middle of the shell and moved to the left by half its width.
    const left = laidOut(toast, 'offsetLeft') - toast.offsetWidth / 2;
    const right = left + toast.offsetWidth;
    // All in the dialog, not in the part: buttons that stay while the dialog scrolls count that in their own place.
    const dialog = parts[0]?.offsetParent as HTMLElement | null;
    const box = dialog && placeOf(dialog, dialog);
    // What has scrolled out of the dialog or under the part below it does not show.
    let floor = box?.bottom ?? Infinity;
    let sum = 0;
    for (const part of parts) {
      const [from, to] = [Math.max(top, box?.top ?? 0), Math.min(bottom, floor)];
      floor = Math.min(floor, placeOf(part, dialog).top);
      for (const control of part.querySelectorAll<HTMLElement>('button, input')) {
        if (!counts(control)) continue;
        const at = placeOf(control, dialog);
        if (at.left < right && at.right > left) sum += Math.max(0, Math.min(at.bottom, to) - Math.max(at.top, from));
      }
    }
    return sum;
  }

  /** Registers a bar; the return value unregisters it. */
  add(bar: HTMLElement): () => void {
    this.#bars.add(bar);
    return this.#watch(bar, () => this.#bars.delete(bar));
  }

  /** Registers the buttons of an open sheet (`sheetButtons`); the return value unregisters them. */
  addSheet(row: HTMLElement, above: boolean): () => void {
    this.#sheets.set(row, above);
    return this.#watch(row, () => this.#sheets.delete(row));
  }

  /** Registers the buttons of an open dialog on the desktop (`dialogButtons`); the return value unregisters them. */
  addDialog(row: HTMLElement): () => void {
    this.#dialogs.add(row);
    return this.#watch(row, () => this.#dialogs.delete(row));
  }

  /** Registers the toast on show (`Toast`); the return value unregisters it. */
  addToast(toast: HTMLElement): () => void {
    this.#toasts.add(toast);
    return this.#watch(toast, () => this.#toasts.delete(toast));
  }

  /** The buttons of the dialog in front: the last one in the document, as for the focus (`focustrap`). */
  #front(): HTMLElement | undefined {
    let front: HTMLElement | undefined;
    for (const row of [...this.#sheets.keys(), ...this.#dialogs])
      if (!front || front.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) front = row;
    return front;
  }

  /** Measures now and whenever `el` or its parent changes, until the return value is called. */
  #watch(el: HTMLElement, forget: () => void): () => void {
    if (this.#watched().length === 1) this.#listen(true);
    this.#observer?.observe(el);
    if (el.parentElement) this.#observer?.observe(el.parentElement);
    el.addEventListener('animationend', this.#schedule);
    this.measure();
    return () => {
      el.removeEventListener('animationend', this.#schedule);
      forget();
      this.#observer?.unobserve(el);
      if (el.parentElement && !this.#watched().some((other) => other.parentElement === el.parentElement))
        this.#observer?.unobserve(el.parentElement);
      if (this.#watched().length === 0) this.#listen(false);
      this.measure();
    };
  }

  #watched(): HTMLElement[] {
    return [...this.#bars, ...this.#sheets.keys(), ...this.#dialogs, ...this.#toasts];
  }

  #listen(on: boolean): void {
    if (on) {
      window.addEventListener('resize', this.#schedule);
      window.addEventListener('scroll', this.#schedule, { capture: true, passive: true });
      if (typeof ResizeObserver === 'function') this.#observer = new ResizeObserver(this.#schedule);
      return;
    }
    window.removeEventListener('resize', this.#schedule);
    window.removeEventListener('scroll', this.#schedule, { capture: true });
    this.#observer?.disconnect();
    this.#observer = null;
  }
}

export const toastLift = new ToastLift();

/** On a bar over the bottom of a page that toasts sit above: `{@attach bottomBar}`. */
export const bottomBar: Attachment<HTMLElement> = (bar) => toastLift.add(bar);

/** On the bar "Unsaved changes": `{@attach unsavedBar}`. */
export const unsavedBar: Attachment<HTMLElement> = bottomBar;

/**
 * On the row of buttons at the bottom of a sheet on the phone:
 * `{@attach isMobile && sheetButtons(above)}`. `above` where a toast at its
 * usual place would cover the main action – a single button, or two side by
 * side: it then sits 12 px above the row. Of two buttons one above the other
 * the lower one is Cancel; there the toast stays at its usual place, so that
 * it hides neither the action nor, above the row, the field being filled in.
 * Where such a field stands right above them, the attachment goes on the
 * element around field and buttons: above two side by side the toast then sits
 * above the field too (`ConfirmDialog`), and in a window too low for the sheet
 * it keeps clear of what shows of the field, however many buttons there are,
 * and of the action once the buttons scroll.
 */
export const sheetButtons =
  (above: boolean): Attachment<HTMLElement> =>
  (row) =>
    toastLift.addSheet(row, above);

/**
 * On the row of buttons at the bottom of a dialog on the desktop:
 * `{@attach dialogButtons}`. Where a toast would touch one of them, Cancel as
 * well, it sits 12 px above the row; everywhere else it stays at its place.
 * With a field right above the buttons the attachment goes on the element
 * around both, as for `sheetButtons`, and the field counts like a button.
 */
export const dialogButtons: Attachment<HTMLElement> = (row) => toastLift.addDialog(row);
