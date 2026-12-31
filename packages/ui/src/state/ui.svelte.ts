/**
 * State module `ui`: window size and layout, dark theme and motion, the open
 * menu or sheet of the shell, a page's select list and dialog, its main
 * action and name for the settings' frame, the confirmation, the command palette and the keyboard shortcuts' help,
 * delayed loading indicators (skeletons), toasts with
 * deferred execution (`../undo.ts`) and the tooltip. The package's
 * components read it; the app's shell sets it.
 *
 * Taken over from the hub's web app, which took it over from Roedy Mail
 * (`apps/web/src/lib/state/ui.svelte.ts`) without the sidebar, splash screen
 * and the app's commands and shortcuts (each app passes its own to
 * `CommandPalette` and `ShortcutsDialog`). Animations, the undo delay, "Ask
 * before deleting", keyboard shortcuts and developer mode come from the
 * connected settings (`connectSettings`, `connectHub`); `ask()` itself always
 * asks – the app skips it while `confirmDelete` is off.
 */
import { COLS2, MIN_PHONE, MOBILE_BP, NARROW, SMALL_DESKTOP, SMALL_PHONE, ZOOM } from '@roedy/tokens';
import type { Snippet } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import { innerHeight, innerWidth } from 'svelte/reactivity/window';
import type { TipState } from '../actions/tooltip.svelte.ts';
import type { IconName } from '../icons.ts';
import type { PickerValues } from '../shell.ts';
import { typedWord, type SettingsAction } from '../settings-frame.ts';
import { settings } from '../settings.svelte.ts';
import { texts } from '../i18n.ts';
import { isDarkMode } from '../theme.ts';
import { Toasts, type ToastItem } from '../undo.ts';
import { devLog } from './devlog.svelte.ts';

const t = texts({
  en: { notice: ({ text }: { text: string }) => `Notice: ${text}` },
  de: { notice: ({ text }) => `Hinweis: ${text}` },
});

/**
 * Open menu or sheet, named by the app: e.g. `account` for the account menu (a popover below the avatar on the
 * desktop, a sheet on mobile), `pick` for a page's select list (a popover on the desktop, on mobile a selection
 * sheet with `ui.pick`).
 */
export type MenuKey = string;

/** Delay after which a skeleton appears when there is no data in memory. */
export const SKELETON_DELAY = 150;

/** Request for the confirmation dialog (`ask()`). */
export interface ConfirmRequest {
  title: string;
  text: string;
  /** Icon of the tile; without it `ti-help-circle`. */
  icon?: IconName;
  /** Button label; without it "Confirm". */
  ok?: string;
  /** Red instead of dark (delete, remove). */
  danger?: boolean;
  /** Word that must be typed to confirm (in capitals). */
  word?: string;
  /** Without "Cancel"; then Escape and the backdrop do not close either. */
  noCancel?: boolean;
  /**
   * What confirming does. Returning a promise keeps the confirmation open and busy (`confirmBusy`) until it
   * settles; otherwise it closes at once.
   */
  run: () => void | PromiseLike<unknown>;
}

/**
 * Dialog of a page that the layout shows above the shell (e.g. the colour editor of Settings › Appearance): on
 * the desktop `content(false)` renders backdrop and dialog itself, on mobile `content(true)` sits in the sheet
 * with `title` – or draws its own sheet (`bare`). Escape closes via `close`.
 */
export interface PageDialog {
  title: string;
  close: () => void;
  content: Snippet<[boolean]>;
  /** Mobile: the content draws its own sheet (colour editor), without the layout's. */
  bare?: boolean;
  /** Mobile: the layout's sheet keeps its full height while the content changes (a search in a list). */
  tall?: boolean;
}

