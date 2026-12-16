/**
 * The notification bell of the hub's frame (`frame.ts`, served as `GET
 * /api/v1/frame.js`; docs/app-contract.md › Notification bell). Its texts
 * are the `bell_*` keys of `messages/{en,de}.json`.
 *
 * ```html
 * <script type="module" src="/api/v1/frame.js"></script>
 * <roedy-notification-bell></roedy-notification-bell>
 * ```
 *
 * A 40 × 40 px button with the number of unread notifications that opens a
 * panel (design variant A of 2026-11-28, like the app switcher's menu):
 * title with "3 new", "Mark all as read" and the settings, the
 * notifications grouped by "Today" and "Earlier" – the sending app's icon
 * and name (of the hub's own the topic's icon, its entry and the topic:
 * "Account · Security"), title, text, time; unread ones marked with a dot.
 * A row opens its link and marks it read; its × removes it. Narrower than
 * 640 px the panel is Roedy Webmail's bottom sheet over a scrim: it follows
 * the finger down and closes past 30 % or when flicked, springs back
 * otherwise, and its list scrolls first; the scrim and Escape let it glide
 * down before it closes, without taking taps or keys meanwhile, and the focus
 * goes back to the button (`@roedy/ui/swipe`). Without animations (the
 * system's reduced motion, or `--dur: 0ms` from the page) it closes at once.
 *
 * Data: `GET /api/v1/notifications` when it is placed, when the panel
 * opens with data older than 30 s and after every change the live count
 * reports (`live.ts`: one stream per browser) while the panel is open;
 * closed, a change only updates the number and marks the list stale. A
 * notification that arrives while the page is open is announced politely
 * (live region).
 *
 * Accessibility: a non-modal dialog (`role="dialog"`, not a menu, since
 * every row has two actions) labelled by its title; the button says how
 * many are unread. Escape closes it and returns focus to the button, Tab
 * out of it or a click outside closes it; ↑/↓ move between the rows.
 *
 * Plain DOM in a shadow root without dependencies at runtime, like the app
 * switcher (the gestures come from `@roedy/ui/swipe`, plain DOM as well): a
 * constructed style sheet, no inline script or style, only same-origin
 * requests – it works under an app's strict CSP.
 *
 * Attributes: `theme` (`light`, `dark`; default: the system's), `lang`
 * (default: the closest `lang` in the page, then the browser's language),
 * `align` (`end` (default) or `start`). Properties `open` and `unread`,
 * methods `show(opener?)`, `close()` and `refresh()`, events `toggle` (does not bubble) and
 * `change` (bubbles, `detail.unread`) when the number changes. Parts:
 * `button`, `badge`, `panel`.
 */
import { closeSheet, dragSheet, stopClosing } from '@roedy/ui/swipe';
import { BELL_CSS, LIST_MAX, SHEET_BELOW } from './bell-styles.ts';
import { icon, type IconName } from './icons.ts';
import { subscribe } from './live.ts';
import { BELL_MESSAGES, fill, localeOf, type BellMessages, type Locale } from './messages.ts';

export const TAG = 'roedy-notification-bell';
export const LIST_URL = '/api/v1/notifications';
export const READ_URL = '/api/v1/notifications/read';
export const SETTINGS_PATH = '/hub/account/notifications';
/** Notifications per page. */
export const PAGE = 30;
/** Data older than this is fetched again when the panel opens. */
export const STALE_MS = 30_000;
/** Distance of the panel from the button and from the edge of the window, and how far it reaches past the button, in px. */
const GAP = 14;
const EDGE = 12;
const OVER = 6;

/** The app that sent a notification (`null`: the hub). */
export interface BellApp {
  slug: string;
  name: string;
  icon: string | null;
}

/** A notification of `GET /api/v1/notifications`. */
export interface BellItem {
  id: string;
  app: BellApp | null;
  topic: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: number;
  read: boolean;
}

export interface BellList {
  items: BellItem[];
  unread: number;
  more: boolean;
}

export type BellView =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'signed-out' } | ({ kind: 'ready' } & BellList);

/** A path on this origin (as the switcher's links), else `null`. */
export function localPath(value: unknown): string | null {
  return typeof value === 'string' &&
    /^\/(?![/\\])/.test(value) &&
    !value.includes('\\') &&
    // eslint-disable-next-line no-control-regex -- control characters are what it looks for
    !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}

function parseApp(value: unknown): BellApp | null {
  const app = value as Record<string, unknown> | null;
  if (typeof app?.slug !== 'string' || typeof app.name !== 'string') return null;
  return { slug: app.slug, name: app.name, icon: localPath(app.icon) };
}

