/**
 * Dragging sheets (mobile) and dialogs (tablet) down to close them, a sheet
 * gliding out when it is closed otherwise, and swiping the toast away:
 * follows the pointer, rubber band upwards, sliding out or springing back.
 *
 * The gesture paints directly on the DOM (offset of the panel or toast,
 * opacity of the backdrop), not via Svelte state. One gesture at a time.
 * Plain DOM without Svelte at runtime, so that the hub's frame (`frame.js`)
 * uses it too (`@roedy/ui/swipe`); a gesture that starts hides the tooltip
 * through `onGestureStart` (`tooltip.svelte.ts`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/swipe.ts`), trimmed to
 * dragging sheets and dialogs and swiping the toast (no swiping of list rows,
 * no pulling up "More", no swiping back).
 */
import { EASINGS } from '@roedy/tokens';
import type { Attachment } from 'svelte/attachments';
import { zoomOf } from './zoom.ts';

// --- Gesture maths (without DOM) ---

/** Distance in px from which a movement counts as a gesture (`gDecide` after 8 px). */
export const SLOP = 8;

/** Rubber band: grows with `d` but stays below `max` (`rubber`). */
export const rubber = (d: number, max: number): number => (max * d) / (d + max);

/** After springing back the toast runs this much longer and then goes as if expired (`gRelease`). */
export const TOAST_BACK_MS = 2400;

/** Offset of the toast: free sideways and downwards, upwards only as a rubber band. */
export const toastOffset = (dx: number, dy: number): [number, number] => [dx, dy > 0 ? dy : -rubber(-dy, 18)];

/** Opacity of the toast while dragging: fades with the distance, at most to 25 %. */
export const toastOpacity = (dx: number, dy: number): number =>
  1 - Math.min(0.75, Math.hypot(dx, Math.max(0, dy)) / 140);

/** The toast goes: dragged further than 56 px sideways or down, or flung faster than 0.5 px/ms. */
export const toastGone = (dx: number, dy: number, vx: number, vy: number): boolean =>
  Math.hypot(dx, Math.max(0, dy)) > 56 || Math.hypot(vx, Math.max(0, vy)) > 0.5;

/** A sheet closes when dragged further than 30 % of its height and not flung back up, or when flung down faster than 0.5 px/ms. */
export const sheetCloses = (off: number, height: number, vy: number): boolean =>
  (off > height * 0.3 && vy > -0.3) || vy > 0.5;

/** Duration in ms of a sheet sliding out: its height at the release velocity (at least 1.6 px/ms), 150 to 300 ms. */
export const sheetOutMs = (height: number, vy: number): number =>
  Math.round(Math.max(150, Math.min(300, height / Math.max(Math.abs(vy), 1.6))));

/** Velocity in px/ms of a fling after `dt` ms: decays by 0.996 per ms. */
export const flingDecay = (v: number, dt: number): number => v * 0.996 ** dt;

/** Point of the pointer: x, y and time stamp of the event. */
export type TrackPoint = readonly [x: number, y: number, t: number];

/**
 * Velocity in px/ms over the last points, on release at time `at`; null if
 * the pointer was last standing still (90 ms without movement).
 */
export function velocity(points: readonly TrackPoint[], at: number): [number, number] {
  const a = points[0];
  const b = points[points.length - 1];
  if (!a || !b) return [0, 0];
  const dt = b[2] - a[2];
  if (dt <= 0 || at - b[2] >= 90) return [0, 0];
  return [(b[0] - a[0]) / dt, (b[1] - a[1]) / dt];
}

// --- Tracking the pointer ---

/** One pointer at a time, and no new gesture while one slides out. */
let tracking = false;
let animating = false;

/** What a gesture that takes the pointer does first (`onGestureStart`). */
let onStart = (): void => {};

/** Runs `fn` whenever a gesture takes the pointer (`gStart`), e.g. hiding the tooltip; the latest one counts. */
export function onGestureStart(fn: () => void): void {
  onStart = fn;
}

