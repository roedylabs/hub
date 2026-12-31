// Taken over from Roedy Mail (`apps/web/src/lib/swipe.test.ts`), trimmed to dragging sheets and dialogs and swiping
// the toast; `toastSwipe` from Mail's layout.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pointer, zoomPage } from './testing/index.ts';
import {
  closeSheet,
  dragSheet,
  flingDecay,
  onGestureStart,
  rubber,
  SHEET_CLOSE_MS,
  sheetCloses,
  sheetOutMs,
  stopClosing,
  swipeToast,
  TOAST_BACK_MS,
  toastGone,
  toastOffset,
  toastOpacity,
  toastSwipe,
  velocity,
  type SheetDrag,
} from './swipe.ts';

describe('gesture maths', () => {
  it('rubber band', () => {
    expect(rubber(0, 28)).toBe(0);
    expect(rubber(1000, 28)).toBeLessThan(28);
  });

  it('sheet: closes from 30 % unless flung back up, or when flung down', () => {
    expect(sheetCloses(121, 400, 0)).toBe(true);
    expect(sheetCloses(120, 400, 0)).toBe(false);
    expect(sheetCloses(200, 400, -0.29)).toBe(true);
    expect(sheetCloses(200, 400, -0.3)).toBe(false);
    expect(sheetCloses(10, 400, 0.51)).toBe(true);
    expect(sheetCloses(10, 400, 0.5)).toBe(false);
  });

  it('sheet: slides out in 150 to 300 ms at the release velocity of at least 1.6 px/ms', () => {
    expect(sheetOutMs(400, 0)).toBe(250);
    expect(sheetOutMs(400, 2)).toBe(200);
    expect(sheetOutMs(400, 10)).toBe(150);
    expect(sheetOutMs(800, 0)).toBe(300);
    expect(sheetOutMs(800, -2)).toBe(300);
  });

  it('toast: upwards only a rubber band, gone from 56 px or 0.5 px/ms', () => {
    expect(toastOffset(10, 20)).toEqual([10, 20]);
    expect(toastOffset(0, -100)[1]).toBeCloseTo(-rubber(100, 18));
    expect(toastOpacity(0, 0)).toBe(1);
    expect(toastOpacity(0, 1000)).toBeCloseTo(0.25);
    expect(toastGone(57, 0, 0, 0)).toBe(true);
    expect(toastGone(0, 50, 0, 0)).toBe(false);
    expect(toastGone(0, -200, 0, 0)).toBe(false);
    expect(toastGone(0, 0, 0, 0.6)).toBe(true);
    expect(toastGone(0, 0, 0, -0.6)).toBe(false);
  });

  it('fling decays by 0.996 per ms', () => {
    expect(flingDecay(1, 0)).toBe(1);
    expect(flingDecay(1, 16)).toBeCloseTo(0.996 ** 16);
    expect(flingDecay(-2, 100)).toBeCloseTo(-2 * 0.996 ** 100);
  });

  it('velocity only with fresh movement', () => {
    const pts = [
      [0, 0, 0],
      [50, 10, 50],
    ] as const;
    expect(velocity(pts, 60)).toEqual([1, 0.2]);
    expect(velocity(pts, 140)).toEqual([0, 0]);
    expect(velocity([[0, 0, 0]], 10)).toEqual([0, 0]);
    expect(velocity([], 10)).toEqual([0, 0]);
  });
});

