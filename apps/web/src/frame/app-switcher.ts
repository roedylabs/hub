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
 * the hub's entries – Start (its logo on honey, to the home page), Account
 * (its logo on orchid, to its address `hub.account`) and, for administrators,
 * Admin (its logo on lavender; the logos since 2026-12-11, `LOGOS` of
 * `#lib/brand.ts`), each by its short name, the same in every language –, a
 * line, then the apps the signed-in user can open (`GET /api/v1/apps`), of an
 * app with entries its entries in its place, an offline app pale; without
 * apps the hub's entries alone. The entry that is open is
 * marked, and of the hub's entries it alone is tilted. The hub's links come
 * from `GET /api/v1/session`.
 * Plain DOM in a shadow root without dependencies, with a constructed style
 * sheet and no inline script or style, so that it works under an app's
 * strict CSP (`script-src 'self'`, no `style-src` needed). Only same-origin
 * requests.
 *
 * Menu button pattern (WAI-ARIA APG): the button opens the menu with Enter,
 * Space or the arrow keys and focuses its first (↑: last) item; in the menu
 * the arrow keys move (↑/↓ by row, ←/→ one item), Home/End go to the ends,
 * a letter to the next item starting with it, Escape closes it and returns
 * focus to the button, Tab or a click outside closes it. The item with the
 * focus is the one in the tab order, as in a low window the menu scrolls.
 * Narrower than 640 px it is a bottom sheet over a scrim, as the hub's own: a
 * modal dialog with the same entries as plain links, larger for the finger and
 * none tilted, which an app may open from a button of its own (`show(opener)`).
 * How it opens, closes and lies at the button is that of every panel of the
 * frame (`layer.ts`).
 *
 * Attributes: `current` (slug of the current app, default: first segment of
 * the path; of an app with entries the one with the longest address the page
 * is at or below, by whole segments, is marked, else its first; a hub's entry
 * is marked by the path alone), `theme` (`light`, `dark`; default: the system's), `lang`
 * (default: the closest `lang` in the page, then the browser's language),
 * `align` (`end` (default) or `start`: which edge of the button the menu
 * lines up with). Property `open`, methods `show(opener?)`, `close()` and
 * `refresh()`, event `toggle` (does not bubble) when the menu opens or
 * closes. Parts: `button`, `menu`.
 */
import { LOGOS, type HubEntryKey, type LogoKey } from '#lib/brand.ts';
import {
  adoptStyles,
  localPath,
  onNewLanguage,
  onReplaced,
  plainClick,
  request,
  SESSION_URL,
  signInPath,
  STALE_MS,
} from './base.ts';
import { icon, type IconName } from './icons.ts';
import { Layer } from './layer.ts';
import { MESSAGES, localeOf, type Locale, type Messages } from './messages.ts';
import { CSS } from './styles.ts';

export const TAG = 'roedy-app-switcher';
export const APPS_URL = '/api/v1/apps';
export { SESSION_URL, STALE_MS };
const SVG_NS = 'http://www.w3.org/2000/svg';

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
  start: string;
  account: string;
  admin: string | null;
}

export const DEFAULT_LINKS: HubLinks = { start: '/hub/start', account: '/hub/account', admin: null };

export type View =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'signed-out' }
  /** `account`: the ID of the one who can open them, if known. */
  | { kind: 'ready'; apps: HubApp[]; links: HubLinks; account: string | null };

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
 * so that an entry at `/work/café` matches the page `/work/caf%C3%A9`.
 */
function pathOf(url: string): string {
  try {
    return new URL(url, 'http://hub.invalid').pathname;
  } catch {
    return url;
  }
}

/** Where an address starts: its path without a slash at the end, since `/work/` and `/work` are one page. */
function startOf(address: string): string {
  return pathOf(address).replace(/\/+$/, '');
}

/**
 * Whether the page at the serialized path `page` is `start` or below it, by whole segments: below `/webmail/mail` is
 * `/webmail/mail/42`, not `/webmail/mailbox`.
 */
function within(page: string, start: string): boolean {
  return page === start || page.startsWith(`${start}/`);
}

/**
 * The entry marked as current of the current app (contract § 5.5): the one with the longest address the page is at or
 * below, else the first.
 */