export interface Steps {
  /** After 8 px: does the movement belong to this gesture? Otherwise tracking ends (scrolling stays with the browser). */
  decide: (dx: number, dy: number) => boolean;
  start: () => void;
  /**
   * Movement since the point of decision, in the pixels of the element the pointer went down on, so that what it moves
   * stays under it (the page may be zoomed); with the pointer event (at the decision the one that decided).
   */
  move: (dx: number, dy: number, e: PointerEvent) => void;
  /**
   * Released with the velocity in these px/ms; `cancelled` if the browser cancelled
   * the gesture (`pointercancel`, e.g. a system gesture): then back without an
   * action.
   */
  end: (vx: number, vy: number, cancelled: boolean) => void;
}

const EDITABLE = 'input,textarea,select,[contenteditable="true"],[draggable="true"]';

/**
 * Gestures that wait for the decision on the pointer `down`: the attachments
 * of nested elements all join the same pointer, the innermost (first in the
 * bubbling order) is asked first and the first that takes the movement wins
 * (one `gDecide` for all gestures).
 */
let pending: { down: PointerEvent; candidates: Steps[]; drop: (steps: Steps) => void } | null = null;

/** May a gesture start at this place (`onGDown`)? Also while an inner gesture still waits for the decision on the same pointer. */
export function canStart(e: PointerEvent): boolean {
  if ((tracking && pending?.down !== e) || animating || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0))
    return false;
  return !(e.target instanceof Element && e.target.closest(EDITABLE));
}

/**
 * Swallow the click after a gesture so that the row does not open and no
 * button triggers (`gSup`): the next click, for at most 300 ms – the browser
 * produces the click of a tap after `touchend`, not always in the same tick.
 */
function swallowClick(): void {
  const off = () => {
    clearTimeout(timer);
    window.removeEventListener('click', swallow, true);
  };
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    off();
  };
  const timer = setTimeout(off, 300);
  window.addEventListener('click', swallow, true);
}

/**
 * Tracks the pointer from `down` across the window until release (`onGDown`,
 * `onGMove`, `onGUp`). A further call for the same `down` (an outer element)
 * only adds its steps as a candidate for the decision.
 *
 * Returns the cancellation for an element that goes away during the gesture:
 * its steps leave the decision, and if the gesture is its own (or nobody else
 * waits any more) the tracking ends without `end` and without swallowing the
 * next click.
 */
export function follow(down: PointerEvent, steps: Steps): () => void {
  if (tracking && pending?.down === down) {
    pending.candidates.push(steps);
    const { drop } = pending;
    return () => drop(steps);
  }
  tracking = true;
  const candidates = [steps];
  let done = false;
  const id = down.pointerId;
  let x0 = down.clientX;
  let y0 = down.clientY;
  let decided = false;
  const zoom = down.target instanceof Element ? zoomOf(down.target) : 1;
  const points: TrackPoint[] = [[down.clientX, down.clientY, down.timeStamp]];
  const root = document.documentElement.style;

  const stop = () => {
    done = true;
    tracking = false;
    pending = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    root.userSelect = '';
    root.webkitUserSelect = '';
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    points.push([e.clientX, e.clientY, e.timeStamp]);
    if (points.length > 6) points.shift();
    const dx = e.clientX - x0;
    const dy = e.clientY - y0;
    if (decided) {
      steps.move(dx / zoom, dy / zoom, e);
      return;
    }
    if (Math.hypot(dx, dy) < SLOP) return;
    const won = candidates.find((c) => c.decide(dx, dy));
    if (!won) {
      stop();
      return;
    }
    steps = won;
    pending = null;
    decided = true;
    x0 = e.clientX;
    y0 = e.clientY;
    // No text selection during the gesture (`gStart`).
    root.userSelect = 'none';
    root.webkitUserSelect = 'none';
    window.getSelection()?.removeAllRanges();
    onStart();
    steps.start();
    steps.move(0, 0, e);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    stop();
    if (!decided) return;
    swallowClick();
    const cancelled = e.type !== 'pointerup';
    const [vx, vy] = cancelled ? [0, 0] : velocity(points, e.timeStamp);
    steps.end(vx / zoom, vy / zoom, cancelled);
  };
  const drop = (gone: Steps) => {
    if (done) return;
    if (decided) {
      if (steps === gone) stop();
      return;
    }
    const i = candidates.indexOf(gone);
    if (i >= 0) candidates.splice(i, 1);
    if (!candidates.length) stop();
  };
  pending = { down, candidates, drop };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  const own = steps;
  return () => drop(own);
}