/** The list of a `GET /api/v1/notifications` body; entries without the needed fields are left out. */
export function parseList(body: unknown): BellList | null {
  const b = body as { notifications?: unknown; unread?: unknown; more?: unknown } | null;
  if (!Array.isArray(b?.notifications)) return null;
  const items = b.notifications.flatMap((entry: Record<string, unknown> | null): BellItem[] => {
    const createdAt = typeof entry?.created_at === 'string' ? Date.parse(entry.created_at) : NaN;
    if (typeof entry?.id !== 'string' || typeof entry.title !== 'string' || !Number.isFinite(createdAt)) return [];
    return [
      {
        id: entry.id,
        app: parseApp(entry.app),
        topic: typeof entry.topic === 'string' ? entry.topic : '',
        title: entry.title,
        body: typeof entry.body === 'string' && entry.body ? entry.body : null,
        link: localPath(entry.link),
        createdAt,
        read: entry.read === true,
      },
    ];
  });
  const unread = typeof b.unread === 'number' && b.unread >= 0 ? b.unread : items.filter((n) => !n.read).length;
  return { items, unread, more: b.more === true };
}

/** "Just now", "5 min", "3 h" (today), "Yesterday", a weekday within a week, else the date. */
export function when(at: number, now: number, t: BellMessages, locale: Locale): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t.now;
  if (minutes < 60) return fill(t.minutes, { count: minutes });
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return fill(t.hours, { count: Math.floor(minutes / 60) });
  if (days === 1) return t.yesterday;
  const tag = locale === 'de' ? 'de-DE' : 'en-GB';
  if (days < 7) {
    const weekday = new Intl.DateTimeFormat(tag, { weekday: 'short' }).format(at);
    // German abbreviates with a period, which `Intl` leaves out of a weekday on its own ("Mo").
    return locale === 'de' ? `${weekday.replace(/\.$/, '')}.` : weekday;
  }
  return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short' }).format(at);
}

function isToday(at: number, now: number): boolean {
  return new Date(at).toDateString() === new Date(now).toDateString();
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.method && init.method !== 'GET') headers['X-Requested-With'] = 'fetch';
  if (init.body) headers['Content-Type'] = 'application/json';
  return fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers });
}