export class Ui {
  /** The window's own width, at any font size; without a window (tests without jsdom) like desktop. */
  #window = $derived(innerWidth.current ?? NARROW);
  /** How much larger than drawn the page shows ("Font size"). */
  #zoom = $derived(ZOOM[settings().fontSize()]);
  /**
   * The window's width in the page's own pixels, for what there is room for: fewer than the window's while a large font
   * zooms the page. Which layout it is (`isMobile`, `isSmallDesktop`, `isNarrow`, `isWide`) goes by the window itself,
   * at every size.
   */
  width = $derived(Math.round(this.#window / this.#zoom));
  /** The window's height in the same pixels; without a window 0. */
  height = $derived(Math.round((innerHeight.current ?? 0) / this.#zoom));
  isMobile = $derived(this.#window < MOBILE_BP);
  /**
   * The smallest desktop: a window from `MOBILE_BP` to under `SMALL_DESKTOP` px (half a screen, a phone on its side).
   * A list with columns shows the phone's rows there, and the header's brand its logo alone (`Header`).
   */
  isSmallDesktop = $derived(!this.isMobile && this.#window < SMALL_DESKTOP);
  /**
   * The narrow desktop: a window from `MOBILE_BP` to under `NARROW` px (a tablet in portrait, a small window). The
   * settings' sidebar is the rail of its tiles there, a settings page one column (`SettingsSidebar`, `SettingsPage`).
   */
  isNarrow = $derived(!this.isMobile && this.#window < NARROW);
  /**
   * A wide desktop: a window from `COLS2` px on. Only there a settings page lays its cards out in two columns; below
   * it one column, beside the full sidebar from `NARROW` on (`SettingsPage`).
   */
  isWide = $derived(this.#window >= COLS2);
  /**
   * A small phone: room for less than `SMALL_PHONE` px (most phones, larger ones too with a large font). What would be
   * cut off or broken inside a word there goes into rows or closes up: a banner's buttons start under its symbol
   * (`SettingsCard`).
   */
  isSmallPhone = $derived(this.width < SMALL_PHONE);
  /**
   * Less room than the layout is drawn for at its narrowest: a phone under `MIN_PHONE` px, one a little wider with a
   * large font, which zooms the page, and with that font the desktop's layouts just above the width they start at.
   * What keeps to one line elsewhere takes a second one there, and what stands side by side goes into rows, rather
   * than being cut off.
   */
  isTight = $derived(
    this.width < (this.isMobile ? MIN_PHONE : this.isNarrow ? MOBILE_BP : this.isWide ? COLS2 : NARROW),
  );
  /** Dark mode of the operating system (`prefers-color-scheme`), for "System". */
  readonly systemDark = new MediaQuery('(prefers-color-scheme: dark)');
  /** Dark theme from the app's colour scheme (`connectSettings`) and the operating system. */
  dark = $derived(isDarkMode(settings().mode(), this.systemDark.current));
  /** System setting "reduce motion" (`prefers-reduced-motion`). */
  #reduceMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  /** Animations of this page besides the setting: tests turn them off. */
  animations = $state(true);

  /** Motion on: animations (the setting and `animations`) and no reduced motion in the system. */
  get motion(): boolean {
    return this.animations && settings().animations() && !this.#reduceMotion.current;
  }

  /** "Ask before deleting" of the settings: whether the app confirms a deletion (`ask()`) first. */
  get confirmDelete(): boolean {
    return settings().confirmDelete();
  }

  /** Keyboard shortcuts of the settings: whether the app's shortcuts (and the palette's key) apply. */
  get shortcuts(): boolean {
    return settings().shortcuts();
  }

  /** Developer mode of the settings: developer page, debug bar and technical details. */
  get developer(): boolean {
    return settings().developer();
  }
  #coarse = new MediaQuery('(pointer: coarse)');
  /** Tablet: desktop layout on a coarse primary pointer (touch). */
  isTablet = $derived(!this.isMobile && this.#coarse.current);
  /** Dragging sheets and dialogs down to close them: on mobile and tablet. */
  swipeOn = $derived(this.isMobile || this.isTablet);

  /**
   * The settings' sidebar folded into the rail of its tiles from `NARROW` on (≡ in the header or "["), the page
   * moving with it: for the session, as Roedy Mail's `ui.collapsed`, and not saved. The narrow desktop has the rail
   * anyway (`SettingsSidebar`).
   */
  sidebarFolded = $state(false);
  /** The narrow desktop: the whole settings' sidebar lies over the page (≡ or "["); `SettingsSidebar` closes it. */
  sidebarOpen = $state(false);

  /** Whether the settings' sidebar shows whole – over the page on the narrow desktop, unfolded from `NARROW` on (≡). */
  get sidebarExpanded(): boolean {
    return this.isNarrow ? this.sidebarOpen : !this.sidebarFolded;
  }

  /**
   * ≡ or "[" (desktop): on the narrow desktop lays the whole sidebar over the page or closes it again, from `NARROW` on
   * folds it into the rail and out again.
   */
  toggleSidebar(): void {
    if (this.isMobile) return;
    if (this.isNarrow) this.sidebarOpen = !this.sidebarOpen;
    else this.sidebarFolded = !this.sidebarFolded;
  }

  /** Open menu or sheet of the shell (`MenuKey`). */
  menu = $state<MenuKey | null>(null);
  /** Values of the open select list (`pick`) for the mobile sheet; the page sets them. */
  pick = $state.raw<(() => PickerValues) | null>(null);
  /**
   * Open dialog of the page (`null` while none is open); the page sets the function and clears it on leaving,
   * the layout shows it above everything (desktop) or as a sheet (mobile).
   */
  pageDialog = $state.raw<(() => PageDialog | null) | null>(null);
  /**
   * The page's main action for the settings' frame (`null` without one): the page sets the function and clears it
   * on leaving, as it does a dialog; the layout shows it in the phone's bar (`SettingsBar`), the page beside its
   * title (`SettingsPage`).
   */
  pageAction = $state.raw<(() => SettingsAction | null) | null>(null);
  /**
   * A sub-page's own name (an app's on its page) for the phone's bar of the settings' frame, in place of the
   * parent page's label; set and cleared like `pageAction`.
   */
  pageName = $state.raw<(() => string) | null>(null);
  /** Open confirmation with the typed word (`confirm`, `confirmIn`). */
  confirm = $state<ConfirmRequest | null>(null);
  confirmIn = $state('');
  /** The confirmed action runs (`run` returned a promise): the confirmation stays open and takes no input. */
  confirmBusy = $state(false);

  /** Already navigated within the app: "Back" on the error page then goes back in history, otherwise home. */
  navigated = $state(false);

  /** Displayed toast; actions with undo via `toasts.defer()`, notices go into the developer log. */
  toast = $state<ToastItem | null>(null);
  #undoMs = $state<number | null>(null);
  /** Display duration of a toast with undo in ms: the undo delay of the settings, unless set here (tests). */
  get undoMs(): number {
    return this.#undoMs ?? settings().undoDelay() * 1000;
  }
  set undoMs(ms: number | null) {
    this.#undoMs = ms;
  }
  readonly toasts = new Toasts(
    (toast) => {
      this.toast = toast;
      if (toast) devLog.add(toast.error ? 'error' : 'info', t.notice({ text: toast.text }));
    },
    { undoMs: () => this.undoMs },
  );
  /** Displayed tooltip (`{@attach tooltip(…)}`, `actions/tooltip.svelte.ts`). */
  tip = $state<TipState | null>(null);

  toggleMenu(key: MenuKey): void {
    this.menu = this.menu === key ? null : key;
  }

  closeMenu(): void {
    this.menu = null;
  }

  /** Requests confirmation before `run`; closes an open menu. */
  /** Command palette with search text and marked row (`CommandPalette`). */
  palette = $state(false);
  palQ = $state('');
  palIdx = $state(0);
  /** Keyboard shortcuts' help open (`ShortcutsDialog`). */
  help = $state(false);

  /** Opens the command palette, if needed with the first typed character; closes an open menu. */
  openPalette(q = ''): void {
    this.palette = true;
    this.palQ = q;
    this.palIdx = 0;
    this.menu = null;
  }

  closePalette(): void {
    this.palette = false;
    this.palQ = '';
  }

  openHelp(): void {
    this.help = true;
    this.menu = null;
  }

  ask(request: ConfirmRequest): void {
    this.confirm = request;
    this.confirmIn = '';
    this.confirmBusy = false;
    this.menu = null;
  }

  /** Typed word matches, case-insensitively (or none is required). */
  get confirmReady(): boolean {
    const word = this.confirm?.word;
    return !!this.confirm && (!word || typedWord(this.confirmIn, word));
  }

  /**
   * Runs the confirmed action. It closes the confirmation at once – unless `run` returns a promise: then it stays
   * open and busy until that settles (fulfilled or rejected; the page reports its own errors) and ignores a second
   * confirmation and Cancel meanwhile.
   */
  confirmOk(): void {
    const request = this.confirm;
    if (!request || !this.confirmReady || this.confirmBusy) return;
    const close = () => {
      // Another confirmation opened meanwhile (or the session ended): that one stays.
      if (this.confirm !== request) return;
      this.confirm = null;
      this.confirmIn = '';
      this.confirmBusy = false;
    };
    let pending: void | PromiseLike<unknown>;
    try {
      pending = request.run();
    } catch (error) {
      close();
      throw error;
    }
    if (pending && typeof pending.then === 'function') {
      // Only while it is still the open one: `run` may have asked something else or ended the session.
      if (this.confirm === request) this.confirmBusy = true;
      void pending.then(close, close);
    } else close();
  }

  confirmCancel(): void {
    if (!this.confirm || this.confirm.noCancel || this.confirmBusy) return;
    this.confirm = null;
    this.confirmIn = '';
  }

  /**
   * Discards the session state (sign-out): the sidebar's state, menus, dialogs, confirmation, toast. A pending action
   * with undo is reverted locally and not sent (`toasts.discard()`); whoever wants it sent awaits `toasts.flush()`
   * first.
   */
  reset(): void {
    this.sidebarFolded = false;
    this.sidebarOpen = false;
    this.menu = null;
    this.pick = null;
    this.pageDialog = null;
    this.pageAction = null;
    this.pageName = null;
    this.confirm = null;
    this.confirmIn = '';
    this.confirmBusy = false;
    this.closePalette();
    this.help = false;
    this.toasts.discard();
  }

  /**
   * A previous page of the app in the history: exact with the Navigation API (same origin), otherwise whether the
   * app has already navigated.
   */
  canGoBack(): boolean {
    const navigation = (globalThis as { navigation?: { canGoBack?: unknown } }).navigation;
    return typeof navigation?.canGoBack === 'boolean' ? navigation.canGoBack : this.navigated;
  }
}

/**
 * Loading indicator that only appears after `SKELETON_DELAY`: `slow` becomes `true`
 * if the request takes longer, and `false` again after it ends.
 */
export class Loading {
  slow = $state(false);
  #running = 0;

  async run<T>(work: Promise<T>): Promise<T> {
    this.#running++;
    const timer = setTimeout(() => (this.slow = true), SKELETON_DELAY);
    try {
      return await work;
    } finally {
      clearTimeout(timer);
      if (--this.#running === 0) this.slow = false;
    }
  }
}

export const ui = new Ui();