/** Curves for springing back and sliding out; a sheet slides down with `SHEET_OUT` and glides out with `GLIDE`. */
const SPRING = 'cubic-bezier(.2,1.15,.35,1)';
const SHEET_OUT = 'cubic-bezier(.3,.6,.4,1)';
const GLIDE = EASINGS['--ease-glide'];

/** Runs `fn` after `ms` and blocks new gestures until then (`later`); what it returns calls it off. */
function later(ms: number, fn: () => void): () => void {
  animating = true;
  const timer = setTimeout(() => {
    animating = false;
    fn();
  }, ms);
  return () => {
    clearTimeout(timer);
    animating = false;
  };
}

// --- Sheet ---

/** Momentum scrolling after releasing a sheet (`gFling`); a new touch stops it. */
let flingRaf = 0;

/** Scrolls `sc` on with the velocity `v` in px/ms until it stops or reaches the end. */
function fling(sc: HTMLElement, v: number): void {
  cancelAnimationFrame(flingRaf);
  if (Math.abs(v) < 0.05) return;
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(32, now - last);
    last = now;
    v = flingDecay(v, dt);
    const before = sc.scrollTop;
    sc.scrollTop = before + v * dt;
    if (Math.abs(v) > 0.03 && sc.scrollTop !== before) flingRaf = requestAnimationFrame(step);
  };
  flingRaf = requestAnimationFrame(step);
}

/** Nearest element between `from` and `stop` (exclusive) that scrolls vertically or horizontally (`gScroller`). */
function scroller(from: Element, stop: Element, axis: 'x' | 'y' = 'y'): HTMLElement | null {
  for (let n: Element | null = from; n && n !== stop; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const cs = getComputedStyle(n);
    const o = axis === 'y' ? cs.overflowY : cs.overflowX;
    const more = axis === 'y' ? n.scrollHeight > n.clientHeight + 1 : n.scrollWidth > n.clientWidth + 1;
    if ((o === 'auto' || o === 'scroll') && more) return n;
  }
  return null;
}

/** Takes the gesture's inline styles off the panel and its backdrop again. */
function resetSheet(el: HTMLElement, scrim: HTMLElement | null): void {
  el.style.transition = '';
  el.style.translate = '';
  if (scrim) {
    scrim.style.transition = '';
    scrim.style.opacity = '';
  }
}

