/**
 * Values of the shell components: prop types and the derivations for the
 * header, settings navigation, account menu, confirmation, settings skeleton,
 * select lists, command palette and keyboard shortcuts.
 * Not in the components so that tests and layout can import them
 * type-checked.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/shell.ts`), trimmed to the
 * shared shell: no notifications, sidebar, folders, tags or banners (the search
 * across apps is the hub's own, `apps/web`). The palette's commands and the shortcut list come from the app; the
 * palette's keyboard (`paletteKey`) is Mail's `onPalKey` from its layout.
 */
import { APP_COLORS } from '@roedy/tokens';
import { texts } from './i18n.ts';
import type { IconName } from './icons.ts';
import type { KeyInput } from './keys.ts';

const t = texts({
  en: { ok: 'Confirm' },
  de: { ok: 'Bestätigen' },
});

// --- Header ---

/**
 * A user's avatar (Account › Profile): the photo's address, or the initials
 * on a colour of the palette (`null`: none picked, `AVATAR_DEFAULT`).
 */
export interface AvatarValues {
  photo: string | null;
  color: string | null;
}

/**
 * The avatar's colour until one is picked: Roedy Hub's, in every app and area alike, so that a person looks the same
 * everywhere (the accent differs from app to app).
 */
export const AVATAR_DEFAULT = APP_COLORS.hub;

/** The avatar's colours: its fill and ink, and the soft tone and its ink the header's round avatar takes. */
export function avatarColors(
  color: string | null | undefined,
  dark: boolean,
): { bg: string; fg: string; soft: string; softFg: string } {
  const bg = `var(--${color || AVATAR_DEFAULT})`;
  return {
    bg,
    fg: `var(--${color || AVATAR_DEFAULT}-ink)`,
    soft: `color-mix(in oklab, ${bg} ${dark ? 22 : 26}%, var(--surface))`,
    softFg: dark ? `color-mix(in oklab, ${bg} 80%, white)` : `color-mix(in oklab, ${bg} 52%, #2b1405)`,
  };
}

/**
 * The hub's entries (decided on 2026-12-09), as Mail, Calendar and Contacts are entries of the webmail: Start (`home`,
 * the home page), Account (the user's settings) and, for administrators, Administration.
 */
export type HubEntryKey = 'home' | 'account' | 'admin';

export interface HeaderValues {
  isMobile: boolean;
  /** Tablet (desktop layout on touch): 44 instead of 40 px buttons in the toolbar. */
  isTablet?: boolean;
  /**
   * The brand's name beside the hub's logo, where none of the entries is open: the product's ("Roedy Hub"), the same
   * in every language.
   */
  appName: string;
  accountOpen: boolean;
  userName: string;
  initials: string;
  /** Photo and colours of the avatar (`avatarColors`); without them the initials on the accent's soft tone. */
  avatarPhoto?: string | null | undefined;
  avatarSoft?: string | undefined;
  avatarSoftFg?: string | undefined;
  /**
   * The hub's entry that is open, at the start of the header: Start's plate (its logo on honey) with "Roedy Start"
   * (`home`, the default) and, on the desktop, Account's (its logo on orchid) with "Roedy Account" or
   * Administration's (its logo on lavender) with "Roedy Admin"; the apps menu marks it and tilts its tile. `null`
   * where none of them is open ("Access denied"): the brand, and the apps menu marks none, so that its Start leads
   * home.
   */
  entry?: HubEntryKey | null;
  /** Where Account leads (its first page, Profile): its plate and its item in the apps menu. */
  accountHref: string;
  /** Where Administration leads (its first page); `null` without administrator rights, which leaves it out. */
  adminHref: string | null;
  /**
   * The gear: the settings of the app that is open, and whether they are open. Without an address there is none – the
   * hub's own pages have no settings of their own.
   */
  settingsHref?: string | undefined;
  settingsOn?: boolean;
  /** Desktop: the apps menu (the hub's entries first, a line, then the user's apps) is open. */
  appsOpen?: boolean;
  /** The user's apps in the apps menu. */
  apps?: AppsMenuItem[];
  /**
   * Desktop, a frame with a sidebar (`toggleSidebar`): whether it shows whole – ≡'s `aria-expanded` and its name,
   * "Collapse sidebar" or "Expand sidebar" – and the id of the sidebar (`aria-controls`).
   */
  sidebarExpanded?: boolean | undefined;
  sidebarId?: string | undefined;
}