describe('dragSheet', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  /** Dialog inside its backdrop (desktop layout), 400 px high, optionally with a scrolled list inside. */
  function sheet(o: SheetDrag | null = { animations: false }, scroll?: number) {
    const scrim = document.createElement('div');
    const el = document.createElement('div');
    el.innerHTML = '<div class="list" style="overflow-y: auto"><button type="button">Row</button></div>';
    scrim.append(el);
    document.body.append(scrim);
    Object.defineProperty(el, 'offsetHeight', { value: 400 });
    const list = el.querySelector<HTMLElement>('.list');
    if (!list) throw new Error('no list');
    if (scroll !== undefined) {
      Object.defineProperty(list, 'scrollHeight', { value: 1000 });
      Object.defineProperty(list, 'clientHeight', { value: 300 });
      list.scrollTop = scroll;
    }
    const closed = vi.fn();
    scrim.addEventListener('mousedown', (e) => {
      if (e.target === scrim) closed();
    });
    const off = dragSheet(() => o)(el);
    const row = list.querySelector('button');
    if (!row) throw new Error('no row');
    return { scrim, el, list, row, closed, off };
  }

  /** Drags from (100, 100) to `y`: decided after 10 px, released after standing still (no velocity). */
  function drag(target: Element, ...ys: number[]) {
    pointer('pointerdown', 100, 100, target);
    for (const y of ys) pointer('pointermove', 100, y);
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, ys[ys.length - 1] ?? 100);
    window.dispatchEvent(new MouseEvent('click'));
  }

  /** Touch event at (x, y) on `target`; returns whether the gesture kept it from the browser. */
  function touch(type: string, x: number, y: number, target: Element): boolean {
    const e = new Event(type, { bubbles: true, cancelable: true });
    const touches = type === 'touchmove' ? [{ clientX: x, clientY: y }] : [];
    Object.assign(e, { touches });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  }

  it('follows downwards, fades the backdrop and closes the layer via the backdrop when released beyond 30 %', () => {
    vi.useFakeTimers();
    const { scrim, el, closed } = sheet();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    expect(el.style.transition).toBe('none');
    expect(scrim.style.transition).toBe('none');
    pointer('pointermove', 100, 270);
    expect(el.style.translate).toBe('0px 160px');
    expect(scrim.style.opacity).toBe('0.6');
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 270);
    window.dispatchEvent(new MouseEvent('click'));
    expect(el.style.transition).toBe('translate 0ms cubic-bezier(0.3, 0.6, 0.4, 1)');
    expect(el.style.translate).toBe('0px 424px');
    expect(scrim.style.opacity).toBe('0');
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(closed).toHaveBeenCalledTimes(1);
    // The layer did not close (the test leaves it there): back into place.
    vi.advanceTimersByTime(20);
    expect(el.style.translate).toBe('');
    expect(scrim.style.opacity).toBe('');
  });

  it('stays under the finger on a zoomed page, whose pixels are larger than the ones the finger counts in', () => {
    vi.useFakeTimers();
    const unzoom = zoomPage(1.25);
    const slow = sheet();
    pointer('pointerdown', 100, 100, slow.el);
    pointer('pointermove', 100, 110);
    // 200 px on the screen; the sheet is 400 of its own px high.
    pointer('pointermove', 100, 310);
    expect(slow.el.style.translate).toBe('0px 160px');
    expect(slow.scrim.style.opacity).toBe('0.6');
    pointer('pointercancel', 100, 310);
    vi.advanceTimersByTime(500);

    const flung = sheet({ animations: true });
    pointer('pointerdown', 100, 100, flung.el);
    pointer('pointermove', 100, 110);
    vi.advanceTimersByTime(10);
    pointer('pointermove', 100, 125);
    vi.advanceTimersByTime(10);
    pointer('pointerup', 100, 125);
    unzoom();
    window.dispatchEvent(new MouseEvent('click'));
    // Flung down at 2.5 px/ms on the screen, 2 of its own: 400 px in 200 ms.
    expect(flung.el.style.transition).toBe('translate 200ms cubic-bezier(0.3, 0.6, 0.4, 1)');
    vi.advanceTimersByTime(500);
  });

  it('slides out at the speed of the release', () => {
    vi.useFakeTimers();
    const { el, closed } = sheet({ animations: true });
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    vi.advanceTimersByTime(10);
    pointer('pointermove', 100, 140);
    vi.advanceTimersByTime(10);
    pointer('pointerup', 100, 160);
    window.dispatchEvent(new MouseEvent('click'));
    // Flung down at 4 px/ms: closes after only 50 px of 400 px, as fast as possible.
    expect(el.style.transition).toBe('translate 150ms cubic-bezier(0.3, 0.6, 0.4, 1)');
    vi.advanceTimersByTime(149);
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('springs back in 440 ms when released before 30 %', () => {
    vi.useFakeTimers();
    const { scrim, el, closed } = sheet({ animations: true });
    drag(el, 110, 200);
    expect(el.style.transition).toBe('translate 440ms cubic-bezier(0.2, 1.15, 0.35, 1)');
    expect(el.style.translate).toBe('0px');
    expect(scrim.style.transition).toBe('opacity 440ms');
    expect(scrim.style.opacity).toBe('1');
    vi.advanceTimersByTime(470);
    expect(el.style.translate).toBe('');
    expect(el.style.transition).toBe('');
    expect(closed).not.toHaveBeenCalled();
  });

  it('springs back when the browser cancels the gesture, even beyond 30 %', () => {
    vi.useFakeTimers();
    const { el, closed } = sheet({ animations: true });
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 300);
    expect(el.style.translate).toBe('0px 190px');
    pointer('pointercancel', 100, 300);
    window.dispatchEvent(new MouseEvent('click'));
    expect(el.style.transition).toBe('translate 440ms cubic-bezier(0.2, 1.15, 0.35, 1)');
    expect(el.style.translate).toBe('0px');
    vi.advanceTimersByTime(470);
    expect(closed).not.toHaveBeenCalled();
    expect(el.style.translate).toBe('');
  });

  it('stops following the pointer when the panel goes away during the gesture, without closing', () => {
    vi.useFakeTimers();
    const { scrim, el, closed, off } = sheet();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 200);
    expect(el.style.translate).toBe('0px 90px');
    expect(document.documentElement.style.userSelect).toBe('none');
    // The layer closes another way (Escape, another page): the attachment goes away.
    off?.();
    expect(document.documentElement.style.userSelect).toBe('');
    expect(el.style.translate).toBe('');
    expect(scrim.style.opacity).toBe('');
    pointer('pointermove', 100, 300);
    expect(el.style.translate).toBe('');
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 300);
    vi.advanceTimersByTime(300);
    expect(closed).not.toHaveBeenCalled();
    // The next click on the page that stays is not swallowed.
    const click = vi.fn();
    document.body.addEventListener('click', click);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(click).toHaveBeenCalledOnce();
    // A new gesture can start.
    const next = sheet();
    pointer('pointerdown', 100, 100, next.el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 150);
    expect(next.el.style.translate).toBe('0px 40px');
    pointer('pointerup', 100, 150);
    vi.advanceTimersByTime(500);
  });

  it('goes upwards only as a rubber band', () => {
    vi.useFakeTimers();
    const { scrim, el } = sheet();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 90);
    pointer('pointermove', 100, 30);
    expect(el.style.translate).toBe(`0px ${-rubber(60, 30)}px`);
    expect(scrim.style.opacity).toBe('1');
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 30);
    window.dispatchEvent(new MouseEvent('click'));
    vi.advanceTimersByTime(30);
  });

  it('leaves scrolled content to the browser and follows from the top, scrolling the content again upwards', () => {
    vi.useFakeTimers();
    const scrolled = sheet({ animations: false }, 50);
    drag(scrolled.row, 110, 200);
    expect(scrolled.el.style.translate).toBe('');
    expect(scrolled.list.scrollTop).toBe(50);
    scrolled.off?.();
    document.body.innerHTML = '';

    const { el, list, row } = sheet({ animations: false }, 0);
    pointer('pointerdown', 100, 100, row);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 160);
    expect(el.style.translate).toBe('0px 50px');
    pointer('pointermove', 100, 70);
    expect(el.style.translate).toBe('0px');
    expect(list.scrollTop).toBe(40);
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 70);
    window.dispatchEvent(new MouseEvent('click'));
    // Released while the content scrolls: the sheet stays.
    expect(el.style.translate).toBe('');
  });

  it('leaves a text at its top to the browser as long as the list around it is scrolled', () => {
    vi.useFakeTimers();
    const { list, row } = sheet({ animations: false }, 50);
    row.insertAdjacentHTML('afterend', '<pre style="overflow: auto">License</pre>');
    const text = list.querySelector('pre')!;
    Object.defineProperty(text, 'scrollHeight', { value: 600 });
    Object.defineProperty(text, 'clientHeight', { value: 200 });
    const takes = (dy: number) => {
      pointer('pointerdown', 100, 100, text);
      const taken = touch('touchmove', 100, 100 + dy, text);
      pointer('pointercancel', 100, 100 + dy);
      touch('touchcancel', 100, 100 + dy, text);
      return taken;
    };
    // Down the list goes on scrolling, from the text's own top as from below it.
    expect(takes(12)).toBe(false);
    list.scrollTop = 0;
    expect(takes(12)).toBe(true);
    expect(takes(-12)).toBe(false);
    text.scrollTop = 30;
    expect(takes(12)).toBe(false);
  });

  it('ignores sideways movement, fields and a missing gesture', () => {
    vi.useFakeTimers();
    const { el } = sheet();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 120, 100);
    pointer('pointermove', 160, 140);
    expect(el.style.translate).toBe('');
    pointer('pointerup', 160, 140);

    el.insertAdjacentHTML('beforeend', '<input>');
    const input = el.querySelector('input');
    if (!input) throw new Error('no input');
    drag(input, 110, 300);
    expect(el.style.translate).toBe('');
    document.body.innerHTML = '';

    const off = sheet(null);
    drag(off.el, 110, 300);
    expect(off.el.style.translate).toBe('');
    expect(off.closed).not.toHaveBeenCalled();
  });

  it('keeps a vertical touch on the panel from the browser, so it follows wherever it is held', () => {
    vi.useFakeTimers();
    const { el, row } = sheet({ animations: false });
    pointer('pointerdown', 100, 100, row);
    // Below the slop (8 px) a tap may drift: nothing is cancelled, so its click survives.
    expect(touch('touchmove', 100, 104, row)).toBe(false);
    // From the slop on, the movement is the panel's, before the browser would start its own pan.
    expect(touch('touchmove', 100, 109, row)).toBe(true);
    pointer('pointermove', 100, 110);
    expect(touch('touchmove', 100, 110, row)).toBe(true);
    pointer('pointermove', 100, 160);
    // Upwards again: still the panel's movement.
    expect(touch('touchmove', 100, 60, row)).toBe(true);
    expect(el.style.translate).not.toBe('');
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 60);
    window.dispatchEvent(new MouseEvent('click'));
    touch('touchend', 100, 60, row);
    // A touch that the gesture did not start on is left alone.
    expect(touch('touchmove', 100, 200, row)).toBe(false);
  });

  it('leaves horizontal touches and scrolled content to the browser', () => {
    vi.useFakeTimers();
    const flat = sheet({ animations: false });
    pointer('pointerdown', 100, 100, flat.row);
    expect(touch('touchmove', 106, 101, flat.row)).toBe(false);
    pointer('pointermove', 112, 102);
    // Decided as no gesture: the rest of the touch stays with the browser, also vertically.
    expect(touch('touchmove', 112, 150, flat.row)).toBe(false);
    pointer('pointerup', 112, 150);
    touch('touchend', 112, 150, flat.row);
    flat.off?.();
    document.body.innerHTML = '';

    const { row } = sheet({ animations: false }, 50);
    pointer('pointerdown', 100, 100, row);
    // Beyond the slop too: the content scrolls (down while not at its top, and up).
    expect(touch('touchmove', 100, 110, row)).toBe(false);
    expect(touch('touchmove', 100, 90, row)).toBe(false);
    pointer('pointercancel', 100, 94);
    touch('touchcancel', 100, 94, row);
  });

  it('closes through `close` instead of the backdrop when it has one', () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const { el, closed } = sheet({ animations: false, close });
    drag(el, 110, 270);
    vi.advanceTimersByTime(0);
    expect(close).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
  });

  it('tells `onGestureStart` once a drag takes the pointer, not on a tap', () => {
    vi.useFakeTimers();
    const started = vi.fn();
    onGestureStart(started);
    try {
      const { el, row } = sheet({ animations: false });
      pointer('pointerdown', 100, 100, row);
      pointer('pointerup', 100, 100);
      expect(started).not.toHaveBeenCalled();
      drag(el, 110, 150);
      expect(started).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(500);
    } finally {
      onGestureStart(() => {});
    }
  });
});