/** Loads a page of notifications (older than `before`); on a network or server error `failed`. */
export async function loadList(before?: string): Promise<BellView> {
  try {
    const query = new URLSearchParams({ limit: String(PAGE) });
    if (before) query.set('before', before);
    const response = await request(`${LIST_URL}?${query.toString()}`);
    if (response.status === 401) return { kind: 'signed-out' };
    if (!response.ok) return { kind: 'failed' };
    const list = parseList(await response.json());
    return list ? { kind: 'ready', ...list } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

let sharedSheet: CSSStyleSheet | undefined;

function adoptStyles(root: ShadowRoot) {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
    if (!sharedSheet) {
      sharedSheet = new CSSStyleSheet();
      sharedSheet.replaceSync(BELL_CSS);
    }
    root.adoptedStyleSheets = [sharedSheet];
  } else {
    const style = document.createElement('style');
    style.textContent = BELL_CSS;
    root.append(style);
  }
}

// A `Map`: an app's topic `constructor` must not find `Object`'s.
const TOPIC_ICONS = new Map<string, IconName>([
  ['security', 'shieldCheck'],
  ['updates', 'download'],
  ['apps', 'plug'],
  ['users', 'userPlus'],
]);

/** Where the hub's own notifications show what an app's show as the app: the entry, as in the apps menu, and the topic. */
const HUB_SOURCES = new Map<string, (t: BellMessages) => [entry: string, topic: string]>([
  ['security', (t) => [t.account, t.topicSecurity]],
  ['updates', (t) => [t.admin, t.topicUpdates]],
  ['apps', (t) => [t.admin, t.topicApps]],
  ['users', (t) => [t.admin, t.topicUsers]],
]);

export class RoedyNotificationBell extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'align'];

  readonly #shadow: ShadowRoot;
  readonly #root: HTMLDivElement;
  readonly #toggle: HTMLButtonElement;
  readonly #badge: HTMLSpanElement;
  readonly #pop: HTMLDivElement;
  /** The panel's head and list: they stay while their content is built anew, so the list keeps its position. */
  readonly #head: HTMLDivElement;
  readonly #body: HTMLDivElement;
  /** The sheet's scrim (below 640 px), opened and closed with the panel. */
  readonly #scrim: HTMLDivElement;
  readonly #live: HTMLDivElement;
  readonly #popover: boolean;
  #view: BellView = { kind: 'loading' };
  #unread = 0;
  #loadedAt = 0;
  #stale = false;
  #loading: Promise<void> | null = null;
  #again = false;
  #open = false;
  /** Counts from the server so far (stream, list, read answers): an optimistic change before the latest one is in it. */
  #counted = 0;
  /** Read requests so far (single and "all"), in the order they were sent. */
  #reads = 0;
  /** The latest "Mark all as read" that went through, as its number in `#reads`: it covers the reads sent before it. */
  #allReadUpTo = 0;
  /** Changes the server confirmed so far (reads, "all", removals): a list fetched before the latest one may lack it. */
  #answered = 0;
  /** Lists from the server shown so far: a rollback applies only to what is still the same list. */
  #lists = 0;
  /** `#counted` as the latest list from the server came: a count after it is newer than that list. */
  #listCounted = 0;
  /** Removals sent and not answered yet, by ID. */
  readonly #removing = new Map<string, BellItem>();
  /** The pointer is down on the button. */
  #pressing = false;
  /** What opened the panel through `show(opener)`: Escape returns the focus there instead of to the button. */
  #opener: HTMLElement | null = null;
  #known: Set<string> | null = null;
  #unsubscribe: (() => void) | null = null;
  #scheme: MediaQueryList | null = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    adoptStyles(this.#shadow);
    const doc = this.ownerDocument;
    this.#root = doc.createElement('div');
    this.#root.className = 'root';
    this.#toggle = doc.createElement('button');
    this.#toggle.type = 'button';
    this.#toggle.className = 'toggle';
    this.#toggle.part.add('button');
    this.#toggle.setAttribute('aria-haspopup', 'dialog');
    this.#toggle.setAttribute('aria-expanded', 'false');
    this.#toggle.setAttribute('aria-controls', 'panel');
    this.#badge = doc.createElement('span');
    this.#badge.className = 'badge';
    this.#badge.part.add('badge');
    this.#badge.setAttribute('aria-hidden', 'true');
    this.#badge.hidden = true;
    this.#toggle.append(icon(doc, 'bell'), this.#badge);
    this.#pop = doc.createElement('div');
    this.#pop.className = 'pop';
    this.#pop.id = 'panel';
    this.#pop.part.add('panel');
    this.#pop.setAttribute('role', 'dialog');
    this.#pop.setAttribute('aria-labelledby', 'title');
    this.#pop.tabIndex = -1;
    const grip = doc.createElement('div');
    grip.className = 'grip';
    grip.setAttribute('aria-hidden', 'true');
    this.#head = doc.createElement('div');
    this.#head.className = 'head';
    // The list below the head: it scrolls on its own.
    this.#body = doc.createElement('div');
    this.#body.className = 'body';
    this.#pop.append(grip, this.#head, this.#body);
    this.#scrim = doc.createElement('div');
    this.#scrim.className = 'scrim';
    this.#scrim.setAttribute('aria-hidden', 'true');
    this.#popover = typeof this.#pop.showPopover === 'function';
    for (const layer of [this.#scrim, this.#pop]) {
      if (this.#popover) layer.popover = 'manual';
      else layer.hidden = true;
    }
    this.#live = doc.createElement('div');
    this.#live.className = 'sr';
    this.#live.setAttribute('role', 'status');
    this.#live.setAttribute('aria-live', 'polite');
    this.#root.append(this.#toggle, this.#scrim, this.#pop, this.#live);
    this.#shadow.append(this.#root);

    // The sheet: a tap on the scrim lets it glide down (the focus stays in the panel meanwhile), and it follows
    // the finger when dragged down, closing like Escape.
    this.#scrim.addEventListener('mousedown', (event) => event.preventDefault());
    this.#scrim.addEventListener('click', () => this.#glideOut());
    dragSheet(() =>
      this.#open && this.#sheet() ? { animations: this.#motion(), scrim: this.#scrim, close: this.#dismiss } : null,
    )(this.#pop);

    // A press on the button moves focus to it before its click: the click
    // closes the panel then, not the focus change (which would reopen it).
    // Only the primary button clicks; the press ends with its release.
    this.#toggle.addEventListener('pointerdown', (event) => (this.#pressing = event.button === 0));
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
      this.#toggle.addEventListener(type, () => (this.#pressing = false));
    this.#toggle.addEventListener('click', () => {
      this.#pressing = false;
      if (this.#open) this.close();
      else this.show();
    });
    this.#pop.addEventListener('keydown', (event) => this.#onKey(event));
    this.#pop.addEventListener('focusout', (event) => {
      const to = event.relatedTarget;
      if (!this.#open || !(to instanceof Node) || this.#pop.contains(to)) return;
      // Tab out of the panel, also back to the button, closes it.
      if (to === this.#toggle ? !this.#pressing : !this.contains(to)) this.close();
    });
  }

  /** Whether the panel is open. */
  get open(): boolean {
    return this.#open;
  }

  /** How many notifications are unread. */
  get unread(): number {
    return this.#unread;
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#applyTheme();
    this.#label();
    this.#unsubscribe = subscribe(this.#onCount);
    this.ownerDocument.addEventListener('visibilitychange', this.#onVisible);
    addEventListener('online', this.#onVisible);
    if (!this.#loadedAt) void this.refresh();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.ownerDocument.removeEventListener('visibilitychange', this.#onVisible);
    removeEventListener('online', this.#onVisible);
    this.close();
  }

  attributeChangedCallback() {
    this.#applyTheme();
    this.#label();
    if (this.#open) {
      this.#render('keep');
      this.#place();
    }
  }

  /** Fetches the newest notifications again (a call during a fetch fetches once more after it). */
  refresh(): Promise<void> {
    if (this.#loading) {
      this.#again = true;
      return this.#loading;
    }
    const answered = this.#answered;
    this.#loading = loadList().then((view) => {
      this.#loading = null;
      // The server confirmed a change meanwhile that this list may lack: fetch once more instead.
      if (view.kind === 'ready' && this.#view.kind === 'ready' && this.#answered !== answered) {
        this.#again = false;
        return this.refresh();
      }
      this.#loadedAt = Date.now();
      this.#stale = false;
      // A failed refresh keeps what is shown.
      if (view.kind !== 'failed' || this.#view.kind !== 'ready') this.#view = view;
      if (view.kind === 'ready') {
        this.#counted += 1;
        this.#lists += 1;
        this.#listCounted = this.#counted;
        this.#announce(view.items);
        this.#setUnread(view.unread);
      } else if (view.kind === 'signed-out') this.#setUnread(0);
      if (this.#open) {
        this.#render('keep');
        this.#place();
      }
      if (this.#again) {
        this.#again = false;
        return this.refresh();
      }
    });
    return this.#loading;
  }

  /** Closes the panel; focus stays where it is (Escape returns it to the button itself). */
  close() {
    if (!this.#open) return;
    this.#open = false;
    for (const layer of [this.#pop, this.#scrim]) {
      if (this.#popover) {
        if (layer.matches(':popover-open')) layer.hidePopover();
      } else layer.hidden = true;
    }
    this.#toggle.setAttribute('aria-expanded', 'false');
    this.#opener = null;
    removeEventListener('resize', this.#place);
    removeEventListener('scroll', this.#place, true);
    this.ownerDocument.removeEventListener('pointerdown', this.#onOutside, true);
    this.dispatchEvent(new Event('toggle'));
  }

  /**
   * Opens the panel and moves the focus into it (Settings › Notifications: "Open the bell"). With `opener`, Escape
   * returns the focus to it instead of to the bell's own button.
   */
  show(opener?: HTMLElement) {
    // Still gliding out, or closed another way while it did: back into place, and nothing closes it later.
    stopClosing(this.#pop);
    if (this.#open) {
      // Already open: the newest opener gets the focus back on Escape.
      if (opener) this.#opener = opener;
      this.#pop.focus();
      return;
    }
    this.#opener = opener ?? null;
    this.#open = true;
    this.#still();
    this.#render('none');
    // The scrim first: the panel lies above it.
    for (const layer of [this.#scrim, this.#pop]) {
      if (this.#popover) layer.showPopover();
      else layer.hidden = false;
    }
    this.#toggle.setAttribute('aria-expanded', 'true');
    this.#place();
    this.#body.scrollTop = 0;
    this.#pop.focus();
    addEventListener('resize', this.#place, { passive: true });
    addEventListener('scroll', this.#place, { passive: true, capture: true });
    this.ownerDocument.addEventListener('pointerdown', this.#onOutside, true);
    this.dispatchEvent(new Event('toggle'));
    if (this.#stale || Date.now() - this.#loadedAt > STALE_MS) void this.refresh();
  }

  readonly #onOutside = (event: Event) => {
    if (!event.composedPath().includes(this)) this.close();
  };

  /** Closes the panel like Escape: the focus back to what opened it, or to the button. */
  readonly #dismiss = () => {
    if (!this.#open) return;
    const opener = this.#opener;
    this.close();
    if (opener?.isConnected) opener.focus();
    else this.#toggle.focus();
  };

  /** Escape and the scrim: as a sheet it glides down first, without taking taps or keys meanwhile. */
  #glideOut() {
    closeSheet(this.#sheet() ? this.#pop : null, this.#scrim, this.#motion(), this.#dismiss);
  }

  /** The panel is the sheet at the bottom (narrower than 640 px). */
  #sheet(): boolean {
    return this.#pop.classList.contains('sheet');
  }

  /** Animations on: not reduced by the system, nor turned off by the page (`--dur: 0ms`, the hub's "Animations"). */
  #motion(): boolean {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return getComputedStyle(this).getPropertyValue('--dur').trim() !== '0ms';
  }

  /** Without animations nothing pops in or glides: the panel as it opens, the number as it appears. */
  #still() {
    this.#root.classList.toggle('still', !this.#motion());
  }

  readonly #onVisible = () => {
    if (this.ownerDocument.visibilityState === 'visible' && Date.now() - this.#loadedAt > STALE_MS) void this.refresh();
  };

  /** A new count from the stream: the list changed somewhere. */
  readonly #onCount = (unread: number) => {
    this.#counted += 1;
    const grew = unread > this.#unread;
    this.#setUnread(unread);
    this.#stale = true;
    // Open, or with something new to announce: fetch now.
    if (this.#open || grew) void this.refresh();
  };

  readonly #applyTheme = () => {
    const theme = this.getAttribute('theme');
    const dark = theme === 'dark' || (theme !== 'light' && !!this.#scheme?.matches);
    this.#root.classList.toggle('dark', dark);
  };

  #locale(): Locale {
    const tag = this.closest('[lang]')?.getAttribute('lang') || this.ownerDocument.defaultView?.navigator.language;
    return localeOf(tag);
  }

  #messages(): BellMessages {
    return BELL_MESSAGES[this.#locale()];
  }

  /** A count the server answered (a read or "all read"): the base later rollbacks keep. */
  #serverCount(unread: number) {
    this.#counted += 1;
    this.#setUnread(unread);
  }

  #setUnread(unread: number) {
    const changed = unread !== this.#unread;
    this.#unread = unread;
    if (this.#view.kind === 'ready') this.#view = { ...this.#view, unread };
    this.#label();
    if (changed) {
      if (this.#open) this.#renderHead();
      this.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { unread } }));
    }
  }

  #label() {
    const t = this.#messages();
    const text = this.#unread > 0 ? fill(t.toggleUnread, { count: this.#unread }) : t.toggle;
    this.#toggle.setAttribute('aria-label', text);
    this.#toggle.title = text;
    this.#badge.textContent = this.#unread > 99 ? '99+' : String(this.#unread);
    if (this.#badge.hidden && this.#unread > 0) this.#still();
    this.#badge.hidden = this.#unread === 0;
  }

  /** Announces notifications that arrived since the last fetch (not those of the first one). */
  #announce(items: BellItem[]) {
    const ids = new Set(items.map((n) => n.id));
    if (this.#known) {
      const fresh = items.filter((n) => !n.read && !this.#known?.has(n.id));
      const t = this.#messages();
      if (fresh.length === 1 && fresh[0]) this.#live.textContent = fill(t.announce, { title: fresh[0].title });
      else if (fresh.length > 1) this.#live.textContent = fill(t.announceMany, { count: fresh.length });
      for (const id of this.#known) ids.add(id);
    }
    this.#known = ids;
  }

  /** The panel's control with this `data-key`. */
  #byKey(key: string): HTMLElement | undefined {
    return [...this.#pop.querySelectorAll<HTMLElement>('[data-key]')].find((el) => el.dataset.key === key);
  }

  #openItems(): HTMLElement[] {
    return [...this.#pop.querySelectorAll<HTMLElement>('.open')];
  }

  #renderHead() {
    const pill = this.#pop.querySelector<HTMLElement>('.pill');
    const markAll = this.#pop.querySelector<HTMLButtonElement>('.mark-all');
    if (pill) {
      pill.textContent = fill(this.#messages().new, { count: this.#unread });
      pill.hidden = this.#unread === 0;
    }
    if (markAll) markAll.disabled = this.#unread === 0;
    for (const row of this.#pop.querySelectorAll<HTMLElement>('.row')) {
      if (this.#unread === 0) this.#markRow(row);
    }
  }

  /** Builds the panel; `keep` puts focus back on the same row if it is still there. */
  #render(focus: 'keep' | 'none') {
    const doc = this.ownerDocument;
    const t = this.#messages();
    const locale = this.#locale();
    const view = this.#view;
    const active = this.#shadow.activeElement;
    const activeKey = active instanceof HTMLElement ? active.dataset.key : undefined;
    // A focus from the keyboard comes back into view; otherwise the list stays where it was scrolled to.
    const preventScroll = !active?.matches(':focus-visible');
    this.#pop.lang = locale;
    this.#mode();

    const title = doc.createElement('h2');
    title.className = 'title';
    title.id = 'title';
    title.textContent = t.toggle;
    const pill = doc.createElement('span');
    pill.className = 'pill';
    pill.textContent = fill(t.new, { count: this.#unread });
    pill.hidden = this.#unread === 0;
    const acts = doc.createElement('span');
    acts.className = 'acts';
    if (view.kind === 'ready') {
      const markAll = doc.createElement('button');
      markAll.type = 'button';
      markAll.className = 'ib mark-all';
      markAll.dataset.key = 'mark-all';
      markAll.setAttribute('aria-label', t.markAll);
      markAll.title = t.markAll;
      markAll.disabled = this.#unread === 0;
      markAll.append(icon(doc, 'checks'));
      markAll.addEventListener('click', () => void this.#markAll());
      acts.append(markAll);
    }
    const settings = doc.createElement('a');
    settings.className = 'ib';
    settings.href = SETTINGS_PATH;
    settings.dataset.key = 'settings';
    settings.setAttribute('aria-label', t.settings);
    settings.title = t.settings;
    settings.append(icon(doc, 'settings'));
    acts.append(settings);
    this.#head.replaceChildren(title, pill, acts);
    const parts: Node[] = [];

    if (view.kind === 'ready' && view.items.length > 0) {
      const now = Date.now();
      const groups: [string, BellItem[]][] = [
        [t.today, view.items.filter((n) => isToday(n.createdAt, now))],
        [t.earlier, view.items.filter((n) => !isToday(n.createdAt, now))],
      ];
      groups.forEach(([label, items], g) => {
        if (items.length === 0) return;
        const heading = doc.createElement('h3');
        heading.className = 'label';
        heading.id = `group-${g}`;
        heading.textContent = label;
        const list = doc.createElement('ul');
        list.className = 'list';
        list.setAttribute('aria-labelledby', heading.id);
        for (const item of items) list.append(this.#row(item, now, t, locale));
        parts.push(heading, list);
      });
      if (view.more) {
        const more = doc.createElement('button');
        more.type = 'button';
        more.className = 'more';
        more.dataset.key = 'more';
        more.textContent = t.more;
        more.addEventListener('click', () => void this.#loadMore());
        parts.push(more);
      }
    } else {
      parts.push(this.#state(view, t));
    }
    this.#body.replaceChildren(...parts);

    if (focus === 'keep' && activeKey !== undefined) {
      (this.#byKey(activeKey) ?? this.#pop).focus({ preventScroll });
    }
  }

  #state(view: BellView, t: BellMessages): HTMLElement {
    const doc = this.ownerDocument;
    const box = doc.createElement('div');
    box.className = 'state';
    const text = (tag: 'p', className: string, content: string) => {
      const el = doc.createElement(tag);
      el.className = className;
      el.textContent = content;
      return el;
    };
    const art = (glyph: IconName) => {
      const el = doc.createElement('div');
      el.className = 'art';
      el.setAttribute('aria-hidden', 'true');
      el.append(icon(doc, glyph));
      return el;
    };
    if (view.kind === 'loading') {
      const status = text('p', 's-text', t.loading);
      status.setAttribute('role', 'status');
      box.append(status);
    } else if (view.kind === 'failed') {
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.className = 'btn';
      retry.dataset.key = 'retry';
      retry.append(icon(doc, 'retry'), doc.createTextNode(t.retry));
      retry.addEventListener('click', () => {
        this.#view = { kind: 'loading' };
        this.#render('none');
        void this.refresh().then(() => this.#pop.focus());
      });
      box.append(art('bellOff'), text('p', 's-title', t.failed), retry);
    } else if (view.kind === 'signed-out') {
      const here = doc.location;
      const signIn = doc.createElement('a');
      signIn.className = 'btn';
      signIn.dataset.key = 'sign-in';
      signIn.href = `/login?next=${encodeURIComponent(here.pathname + here.search + here.hash)}`;
      signIn.append(icon(doc, 'signIn'), doc.createTextNode(t.signIn));
      box.append(art('bell'), text('p', 's-title', t.signedOut), signIn);
    } else {
      box.append(art('bell'), text('p', 's-title', t.emptyTitle), text('p', 's-text', t.emptyText));
    }
    return box;
  }

  #row(item: BellItem, now: number, t: BellMessages, locale: Locale): HTMLLIElement {
    const doc = this.ownerDocument;
    const row = doc.createElement('li');
    row.className = item.read ? 'row' : 'row unread';
    row.dataset.id = item.id;

    const open = item.link ? doc.createElement('a') : doc.createElement('button');
    if (open instanceof HTMLAnchorElement && item.link) open.href = item.link;
    if (open instanceof HTMLButtonElement) open.type = 'button';
    open.className = 'open';
    open.dataset.key = `open:${item.id}`;
    open.addEventListener('click', () => this.#openItem(item, row));

    const tile = doc.createElement('span');
    tile.className = item.app ? 'tile' : `tile ${item.topic}`;
    tile.setAttribute('aria-hidden', 'true');
    if (item.app?.icon) {
      const img = doc.createElement('img');
      img.src = item.app.icon;
      img.alt = '';
      img.width = 26;
      img.height = 26;
      img.decoding = 'async';
      tile.append(img);
    } else {
      tile.append(icon(doc, TOPIC_ICONS.get(item.topic) ?? 'bell'));
    }
    if (!item.read) {
      const dot = doc.createElement('span');
      dot.className = 'dot';
      tile.append(dot);
    }

    const text = doc.createElement('span');
    text.className = 'text';
    const line = doc.createElement('span');
    line.className = 'line';
    const title = doc.createElement('span');
    title.className = 't';
    title.textContent = item.title;
    const time = doc.createElement('time');
    time.className = 'time';
    time.dateTime = new Date(item.createdAt).toISOString();
    time.textContent = when(item.createdAt, now, t, locale);
    time.title = new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(item.createdAt);
    line.append(title, time);
    text.append(line);
    if (item.body) {
      const body = doc.createElement('span');
      body.className = 'b';
      body.textContent = item.body;
      text.append(body);
    }
    const source = doc.createElement('span');
    source.className = 'src';
    source.textContent = item.app?.name ?? HUB_SOURCES.get(item.topic)?.(t).join(' · ') ?? '';
    if (source.textContent) text.append(source);
    if (!item.read) {
      const unread = doc.createElement('span');
      unread.className = 'sr state-unread';
      unread.textContent = `${t.unread}: `;
      text.prepend(unread);
    }
    open.append(tile, text);

    const remove = doc.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.dataset.key = `remove:${item.id}`;
    const label = `${t.remove}: ${item.title}`;
    remove.setAttribute('aria-label', label);
    remove.title = t.remove;
    remove.append(icon(doc, 'close'));
    remove.addEventListener('click', () => void this.#remove(item, row));
    row.append(open, remove);
    return row;
  }

  /** Shows the row as read. */
  #markRow(row: HTMLElement) {
    row.classList.remove('unread');
    row.querySelector('.dot')?.remove();
    row.querySelector('.state-unread')?.remove();
  }

  #openItem(item: BellItem, row: HTMLElement) {
    if (!item.read) {
      item.read = true;
      this.#markRow(row);
      this.#setUnread(Math.max(0, this.#unread - 1));
      const counted = this.#counted;
      const sent = ++this.#reads;
      // `keepalive`: the request outlives the navigation the link starts.
      // Failed: unread again, and the server's state. The count back as
      // well (a refresh that fails too keeps what is shown) – unless a
      // count from the server replaced the optimistic one meanwhile.
      const failed = () => {
        // A "Mark all as read" sent after it went through: read on the server anyway.
        if (item.read && this.#allReadUpTo < sent) {
          item.read = false;
          // At least the unread rows shown, whatever counts came meanwhile.
          const view = this.#view;
          const shown = view.kind === 'ready' ? view.items.filter((n) => !n.read).length : 1;
          const back = this.#counted === counted ? this.#unread + 1 : this.#unread;
          this.#setUnread(Math.max(back, shown));
          if (this.#open) this.#render('keep');
        }
        void this.refresh();
      };
      void request(READ_URL, { method: 'POST', body: JSON.stringify({ ids: [item.id] }), keepalive: true })
        .then(async (response) => {
          if (!response.ok) return failed();
          this.#answered += 1;
          const unread = ((await response.json()) as { unread?: unknown }).unread;
          if (typeof unread !== 'number') return;
          // A newer count came meanwhile: which is later is unknown, so the server's state decides.
          if (this.#counted === counted) this.#serverCount(unread);
          else void this.refresh();
        })
        .catch(failed);
    }
    if (!item.link) return;
    this.close();
  }

  async #markAll() {
    const view = this.#view;
    if (view.kind !== 'ready') return;
    const flipped = view.items.filter((n) => !n.read);
    for (const item of flipped) item.read = true;
    // The button is disabled now: keep focus in the panel.
    const hadFocus = this.#shadow.activeElement?.classList.contains('mark-all');
    const before = this.#unread;
    this.#setUnread(0);
    this.#renderHead();
    if (hadFocus) this.#pop.focus();
    const sent = ++this.#reads;
    // What it covers: the rows shown and those whose removal is under way (one that fails comes back).
    const covered = new Set([...view.items.map((n) => n.id), ...this.#removing.keys()]);
    const [counted, lists] = [this.#counted, this.#lists];
    // Failed: unread again what it marked, as long as no list from the server replaced it and no later
    // "Mark all as read" went through; then the server's state.
    const failed = () => {
      if (this.#lists === lists && this.#allReadUpTo < sent) {
        for (const item of flipped) item.read = false;
        const now = this.#view;
        const ids = new Set(now.kind === 'ready' ? now.items.map((n) => n.id) : []);
        const shown = now.kind === 'ready' ? now.items.filter((n) => !n.read).length : 0;
        // Rows removed meanwhile no longer count (one whose removal fails counts again as it comes back).
        const gone = flipped.filter((n) => !ids.has(n.id)).length;
        this.#setUnread(this.#counted === counted ? Math.max(before - gone, shown) : Math.max(this.#unread, shown));
        if (this.#open) this.#render('keep');
      }
      void this.refresh();
    };
    try {
      const response = await request(READ_URL, { method: 'POST', body: JSON.stringify({ all: true }) });
      const unread = response.ok ? ((await response.json()) as { unread?: unknown }).unread : null;
      if (typeof unread !== 'number') return failed();
      this.#answered += 1;
      this.#allReadUpTo = Math.max(this.#allReadUpTo, sent);
      // A newer count came meanwhile: which is later is unknown, so the server's state decides.
      if (this.#counted === counted) this.#serverCount(unread);
      else void this.refresh();
      // Read again what a read that failed meanwhile showed as unread; newer ones stay as they are.
      const now = this.#view;
      const stale = now.kind === 'ready' ? now.items.filter((n) => !n.read && covered.has(n.id)) : [];
      for (const item of stale) item.read = true;
      if (stale.length > 0 && this.#open) this.#render('keep');
    } catch {
      failed();
    }
  }

  async #remove(item: BellItem, row: HTMLElement) {
    const view = this.#view;
    if (view.kind !== 'ready') return;
    // Focus moves to the next row (else the previous one, else the panel): the row goes at once.
    const rows = this.#openItems();
    const at = rows.findIndex((open) => row.contains(open));
    const next = rows[at + 1] ?? rows[at - 1];
    const hadFocus = row.contains(this.#shadow.activeElement);
    const index = view.items.indexOf(item);
    const items = view.items.filter((n) => n.id !== item.id);
    this.#view = { ...view, items };
    if (!item.read) this.#setUnread(Math.max(0, this.#unread - 1));
    const key = next?.dataset.key;
    this.#render('none');
    if (hadFocus) {
      ((key && this.#byKey(key)) || this.#pop).focus();
    }
    const [lists, reads, counted] = [this.#lists, this.#reads, this.#counted];
    this.#removing.set(item.id, item);
    // Failed: back in its place (and in the count, unless a count from the server came meanwhile, which may
    // hold it already), as long as no list from the server replaced the one shown – read if a "Mark all as
    // read" sent after it went through; then the server's state.
    const failed = () => {
      const now = this.#view;
      if (this.#lists === lists && now.kind === 'ready' && !now.items.some((n) => n.id === item.id)) {
        if (this.#allReadUpTo > reads) item.read = true;
        const restored = [...now.items];
        restored.splice(Math.min(index, restored.length), 0, item);
        this.#view = { ...now, items: restored };
        if (!item.read) {
          const shown = restored.filter((n) => !n.read).length;
          this.#setUnread(this.#counted === counted ? this.#unread + 1 : Math.max(this.#unread, shown));
        }
        if (this.#open) this.#render('keep');
      }
      void this.refresh();
    };
    try {
      const response = await request(`${LIST_URL}/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      this.#removing.delete(item.id);
      if (!response.ok && response.status !== 404) return failed();
      this.#answered += 1;
      // A list from the server shown meanwhile may hold it again (fetched before the removal): out again.
      const now = this.#view;
      const back = this.#lists !== lists && now.kind === 'ready' ? now.items.find((n) => n.id === item.id) : undefined;
      if (now.kind === 'ready' && back) {
        this.#view = { ...now, items: now.items.filter((n) => n !== back) };
        if (this.#open) this.#render('keep');
      }
      // The count: without a count from the server since, the optimistic one holds; with only that
      // list's, which held it, it goes out of that. Any other may or may not hold the removal (a list
      // without it may just end before it): the server's state decides, and if that fetch fails, the
      // next opening asks again.
      if ((back ? back.read : item.read) || this.#counted === counted) return;
      if (back && this.#counted === this.#listCounted) {
        this.#setUnread(Math.max(0, this.#unread - 1));
        return;
      }
      const shown = this.#lists;
      void this.refresh().then(() => {
        if (this.#lists === shown) this.#stale = true;
      });
    } catch {
      this.#removing.delete(item.id);
      failed();
    }
  }

  async #loadMore() {
    const view = this.#view;
    if (view.kind !== 'ready') return;
    const last = view.items.at(-1);
    const answered = this.#answered;
    const page = await loadList(last?.id);
    // A refresh in between replaced the list: this page no longer follows
    // it (the next "Show older" asks from the new end). A change the server
    // confirmed meanwhile may be missing from it: "Show older" asks again.
    if (
      page.kind !== 'ready' ||
      this.#view.kind !== 'ready' ||
      this.#view.items.at(-1)?.id !== last?.id ||
      this.#answered !== answered
    ) {
      return;
    }
    const known = new Set(this.#view.items.map((n) => n.id));
    const first = page.items.find((n) => !known.has(n.id));
    this.#view = {
      ...this.#view,
      items: [...this.#view.items, ...page.items.filter((n) => !known.has(n.id))],
      more: page.more,
    };
    this.#render('none');
    ((first && this.#byKey(`open:${first.id}`)) || this.#pop).focus();
  }

  #onKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.#glideOut();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = this.#openItems();
    if (items.length === 0) return;
    const active = this.#shadow.activeElement;
    const index = items.findIndex((item) => item === active || item.parentElement?.contains(active));
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next =
      index < 0 ? (step === 1 ? items[0] : items.at(-1)) : items[(index + step + items.length) % items.length];
    event.preventDefault();
    next?.focus();
  }

  #isSheet(): boolean {
    const view = this.ownerDocument.defaultView;
    const width = this.ownerDocument.documentElement.clientWidth || view?.innerWidth || 0;
    return width > 0 && width < SHEET_BELOW;
  }

  /** Panel or sheet by the window's width; the scrim shows only under the sheet. Returns whether it is the sheet. */
  #mode(): boolean {
    const sheet = this.#isSheet();
    this.#pop.classList.toggle('sheet', sheet);
    this.#scrim.classList.toggle('sheet', sheet);
    return sheet;
  }

  /** Places the panel at the button (below it, or above when there is more room), or as a sheet. */
  readonly #place = () => {
    if (!this.#open) return;
    const view = this.ownerDocument.defaultView;
    if (!view) return;
    const style = this.#pop.style;
    const sheet = this.#mode();
    if (sheet) {
      for (const name of ['left', 'top', 'bottom', 'max-height', 'transform-origin']) style.removeProperty(name);
      return;
    }
    const button = this.#toggle.getBoundingClientRect();
    const width = this.#pop.offsetWidth;
    const viewWidth = this.ownerDocument.documentElement.clientWidth || view.innerWidth;
    const viewHeight = view.innerHeight;
    const start = this.getAttribute('align') === 'start';
    const wanted = start ? button.left - OVER : button.right + OVER - width;
    const left = Math.max(EDGE, Math.min(wanted, viewWidth - width - EDGE));
    const below = viewHeight - button.bottom - GAP - EDGE;
    const above = button.top - GAP - EDGE;
    // The height the panel would take: the window may have shortened its list already.
    const height = this.#pop.offsetHeight - this.#body.offsetHeight + Math.min(this.#body.scrollHeight, LIST_MAX);
    const up = height > below && above > below;
    style.setProperty('left', `${Math.round(left)}px`);
    style.setProperty('max-height', `${Math.max(0, Math.floor(up ? above : below))}px`);
    if (up) {
      style.setProperty('top', 'auto');
      style.setProperty('bottom', `${Math.round(viewHeight - button.top + GAP)}px`);
    } else {
      style.setProperty('top', `${Math.round(button.bottom + GAP)}px`);
      style.setProperty('bottom', 'auto');
    }
    style.setProperty('transform-origin', `${up ? 'bottom' : 'top'} ${start ? 'left' : 'right'}`);
  };
}

if (!customElements.get(TAG)) customElements.define(TAG, RoedyNotificationBell);

declare global {
  interface HTMLElementTagNameMap {
    [TAG]: RoedyNotificationBell;
  }
}
