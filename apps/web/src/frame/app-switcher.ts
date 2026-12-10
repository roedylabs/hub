/**
 * The app switcher of the hub's frame (`frame.ts`, served as
 * `GET /api/v1/frame.js`; docs/app-contract.md › App switcher). Its texts
 * are the `switcher_*` keys of `messages/{en,de}.json`.
 *
 * ```html
 * <script type="module" src="/api/v1/frame.js"></script>
 * <roedy-app-switcher></roedy-app-switcher>
 * ```
 *
 * A button with a menu that is the same in every Roedy app and in the hub's
 * header (decided on 2026-12-09: Account and Administration are entries of
 * the hub, as Mail, Calendar and Contacts are entries of the webmail): first
 * the hub's entries – Roedy Hub (the hub's icon and name, to its home page),
 * Account (the user's picture or initials, round as the avatar, to its
 * address `hub.account`) and, for administrators, Administration (the shield) –, a line,
 * then the apps the signed-in user can open (`GET /api/v1/apps`), of an app
 * with entries its entries in its place. The entry that is open is marked.
 * The hub's links, its name and the user come from `GET /api/v1/session`.
 * Plain DOM in a shadow root without dependencies, with a constructed style
 * sheet and no inline script or style, so that it works under an app's
 * strict CSP (`script-src 'self'`, no `style-src` needed). Only same-origin
 * requests.
 *
 * Menu button pattern (WAI-ARIA APG): the button opens the menu with Enter,
 * Space or the arrow keys and focuses its first (↑: last) item; in the menu
 * the arrow keys move (↑/↓ by row, ←/→ one item), Home/End go to the ends,
 * a letter to the next item starting with it, Escape closes it and returns
 * focus to the button, Tab or a click outside closes it.
 *
 * Attributes: `current` (slug of the current app, default: first segment of
 * the path; of an app with entries the entry whose address is the longest
 * start of the page's path is marked, else its first; a hub's entry is
 * marked by the path alone), `theme` (`light`, `dark`; default: the system's), `lang`
 * (default: the closest `lang` in the page, then the browser's language),
 * `align` (`end` (default) or `start`: which edge of the button the menu
 * lines up with). Property `open`, methods `close()` and `refresh()`, event
 * `toggle` (does not bubble) when the menu opens or closes.
 */
import { PALETTE, type PaletteName } from '@roedy/tokens';
import { initialsOf } from '#lib/initials.ts';
import { icon, type IconName } from './icons.ts';
import { MESSAGES, localeOf, type Locale, type Messages } from './messages.ts';
import { CSS } from './styles.ts';

export const TAG = 'roedy-app-switcher';
export const APPS_URL = '/api/v1/apps';
export const SESSION_URL = '/api/v1/session';
/** The hub's icon, drawn from its branding with round corners: Roedy Hub's tile. */
export const HUB_ICON_URL = '/branding/app-icon-192.png';
/** Data older than this is fetched again when the menu opens. */
export const STALE_MS = 30_000;
/** Distance of the menu from the button and from the edge of the window, in px. */
const GAP = 10;
const EDGE = 12;

/** An app of `GET /api/v1/apps` (contract § 6). */
export interface HubApp {
  slug: string;
  name: string;
  description: string;
  url: string;
  icon: string;
  status: string;
  /** What the menu shows in the app's place, never empty: its entries, or one made of the app itself (`id` `null`). */
  entries: HubEntry[];
}

/** An entry of an app (`entries` of `GET /api/v1/apps`). */
export interface HubEntry {
  /** `null`: the app itself. */
  id: string | null;
  name: string;
  description: string;
  url: string;
  icon: string;
}

/** The hub's links of `GET /api/v1/session` (`hub`). */
export interface HubLinks {
  home: string;
  account: string;
  admin: string | null;
}

export const DEFAULT_LINKS: HubLinks = { home: '/', account: '/settings', admin: null };

