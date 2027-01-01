/**
 * `{@attach focustrap}`: focus trap for modal dialogs and the mobile sheet (pattern "Dialog
 * (Modal)" of the WAI-ARIA Authoring Practices):
 *
 * - Everything next to the dialog becomes `inert` – not operable and invisible
 *   to screen readers (siblings of the dialog and of all ancestors up to
 *   `body`). What appears next to it later (toast, tooltip, a confirmation
 *   above the dialog) stays operable, as do live regions next to it (an
 *   already visible toast with "Undo", the SvelteKit announcer),
 *   a backdrop with `data-scrim` that closes on click and "No connection"
 *   (`data-over`), which lies over the dialog also when it was there first.
 * - Tab and Shift+Tab run from the last to the first element and back, by way
 *   of the buttons in those live regions: "Undo" works with the keyboard too.
 *   Escape there counts as pressed in the dialog.
 * - If the dialog loses focus because its content changes (mobile
 *   "More actions" → source), or the toast that has it goes, focus returns to
 *   the dialog.
 * - On close focus jumps to the element that had it before,
 *   unless someone has moved it elsewhere meanwhile. If the page has built
 *   that one anew under the dialog (a settings page in another width), it goes
 *   to its successor: the element with its ID.
 *
 * Several open dialogs (level 2 sheet, confirmation above a dialog)
 * form a stack: only the topmost traps focus, everything below is
 * inert; when it closes, the one below applies again. Each component still
 * sets the focus on open itself (field, first entry or the dialog).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/actions/focustrap.ts`).
 */
import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

interface Trap {
  node: HTMLElement;
  opener: HTMLElement | null;
  /** The page it was opened on: on another one an ID may be for something else. */
  path: string;
  observer: MutationObserver;
}

const TABBABLE = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(',');

/** Never inert: parts of the document without rendering. */
const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
/** Live regions: a toast, the announcements. */
const LIVE = '[aria-live], [role="status"], [role="alert"]';
/**
 * Never inert: live regions – a toast lies above the sheet and must stay
 * operable, announcements should arrive –, a backdrop next to
 * the dialog (`data-scrim`, with the sheet) that closes on click, and what
 * lies over every dialog (`data-over`, "No connection").
 */
const KEEP = `${LIVE}, [data-scrim], [data-over]`;

const stack: Trap[] = [];
/** What the focus trap made inert – never elements that already were (such as `behind` of the sheet). */
let sealed: HTMLElement[] = [];
/**
 * Where the focus last came from (`relatedTarget` of `focusin`, `null` from
 * `body`): the opener, in case a component moves focus into the dialog
 * before the trap is there.
 */
let cameFrom: Element | null = null;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (event) => (cameFrom = event.relatedTarget instanceof Element ? event.relatedTarget : null),
    true,
  );
}

/**
 * `inert` via the property like Svelte (`inert={…}`); jsdom does not know it
 * as an attribute, hence no `closest('[inert]')`.
 */
function isInert(el: Element | null, stop?: Element): boolean {
  for (let cur = el; cur && cur !== stop; cur = cur.parentElement) {
    if ((cur as HTMLElement).inert) return true;
  }
  return false;
}

function reachable(el: HTMLElement, root: HTMLElement): boolean {
  return (
    el.tabIndex >= 0 &&
    !el.matches(':disabled') &&
    !el.hidden &&
    !isInert(el, root) &&
    (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true }))
  );
}

/** Elements in the dialog reachable by Tab, in document order. */
export function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => reachable(el, root));
}

/** What Tab reaches next to the dialog: the buttons of live regions that are not inert ("Undo" of a toast). */
function beside(node: HTMLElement): HTMLElement[] {
  const found = new Set<HTMLElement>();
  for (const region of document.querySelectorAll<HTMLElement>(LIVE)) {
    if (isInert(region)) continue;
    for (const el of tabbables(region)) if (!node.contains(el)) found.add(el);
  }
  return [...found];
}

function release(): void {
  for (const el of sealed) el.inert = false;
  sealed = [];
}

function seal(node: HTMLElement): void {
  for (let el = node; el !== document.body && el.parentElement; el = el.parentElement) {
    for (const sib of el.parentElement.children) {
      if (sib === el || !(sib instanceof HTMLElement) || SKIP.has(sib.tagName) || sib.inert || sib.matches(KEEP)) {
        continue;
      }
      sib.inert = true;
      sealed.push(sib);
    }
  }
}

/** Position of `el` relative to `ref` in document order (ancestors of `ref` come before). */
function lies(el: Node, ref: Node, side: number): boolean {
  return (ref.compareDocumentPosition(el) & side) !== 0;
}

/**
 * The topmost open dialog: the last one in the document (level 2 sheet and
 * confirmation come after what they lie above), not the most recently
 * mounted – a lower dialog remounts, for example, when switching between
 * desktop and mobile.
 */
function top(): Trap | undefined {
  let best: Trap | undefined;
  for (const trap of stack) {
    if (!best || lies(trap.node, best.node, Node.DOCUMENT_POSITION_FOLLOWING)) best = trap;
  }
  return best;
}