/** Closes the layer with a `mousedown` on its backdrop, exactly like a click on it. */
function closeVia(scrim: HTMLElement | null): void {
  scrim?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

/** The panel a drag holds right now, with its backdrop. */
let grabbed: { el: HTMLElement; scrim: HTMLElement | null } | null = null;

/**
 * A drag that holds the panel lets go of it: the panel is back in place, and
 * the rest of the gesture neither moves nor closes it. The pointer is still
 * followed until its release, whose click is swallowed as after every drag.
 * Returns whether a drag held it.
 */
function letGo(el: HTMLElement): boolean {
  if (grabbed?.el !== el) return false;
  resetSheet(el, grabbed.scrim);
  grabbed = null;
  return true;
}

/** Panels on their way out (`leave`), each with what ends it early (`stopClosing`). */
const leaving = new WeakMap<HTMLElement, () => void>();

/** What a panel on its way out and its backdrop keep from every handler. */
const TAPS_AND_KEYS = ['pointerdown', 'mousedown', 'click', 'keydown'];

function eat(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}

/**
 * A panel's way out, after a drag as well as with `closeSheet`: down out of
 * view by `by` px in `ms` on `curve` while the backdrop fades, and then
 * `close` closes the layer, once. Until then closing it again does nothing,
 * and panel and backdrop take no taps or keys; the panel leaves its taps to
 * the backdrop, which still keeps them from the page below. A panel that went
 * away with its component meanwhile closes nothing: what is open by then is
 * another layer. One that is still there afterwards (the layer refused to
 * close, or stays in the page while closed) is back in place.
 */
function leave(
  el: HTMLElement,
  scrim: HTMLElement | null,
  by: number,
  ms: number,
  curve: string,
  close: () => void,
): void {
  const layers = scrim ? [el, scrim] : [el];
  el.style.transition = `translate ${ms}ms ${curve}`;
  el.style.translate = `0 ${by}px`;
  el.style.pointerEvents = 'none';
  if (scrim) {
    scrim.style.transition = `opacity ${ms}ms ease`;
    scrim.style.opacity = '0';
  }
  for (const layer of layers) for (const type of TAPS_AND_KEYS) layer.addEventListener(type, eat, true);

  const free = () => {
    leaving.delete(el);
    for (const layer of layers) for (const type of TAPS_AND_KEYS) layer.removeEventListener(type, eat, true);
  };
  const restore = () => {
    resetSheet(el, scrim);
    el.style.pointerEvents = '';
    for (const layer of layers) layer.style.animation = '';
  };
  const callOff = later(ms, () => {
    free();
    if (el.isConnected) close();
    // Only once the layer is gone, so that the panel does not show up again; not if it is leaving anew.
    requestAnimationFrame(() => {
      if (!leaving.has(el)) restore();
    });
  });
  leaving.set(el, () => {
    callOff();
    free();
    restore();
  });
}

/**
 * Ends a panel's way out early and puts it back into place, without closing
 * it: for a layer that stays in the page while closed and opens again before
 * its way out has ended. A drag that still holds the panel lets go of it.
 */
export function stopClosing(el: HTMLElement): void {
  leaving.get(el)?.();
  letGo(el);
}

/** Springs the panel back into place in `ms` and shows the backdrop fully; returns `ms`. */
function springIn(el: HTMLElement, scrim: HTMLElement | null, ms: number): number {
  el.style.transition = `translate ${ms}ms ${SPRING}`;
  el.style.translate = '0 0';
  if (scrim) {
    scrim.style.transition = `opacity ${ms}ms ease`;
    scrim.style.opacity = '1';
  }
  return ms;
}

/** Values of a sheet or dialog that can be dragged down to close it. */
export interface SheetDrag {
  /** Setting "Animations": without it, the sheet closes or comes back immediately. */
  animations: boolean;
  /**
   * Backdrop of the layer: fades while dragging, and the gesture closes the
   * layer with a `mousedown` on it, exactly like a click on the backdrop.
   * Without it the parent element (a dialog inside its backdrop).
   */
  scrim?: HTMLElement | null;
  /** Closes the layer once the gesture slid it out, instead of the `mousedown` on the backdrop. */
  close?: () => void;
}

/**
 * Dragging a sheet (mobile) or dialog (tablet) down to close it, as an
 * attachment on the panel; `null` from `get` turns it off (desktop with a
 * mouse, a confirmation without "Cancel"). Vertical movement anywhere on the
 * panel except in fields; inside content that is scrolled, the content
 * scrolls first and the panel only follows from `scrollTop ≤ 0` downwards
 * (with a mouse it follows at once and scrolls the content itself).
 * Upwards only as a rubber band, the backdrop fades with the offset. Released
 * far or fast enough, the panel slides out and the layer closes; otherwise, and
 * always after `pointercancel`, it springs back. Content that was scrolled
 * keeps scrolling with momentum.
 */
export function dragSheet(get: () => SheetDrag | null): Attachment<HTMLElement> {
  return (el) => {
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    /** Touch that may become this gesture: where it went down, and whether the gesture has taken it. */
    let touch: { x: number; y: number; target: Element; taken: boolean } | null = null;
    /** Ends the tracking of the current pointer when the attachment goes away during the gesture. */
    let cancel: (() => void) | null = null;

    /**
     * Vertical movement the panel takes on touch: anywhere, inside scrolled content only downwards from its top – and
     * from that of all the content around it (a text that scrolls in a list).
     */
    const owns = (target: Element, dx: number, dy: number): boolean => {
      if (Math.abs(dx) > Math.abs(dy)) return false;
      for (let sc = scroller(target, el); sc; sc = sc.parentElement && scroller(sc.parentElement, el))
        if (dy <= 0 || sc.scrollTop > 0) return false;
      return true;
    };

    // The panel has `touch-action: pan-y` so that its content scrolls natively; the browser would then also
    // take a drag of the panel itself and cancel it (`pointercancel`). Its touch moves are kept from the
    // browser once the movement is the panel's drag (from `SLOP`, below the browsers' own pan thresholds of
    // about 10 to 15 px), so it follows the finger wherever it is held. Below `SLOP` nothing is cancelled:
    // a tap that drifts a few pixels keeps its click on the controls in the panel.
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!touch || !t || e.touches.length !== 1 || !e.cancelable) return;
      const dx = t.clientX - touch.x;
      const dy = t.clientY - touch.y;
      if (touch.taken || (Math.hypot(dx, dy) >= SLOP && owns(touch.target, dx, dy))) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) touch = null;
    };

    const onDown = (e: PointerEvent) => {
      cancelAnimationFrame(flingRaf);
      touch = null;
      if (!canStart(e)) return;
      const o = get();
      if (!o) return;
      const ms = (n: number) => (o.animations ? n : 0);
      const target = e.target instanceof Element ? e.target : el;
      const mouse = e.pointerType === 'mouse';
      let scrim: HTMLElement | null = null;
      let sc: HTMLElement | null = null;
      let st0 = 0;
      let height = 0;
      let off = 0;
      const own = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY, target, taken: false } : null;
      touch = own;

      cancel = follow(e, {
        decide: (dx, dy) => {
          if (leaving.has(el) || Math.abs(dx) > Math.abs(dy) || (!mouse && !owns(target, dx, dy))) {
            // Not this gesture (or closed under the finger): the rest of the touch stays with the browser.
            if (touch === own) touch = null;
            return false;
          }
          sc = scroller(target, el);
          st0 = sc ? sc.scrollTop : 0;
          return true;
        },
        start: () => {
          if (own) own.taken = true;
          clearTimeout(resetTimer);
          scrim = o.scrim === undefined ? el.parentElement : o.scrim;
          grabbed = { el, scrim };
          height = el.offsetHeight;
          el.style.transition = 'none';
          if (scrim) scrim.style.transition = 'none';
        },
        move: (_dx, dy) => {
          if (grabbed?.el !== el) return;
          off = dy;
          if (sc) {
            const want = st0 - dy;
            sc.scrollTop = Math.max(0, want);
            off = want < 0 ? -want : 0;
          }
          el.style.translate = `0 ${off >= 0 ? off : -rubber(-off, 30)}px`;
          if (scrim) scrim.style.opacity = String(Math.max(0, 1 - Math.max(0, off) / height));
        },
        end: (_vx, vy, cancelled) => {
          // Closed under the finger (`letGo`): the release closes nothing more.
          if (grabbed?.el !== el) return;
          grabbed = null;
          if (sc && off <= 0) {
            if (!cancelled) fling(sc, -vy);
            resetSheet(el, scrim);
            return;
          }
          // Cancelled by the browser or the system (`pointercancel`): back, even beyond the threshold.
          if (!cancelled && sheetCloses(off, height, vy)) {
            const out = ms(sheetOutMs(height, vy));
            leave(el, scrim, height + 24, out, SHEET_OUT, () => (o.close ? o.close() : closeVia(scrim)));
            return;
          }
          // Closed while it springs back, the panel is on its way out from there (`closeSheet`).
          const settled = () => {
            if (!leaving.has(el)) resetSheet(el, scrim);
          };
          resetTimer = setTimeout(settled, springIn(el, scrim, ms(440)) + 30);
        },
      });
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      clearTimeout(resetTimer);
      // Removed during a gesture (the layer closed another way): stop following the pointer, without closing.
      cancel?.();
      letGo(el);
    };
  };
}