/**
 * An app in the apps menu (`GET /api/v1/apps`): of an app with entries, each entry is an item of its own, in the
 * app's place.
 */
export interface AppsMenuItem {
  /** Unique among the items: the app's slug, with `/<id>` for an entry. */
  key: string;
  slug: string;
  name: string;
  /** `/<slug><home>` (the entry's `home`): it opens in this tab. */
  url: string;
  /** Address of the app's (entry's) icon. */
  icon: string;
  /** The app's health check failed: all its entries are offline. */
  offline: boolean;
}

export interface HeaderActions {
  /** Start's plate, the brand and the apps menu's first item: to the home page. */
  goHome?: () => void;
  /** Account's plate and item, clicked plainly: the app's own way to `accountHref`. */
  openAccount?: () => void;
  /** Administration's plate and item, clicked plainly: the app's own way to `adminHref`. */
  openAdmin?: () => void;
  /** The gear (`settingsHref`). */
  openSettingsBtn?: () => void;
  /** Desktop: the account menu below the avatar. */
  toggleAccount?: () => void;
  /** Mobile: the account menu as a sheet. */
  openAccountSheet?: () => void;
  /** Desktop: the apps menu below its button. */
  toggleApps?: () => void;
  /** Desktop: ≡ before the entry folds the frame's sidebar or lays it over the page ("[" does the same). */
  toggleSidebar?: (() => void) | undefined;
}

// --- Settings navigation ---

/** Entry of the navigation of the account and administration area. */
export interface NavEntry {
  id: string;
  label: string;
  icon: IconName;
  /** Current page: card, tile in the accent colour. */
  on: boolean;
  fw: number;
  onClick: () => void;
  /** A short count or mark next to the label, such as the number of updates; omitted without one. */
  badge?: string;
  /** What the badge means, for screen readers (e.g. "2 updates available"). */
  badgeLabel?: string;
}

export interface NavGroupValues {
  label: string;
  hasLabel: boolean;
  items: NavEntry[];
}

/** Props of the navigation component (`SettingsNav.svelte`). */
export interface SettingsNavValues {
  isMobile: boolean;
  appName: string;
  backLabel: string;
  /** "Back to home" of the desktop bar. */
  panelBack: () => void;
  /** Name of the area: label of the navigation, heading of the list on mobile. */
  mPanelH: string;
  settingsGroups: NavGroupValues[];
}

// --- Account menu ---

export interface ModeSegment {
  label: string;
  icon: IconName;
  on: boolean;
  onClick: () => void;
}

/** Language in the account menu's segment, by its code. */
export interface LangSegment {
  id: string;
  /** Code on the segment ("DE"). */
  code: string;
  /** Name in the language itself ("Deutsch"). */
  name: string;
  /** Name for screen readers ("EN English"). */
  label: string;
  on: boolean;
  onClick: () => void;
}

export interface AccountMenuValues {
  isMobile: boolean;
  initials: string;
  /** Photo and colours of the avatar (`avatarColors`); without them the initials on the accent. */
  avatarPhoto?: string | null | undefined;
  avatarBg?: string | undefined;
  avatarFg?: string | undefined;
  userName: string;
  userEmail: string;
  modeSeg: ModeSegment[];
  /** Languages like on the page Account › Language. */
  langSeg: LangSegment[];
  /** "Manage account": Account's first page (Profile), and the app's navigation to it. */
  accountHref: string;
  openAccountSettings: () => void;
  /** "Administration" (only for administrators): its first page, and the app's navigation to it. */
  adminHref?: string | undefined;
  openAdmin?: (() => void) | undefined;
  logout: () => void;
}

// --- Skeleton ---

/** Settings skeleton: an overview (card and tiles) or a list. */
export type SkeletonSet = 'ueb' | 'list';

interface Row {
  a: string;
  b: string;
  d: string;
  sep: boolean;
}

export interface SkeletonValues {
  skSetUeb: boolean;
  skSetList: boolean;
  skRows3: Row[];
}

/** Widths of the rows in percent. */
const SKW = [
  [38, 62],
  [30, 74],
  [44, 56],
] as const;