function refresh(): void {
  release();
  const current = top();
  if (current) seal(current.node);
}

function lost(node: HTMLElement): boolean {
  const active = document.activeElement;
  return !active || active === document.body || node.contains(active);
}

/** The keys of the topmost dialog; on `document` so that Tab also applies when focus is on `body`. */
function onKey(event: KeyboardEvent): void {
  const current = top();
  if (!current || event.defaultPrevented) return;
  if (event.key === 'Escape') onEscape(event, current);
  else if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) onTab(event, current);
}

/**
 * Escape on a button next to the dialog: back into the dialog, as pressed there. Only the dialog knows whether it may
 * close now (its action may be running); a layout that listens on `window` would close it.
 */
function onEscape(event: KeyboardEvent, { node }: Trap): void {
  if (!beside(node).some((el) => el === document.activeElement)) return;
  event.stopImmediatePropagation();
  node.focus({ preventScroll: true });
  if (!node.dispatchEvent(new KeyboardEvent('keydown', event))) event.preventDefault();
}

/** Tab at the edge of the dialog. */
function onTab(event: KeyboardEvent, current: Trap): void {
  const { node } = current;
  // Only the edges: in long lists this does not check every element for visibility.
  const candidates = [...node.querySelectorAll<HTMLElement>(TABBABLE)];
  const first = candidates.find((el) => reachable(el, node));
  const last = candidates.findLast((el) => reachable(el, node));
  const others = beside(node);
  const active = document.activeElement;
  const at = others.findIndex((el) => el === active);
  let next: HTMLElement | undefined;
  if (at >= 0) next = event.shiftKey ? (others[at - 1] ?? last ?? node) : (others[at + 1] ?? first ?? node);
  else if (!active || !node.contains(active)) next = (event.shiftKey ? last : first) ?? node;
  // Also from elements without a tab stop (`tabindex="-1"`, the dialog itself) before the first or after the last.
  else if (event.shiftKey && (!first || active === first || lies(active, first, Node.DOCUMENT_POSITION_PRECEDING)))
    next = others.at(-1) ?? last ?? node;
  else if (!event.shiftKey && (!last || active === last || lies(active, last, Node.DOCUMENT_POSITION_FOLLOWING)))
    next = others[0] ?? first ?? node;
  if (!next) return;
  event.preventDefault();
  // The only stop there is keeps the focus. Put there by a script, it would stay without its ring in Firefox, which
  // looks at the keyboard only when the focus moves.
  if (next === active && !next.matches(':focus-visible')) next.blur();
  next.focus();
  if (node.contains(next)) return;
  // The toast goes once "Undo" is pressed or its time is up: the observer then brings the focus back.
  const home = next.closest(LIVE)?.parentNode;
  if (home) current.observer.observe(home, { childList: true });
}

function restore(trap: Trap): void {
  const { node, opener, path } = trap;
  // Free for returning: focus still in the dialog, on `body` or only on the dialog below itself
  // (the level 1 sheet focuses itself as soon as it is in front again) – not on a chosen target.
  const free = () => lost(node) || document.activeElement === top()?.node;
  if (!opener || !free()) return;
  const go = () => {
    const rebuilt = !opener.isConnected && path === location.pathname;
    const target = rebuilt ? document.getElementById(opener.id) : opener;
    if (!target?.isConnected || isInert(target)) return;
    // The page stays where it is; only what it has built anew may be elsewhere by now, out of sight. Not left to
    // `focus`: WebKit scrolls a moment later, and by then a dialog that takes a sheet's place has the focus.
    target.focus({ preventScroll: true });
    if (rebuilt) target.scrollIntoView?.({ block: 'nearest' });
  };
  go();
  // The opener still lies behind a sheet that Svelte releases in a moment (`behind`).
  if (document.activeElement !== opener) queueMicrotask(() => free() && go());
}

function setUp(node: HTMLElement): () => void {
  const active = document.activeElement;
  const before = active && node.contains(active) ? cameFrom : active;
  const opener = before instanceof HTMLElement && before !== document.body && !node.contains(before) ? before : null;
  // So that the dialog itself can take focus (content change, nothing focusable inside).
  if (!node.hasAttribute('tabindex')) node.tabIndex = -1;

  const observer = new MutationObserver(() => {
    if (top() !== trap) return;
    const now = document.activeElement;
    if (!now || now === document.body) node.focus({ preventScroll: true });
  });
  const trap: Trap = { node, opener, path: location.pathname, observer };
  observer.observe(node, { childList: true, subtree: true });

  if (!stack.length) document.addEventListener('keydown', onKey);
  stack.push(trap);
  refresh();

  return () => {
    observer.disconnect();
    const i = stack.indexOf(trap);
    if (i >= 0) stack.splice(i, 1);
    if (!stack.length) document.removeEventListener('keydown', onKey);
    refresh();
    restore(trap);
  };
}

/** Untracked, so that it never runs again while the dialog is open: its end hands the focus back to the opener. */
export const focustrap: Attachment<HTMLElement> = (node) => untrack(() => setUp(node));
