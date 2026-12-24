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
 * `.app` (100dvh) or `.layer` (fixed), both end at the bottom edge of the
 * window or, on phones with one, above the navigation bar (`--sab`). It is
 * measured again on size changes of bar, page and window, on
 * scrolling (the bar is `sticky`) and at the end of its fade-in.
 *
 * Any other bar over the bottom of a page registers the same way
 * (`{@attach bottomBar}`: the bar of a selection, canvas "Administration" ›
 * Users). While two show, the toast sits above the higher one; when one
 * goes, it comes down to the other.
 *
 * A toast also lies above an open dialog. On the phone that is a sheet with
 * its buttons at the bottom, where the toast sits (`sheetButtons`): it moves
 * up only where it would cover the sheet's main action, and while a sheet is
 * open the bars of the page under it do not count.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/toast-lift.svelte.ts`).
 */
import type { Attachment } from 'svelte/attachments';

/** Distance between bar and toast. */
export const TOAST_GAP = 12;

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
 * Distance of the toast from the bottom edge for a bar with this rectangle
 * (window coordinates); `null` if it is not fully visible or not stuck to the
 * bottom (then the toast stays at its place). Two pixels below the edge still
 * count as visible: `innerHeight` and `offsetTop` are whole numbers, heights on
 * some phones are not.
 */
export function liftOf(rect: Place, viewport: number): number | null {
  if (rect.height <= 0 || rect.top < 0 || rect.bottom > viewport + 2) return null;
  if (viewport - rect.bottom > BAR_STUCK_MAX) return null;
  return Math.round(viewport - rect.top + TOAST_GAP);
}

/**
 * Where a sheet's buttons stand once the sheet is in place: its layout alone,
 * without the `transform` and `translate` it glides in and follows the finger
 * with. A toast that comes together with the sheet is in place at once, and
 * dragging the sheet does not move it. Inside the sheet, which moves as one,
 * the rectangles tell the place: `offsetTop` is rounded, and rounding there as
 * well would put the toast a pixel off. So would the noise of rectangles in
 * motion (474.50003), hence the thousandths.
 */
function placeOf(row: HTMLElement): Place {
  const { top: shown, height } = row.getBoundingClientRect();
  const sheet = row.offsetParent;
  let top = sheet ? Math.round((shown - sheet.getBoundingClientRect().top) * 1000) / 1000 : shown;
  for (let el = sheet; el instanceof HTMLElement; el = el.offsetParent) top += el.offsetTop;
  return { top, bottom: top + height, height };
}

/** How far the shell, and with it the toast's bottom edge, ends above the window's: the phone's navigation bar. */
const inset = (): number => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0;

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

  /** Measures all registered bars, the highest one counts; while a sheet is open only its buttons. */
  measure(): void {
    let best: number | null = null;
    const row = this.#front();
    if (row) best = this.#sheets.get(row) ? liftOf(placeOf(row), window.innerHeight) : null;
    else
      for (const bar of this.#bars) {
        const lift = liftOf(bar.getBoundingClientRect(), window.innerHeight);
        if (lift !== null && (best === null || lift > best)) best = lift;
      }
    this.bottom = best === null ? null : best - inset();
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

  /** The buttons of the sheet in front: the last one in the document, as for the focus (`focustrap`). */
  #front(): HTMLElement | undefined {
    let front: HTMLElement | undefined;
    for (const row of this.#sheets.keys())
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
    return [...this.#bars, ...this.#sheets.keys()];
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
 * Where such a field stands right above two side by side, the attachment goes
 * on the element around field and buttons: the toast then sits above the
 * field too (`ConfirmDialog`).
 */
export const sheetButtons =
  (above: boolean): Attachment<HTMLElement> =>
  (row) =>
    toastLift.addSheet(row, above);
