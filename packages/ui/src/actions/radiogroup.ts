/**
 * `{@attach radiogroup()}`: radio groups with the keyboard (pattern "Radio Group" of the WAI-ARIA
 * Authoring Practices): one tab stop per group on the chosen option
 * (roving `tabindex`), ←/↑ and →/↓ switch (wrapping at the end), Home and
 * End jump to the first or last option. Disabled options (`disabled`,
 * `aria-disabled="true"`) are skipped; if all are disabled, the group has no tab stop. When the group ends,
 * every option gets back the `tabindex` it had before.
 *
 * Selection happens via `click()` of the option, i.e. the same way as with
 * the mouse. An option that opens a dialog (`data-opens-dialog`)
 * only takes the focus; activating it opens the dialog. With `select: false` the arrows only move focus, selection is
 * by Space or Enter – for groups whose choice triggers more than a
 * setting (switching account, language).
 *
 * The option that gets the focus by keyboard comes into view as a whole, with its ring (`scroll-margin` in `base.css`).
 *
 * With `cols` the options form a grid of that many columns (the accent
 * grid of the setup): ←/→ move by one and ↑/↓ by a row, stopping at the
 * ends instead of wrapping.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/actions/radiogroup.ts`).
 */
import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

export interface RadioGroupOptions {
  /** Arrow keys also select the option (default); `false`: focus only. */
  select?: boolean;
  /** Options laid out in a grid of this many columns: ↑/↓ move by a row, no wrapping. */
  cols?: number;
}

function enabled(el: HTMLElement): boolean {
  return !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true';
}

function setUp(node: HTMLElement, options: () => RadioGroupOptions | undefined): () => void {
  // Only the own options, none of a nested group.
  const radios = () =>
    [...node.querySelectorAll<HTMLElement>('[role="radio"]')].filter(
      (el) => el.closest('[role="radiogroup"]') === node,
    );

  // What each option had before the group took its tab stop over.
  const before = new WeakMap<HTMLElement, string | null>();

  function sync(): void {
    const all = radios();
    const usable = all.filter(enabled);
    const current = usable.find((el) => el.getAttribute('aria-checked') === 'true') ?? usable[0];
    for (const el of all) {
      if (!before.has(el)) before.set(el, el.getAttribute('tabindex'));
      const tab = el === current ? '0' : '-1';
      if (el.getAttribute('tabindex') !== tab) el.setAttribute('tabindex', tab);
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = (event.target as Element | null)?.closest<HTMLElement>('[role="radio"]');
    if (!from || from.closest('[role="radiogroup"]') !== node) return;
    const usable = radios().filter(enabled);
    const count = usable.length;
    if (!count) return;
    const { select = true, cols } = options() ?? {};
    const i = usable.indexOf(from);
    let next: HTMLElement | undefined;
    const gridStep: Record<string, number> = cols
      ? { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }
      : {};
    const step = gridStep[event.key];
    if (step !== undefined) next = usable[Math.max(0, Math.min(count - 1, Math.max(0, i) + step))];
    else
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          next = usable[(i + 1) % count];
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
          next = usable[i < 0 ? count - 1 : (i - 1 + count) % count];
          break;
        case 'Home':
          next = usable[0];
          break;
        case 'End':
          next = usable[count - 1];
          break;
        default:
          return;
      }
    // Shortcuts of the page (↑/↓ in the list) should not see the key either.
    event.preventDefault();
    event.stopPropagation();
    if (!next) return;
    next.focus();
    if (select && next.getAttribute('aria-checked') !== 'true' && !next.hasAttribute('data-opens-dialog')) next.click();
  }

  // Where the options scroll sideways, a browser may leave one that has the focus half in view.
  function onfocusin({ target }: FocusEvent): void {
    if (target instanceof HTMLElement && target.matches('[role="radio"]:focus-visible'))
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  const observer = new MutationObserver(sync);
  observer.observe(node, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-checked', 'aria-disabled', 'disabled'],
  });
  node.addEventListener('keydown', onkeydown);
  node.addEventListener('focusin', onfocusin);
  sync();

  return () => {
    observer.disconnect();
    node.removeEventListener('keydown', onkeydown);
    node.removeEventListener('focusin', onfocusin);
    // Without the group nothing moves the tab stop any more: an option left at -1 would be out of reach. By the
    // attribute, not by `radios()`: the roles may be gone already (a card that stops being a group).
    for (const el of node.querySelectorAll<HTMLElement>('[tabindex]')) {
      if (!before.has(el)) continue;
      const tab = before.get(el) ?? null;
      if (tab === null) el.removeAttribute('tabindex');
      else el.setAttribute('tabindex', tab);
    }
  };
}

/** Options that can change come as a function: the group reads them with each key and is not set up anew. */
export function radiogroup(
  options: RadioGroupOptions | (() => RadioGroupOptions | undefined) = {},
): Attachment<HTMLElement> {
  const read = typeof options === 'function' ? options : () => options;
  return (node) => untrack(() => setUp(node, read));
}