export function skeletonValues(set: SkeletonSet = 'list'): SkeletonValues {
  return {
    skSetUeb: set === 'ueb',
    skSetList: set === 'list',
    skRows3: SKW.map(([a, b], i) => ({ a: `${a + 10}%`, b: `${b}%`, d: `${i * 140}ms`, sep: i > 0 })),
  };
}

// --- Confirmation ---

export interface ConfirmDialogValues {
  isMobile: boolean;
  cf: {
    title: string;
    text: string;
    icon: IconName;
    ok: string;
    hasCancel: boolean;
    hasWord: boolean;
    word: string;
    /** Red instead of dark (`tileBg`, `okBg`). */
    danger: boolean;
    /** Word still missing (`okDis`). */
    okDis: boolean;
  };
  confirmIn: string;
  onConfirmIn: (event: Event & { currentTarget: HTMLInputElement }) => void;
  confirmKey: (event: KeyboardEvent) => void;
  confirmOk: () => void;
  /**
   * Cancel and Escape; on the phone also the backdrop and dragging, and only once the sheet is down (not if `ui.ask()`
   * has asked something else by then).
   */
  confirmCancel: () => void;
  /**
   * Every press on the dialog and the layer around it. On the desktop that layer is the backdrop: there an app cancels
   * if `target` is `currentTarget`.
   */
  onConfirmOverlay: (event: MouseEvent) => void;
}

/** `cf` from a request (`ask()`); `ready` if the required word matches. Without `ok` the button says "Confirm". */
export function confirmValues(
  request: {
    title: string;
    text: string;
    icon?: IconName;
    ok?: string;
    danger?: boolean;
    word?: string;
    noCancel?: boolean;
  },
  ready: boolean,
): ConfirmDialogValues['cf'] {
  return {
    title: request.title,
    text: request.text,
    icon: request.icon ?? 'ti-help-circle',
    ok: request.ok ?? t.ok(),
    hasCancel: !request.noCancel,
    hasWord: !!request.word,
    word: request.word ?? '',
    danger: !!request.danger,
    okDis: !ready,
  };
}

// --- Select list ---

/** Entry of a select list (`pick.opts[]`, `mkSel` of the shell). */
export interface PickerOption {
  /** Stable key of the row (its value); without one the label, which must then be unique. */
  key?: string;
  label: string;
  sub: string;
  hasSub: boolean;
  /** Selected value: check mark and bold font (`fw`). */
  on: boolean;
  fw: number;
  onClick: () => void;
}

/** Entry of the select list on the desktop: plus the mark. */
export interface PickOption extends PickerOption {
  /** Marked by arrow key or mouse (`hi`). */
  hi: boolean;
  hover: () => void;
}

/** What the keyboard of a select list needs (`mkSel` of the shell). */
export interface PickKeysInput {
  count: number;
  open: boolean;
  /** Disabled (nothing to choose, step running, mobile): keys do nothing. */
  disabled: boolean;
  /** Selected row with which the list opens. */
  idx: number;
  /** Marked row while the list is open. */
  hi: number;
  /** Set the mark (`null` = none, `selHi`). */
  mark: (i: number | null) => void;
  /** Open or close the list (`ui.menu`). */
  show: () => void;
  hide: () => void;
  choose: (i: number) => void;
}

/**
 * Keyboard of a select list like `mkSel` of the shell: arrow keys open and
 * mark, Enter selects, Tab closes (`keydown`); space selects only on release,
 * otherwise its click would open the list again (`keyup`).
 */
export function pickKeys(input: PickKeysInput): {
  onKey: (event: KeyInput) => void;
  onKeyUp: (event: KeyInput) => void;
} {
  const { count, open, disabled, idx, hi, mark, show, hide, choose } = input;
  return {
    onKey: (event) => {
      if (disabled) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) {
          show();
          mark(idx);
        } else {
          mark((hi + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
        }
      } else if (event.key === 'Enter' && open) {
        event.preventDefault();
        choose(hi);
      } else if (event.key === ' ' && open) {
        event.preventDefault();
      } else if (event.key === 'Tab' && open) {
        hide();
        mark(null);
      }
    },
    onKeyUp: (event) => {
      if (disabled || event.key !== ' ' || !open) return;
      event.preventDefault();
      choose(hi);
    },
  };
}

