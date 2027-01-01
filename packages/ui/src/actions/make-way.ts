/**
 * The header makes way for a field of the page that is typed into, where the window is too low for both: a phone held
 * sideways has 90 to 200 px left above its keyboard, and the header is 76 px high. What scrolls below it takes its room.
 *
 * Measured rather than a height of the window: the header goes once the page has less room than the field takes with the
 * strip that is kept free around it. It is back as soon as there is room for both, as when the keyboard closes, and when
 * something in it gets the focus, which its styles leave possible (`data-away`). It is not back when the focus goes on
 * from the field, to a button of the page or to a field that there would be room for: what is pressed would move away
 * from under the finger. Nor does it come and go from one field to the next: until it is back, the tallest counts.
 */
import type { Attachment } from 'svelte/attachments';
import { rectOf } from '../zoom.ts';
import { bring, strip } from './keep-clear.ts';

/** What is typed into: for nothing else a phone opens its keyboard. */
const FIELD =
  'input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="button"], [type="submit"], [type="reset"]), textarea, [contenteditable]:not([contenteditable="false"])';

/** In front of the page, and of its header as well. */
const IN_FRONT = '[aria-modal="true"], [popover]';

/** The most that a field is given (px): a higher one, an editor or a long text, shows the lines around its cursor. */
const LINES = 120;

/** On the header, which stands above what scrolls. */
export const makeWay: Attachment<HTMLElement> = (header) => {
  /** The header's height: what the page has more while the header is away. */
  let height = 0;
  /** What scrolls around the field that was typed into last. */
  let page: Element | undefined;
  /** The height that this field takes in it; while the header is away, the most that any took since it went. */
  let need = 0;

  const away = () => header.hasAttribute('data-away');
  const back = () => header.removeAttribute('data-away');

  /** The field of the page that has the focus. */
  const field = (): Element | null => {
    const at = document.activeElement;
    return at?.matches(FIELD) && !header.contains(at) && !at.closest(IN_FRONT) ? at : null;
  };
  /** The outermost that scrolls around `el`: only that gets the header's room. */
  const pageOf = (el: Element) => {
    let outermost: Element | undefined;
    for (let at = el.parentElement; at && !at.contains(header); at = at.parentElement)
      if (/auto|scroll/.test(getComputedStyle(at).overflowY)) outermost = at;
    return outermost;
  };
  /** Whether the page has too little room for the field below the header. */
  const tooLow = (): boolean => {
    const el = field();
    if (el) {
      page = pageOf(el);
      need = Math.max(Math.min(rectOf(el).height, LINES) + strip(el), away() ? need : 0);
    }
    if (!away()) height = rectOf(header).height;
    return !!page?.isConnected && need > rectOf(page).height - (away() ? height : 0);
  };
  const go = () => {
    const el = field();
    if (!el || !page || away()) return;
    header.setAttribute('data-away', '');
    // The page has its new room at its lower end: what was cut off at the upper one still is.
    bring(el, rectOf(page).height);
  };

  const onfocus = ({ target }: FocusEvent) => {
    if (target instanceof Node && header.contains(target)) back();
    else if (tooLow()) go();
  };
  const onresize = () => {
    if (tooLow()) go();
    else back();
  };
  // Not `focusin`, which comes later: what gets the focus in the header may look at once where it stands, as its tooltip
  // does.
  document.addEventListener('focus', onfocus, true);
  addEventListener('resize', onresize, { passive: true });
  return () => {
    document.removeEventListener('focus', onfocus, true);
    removeEventListener('resize', onresize);
  };
};