export function currentEntry(entries: readonly HubEntry[], path: string): HubEntry | undefined {
  const page = pathOf(path);
  let best: { entry: HubEntry; length: number } | undefined;
  for (const entry of entries) {
    const start = startOf(entry.url);
    if (within(page, start) && (!best || start.length > best.length)) best = { entry, length: start.length };
  }
  return best?.entry ?? entries[0];
}

/** The hub's links of a `GET /api/v1/session` body, with the defaults for what is missing. */
export function parseLinks(body: unknown): HubLinks {
  const hub = (body as { hub?: Record<string, unknown> } | null)?.hub;
  return {
    start: localPath(hub?.start) ?? DEFAULT_LINKS.start,
    account: localPath(hub?.account) ?? DEFAULT_LINKS.account,
    admin: localPath(hub?.admin),
  };
}

/**
 * The hub's entry the page at `path` belongs to – Start, Account or Administration: its address or one below it, as
 * Notifications is below Start; else `null`.
 */
export function currentHubEntry(links: HubLinks, path: string): HubEntryKey | null {
  const page = pathOf(path);
  const holds = (address: string | null) => {
    const start = address === null ? '' : startOf(address);
    return start !== '' && within(page, start);
  };
  if (holds(links.start)) return 'home';
  if (holds(links.account)) return 'account';
  if (holds(links.admin)) return 'admin';
  return null;
}

/** Whose session it is, of a `GET /api/v1/session` body. */
function idOf(body: unknown): string | null {
  const id = (body as { user?: { id?: unknown } } | null)?.user?.id;
  return typeof id === 'string' ? id : null;
}

async function getJson(url: string, account?: string | null): Promise<{ status: number; body: unknown }> {
  const response = await request(url, {}, account);
  const body: unknown = response.ok ? await response.json() : null;
  return { status: response.status, body };
}

/**
 * Loads what the menu shows; on a network or server error `failed`. With the `account` it shows by now, the apps are that
 * one's: if someone else is signed in in its place, the hub refuses them, and the menu hears of that (`onReplaced`).
 */
export async function loadView(account: string | null = null): Promise<View> {
  try {
    const [apps, session] = await Promise.all([getJson(APPS_URL, account), getJson(SESSION_URL).catch(() => null)]);
    if (apps.status === 401) return { kind: 'signed-out' };
    const parsed = parseApps(apps.body);
    if (!parsed) return { kind: 'failed' };
    return { kind: 'ready', apps: parsed, links: parseLinks(session?.body), account: idOf(session?.body) ?? account };
  } catch {
    return { kind: 'failed' };
  }
}

type Focus = 'first' | 'last' | 'keep';