/** Values of the select list (on mobile in the sheet). */
export interface PickerValues {
  title: string;
  opts: PickerOption[];
}

export interface PickerListValues {
  pick: PickerValues;
  closeSheet: () => void;
}

/** What `overlayClose` needs from the event (in tests without a real `MouseEvent`). */
export type OverlayEvent = Pick<MouseEvent, 'target' | 'currentTarget' | 'preventDefault'>;

/**
 * A click on the backdrop of a dialog, not on the dialog, closes it
 * (`overlayClose`). Without `preventDefault()`, `mousedown` would take the
 * focus away again from the element that the dialog returns it to on closing.
 */
export function overlayClose(close: () => void): (event: OverlayEvent) => void {
  return (event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    close();
  };
}

// --- Command palette ---

/** Command of the palette (`cmds` of the shell): group, label, icon, shortcut. */
export interface Command {
  /** Group: a heading above the first command of each run of the same group. */
  g: string;
  label: string;
  icon: IconName;
  /** Shortcut shown at the right (e.g. "C", "⇧M"). */
  k?: string;
  run: () => void;
}

export interface PaletteRow {
  g: string;
  hasHdr: boolean;
  hasKey: boolean;
  icon: IconName;
  k: string;
  label: string;
  /** Marked row (`bg`, `iconBg`, `iconColor`, `tileT`). */
  sel: boolean;
  run: () => void;
  hover: () => void;
}

export interface CommandPaletteValues {
  palQ: string;
  palRows: PaletteRow[];
  palEmpty: boolean;
  onPalQ: (event: Event & { currentTarget: HTMLInputElement }) => void;
  onPalKey: (event: KeyboardEvent) => void;
  onPalOverlay: (event: MouseEvent) => void;
}

export interface PaletteContext {
  /**
   * Command for the search text, placed first (e.g. "Search ‹App› for “‹Text›”"); without it, an app without a
   * search only filters its commands.
   */
  search?: (q: string) => Command;
  /** Close the palette; runs before the command. */
  close: () => void;
  /** Mark row `index` (`palIdx`). */
  select: (index: number) => void;
}

/**
 * Rows like `palRows`: filter commands by search text, with search text first
 * the app's search command, heading at every change of group. `run` closes the
 * palette first (`wrap`), `hover` marks the row.
 */
export function paletteRows(
  commands: readonly Command[],
  palQ: string,
  palIdx: number,
  ctx: PaletteContext,
): PaletteRow[] {
  const q = palQ.trim();
  let list = commands;
  if (q) {
    const lower = q.toLowerCase();
    const found = commands.filter((c) => c.label.toLowerCase().includes(lower));
    list = ctx.search ? [ctx.search(q), ...found] : found;
  }
  const idx = Math.min(palIdx, Math.max(list.length - 1, 0));
  return list.map((c, i) => ({
    g: c.g,
    hasHdr: i === 0 || list[i - 1]?.g !== c.g,
    hasKey: !!c.k,
    icon: c.icon,
    k: c.k ?? '',
    label: c.label,
    sel: i === idx,
    run: () => {
      ctx.close();
      c.run();
    },
    hover: () => {
      if (palIdx !== i) ctx.select(i);
    },
  }));
}

/**
 * Keyboard in the palette's search field (`onPalKey`): ↓/↑ mark the next or previous row, wrapping around, Enter
 * runs the marked row. Other keys stay with the field.
 */
export function paletteKey(
  event: KeyInput,
  rows: readonly PaletteRow[],
  palIdx: number,
  select: (index: number) => void,
): void {
  // Enter and the arrow keys of an input method (IME) pick its candidates; the event stays its own.
  if (event.isComposing) return;
  const n = rows.length;
  const at = Math.min(palIdx, n - 1);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    select(n ? (at + 1) % n : 0);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    select(n ? (at - 1 + n) % n : 0);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    rows[at]?.run();
  }
}

// --- Keyboard shortcuts ---

/** Shortcut of the app's list: description and keys in order (`shortcut()` in `keys.ts`). */
export interface Shortcut {
  d: string;
  keys: { k: string }[];
}

export interface ShortcutsDialogValues {
  /** The app's shortcuts in display order; the descriptions must be distinct. */
  shortcuts: Shortcut[];
  closeHelp: () => void;
  onHelpOverlay: (event: MouseEvent) => void;
}
