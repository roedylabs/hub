/**
 * Types of the settings frame (canvas "Settings › Account"): the sidebar and
 * the phone's list of settings, the page with its cards in two columns, and
 * the building blocks of a card (`components/settings/`). The hub's settings
 * use them, and so can an app's own settings pages in the same frame.
 */
import type { Snippet } from 'svelte';
import type { IconName } from './icons.ts';

/** Tones of a settings button (`SettingsButton`). */
export type SettingsButtonTone = 'primary' | 'quiet' | 'ghost' | 'danger' | 'dsoft' | 'ink' | 'tok' | 'tokd' | 'icon';

/** Tones of a chip: the accent's soft tone, ok (sage), error, quiet (sunken), the surface. */
export type SettingsChipTone = 'acc' | 'ok' | 'err' | 'quiet' | 'surf';

/** A small pill next to a row's label or in a hero. */
export interface SettingsChip {
  label: string;
  tone?: SettingsChipTone;
  icon?: IconName;
}

/** A setting in the sidebar and in the phone's list. */
export interface SettingsNavRow {
  id: string;
  label: string;
  icon: IconName;
  href: string;
  /** The open setting (the sidebar's current row; `aria-current="page"`). */
  current: boolean;
  /** The phone's list: what is set right now. */
  sub?: string;
  /** The sidebar: what needs a look, under the label (e.g. "Paused until 08:00"). */
  hint?: string;
  /** The hint needs attention: in the error colour with a mark, in the sidebar and the phone's list. */
  warn?: boolean;
  onclick?: (event: MouseEvent) => void;
}

export interface SettingsNavGroup {
  label: string;
  rows: SettingsNavRow[];
}

/** Column of a card on the desktop: left, right, or the whole width (top or bottom). */
export type SettingsColumn = 'L' | 'R' | 'full';

/**
 * A card of a settings page with its column; the phone shows the cards in this order. `card` is rendered with
 * `arg` (a card of a list, e.g. one period of the log).
 */
export interface SettingsCardSlot {
  key: string;
  col: SettingsColumn;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each card snippet takes its own values
  card: Snippet<[any]>;
  arg?: unknown;
}

/** The stacks of the desktop: full-width cards before and after the two columns; without a right column all run full. */
export function settingsStacks(cards: SettingsCardSlot[]): { span: string; cards: SettingsCardSlot[] }[] {
  const hasRight = cards.some((c) => c.col === 'R');
  const top: SettingsCardSlot[] = [];
  const left: SettingsCardSlot[] = [];
  const right: SettingsCardSlot[] = [];
  const bottom: SettingsCardSlot[] = [];
  let inColumns = false;
  for (const card of cards) {
    const col = !hasRight || card.col === 'full' ? 'full' : card.col;
    if (col === 'full') (inColumns ? bottom : top).push(card);
    else {
      inColumns = true;
      (col === 'R' ? right : left).push(card);
    }
  }
  return [
    { span: '1 / -1', cards: top },
    { span: '1', cards: left },
    { span: '2', cards: right },
    { span: '1 / -1', cards: bottom },
  ].filter((stack) => stack.cards.length > 0);
}

/** An authenticator app the code of a second step can come from (`SettingsCode`). */
export interface SettingsCodeApp {
  id: string;
  name: string;
  /** When it was used, e.g. "Used yesterday". */
  sub: string;
}