/** A bottom sheet on the phone glides out in this time when closed with ×, its backdrop, Escape or Cancel (ms). */
export const SHEET_CLOSE_MS = 380;

/**
 * Closes a bottom sheet on the phone with ×, its backdrop, Escape or Cancel
 * (Roedy Webmail's): it glides down out of view in `SHEET_CLOSE_MS` (to its
 * height + 48 px) while the backdrop fades, also from where it springs back
 * after a drag, and only then `close` closes it. Meanwhile the sheet takes no
 * taps or keys, its backdrop keeps taps from the page below, and the focus
 * stays inside until it is gone; a further call does nothing then, nor does
 * one while a drag slides it out. At once without a sheet (`el` null: a
 * dialog on the desktop), without animations and while a drag holds it, whose
 * release then closes nothing more. A sheet that went away with its component
 * meanwhile closes nothing; one that is still there afterwards (the layer
 * refused to close) is back in place.
 */
export function closeSheet(
  el: HTMLElement | null | undefined,
  scrim: HTMLElement | null | undefined,
  animations: boolean,
  close: () => void,
): void {
  if (el && leaving.has(el)) return;
  // A drag that holds the sheet lets go of it first: its release would close the layer again.
  const held = !!el && letGo(el);
  if (!el || held || !animations) {
    close();
    return;
  }
  el.style.animation = 'none';
  if (scrim) scrim.style.animation = 'none';
  leave(el, scrim ?? null, el.offsetHeight + 48, SHEET_CLOSE_MS, GLIDE, close);
}