describe('closeSheet', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  /** A sheet 400 px high with its backdrop and a button inside. */
  function layer() {
    const scrim = document.createElement('div');
    const el = document.createElement('div');
    el.innerHTML = '<button type="button">Delete</button>';
    document.body.append(scrim, el);
    Object.defineProperty(el, 'offsetHeight', { value: 400 });
    const button = el.querySelector('button');
    if (!button) throw new Error('no button');
    const pressed = vi.fn();
    button.addEventListener('click', pressed);
    const keys = vi.fn();
    el.addEventListener('keydown', keys);
    const tapped = vi.fn();
    for (const type of TAP) scrim.addEventListener(type, tapped);
    return { scrim, el, button, pressed, keys, tapped };
  }

  /** What a tap sends to the handlers. */
  const TAP = ['pointerdown', 'mousedown', 'click'];
  const tap = (target: Element) =>
    TAP.map((type) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    });

  /** Drags the sheet down by `by` px from where the gesture is decided, and holds it there. */
  function grab(el: HTMLElement, by: number) {
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 110 + by);
  }

  /** Lets go of it after standing still (no velocity). */
  function release(by: number) {
    vi.advanceTimersByTime(200);
    pointer('pointerup', 100, 110 + by);
    window.dispatchEvent(new MouseEvent('click'));
  }

  it('glides the sheet down and fades the backdrop for 380 ms, then closes', () => {
    vi.useFakeTimers();
    const { scrim, el } = layer();
    const close = vi.fn(() => el.remove());
    closeSheet(el, scrim, true, close);
    expect(SHEET_CLOSE_MS).toBe(380);
    expect(el.style.transition).toBe('translate 380ms cubic-bezier(0.32, 0.72, 0, 1)');
    expect(el.style.translate).toBe('0px 448px');
    expect(el.style.animation).toBe('none');
    // jsdom leaves out the default `ease`.
    expect(scrim.style.transition).toBe('opacity 380ms');
    expect(scrim.style.opacity).toBe('0');
    vi.advanceTimersByTime(379);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('takes no taps or keys while it glides, nor does the page below, and a second close does nothing', () => {
    vi.useFakeTimers();
    const { scrim, el, button, pressed, keys, tapped } = layer();
    const close = vi.fn(() => el.remove());
    closeSheet(el, scrim, true, close);
    // The panel leaves its taps to the backdrop, which still covers the page and swallows them.
    expect(el.style.pointerEvents).toBe('none');
    expect(scrim.style.pointerEvents).toBe('');
    expect(tap(scrim)).toEqual([true, true, true]);
    expect(tapped).not.toHaveBeenCalled();
    button.click();
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    button.dispatchEvent(key);
    expect(pressed).not.toHaveBeenCalled();
    expect(keys).not.toHaveBeenCalled();
    expect(key.defaultPrevented).toBe(true);
    closeSheet(el, scrim, true, close);
    vi.advanceTimersByTime(SHEET_CLOSE_MS);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('comes back and takes input again when the layer stays open', () => {
    vi.useFakeTimers();
    const { scrim, el, button, pressed, tapped } = layer();
    closeSheet(el, scrim, true, () => {});
    vi.advanceTimersByTime(SHEET_CLOSE_MS + 20);
    expect(el.getAttribute('style')).toBe('');
    expect(scrim.getAttribute('style')).toBe('');
    button.click();
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(tap(scrim)).toEqual([false, false, false]);
    expect(tapped).toHaveBeenCalledTimes(3);
  });

  it('closes at once without animations, without a sheet and while a drag holds it', () => {
    vi.useFakeTimers();
    const { scrim, el } = layer();
    const close = vi.fn();
    closeSheet(el, scrim, false, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(el.style.translate).toBe('');
    closeSheet(null, scrim, true, close);
    expect(close).toHaveBeenCalledTimes(2);
    expect(scrim.style.opacity).toBe('');
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    grab(el, 90);
    closeSheet(el, scrim, true, close);
    expect(close).toHaveBeenCalledTimes(3);
    release(90);
    vi.advanceTimersByTime(500);
    expect(close).toHaveBeenCalledTimes(3);
  });

  it('takes the sheet off the finger that holds it: the release closes nothing more, and its click goes nowhere', () => {
    vi.useFakeTimers();
    const { scrim, el, button, pressed } = layer();
    // The layer stays in the page, e.g. because it asks first.
    const close = vi.fn();
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    for (const animations of [true, false]) {
      close.mockClear();
      grab(el, 160);
      expect(el.style.translate).toBe('0px 160px');
      closeSheet(el, scrim, animations, close);
      expect(close).toHaveBeenCalledTimes(1);
      // Back in place at once, and the finger no longer moves it.
      expect(el.getAttribute('style')).toBe('');
      expect(scrim.getAttribute('style')).toBe('');
      pointer('pointermove', 100, 300);
      expect(el.getAttribute('style')).toBe('');
      expect(scrim.getAttribute('style')).toBe('');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 300);
      // A mouse may bring a click with its release.
      button.click();
      expect(pressed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(close).toHaveBeenCalledTimes(1);
    }
    // The next drag holds and closes it again.
    grab(el, 160);
    release(160);
    vi.advanceTimersByTime(250);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('glides out from where it springs back after a drag', () => {
    vi.useFakeTimers();
    const { scrim, el } = layer();
    const close = vi.fn(() => el.remove());
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    grab(el, 90);
    release(90);
    expect(el.style.translate).toBe('0px');
    vi.advanceTimersByTime(200);
    closeSheet(el, scrim, true, close);
    expect(close).not.toHaveBeenCalled();
    expect(el.style.transition).toBe('translate 380ms cubic-bezier(0.32, 0.72, 0, 1)');
    expect(el.style.translate).toBe('0px 448px');
    // Springing back would have ended by now (470 ms after the release): it must not take the sheet back up.
    vi.advanceTimersByTime(379);
    expect(el.style.translate).toBe('0px 448px');
    expect(scrim.style.opacity).toBe('0');
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes only once when it is closed again while a drag slides it out, taking no taps or keys', () => {
    vi.useFakeTimers();
    const { scrim, el, button, pressed, keys, tapped } = layer();
    const close = vi.fn(() => el.remove());
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    grab(el, 160);
    release(160);
    expect(el.style.translate).toBe('0px 424px');
    button.click();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(tap(scrim)).toEqual([true, true, true]);
    expect([pressed, keys, tapped].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0]);
    closeSheet(el, scrim, true, close);
    expect(close).not.toHaveBeenCalled();
    // A release without velocity slides 400 px out in 250 ms.
    vi.advanceTimersByTime(250);
    expect(close).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SHEET_CLOSE_MS);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes nothing when the sheet has gone meanwhile: what is open by then is another layer', () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const glided = layer();
    closeSheet(glided.el, glided.scrim, true, close);
    glided.el.remove();
    vi.advanceTimersByTime(SHEET_CLOSE_MS + 20);
    const dragged = layer();
    dragSheet(() => ({ animations: true, scrim: dragged.scrim, close }))(dragged.el);
    grab(dragged.el, 160);
    release(160);
    dragged.el.remove();
    vi.advanceTimersByTime(500);
    expect(close).not.toHaveBeenCalled();
  });

  it('is not taken hold of by a finger that rests on it while it glides', () => {
    vi.useFakeTimers();
    const { scrim, el } = layer();
    const close = vi.fn(() => el.remove());
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    pointer('pointerdown', 100, 100, el);
    closeSheet(el, scrim, true, close);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 150);
    expect(el.style.translate).toBe('0px 448px');
    vi.advanceTimersByTime(SHEET_CLOSE_MS);
    expect(close).toHaveBeenCalledTimes(1);
    pointer('pointerup', 100, 150);
  });

  it('stopClosing puts a sheet on its way out back at once, without closing it', () => {
    vi.useFakeTimers();
    const { scrim, el, button, pressed } = layer();
    const close = vi.fn();
    dragSheet(() => ({ animations: true, scrim, close }))(el);
    // Nothing to stop.
    stopClosing(el);
    closeSheet(el, scrim, true, close);
    stopClosing(el);
    expect(el.getAttribute('style')).toBe('');
    expect(scrim.getAttribute('style')).toBe('');
    button.click();
    expect(pressed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SHEET_CLOSE_MS + 20);
    expect(close).not.toHaveBeenCalled();
    // After a drag too; and at once the next gesture may start.
    grab(el, 160);
    release(160);
    stopClosing(el);
    expect(el.getAttribute('style')).toBe('');
    grab(el, 40);
    expect(el.style.translate).toBe('0px 40px');
    release(40);
    vi.advanceTimersByTime(500);
    expect(close).not.toHaveBeenCalled();
    // And off a finger that still holds it.
    grab(el, 160);
    stopClosing(el);
    expect(el.getAttribute('style')).toBe('');
    release(160);
    vi.advanceTimersByTime(500);
    expect(close).not.toHaveBeenCalled();
  });
});

describe('swipeToast', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  const toast = (on = true) => {
    const el = document.createElement('div');
    document.body.append(el);
    const o = { animations: false, hold: vi.fn(), away: vi.fn(), back: vi.fn() };
    swipeToast(() => (on ? o : null))(el);
    return { el, o };
  };

  /** Pointer event of a mouse (left button). */
  const mouse = (type: string, x: number, y: number, target: EventTarget = window) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 });
    Object.assign(e, { pointerId: 2, isPrimary: true, pointerType: 'mouse' });
    target.dispatchEvent(e);
  };

  it('does not move without values (desktop layout), neither with the mouse nor with touch', () => {
    vi.useFakeTimers();
    const { el, o } = toast(false);
    mouse('pointerdown', 100, 100, el);
    mouse('pointermove', 100, 180);
    mouse('pointerup', 100, 180);
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 180, 100);
    pointer('pointerup', 180, 100);
    vi.advanceTimersByTime(500);
    expect(el.style.translate).toBe('');
    expect(o.hold).not.toHaveBeenCalled();
    expect(o.away).not.toHaveBeenCalled();
    expect(o.back).not.toHaveBeenCalled();
    // no gesture: text selection stays possible
    expect(document.documentElement.style.userSelect).toBe('');
  });

  it('lets a paused toast run again when it is removed in the middle of a gesture', () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    document.body.append(el);
    const o = { animations: false, hold: vi.fn(), away: vi.fn(), back: vi.fn() };
    const remove = swipeToast(() => o)(el);
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 120, 100);
    expect(o.hold).toHaveBeenCalledOnce();
    if (typeof remove === 'function') remove();
    expect(o.back).toHaveBeenCalledOnce();
    expect(o.away).not.toHaveBeenCalled();
    // No gesture under way: removing releases nothing.
    const quiet = { animations: false, hold: vi.fn(), away: vi.fn(), back: vi.fn() };
    const removeQuiet = swipeToast(() => quiet)(el);
    if (typeof removeQuiet === 'function') removeQuiet();
    expect(quiet.back).not.toHaveBeenCalled();
  });

  it('can be swiped with the mouse where it can be swiped (mobile, tablet)', () => {
    vi.useFakeTimers();
    const { el, o } = toast();
    mouse('pointerdown', 100, 100, el);
    mouse('pointermove', 110, 100);
    mouse('pointermove', 180, 100);
    expect(el.style.translate).toBe('70px');
    mouse('pointerup', 180, 100);
    vi.advanceTimersByTime(0);
    expect(o.away).toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent('click'));
  });

  it('springs back after a cancellation by the browser (`pointercancel`), even beyond the threshold', () => {
    vi.useFakeTimers();
    const { el, o } = toast();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 250);
    pointer('pointercancel', 100, 250);
    vi.advanceTimersByTime(500);
    expect(o.away).not.toHaveBeenCalled();
    expect(o.back).toHaveBeenCalled();
    expect(el.style.translate).toBe('');
    window.dispatchEvent(new MouseEvent('click'));
  });

  it('keeps a short tap on "Undo" a click', () => {
    const { el, o } = toast();
    const undo = document.createElement('button');
    const click = vi.fn();
    undo.addEventListener('click', click);
    el.append(undo);
    mouse('pointerdown', 100, 100, undo);
    mouse('pointermove', 103, 101);
    mouse('pointerup', 103, 101);
    undo.click();
    expect(click).toHaveBeenCalled();
    expect(o.hold).not.toHaveBeenCalled();
  });

  it('stops while dragging and goes when dragged far enough', () => {
    vi.useFakeTimers();
    const { el, o } = toast();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    expect(o.hold).toHaveBeenCalled();
    pointer('pointermove', 100, 180);
    expect(el.style.translate).toBe('0px 70px');
    pointer('pointerup', 100, 180);
    vi.advanceTimersByTime(0);
    expect(o.away).toHaveBeenCalled();
    expect(o.back).not.toHaveBeenCalled();
  });

  it('stays under the finger on a zoomed page', () => {
    vi.useFakeTimers();
    const unzoom = zoomPage(1.25);
    const { el } = toast();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 100, 110);
    pointer('pointermove', 100, 180);
    expect(el.style.translate).toBe('0px 56px');
    pointer('pointercancel', 100, 180);
    unzoom();
  });

  it('springs back when dragged briefly and keeps running', () => {
    vi.useFakeTimers();
    const { el, o } = toast();
    pointer('pointerdown', 100, 100, el);
    pointer('pointermove', 110, 100);
    pointer('pointermove', 130, 100);
    vi.advanceTimersByTime(200);
    pointer('pointerup', 130, 100);
    expect(o.back).toHaveBeenCalled();
    expect(o.away).not.toHaveBeenCalled();
  });
});

describe('toastSwipe', () => {
  function setup() {
    let current: number | null = 1;
    const toasts = { hold: vi.fn(), dismiss: vi.fn(), resume: vi.fn() };
    const values = toastSwipe(
      toasts,
      () => current,
      () => true,
    );
    return { toasts, values, show: (id: number | null) => (current = id) };
  }

  it('pauses the shown toast, closes it when swiped away and lets it run on after springing back', () => {
    const { toasts, values } = setup();
    expect(values.animations).toBe(true);
    values.hold();
    expect(toasts.hold).toHaveBeenCalledOnce();
    values.back();
    expect(toasts.resume).toHaveBeenCalledWith(TOAST_BACK_MS);
    values.hold();
    values.away();
    expect(toasts.dismiss).toHaveBeenCalledOnce();
  });

  it('leaves a new toast that replaced the swiped one alone', () => {
    const { toasts, values, show } = setup();
    values.hold();
    show(2);
    values.away();
    values.back();
    show(null);
    values.away();
    expect(toasts.dismiss).not.toHaveBeenCalled();
    expect(toasts.resume).not.toHaveBeenCalled();
  });
});