/** Who is signed in, for Account's tile (`user` of `GET /api/v1/session`). */
export interface HubUser {
  /** The name's initials, shown without a picture. */
  initials: string;
  /** The picture's address on this origin; `null` without one. */
  photo: string | null;
  /** The avatar's colour, a name of the palette; `null`: the accent. */
  color: PaletteName | null;
}

/** What the menu takes from `GET /api/v1/session`: the hub's links and name, and who is signed in. */
export interface HubSession {
  links: HubLinks;
  /** The hub's name, on Roedy Hub's tile; `null` when unknown. */
  name: string | null;
  user: HubUser | null;
}

/** The hub's entries, in the menu's order. */
export type HubEntryKey = 'home' | 'account' | 'admin';

export type View =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'signed-out' }
  | { kind: 'ready'; apps: HubApp[]; hub: HubSession };

/**
 * A path on this origin, else `null`: one leading `/`, no `\` and no control
 * characters – the URL parser drops tabs and line breaks, so `/\n/host`
 * would become `//host`, another origin.
 */
function localPath(value: unknown): string | null {
  return typeof value === 'string' &&
    /^\/(?![/\\])/.test(value) &&
    !value.includes('\\') &&
    // eslint-disable-next-line no-control-regex -- control characters are what it looks for
    !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}

/** Name, description, address and icon of an app or an entry; `null` without the needed fields. */
function parseShown(item: Record<string, unknown> | null): Omit<HubEntry, 'id'> | null {
  const url = localPath(item?.url);
  const iconUrl = localPath(item?.icon);
  if (typeof item?.name !== 'string' || !url || !iconUrl) return null;
  return {
    name: item.name,
    description: typeof item.description === 'string' ? item.description : '',
    url,
    icon: iconUrl,
  };
}

/**
 * The apps of a `GET /api/v1/apps` body; apps and entries without the needed fields are left out, and an app
 * without (valid) entries is shown as itself.
 */
export function parseApps(body: unknown): HubApp[] | null {
  const list = (body as { apps?: unknown } | null)?.apps;
  if (!Array.isArray(list)) return null;
  return list.flatMap((item: Record<string, unknown> | null) => {
    const shown = parseShown(item);
    if (typeof item?.slug !== 'string' || !shown) return [];
    const raw: unknown[] = Array.isArray(item.entries) ? item.entries : [];
    const entries = raw.flatMap((e) => {
      const entry = e as Record<string, unknown> | null;
      const parsed = parseShown(entry);
      return parsed ? [{ id: typeof entry?.id === 'string' ? entry.id : null, ...parsed }] : [];
    });
    return [
      {
        slug: item.slug,
        ...shown,
        status: typeof item.status === 'string' ? item.status : 'online',
        entries: entries.length ? entries : [{ id: null, ...shown }],
      },
    ];
  });
}

/**
 * The path of `url` as the browser serializes it (`location.pathname`: percent-encoded, without query or fragment),
 * so that an entry at `/work/café/` matches the page `/work/caf%C3%A9/`.
 */
function pathOf(url: string): string {
  try {
    return new URL(url, 'http://hub.invalid').pathname;
  } catch {
    return url;
  }
}

/**
 * The entry marked as current of the current app (contract § 5.5): the one whose address is the longest start of
 * `path` (the address without its final `/` counts too), else the first. Both are compared as serialized paths.
 */
export function currentEntry(entries: readonly HubEntry[], path: string): HubEntry | undefined {
  const page = pathOf(path);
  let best: { entry: HubEntry; length: number } | undefined;
  for (const entry of entries) {
    const start = pathOf(entry.url);
    const covers = page.startsWith(start) || `${page}/` === start;
    if (covers && (!best || start.length > best.length)) best = { entry, length: start.length };
  }
  return best?.entry ?? entries[0];
}

/** The hub's links of a `GET /api/v1/session` body, with the defaults for what is missing. */
export function parseLinks(body: unknown): HubLinks {
  const hub = (body as { hub?: Record<string, unknown> } | null)?.hub;
  return {
    home: localPath(hub?.home) ?? DEFAULT_LINKS.home,
    account: localPath(hub?.account) ?? DEFAULT_LINKS.account,
    admin: localPath(hub?.admin),
  };
}