// --- Toast ---

/** Values of the swipeable toast (`toastSwipe()` builds them for `ui.toasts`). */
export interface ToastSwipe {
  animations: boolean;
  /** Gesture starts: the toast stays until it ends. */
  hold: () => void;
  /** Swiped away: close the toast, send a pending action immediately. */
  away: () => void;
  /** Sprung back: the toast runs for another `TOAST_BACK_MS` and then goes as if expired. */
  back: () => void;
}

/**
 * Swiping the toast (`data-g="toast"`, `touch-action: none`) in any direction
 * except up: far or fast enough it flies out, otherwise it springs back; after
 * `pointercancel` it always springs back. A short tap on "Undo" stays a click.
 * Only where `get` returns values: in the shell on mobile and on tablets
 * (`ui.swipeOn`), there with any pointer. Without (desktop layout, pages
 * without a shell) the toast does not move and its text stays selectable.
 */
export function swipeToast(get: () => ToastSwipe | null): Attachment<HTMLElement> {
  return (el) => {
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    /** Ends the tracking of the current pointer when the toast goes away during the gesture. */
    let cancel: (() => void) | null = null;
    /** Values of a gesture under way that paused the toast. */
    let held: ToastSwipe | null = null;

    const onDown = (e: PointerEvent) => {
      const o = get();
      if (!o || !canStart(e)) return;
      const ms = (n: number) => (o.animations ? n : 0);
      let dx = 0;
      let dy = 0;
      cancel = follow(e, {
        decide: () => true,
        start: () => {
          clearTimeout(resetTimer);
          held = o;
          o.hold();
          el.style.transition = 'none';
        },
        move: (x, y) => {
          dx = x;
          dy = y;
          const [tx, ty] = toastOffset(x, y);
          el.style.translate = `${tx}px ${ty}px`;
          el.style.filter = `opacity(${toastOpacity(x, y)})`;
        },
        end: (vx, vy, cancelled) => {
          cancel = null;
          held = null;
          if (!cancelled && toastGone(dx, dy, vx, vy)) {
            const t = ms(200);
            const py = Math.max(0, dy);
            const n = Math.max(Math.hypot(dx, py), 1);
            el.style.transition = `translate ${t}ms ease-out, filter ${t}ms ease-out`;
            el.style.translate = `${dx + (dx / n) * 120}px ${py + (py / n) * 120}px`;
            el.style.filter = 'opacity(0)';
            later(t, o.away);
            return;
          }
          const t = ms(380);
          el.style.transition = `translate ${t}ms ${SPRING}, filter ${t}ms ease`;
          el.style.translate = '0 0';
          el.style.filter = 'opacity(1)';
          o.back();
          resetTimer = setTimeout(() => {
            el.style.transition = '';
            el.style.translate = '';
            el.style.filter = '';
          }, t + 30);
        },
      });
    };

    el.addEventListener('pointerdown', onDown);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      clearTimeout(resetTimer);
      cancel?.();
      // Removed in the middle of a gesture: the toast must not stay paused.
      held?.back();
      held = null;
    };
  };
}

/**
 * Swiping values for `ui.toasts`: paused during the gesture, sent at once when
 * swiped away, another `TOAST_BACK_MS` when it springs back – only while the
 * same toast is shown; a new one that replaces it during the gesture runs on
 * its own. `current` is the shown toast's `id` (`ui.toast?.id`).
 *
 * From Roedy Mail's layout (`apps/web/src/routes/+layout.svelte`, `toastSwipe`).
 */
export function toastSwipe(
  toasts: { hold: () => void; dismiss: () => void; resume: (ms: number) => void },
  current: () => number | null,
  animations: () => boolean,
): ToastSwipe {
  let swiped: number | null = null;
  const same = () => swiped !== null && current() === swiped;
  return {
    get animations() {
      return animations();
    },
    hold: () => {
      swiped = current();
      toasts.hold();
    },
    away: () => {
      if (same()) toasts.dismiss();
    },
    back: () => {
      if (same()) toasts.resume(TOAST_BACK_MS);
    },
  };
}