export class RoedyAppSwitcher extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'current', 'align'];

  readonly #shadow: ShadowRoot;
  readonly #root: HTMLDivElement;
  readonly #toggle: HTMLButtonElement;
  readonly #pop: HTMLDivElement;
  readonly #body: HTMLDivElement;
  readonly #layer: Layer;
  #view: View = { kind: 'loading' };
  #loadedAt = 0;
  #loading: Promise<void> | null = null;
  /** Counts how often someone else has turned up, or another language: what was asked for before that is dropped. */
  #generation = 0;
  /** After "Try again": focus on the first item once the result is there. */
  #retried = false;
  #scheme: MediaQueryList | null = null;
  #stops: (() => void)[] = [];

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    adoptStyles(this.#shadow, CSS);
    const doc = this.ownerDocument;
    this.#root = doc.createElement('div');
    this.#root.className = 'root';
    this.#toggle = doc.createElement('button');
    this.#toggle.type = 'button';
    this.#toggle.className = 'toggle';
    this.#toggle.part.add('button');
    this.#toggle.append(icon(doc, 'grid'));
    this.#pop = doc.createElement('div');
    this.#pop.className = 'pop';
    this.#pop.id = 'panel';
    this.#pop.part.add('menu');
    this.#body = doc.createElement('div');
    this.#body.className = 'body';
    this.#pop.append(this.#body);
    this.#root.append(this.#toggle, this.#pop);
    this.#shadow.append(this.#root);

    this.#layer = new Layer({
      host: this,
      root: this.#root,
      button: this.#toggle,
      panel: this.#pop,
      body: this.#body,
      gap: 14,
      over: 6,
      build: () => this.#render('none'),
      height: () => this.#pop.scrollHeight,
      turned: () => {
        this.#role();
        if (this.open) this.#render('keep');
      },
    });
    this.#role();
    this.#toggle.addEventListener('click', () => {
      if (this.open) this.close();
      else this.show();
    });
    this.#toggle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      this.#show(event.key === 'ArrowDown' ? 'first' : 'last');
    });
    this.#pop.addEventListener('keydown', (event) => {
      if (!this.#layer.sheet) this.#onMenuKey(event);
    });
    this.#pop.addEventListener('focusin', ({ target }) => this.#rove(target));
  }

  /** Whether the menu is open. */
  get open(): boolean {
    return this.#layer.open;
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#applyTheme();
    this.#layer.connect();
    this.#label();
    // An answer that is still on its way is from before.
    const anew = () => {
      this.#generation++;
      this.#loading = null;
      void this.refresh();
    };
    this.#stops = [
      // Unless it shows them already. Also when it shows nobody, as someone is signed in after all, or not yet.
      onReplaced((account) => {
        const view = this.#view;
        if (view.kind === 'ready') {
          if (view.account !== null && view.account !== account) return;
          this.#view = { ...view, account: null };
        }
        anew();
      }),
      onNewLanguage(anew),
    ];
    if (!this.#loadedAt) void this.refresh();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
    for (const stop of this.#stops.splice(0)) stop();
    // Outside the page it does not hear of anyone else: back in it, it asks again, whatever still arrives until then.
    this.#generation++;
    this.#loading = null;
    this.#loadedAt = 0;
    this.#layer.disconnect();
  }

  attributeChangedCallback() {
    this.#applyTheme();
    this.#label();
    if (this.open) {
      this.#render('keep');
      this.#layer.place();
    }
  }

  /** Fetches the apps and the hub's links again. */
  refresh(): Promise<void> {
    const account = this.#view.kind === 'ready' ? this.#view.account : null;
    const generation = this.#generation;
    this.#loading ??= loadView(account).then((view) => {
      // Someone else has turned up meanwhile, or another language: what applies is asked for already.
      if (generation !== this.#generation) return this.#loading ?? undefined;
      // A failed refresh keeps the apps already shown.
      if (view.kind !== 'failed' || this.#view.kind !== 'ready') this.#view = view;
      this.#loadedAt = Date.now();
      this.#loading = null;
      if (this.open) {
        this.#render(this.#retried ? 'first' : 'keep');
        this.#layer.place();
      }
      this.#retried = false;
    });
    return this.#loading;
  }

  /** Closes the menu; focus stays where it is (Escape returns it to the button itself). */
  close() {
    this.#layer.close();
  }

  /**
   * Opens the menu and moves the focus into it, e.g. from a button of the app's bar on the phone. With `opener`, Escape
   * returns the focus to it instead of to the switcher's own button.
   */
  show(opener?: HTMLElement) {
    this.#show('first', opener);
  }

  #show(focus: Focus, opener?: HTMLElement) {
    if (!this.#layer.show(opener, () => this.#focus(focus))) return;
    if (!this.#loading && Date.now() - this.#loadedAt > STALE_MS) void this.refresh();
  }

  /** At the button a menu; as the sheet a dialog, labelled by its title. */
  #role() {
    const { sheet } = this.#layer;
    this.#toggle.setAttribute('aria-haspopup', sheet ? 'dialog' : 'menu');
    this.#toggle.setAttribute('aria-controls', sheet ? 'panel' : 'menu');
    for (const [name, value] of [
      ['role', 'dialog'],
      ['aria-labelledby', 'title'],
    ] as const) {
      if (sheet) this.#pop.setAttribute(name, value);
      else this.#pop.removeAttribute(name);
    }
  }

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

  /** The entries and the apps, or what stands in for them. */
  #items(): HTMLElement[] {
    return [...this.#body.querySelectorAll<HTMLElement>('[data-key]')];
  }

  /** Builds the menu for the current view; `keep` puts focus back on the same item if it is still there. */
  #render(focus: Focus | 'none') {
    const doc = this.ownerDocument;
    const t = this.#messages();
    const view = this.#view;
    const { sheet } = this.#layer;
    const active = this.#shadow.activeElement;
    const activeKey = active instanceof HTMLElement ? active.dataset.key : undefined;

    this.#pop.lang = this.#locale();
    const title = doc.createElement('div');
    title.className = 'title';
    title.id = 'title';
    title.textContent = t.toggle;
    const menu = doc.createElement('div');
    if (!sheet) {
      menu.setAttribute('role', 'menu');
      menu.id = 'menu';
      menu.setAttribute('aria-labelledby', 'title');
    }
    const parts: Node[] = [title];

    if (view.kind === 'ready') {
      menu.append(this.#hubEntries(view.links, t));
      parts.push(menu);
      if (view.apps.length > 0) {
        const apps = doc.createElement('div');
        apps.className = 'grid';
        if (!sheet) apps.setAttribute('role', 'none');
        const current = this.#current();
        const path = doc.location.pathname;
        for (const app of view.apps) {
          const marked = app.slug === current ? currentEntry(app.entries, path) : undefined;
          for (const entry of app.entries) apps.append(this.#appItem(app, entry, entry === marked));
        }
        const line = doc.createElement('div');
        line.className = 'sep';
        line.setAttribute('role', 'separator');
        menu.append(line, apps);
        if (view.apps.some((app) => app.status === 'offline')) {
          // What the pale tiles say, for screen readers: the description of each item of an offline app.
          const offline = doc.createElement('span');
          offline.id = 'offline';
          offline.hidden = true;
          offline.textContent = t.offline;
          parts.push(offline);
        }
      }
    } else {
      const message = view.kind === 'loading' ? t.loading : view.kind === 'failed' ? t.failed : t.signedOut;
      parts.push(this.#message(message, view.kind === 'loading'));
      if (!sheet) menu.setAttribute('aria-describedby', 'msg');
      if (view.kind === 'failed') menu.append(this.#row('retry', t.retry, 'retry', null));
      if (view.kind === 'signed-out') {
        menu.append(this.#row('sign-in', t.signIn, 'signIn', signInPath(doc.location)));
      }
      menu.append(this.#row('home', t.hub, 'home', DEFAULT_LINKS.start));
      parts.push(menu);
    }
    this.#body.replaceChildren(...parts);
    this.#rove(this.#items()[0]);

    if (focus === 'keep' && activeKey !== undefined) {
      const same = this.#items().find((item) => item.dataset.key === activeKey);
      if (same) same.focus();
      else this.#focus('first');
    } else if (focus === 'first' || focus === 'last') {
      this.#focus(focus);
    }
  }

  /** The message above the menu, which describes it. */
  #message(text: string, live: boolean): HTMLElement {
    const message = this.ownerDocument.createElement('p');
    message.className = 'msg';
    message.id = 'msg';
    message.textContent = text;
    if (live) message.setAttribute('role', 'status');
    return message;
  }

  /** The hub's entries: Start, Account and, for administrators, Admin; the open one marked (and its tile tilted). */
  #hubEntries(links: HubLinks, t: Messages): HTMLElement {
    const doc = this.ownerDocument;
    const grid = doc.createElement('div');
    grid.className = 'grid hub-entries';
    if (!this.#layer.sheet) grid.setAttribute('role', 'none');
    const open = currentHubEntry(links, doc.location.pathname);
    grid.append(
      this.#item('home', t.hub, links.start, open === 'home', this.#logoTile('start')),
      this.#item('account', t.account, links.account, open === 'account', this.#logoTile('account')),
    );
    if (links.admin) grid.append(this.#item('admin', t.admin, links.admin, open === 'admin', this.#logoTile('admin')));
    return grid;
  }

  /**
   * An item of the menu's grids: its tile and its name. Named by its content: the tile is decoration hidden from
   * screen readers. A name by `aria-labelledby` would leave visible text out of it, which axe in Chromium reports
   * (WCAG 2.5.3).
   */
  #item(key: string, label: string, href: string, current: boolean, tile: HTMLElement): HTMLAnchorElement {
    const doc = this.ownerDocument;
    const item = doc.createElement('a');
    item.className = 'app';
    item.href = href;
    this.#asItem(item, key, label);
    if (current) item.setAttribute('aria-current', 'page');
    this.#closeWith(item, current);
    tile.setAttribute('aria-hidden', 'true');
    const name = doc.createElement('span');
    name.className = 'name';
    name.textContent = label;
    item.append(tile, name);
    return item;
  }

  /** The sheet covers the page: it goes with a link that is followed, since an app may open its own without a load. */
  #closeWith(link: HTMLAnchorElement, current = false) {
    link.addEventListener('click', (event) => {
      if (!this.#layer.sheet || !plainClick(event)) return;
      if (current) this.#layer.glideOut();
      else this.#layer.dismiss();
    });
  }

  /** An item of the apps: an app shown as itself, or one of its entries; offline (the app's status) it is pale. */
  #appItem(app: HubApp, entry: HubEntry, current: boolean): HTMLAnchorElement {
    const key = entry.id === null ? `app:${app.slug}` : `app:${app.slug}/${entry.id}`;
    const item = this.#item(key, entry.name, entry.url, current, this.#imageTile(entry.icon));
    // The grid has no room for the description: a tooltip, and the item's description for screen readers.
    if (entry.description) item.title = entry.description;
    if (app.status === 'offline') {
      item.classList.add('offline');
      item.setAttribute('aria-describedby', 'offline');
    }
    return item;
  }

  /** A tile with an image: an app's icon, which fills it. */
  #imageTile(src: string): HTMLElement {
    const doc = this.ownerDocument;
    const tile = doc.createElement('span');
    tile.className = 'tile';
    const img = doc.createElement('img');
    img.src = src;
    img.alt = '';
    img.width = 44;
    img.height = 44;
    img.decoding = 'async';
    tile.append(img);
    return tile;
  }

  /**
   * A tile with an entry's logo (`LOGOS`): the plate in its colour and the mark's shapes, each with its layer as its
   * class; the styles draw the layers.
   */
  #logoTile(key: LogoKey): HTMLElement {
    const doc = this.ownerDocument;
    const tile = doc.createElement('span');
    tile.className = `tile logo ${key}`;
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('focusable', 'false');
    for (const shape of LOGOS[key].mark) {
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', shape.layer);
      path.setAttribute('d', shape.d);
      if ('width' in shape) path.setAttribute('stroke-width', String(shape.width));
      svg.append(path);
    }
    tile.append(svg);
    return tile;
  }

  #row(key: string, label: string, glyph: IconName, href: string | null): HTMLElement {
    const doc = this.ownerDocument;
    const row = href === null ? doc.createElement('button') : doc.createElement('a');
    if (row instanceof HTMLAnchorElement && href !== null) {
      row.href = href;
      this.#closeWith(row);
    }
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
    this.#asItem(row, key, label);
    row.append(icon(doc, glyph), doc.createTextNode(label));
    return row;
  }

  /** Of the menu an item, reached with the arrow keys; in the sheet it stays the link or the button it is. */
  #asItem(item: HTMLElement, key: string, label: string) {
    item.dataset.key = key;
    item.dataset.label = label;
    if (!this.#layer.sheet) item.setAttribute('role', 'menuitem');
  }

  /**
   * Of the menu one item is in the tab order (roving `tabindex`), since the menu may scroll: the first, then the one
   * with the focus. In the sheet every link is.
   */
  #rove(to: EventTarget | null | undefined) {
    const items = this.#layer.sheet ? [] : this.#items();
    if (items.some((item) => item === to)) for (const item of items) item.tabIndex = item === to ? 0 : -1;
  }

  /** The focus goes to an item of the menu, in the sheet to the sheet itself. */
  #focus(which: Focus) {
    const items = this.#layer.sheet ? [] : this.#items();
    ((which === 'last' ? items.at(-1) : items[0]) ?? this.#pop).focus();
  }

  #onMenuKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const items = this.#items();
    const active = this.#shadow.activeElement;
    const index = items.findIndex((item) => item === active);
    let next: HTMLElement | undefined;
    switch (event.key) {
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
