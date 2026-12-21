/**
 * Types of the settings frame (canvas "Settings › Account" and
 * "Administration"): the sidebar and the phone's list of settings, the page
 * with its cards in two columns and its main action, and the building blocks
 * of a card (`components/settings/`). The hub's settings use them, and so can
 * an app's own settings pages in the same frame.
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
  /** The phone's list: what is set right now, or what the page is for; `null` keeps its line free until it is known. */
  sub?: string | null;
  /** The phone's list: a `sub` that is too long takes a second line instead of being cut off (a warning always does). */
  wrap?: boolean;
  /** The sidebar: what needs a look, under the label (e.g. "Paused until 08:00"). */
  hint?: string;
  /** The hint needs attention: in the error colour with a mark, in the sidebar and the phone's list. */
  warn?: boolean;
  /** A count at the row's end (updates available), in the sidebar and the phone's list. */
  badge?: SettingsNavBadge;
  /** The rail's tooltip after the name in place of the hint (the unread notifications: "3 unread"). */
  tip?: string;
  onclick?: (event: MouseEvent) => void;
}

/** A row's count badge: the number as shown and what it counts, for screen readers ("2 updates available"). */
export interface SettingsNavBadge {
  count: number;
  label: string;
}

/** A group of settings; without a label its rows follow what is above them directly. */
export interface SettingsNavGroup {
  label?: string;
  /**
   * A first label close under the top, which the rail leaves out, so that the group's tiles start at the top (the
   * administration's "Directory", canvas "Administration"); otherwise the label keeps its place in the rail.
   */
  tight?: boolean;
  rows: SettingsNavRow[];
}

/**
 * A page's main action (canvas "Administration", Users: "Invite"): a button beside the title on the desktop
 * (`SettingsPage`), a tilted accent tile in the phone's bar (`SettingsBar`, hidden while disabled).
 */
export interface SettingsAction {
  label: string;
  icon: IconName;
  id?: string;
  /** The desktop's button: the accent (default), or quiet for an action the page is not there for ("Check now"). */
  tone?: 'primary' | 'quiet';
  disabled?: boolean;
  busy?: boolean;
  /** Text while busy (e.g. "Checking …"); without it the label stays. */
  busyLabel?: string;
  onclick: (event: MouseEvent) => void;
}

/** A bar over the bottom of a page: "Unsaved changes" (`DirtyBar`) or the bar of a selection. */
export type SettingsBottomBar = 'unsaved' | 'selection';

/** Tone of a confirmation (`SettingsDialog`): danger, or the accent for what is not dangerous. */
export type SettingsDialogTone = 'danger' | 'accent';

/**
 * Whether `typed` is the word a confirmation asks for (`SettingsDialog`, `ui.confirmIn`): case and the spaces around
 * it do not count. Uppercased with one fixed locale, so that the browser's (a Turkish dotted İ) changes nothing.
 */
export function typedWord(typed: string, word: string): boolean {
  return typed.trim().toLocaleUpperCase('de') === word.toLocaleUpperCase('de');
}

/**
 * A row as one option of its card's radio group (`SettingsRow` in a `SettingsCard` with `radio`; canvas
 * "Administration", a person's role): the whole row picks it, a round mark at its end shows the choice.
 */
export interface SettingsRadio {
  checked: boolean;
  /** Locked (the own role): it cannot be picked and does not light up; the other options are dimmed. */
  disabled?: boolean;
  /** ID of the option, for moving the focus back to it (after a confirmation it opened). */
  id?: string;
  /** Picking asks first (a confirmation): the arrow keys only move the focus to it. */
  opensDialog?: boolean;
  /**
   * A card of its own instead of a row of the card's box (a form dialog's choice: the invitation's role): the sunken
   * surface, while chosen the accent's soft tone with its ring.
   */
  card?: boolean;
  /** Picked while not chosen and not locked. */
  onpick: () => void;
}

/** A filter chip with its count (`SettingsFilterChips`). */
export interface SettingsFilterChip<T extends string = string> {
  value: T;
  label: string;
  icon: IconName;
  /** How many entries it holds; `null` while that is unknown (the list could not be loaded). */
  count: number | null;
  /** The count for screen readers ("3 entries"); it follows the label. Empty while the count is unknown. */
  countLabel: string;
}

/** Colour of the unused recovery codes' slots (`SettingsCodeSlots`): the sky of Settings › Security, or the accent. */
export type SettingsSlotsTone = 'sky' | 'accent';

/** What can be done with a selection (`SettingsSelectionBar`). */
export interface SettingsSelectionAction {
  icon: IconName;
  label: string;
  /** The phone's shorter label under the icon; the full one stays in the button's name. */
  short?: string;
  id?: string;
  /** What the action opens above the bar (`above`), with whether it is open. */
  popup?: 'listbox' | 'menu';
  expanded?: boolean;
  onclick: (event: MouseEvent) => void;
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