/** The hub's links, its name and the user of a `GET /api/v1/session` body; what is missing is left out. */
export function parseSession(body: unknown): HubSession {
  const data = body as { hub?: Record<string, unknown> | null; user?: Record<string, unknown> | null } | null;
  const name = data?.hub?.name;
  const user = data?.user;
  let parsed: HubUser | null = null;
  if (user && typeof user === 'object') {
    const avatar = user.avatar && typeof user.avatar === 'object' ? (user.avatar as Record<string, unknown>) : null;
    const color = avatar?.color;
    parsed = {
      initials: typeof user.name === 'string' && user.name.trim() ? initialsOf(user.name) : '',
      photo: localPath(avatar?.photo),
      color: typeof color === 'string' && Object.hasOwn(PALETTE, color) ? (color as PaletteName) : null,
    };
  }
  return {
    links: parseLinks(body),
    name: typeof name === 'string' && name.trim() ? name : null,
    user: parsed,
  };
}

/**
 * The hub's entry the page at `path` belongs to: the home page itself, or a page of Account or of Administration
 * (its address or one below it); else `null`. Compared as serialized paths.
 */
export function currentHubEntry(links: HubLinks, path: string): HubEntryKey | null {
  const page = pathOf(path);
  const within = (address: string | null) => {
    const start = address === null ? '' : pathOf(address).replace(/\/+$/, '');
    return start !== '' && (page === start || page.startsWith(`${start}/`));
  };
  const home = pathOf(links.home);
  if (page === home || `${page}/` === home) return 'home';
  if (within(links.account)) return 'account';
  if (within(links.admin)) return 'admin';
  return null;
}

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  const body: unknown = response.ok ? await response.json() : null;
  return { status: response.status, body };
}

/** Loads what the menu shows; on a network or server error `failed`. */
export async function loadView(): Promise<View> {
  try {
    const [apps, session] = await Promise.all([getJson(APPS_URL), getJson(SESSION_URL).catch(() => null)]);
    if (apps.status === 401) return { kind: 'signed-out' };
    const parsed = parseApps(apps.body);
    if (!parsed) return { kind: 'failed' };
    return { kind: 'ready', apps: parsed, hub: parseSession(session?.body) };
  } catch {
    return { kind: 'failed' };
  }
}

let sharedSheet: CSSStyleSheet | undefined;

/** The style sheet: constructed and shared by all switchers, `<style>` only where the browser cannot adopt one. */
function adoptStyles(root: ShadowRoot) {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
    if (!sharedSheet) {
      sharedSheet = new CSSStyleSheet();
      sharedSheet.replaceSync(CSS);
    }
    root.adoptedStyleSheets = [sharedSheet];
  } else {
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style);
  }
}

type Focus = 'first' | 'last' | 'keep';

