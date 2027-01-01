/**
 * A bar over the bottom of a page keeps clear of what has the focus in it: the pill "Unsaved changes" (`DirtyBar`) and
 * the bar of a selection (`SettingsSelectionBar`). It goes on the dock, the bar's place at the end of what scrolls: no
 * height of its own, sticky 12 px above the lower edge, the bar hanging above that line.
 *
 * The bar comes with the first change, or the first one selected, which may stand right where it goes. Later a message
 * above it can move a field there, and the phone's keyboard takes the room it stood in. It then scrolls into view, clear
 * of the bar (`scroll-padding-bottom` in the bar's styles) – while the page is being scrolled only once that has ended,
 * and where somebody scrolled it away themselves only once they type on.
 *
 * With its keyboard, a phone held sideways has no room for both. A bar that passes `stand` then makes way: it is told to
 * stand at the end of the page, and over the page again once there is room. Measured rather than a height of the window:
 * for what last had the focus in the page, so that the bar stays where it is while its own buttons have it.
 */
import { tick } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { rectOf } from '../zoom.ts';

/** How long after the page last scrolled somebody may still be scrolling it (ms). */
const SCROLLING = 200;

/** Between the bar and the page's lower edge (px), as in the bars' styles. */
const EDGE = 12;

/** What takes the focus for itself – not the page, which does too as what scrolls, nor a list around its options. */
const CONTROL = 'a, button, input, select, textarea, summary, [contenteditable]:not([contenteditable="false"])';

/** The strip that the browser keeps free around `el` where it scrolls it into view: that of its ring. */
export const strip = (el: Element): number => Number.parseFloat(getComputedStyle(el).scrollMarginBottom) || 0;

/**
 * Scrolls `el` into view where `free` px of the page show. With hardly more room than it takes, the browser would keep
 * its strip free on one side and cut it on the other. Of one that is higher, what shows already stays in sight.
 */
export const bring = (el: Element, free: number): void => {
  const { height } = rectOf(el);
  const tight = height <= free && height + 2 * strip(el) > free;
  el.scrollIntoView({ block: tight ? 'center' : 'nearest' });
};

/** On the bar's dock; `stand` where the bar can make way: whether it stands at the page's end. */
export const keepClear =
  (stand?: (atEnd: boolean) => void): Attachment<HTMLElement> =>
  (dock) => {
    const page = dock.parentElement;
    const bar = dock.firstElementChild;
    if (!page || !(bar instanceof HTMLElement)) return;
    let scrolled = -SCROLLING;
    /** Runs until the page has come to rest, where something in it has moved meanwhile. */
    let resting: ReturnType<typeof setTimeout> | undefined;
    /** Where the page was scrolled to from here, until somebody scrolls on. */
    let own = -1;
    /** What had the focus when somebody scrolled it out of sight. */
    let away: Element | null = null;
    /** The bar stands at the page's end. */
    let atEnd = false;
    /** The height that what last had the focus in the page takes up in it. */
    let need = 0;

    /** What has the focus in the page. */
    const focused = (): Element | null => {
      const at = document.activeElement;
      return at?.matches(CONTROL) && page.contains(at) && !dock.contains(at) ? at : null;
    };
    /** The height of the page that shows, above the bar. */
    const free = () => rectOf(page).height - (atEnd ? 0 : bar.offsetHeight + EDGE);

    /** Lets the bar make way, or come back. Returns whether it moves: its styles, and what they keep free, change. */
    const place = (): boolean => {
      const el = focused();
      if (el) need = rectOf(el).height + strip(el);
      const next = !!stand && need > rectOf(page).height - bar.offsetHeight - EDGE;
      if (next === atEnd) return false;
      atEnd = next;
      stand?.(next);
      return true;
    };
    /** What has the focus in the page, if the bar or the page's lower edge covers some of it. */
    const covered = (): Element | null => {
      const el = focused();
      if (!el) return null;
      const at = rectOf(el);
      const room = rectOf(page);
      // One that is higher than the room above the bar stays where the browser shows its cursor.
      if (at.height > free()) return null;
      if (at.bottom > room.bottom) return el;
      if (atEnd) return null;
      // Where the bar stands once it is in place, not where it pops up from.
      const line = rectOf(dock);
      const left = line.left + bar.offsetLeft;
      const under = at.bottom > line.bottom - bar.offsetHeight && at.right > left && at.left < left + bar.offsetWidth;
      return under ? el : null;
    };
    const keep = () => {
      if (place()) {
        void tick().then(keep);
        return;
      }
      const el = covered();
      if (!el) return;
      bring(el, free());
      own = page.scrollTop;
      away = null;
    };
    const onscroll = () => {
      if (page.scrollTop === own) return;
      // Somebody who scrolls back to that very place later on brings the field back as well.
      own = -1;
      scrolled = performance.now();
      away = covered();
    };
    const moved = () => {
      clearTimeout(resting);
      const rest = scrolled + SCROLLING - performance.now();
      if (rest > 0) resting = setTimeout(moved, rest);
      else if (document.activeElement !== away) keep();
    };
    // After what the page changes because of it, and before the browser looks for the cursor alone.
    const oninput = () => void tick().then(keep);
    // The browser has scrolled it into view, unless the bar has to make way first.
    const onfocusin = () => {
      if (place()) void tick().then(keep);
    };

    page.addEventListener('scroll', onscroll, { passive: true });
    page.addEventListener('input', oninput);
    page.addEventListener('focusin', onfocusin);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        if (entries.some(({ target }) => target === page)) keep();
        else moved();
      });
      for (const el of [page, bar, dock.previousElementSibling]) if (el) observer.observe(el);
    }
    keep();
    return () => {
      page.removeEventListener('scroll', onscroll);
      page.removeEventListener('input', oninput);
      page.removeEventListener('focusin', onfocusin);
      clearTimeout(resting);
      observer?.disconnect();
    };
  };