export class RoedyAppSwitcher extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'current', 'align'];

  readonly #shadow: ShadowRoot;
  readonly #root: HTMLDivElement;
  readonly #toggle: HTMLButtonElement;
  readonly #pop: HTMLDivElement;
  readonly #popover: boolean;
  #view: View = { kind: 'loading' };
  #loadedAt = 0;
  #loading: Promise<void> | null = null;
  #open = false;
  /** After "Try again": focus on the first item once the result is there. */
  #retried = false;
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
    this.#toggle.setAttribute('aria-haspopup', 'menu');
    this.#toggle.setAttribute('aria-expanded', 'false');
    this.#toggle.setAttribute('aria-controls', 'menu');
    this.#toggle.append(icon(doc, 'grid'));
    this.#pop = doc.createElement('div');
    this.#pop.className = 'pop';
    this.#pop.part.add('menu');
    // Top layer where the browser has it: never cut off by the app's header.
    this.#popover = typeof this.#pop.showPopover === 'function';
    if (this.#popover) this.#pop.popover = 'manual';
    else this.#pop.hidden = true;
    this.#root.append(this.#toggle, this.#pop);
    this.#shadow.append(this.#root);

    this.#toggle.addEventListener('click', () => {
      if (this.#open) this.close();
      else this.#show('first');
    });
    this.#toggle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      this.#show(event.key === 'ArrowDown' ? 'first' : 'last');
    });
    this.#pop.addEventListener('keydown', (event) => this.#onMenuKey(event));
    this.#pop.addEventListener('focusout', (event) => {
      // Only when focus moves to something outside (Tab); a click on the menu's background moves it nowhere.
      const to = event.relatedTarget;
      if (this.#open && to instanceof Node && !this.#shadow.contains(to) && !this.contains(to)) this.close();
    });
  }

  /** Whether the menu is open. */
  get open(): boolean {
    return this.#open;
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#applyTheme();
    this.#label();
    if (!this.#loadedAt) void this.refresh();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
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

  /** Fetches the apps and the hub's links again. */
  refresh(): Promise<void> {
    this.#loading ??= loadView().then((view) => {
      // A failed refresh keeps the apps already shown.
      if (view.kind !== 'failed' || this.#view.kind !== 'ready') this.#view = view;
      this.#loadedAt = Date.now();
      this.#loading = null;
      if (this.#open) {
        this.#render(this.#retried ? 'first' : 'keep');
        this.#place();
      }
      this.#retried = false;
    });
    return this.#loading;
  }

  /** Closes the menu; focus stays where it is (Escape returns it to the button itself). */
  close() {
    if (!this.#open) return;
    this.#open = false;
    // Removed from the page, the browser has already hidden it.
    if (this.#popover) {
      if (this.#pop.matches(':popover-open')) this.#pop.hidePopover();
    } else this.#pop.hidden = true;
    this.#toggle.setAttribute('aria-expanded', 'false');
    removeEventListener('resize', this.#place);
    removeEventListener('scroll', this.#place, true);
    this.ownerDocument.removeEventListener('pointerdown', this.#onOutside, true);
    this.dispatchEvent(new Event('toggle'));
  }

  #show(focus: Focus) {
    if (this.#open) return;
    this.#open = true;
    this.#render('none');
    if (this.#popover) this.#pop.showPopover();
    else this.#pop.hidden = false;
    this.#toggle.setAttribute('aria-expanded', 'true');
    this.#place();
    this.#focus(focus);
    addEventListener('resize', this.#place, { passive: true });
    addEventListener('scroll', this.#place, { passive: true, capture: true });
    this.ownerDocument.addEventListener('pointerdown', this.#onOutside, true);
    this.dispatchEvent(new Event('toggle'));
    if (!this.#loading && Date.now() - this.#loadedAt > STALE_MS) void this.refresh();
  }

  readonly #onOutside = (event: Event) => {
    if (!event.composedPath().includes(this)) this.close();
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

  #messages(): Messages {
    return MESSAGES[this.#locale()];
  }

  #label() {
    const text = this.#messages().toggle;
    this.#toggle.setAttribute('aria-label', text);
    this.#toggle.title = text;
  }

  #current(): string {
    return this.getAttribute('current') ?? this.ownerDocument.location.pathname.split('/')[1] ?? '';
  }

  #items(): HTMLElement[] {
    return [...this.#pop.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  }

  /** Builds the menu for the current view; `keep` puts focus back on the same item if it is still there. */
  #render(focus: Focus | 'none') {
    const doc = this.ownerDocument;
    const t = this.#messages();
    const view = this.#view;
    const active = this.#shadow.activeElement;
    const activeKey = active instanceof HTMLElement && this.#pop.contains(active) ? active.dataset.key : undefined;

    this.#pop.lang = this.#locale();
    const title = doc.createElement('div');
    title.className = 'title';
    title.id = 'title';
    title.textContent = t.toggle;
    const menu = doc.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.id = 'menu';
    menu.setAttribute('aria-labelledby', 'title');
    const parts: Node[] = [title];

    if (view.kind === 'ready') {
      menu.append(this.#hubEntries(view.hub, t));
      if (view.apps.length > 0) {
        const apps = doc.createElement('div');
        apps.className = 'grid';
        apps.setAttribute('role', 'none');
        const current = this.#current();
        const path = doc.location.pathname;
        let index = 0;
        for (const app of view.apps) {
          const marked = app.slug === current ? currentEntry(app.entries, path) : undefined;
          for (const entry of app.entries) {
            apps.append(this.#appItem(app, entry, index++, entry === marked, t));
          }
        }
        menu.append(this.#line(true), apps);
        parts.push(menu);
      } else {
        // No apps: below the hub's entries the line and the message.
        menu.setAttribute('aria-describedby', 'msg');
        parts.push(menu, this.#line(false), this.#message(t.empty, false));
      }
    } else {
      const message = view.kind === 'loading' ? t.loading : view.kind === 'failed' ? t.failed : t.signedOut;
      parts.push(this.#message(message, view.kind === 'loading'));
      menu.setAttribute('aria-describedby', 'msg');
      if (view.kind === 'failed') menu.append(this.#row('retry', t.retry, 'retry', null));
      if (view.kind === 'signed-out') {
        const here = doc.location;
        const next = encodeURIComponent(here.pathname + here.search + here.hash);
        menu.append(this.#row('sign-in', t.signIn, 'signIn', `/login?next=${next}`));
      }
      menu.append(this.#row('home', t.home, 'home', DEFAULT_LINKS.home));
      parts.push(menu);
    }
    this.#pop.replaceChildren(...parts);

    if (focus === 'keep' && activeKey !== undefined) {
      const same = this.#items().find((item) => item.dataset.key === activeKey);
      if (same) same.focus();
      else this.#focus('first');
    } else if (focus === 'first' || focus === 'last') {
      this.#focus(focus);
    }
  }

  /** The message above the menu (or below the hub's entries), which describes it. */
  #message(text: string, live: boolean): HTMLElement {
    const message = this.ownerDocument.createElement('p');
    message.className = 'msg';
    message.id = 'msg';
    message.textContent = text;
    if (live) message.setAttribute('role', 'status');
    return message;
  }

  /** The line between the hub's entries and the apps; a separator inside the menu. */
  #line(inMenu: boolean): HTMLElement {
    const line = this.ownerDocument.createElement('div');
    line.className = 'sep';
    if (inMenu) line.setAttribute('role', 'separator');
    return line;
  }

  /** The hub's entries: Roedy Hub, Account and, for administrators, Administration; the open one marked. */
  #hubEntries(hub: HubSession, t: Messages): HTMLElement {
    const doc = this.ownerDocument;
    const grid = doc.createElement('div');
    grid.className = 'grid';
    grid.setAttribute('role', 'none');
    const open = currentHubEntry(hub.links, doc.location.pathname);
    grid.append(
      this.#item('home', hub.name ?? t.home, hub.links.home, open === 'home', this.#hubTile()).item,
      this.#item('account', t.account, hub.links.account, open === 'account', this.#accountTile(hub.user)).item,
    );
    if (hub.links.admin) {
      const admin = this.#item('admin', t.admin, hub.links.admin, open === 'admin', this.#glyphTile('admin'));
      grid.append(admin.item);
    }
    return grid;
  }

  /**
   * An item of the menu's grids: its tile and its name. Named by its content, as the header's avatar: the tile is
   * decoration hidden from screen readers – Account's initials too. A name by `aria-labelledby` would leave visible text
   * out of it, which axe in Chromium reports (WCAG 2.5.3).
   */
  #item(key: string, label: string, href: string, current: boolean, tile: HTMLElement) {
    const doc = this.ownerDocument;
    const item = doc.createElement('a');
    item.className = 'app';
    item.href = href;
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    item.dataset.key = key;
    item.dataset.label = label;
    if (current) item.setAttribute('aria-current', 'page');
    tile.setAttribute('aria-hidden', 'true');
    const text = doc.createElement('span');
    text.className = 'text';
    const name = doc.createElement('span');
    name.className = 'name';
    name.textContent = label;
    text.append(name);
    item.append(tile, text);
    return { item, text };
  }

  /** An item of the apps: an app shown as itself, or one of its entries; the status is the app's. */
  #appItem(app: HubApp, entry: HubEntry, index: number, current: boolean, t: Messages): HTMLAnchorElement {
    const doc = this.ownerDocument;
    const key = entry.id === null ? `app:${app.slug}` : `app:${app.slug}/${entry.id}`;
    const { item, text } = this.#item(key, entry.name, entry.url, current, this.#imageTile(entry.icon));
    // The grid has no room for the description: a tooltip, and the item's description for screen readers.
    if (entry.description) item.title = entry.description;
    if (app.status === 'offline') {
      item.classList.add('offline');
      const badge = doc.createElement('span');
      badge.className = 'badge';
      badge.id = `off-${index}`;
      // It describes the item rather than naming it: hidden from the name, read as the description.
      badge.setAttribute('aria-hidden', 'true');
      badge.append(icon(doc, 'offline'), doc.createTextNode(t.offline));
      text.append(badge);
      item.setAttribute('aria-describedby', badge.id);
    }
    return item;
  }

  /** A tile with an image: an app's icon. */
  #imageTile(src: string): HTMLElement {
    const doc = this.ownerDocument;
    const tile = doc.createElement('span');
    tile.className = 'tile';
    const img = doc.createElement('img');
    img.src = src;
    img.alt = '';
    img.width = 40;
    img.height = 40;
    img.decoding = 'async';
    tile.append(img);
    return tile;
  }

  /** A tile with a glyph: Administration's shield, or the house where the hub's icon cannot be loaded. */
  #glyphTile(glyph: IconName): HTMLElement {
    const tile = this.ownerDocument.createElement('span');
    tile.className = 'tile glyph';
    tile.append(icon(this.ownerDocument, glyph));
    return tile;
  }

  /** Roedy Hub's tile: the hub's icon, tilted as its logo (`--logo-tilt`); the house without it. */
  #hubTile(): HTMLElement {
    const tile = this.#imageTile(HUB_ICON_URL);
    tile.classList.add('hub');
    tile.querySelector('img')?.addEventListener(
      'error',
      () => {
        tile.className = 'tile glyph';
        tile.replaceChildren(icon(this.ownerDocument, 'home'));
      },
      { once: true },
    );
    return tile;
  }

  /**
   * Account's tile, round as the avatar: the user's picture, else the initials on the avatar's soft colour (the
   * accent's without one); the person without a user.
   */
  #accountTile(user: HubUser | null): HTMLElement {
    const doc = this.ownerDocument;
    const tile = doc.createElement('span');
    tile.className = 'tile me';
    if (user?.color) tile.classList.add(`c-${user.color}`);
    const initials = () => (user?.initials ? doc.createTextNode(user.initials) : icon(doc, 'account'));
    if (user?.photo) {
      const img = doc.createElement('img');
      img.src = user.photo;
      img.alt = '';
      img.decoding = 'async';
      img.addEventListener('error', () => tile.replaceChildren(initials()), { once: true });
      tile.append(img);
    } else tile.append(initials());
    return tile;
  }

  #row(key: string, label: string, glyph: IconName, href: string | null): HTMLElement {
    const doc = this.ownerDocument;
    const row = href === null ? doc.createElement('button') : doc.createElement('a');
    if (row instanceof HTMLAnchorElement && href !== null) row.href = href;
    if (row instanceof HTMLButtonElement) {
      row.type = 'button';
      row.addEventListener('click', () => {
        this.#view = { kind: 'loading' };
        this.#retried = true;
        this.#render('first');
        void this.refresh();
      });
    }
    row.className = 'row';
    row.setAttribute('role', 'menuitem');
    row.tabIndex = -1;
    row.dataset.key = key;
    row.dataset.label = label;
    row.append(icon(doc, glyph), doc.createTextNode(label));
    return row;
  }

  #focus(which: Focus) {
    const items = this.#items();
    const target = which === 'last' ? items.at(-1) : items[0];
    target?.focus();
  }

  #onMenuKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const items = this.#items();
    const active = this.#shadow.activeElement;
    const index = items.findIndex((item) => item === active);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.close();
        this.#toggle.focus();
        return;
      case 'Tab':
        this.close();
        return;
      case 'ArrowRight':
        next = items[(index + 1) % items.length];
        break;
      case 'ArrowLeft':
        next = items[(index - 1 + items.length) % items.length];
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        next = vertical(items, index, event.key === 'ArrowDown' ? 1 : -1);
        break;
      case 'Home':
        next = items[0];
        break;
      case 'End':
        next = items.at(-1);
        break;
      case ' ':
        // Space activates an item like Enter (APG), links included.
        if (index >= 0) {
          event.preventDefault();
          items[index]?.click();
        }
        return;
      default:
        if (event.key.length === 1 && event.key.trim()) next = typeahead(items, index, event.key);
        if (!next) return;
    }
    event.preventDefault();
    next?.focus();
  }

  /** Places the menu at the button: below it, or above when there is more room there. */
  readonly #place = () => {
    if (!this.#open) return;
    const view = this.ownerDocument.defaultView;
    if (!view) return;
    const button = this.#toggle.getBoundingClientRect();
    const width = this.#pop.offsetWidth;
    const viewWidth = this.ownerDocument.documentElement.clientWidth || view.innerWidth;
    const viewHeight = view.innerHeight;
    const start = this.getAttribute('align') === 'start';
    const left = Math.max(EDGE, Math.min(start ? button.left : button.right - width, viewWidth - width - EDGE));
    const below = viewHeight - button.bottom - GAP - EDGE;
    const above = button.top - GAP - EDGE;
    const up = this.#pop.scrollHeight > below && above > below;
    const style = this.#pop.style;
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

/**
 * The item in the next row up or down (by position on screen) closest to the
 * current one horizontally, wrapping around at the ends; in one column (or
 * without layout, as in tests) simply the next or previous item.
 */
export function vertical(items: HTMLElement[], index: number, step: 1 | -1): HTMLElement | undefined {
  const linear = () => items[(index + step + items.length) % items.length];
  const from = items[index];
  if (!from) return step === 1 ? items[0] : items.at(-1);
  const rect = from.getBoundingClientRect();
  if (rect.height === 0) return linear();
  const center = rect.left + rect.width / 2;
  const rows = items.map((item) => item.getBoundingClientRect());
  const candidates = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => (step === 1 ? r.top >= rect.bottom - 1 : r.bottom <= rect.top + 1));
  let pool = candidates;
  if (pool.length === 0) {
    // Wrap: the first row from the top (↓) or bottom (↑).
    pool = rows.map((r, i) => ({ r, i }));
  }
  const edge = step === 1 ? Math.min(...pool.map(({ r }) => r.top)) : Math.max(...pool.map(({ r }) => r.bottom));
  const row = pool.filter(({ r }) => (step === 1 ? Math.abs(r.top - edge) < 1 : Math.abs(r.bottom - edge) < 1));
  const best = row.reduce((a, b) =>
    Math.abs(a.r.left + a.r.width / 2 - center) <= Math.abs(b.r.left + b.r.width / 2 - center) ? a : b,
  );
  return items[best.i];
}

/** The next item after `index` whose label starts with `key`, wrapping around. */
export function typeahead(items: HTMLElement[], index: number, key: string): HTMLElement | undefined {
  const char = key.toLocaleLowerCase();
  for (let step = 1; step <= items.length; step++) {
    const item = items[(index + step) % items.length];
    if (item?.dataset.label?.toLocaleLowerCase().startsWith(char)) return item;
  }
  return undefined;
}

if (!customElements.get(TAG)) customElements.define(TAG, RoedyAppSwitcher);

declare global {
  interface HTMLElementTagNameMap {
    [TAG]: RoedyAppSwitcher;
  }
}
