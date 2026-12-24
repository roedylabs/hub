/**
 * The notice bar of the hub's frame (`frame.ts`, served as `GET
 * /api/v1/frame.js`; docs/app-contract.md › Notice bar): maintenance mode and
 * the administrators' banner at the top of the hub and of every app, from
 * `GET /api/v1/notices`. Its texts are the `notice_*` keys of
 * `messages/{en,de}.json`.
 *
 * ```html
 * <script type="module" src="/api/v1/frame.js"></script>
 * <roedy-notice-bar></roedy-notice-bar>
 * ```
 *
 * Empty (no height) while there is nothing to show. Each notice is one row
 * (maintenance mode in the warning tone, the banner in the one it is given)
 * with icon, title and text and, where it has them, a link ("Manage" for
 * administrators in maintenance mode, the banner's link in a new tab) and
 * a close button (the banner, if the administrators allow it: closed until
 * its next change, remembered per browser under `roedy.hub.banner.closed`
 * in the hub's namespace); on the phone title, text and link stand one below
 * the other. A region landmark ("Notices") holds the rows; a
 * notice that appears later is announced politely, one that is there when
 * the page loads is not.
 *
 * It fetches the notices when it is placed, every two minutes while the
 * page is visible, when the page becomes visible again or the browser
 * comes back online (at most every 30 s), and on `refresh()` (the hub's
 * Maintenance and Banner pages call it after saving). A banner
 * leaves at its end by itself. The expected end of maintenance mode is
 * written in the account's time format (`time.ts`) and follows its change.
 *
 * Plain DOM in a shadow root without dependencies, like the app switcher:
 * a constructed style sheet, no inline script or style, only same-origin
 * requests.
 *
 * Attributes: `theme` (`light`, `dark`; default: the system's), `lang`
 * (default: the closest `lang` in the page, then the browser's language),
 * and the hub's own `omit` (not in the contract): the notices it leaves out,
 * separated by spaces – `maintenance` on the hub's maintenance pages, whose
 * card shows the administrators' notice itself.
 * Method `refresh()`; events `change` (bubbles, `detail.maintenance` and
 * `detail.banner`: whether it shows them) when a fetch – the first one
 * included – brought other notices than before, `dismiss` (bubbles,
 * `detail.revision`) when someone closes the banner. Parts: `notice` (each row), `link`, `close`.
 */
import { BANNER_ICONS, icon, type BannerIcon } from './icons.ts';
import { NOTICE_MESSAGES, localeOf, type Locale, type NoticeMessages } from './messages.ts';
import { NOTICE_CSS, TONE_NAMES, type Tone } from './notice-styles.ts';
import { endText, onTimeFormat } from './time.ts';

export const TAG = 'roedy-notice-bar';
export const NOTICES_URL = '/api/v1/notices';
/** `localStorage` key of the closed banner's revision (contract § 3.6: the hub's namespace). */
export const CLOSED_KEY = 'roedy.hub.banner.closed';
/** Fetched again this often while the page is visible. */
export const POLL_MS = 120_000;
/** Not fetched again on visibility or connection changes within this time. */
export const FRESH_MS = 30_000;

/** A text in English and German. */
export interface Texts {
  en: string;
  de: string;
}

export interface Maintenance {
  message: Texts | null;
  /** Expected end, ms since the epoch. */
  until: number | null;
  /** Where administrators manage it; `null` for everyone else. */
  manage: string | null;
}

export interface Banner {
  revision: number;
  title: Texts;
  text: Texts | null;
  link: string | null;
  linkLabel: Texts | null;
  tone: Tone;
  icon: BannerIcon;
  closable: boolean;
  /** End, ms since the epoch. */
  endsAt: number | null;
}

export interface Notices {
  maintenance: Maintenance | null;
  banner: Banner | null;
}

export const NONE: Notices = { maintenance: null, banner: null };

/** One row as the bar shows it. */
export interface Row {
  key: 'maintenance' | 'banner';
  tone: Tone;
  glyph: BannerIcon;
  title: string;
  text: string;
  link: { href: string; label: string; external: boolean } | null;
  /** The banner's revision when it can be closed. */
  closable: number | null;
}

function texts(value: unknown): Texts | null {
  const v = value as Partial<Texts> | null;
  if (typeof v?.en !== 'string' || typeof v.de !== 'string' || (!v.en && !v.de)) return null;
  return { en: v.en, de: v.de };
}

function time(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** A path on this origin (as the switcher's links), else `null`. */
function localPath(value: unknown): string | null {
  return typeof value === 'string' &&
    /^\/(?![/\\])/.test(value) &&
    !value.includes('\\') &&
    // eslint-disable-next-line no-control-regex -- control characters are what it looks for
    !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}

/** An `https://` address with a host (the server allows no other), else `null`. */
export function httpsLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

/** The notices of a `GET /api/v1/notices` body; what does not fit is left out. */
export function parseNotices(body: unknown): Notices {
  const b = body as { maintenance?: Record<string, unknown> | null; banner?: Record<string, unknown> | null } | null;
  const m = b?.maintenance;
  const maintenance: Maintenance | null =
    m && typeof m === 'object'
      ? { message: texts(m.message), until: time(m.until), manage: localPath(m.manage) }
      : null;
  const n = b?.banner;
  const title = texts(n?.title);
  const banner: Banner | null =
    n && typeof n === 'object' && title && typeof n.revision === 'number'
      ? {
          revision: n.revision,
          title,
          text: texts(n.text),
          link: httpsLink(n.link),
          linkLabel: texts(n.link_label),
          tone: TONE_NAMES.includes(n.tone as Tone) ? (n.tone as Tone) : 'accent',
          icon: BANNER_ICONS.includes(n.icon as BannerIcon) ? (n.icon as BannerIcon) : BANNER_ICONS[0],
          closable: n.closable === true,
          endsAt: time(n.ends_at),
        }
      : null;
  return { maintenance, banner };
}

/**
 * The rows to show at `now`: maintenance mode first (for administrators
 * with "Manage", except on that page itself), then the banner unless it
 * ended or was closed in this revision; none of the notices in `omit`.
 */
export function rowsOf(
  notices: Notices,
  ctx: { now: number; locale: Locale; closed: number | null; path: string; omit?: ReadonlySet<string> },
  t: NoticeMessages,
): Row[] {
  const rows: Row[] = [];
  const { maintenance: m, banner: b } = notices;
  const lang = ctx.locale;
  if (m) {
    const admin = m.manage !== null;
    const until =
      m.until !== null && m.until > ctx.now ? t.maintUntil.replace('{time}', endText(m.until, ctx.now, lang)) : '';
    const text = m.message?.[lang] ?? (admin ? t.maintAdminText : t.maintText);
    rows.push({
      key: 'maintenance',
      tone: 'warning',
      glyph: 'ti-tool',
      title: admin ? t.maintAdminTitle : t.maintTitle,
      text: until ? `${text} ${until}` : text,
      link:
        m.manage && ctx.path !== m.manage && !ctx.path.startsWith(`${m.manage}/`)
          ? { href: m.manage, label: t.manage, external: false }
          : null,
      closable: null,
    });
  }
  if (b && (b.endsAt === null || b.endsAt > ctx.now) && ctx.closed !== b.revision) {
    rows.push({
      key: 'banner',
      tone: b.tone,
      glyph: b.icon,
      title: b.title[lang],
      text: b.text?.[lang] ?? '',
      link: b.link ? { href: b.link, label: b.linkLabel?.[lang] ?? t.more, external: true } : null,
      closable: b.closable ? b.revision : null,
    });
  }
  return rows.filter((row) => !ctx.omit?.has(row.key));
}

/**
 * The banner closed in this page while storage refused to keep it: shared by every bar of the page (also one placed
 * again later), and it wins over what storage says.
 */
let unsaved: number | null = null;

// Another tab stored a closed revision (or cleared it): from then on storage speaks for this page again. Registered
// when the module loads, so it runs before the bars' and the Banner page's own `storage` listeners.
if (typeof addEventListener === 'function') {
  addEventListener('storage', (event) => {
    if (event.key === null || event.key === CLOSED_KEY) unsaved = null;
  });
}

/** The revision of the closed banner in this browser (or this page, without storage). */
export function readClosed(): number | null {
  if (unsaved !== null) return unsaved;
  try {
    const value = Number.parseInt(localStorage.getItem(CLOSED_KEY) ?? '', 10);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Every bar of the page reads the closed revision again (a tab gets no `storage` event of its own change). */
const CLOSED_EVENT = 'roedy-hub-banner-closed';

/** Closes the banner in `revision`: in storage, or in this page where storage refuses; every bar of the page follows. */
export function closeBanner(revision: number): void {
  try {
    localStorage.setItem(CLOSED_KEY, String(revision));
    unsaved = null;
  } catch {
    unsaved = revision;
  }
  dispatchEvent(new Event(CLOSED_EVENT));
}

/**
 * "Show again" (the hub's Banner page): forgets the closed revision, in storage and in this page, and has every bar
 * of the page fetch again (a tab gets no `storage` event of its own change).
 */
export function reopenBanner(doc: Pick<Document, 'querySelectorAll'> = document): void {
  unsaved = null;
  try {
    localStorage.removeItem(CLOSED_KEY);
  } catch {
    // Without storage nothing was kept there either.
  }
  for (const bar of doc.querySelectorAll<RoedyNoticeBar>(TAG)) void bar.refresh();
}

/** Loads the notices; `null` on a network or server error (the bar then keeps what it shows). */
export async function loadNotices(): Promise<Notices | null> {
  try {
    const response = await fetch(NOTICES_URL, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    return parseNotices(await response.json());
  } catch {
    return null;
  }
}

let sharedSheet: CSSStyleSheet | undefined;

function adoptStyles(root: ShadowRoot) {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
    if (!sharedSheet) {
      sharedSheet = new CSSStyleSheet();
      sharedSheet.replaceSync(NOTICE_CSS);
    }
    root.adoptedStyleSheets = [sharedSheet];
  } else {
    const style = document.createElement('style');
    style.textContent = NOTICE_CSS;
    root.append(style);
  }
}

export class RoedyNoticeBar extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'omit'];

  readonly #shadow: ShadowRoot;
  readonly #root: HTMLDivElement;
  readonly #region: HTMLElement;
  readonly #live: HTMLDivElement;
  #notices: Notices = NONE;
  #loaded = false;
  #loadedAt = 0;
  #loading: Promise<void> | null = null;
  /** A fetch queued behind the running one. */
  #again: Promise<void> | null = null;
  #closed: number | null = null;
  /** Keys and texts shown last, for announcing what is new. */
  #shown = new Map<string, string>();
  /** Language and rows as they were drawn last. */
  #drawn = '';
  #poll: ReturnType<typeof setInterval> | null = null;
  #end: ReturnType<typeof setTimeout> | null = null;
  #scheme: MediaQueryList | null = null;
  #leave: (() => void) | null = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    adoptStyles(this.#shadow);
    const doc = this.ownerDocument;
    this.#root = doc.createElement('div');
    this.#root.className = 'root';
    this.#region = doc.createElement('section');
    this.#region.hidden = true;
    this.#live = doc.createElement('div');
    this.#live.className = 'sr';
    this.#live.setAttribute('role', 'status');
    this.#root.append(this.#region, this.#live);
    this.#shadow.append(this.#root);
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#applyTheme();
    this.#closed = readClosed();
    // Another time format is no news, so nothing is announced. Before the closed banner's listener: when the whole
    // storage is cleared, only the banner that shows again is announced.
    this.#leave = onTimeFormat(() => this.#render(false));
    addEventListener('storage', this.#onStorage);
    addEventListener(CLOSED_EVENT, this.#onStorage);
    addEventListener('online', this.#onWake);
    this.ownerDocument.addEventListener('visibilitychange', this.#onWake);
    this.#poll = setInterval(() => {
      if (this.ownerDocument.visibilityState !== 'hidden') void this.refresh();
    }, POLL_MS);
    this.#render();
    if (!this.#loaded && !this.#loading) void this.refresh();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
    this.#leave?.();
    this.#leave = null;
    removeEventListener('storage', this.#onStorage);
    removeEventListener(CLOSED_EVENT, this.#onStorage);
    removeEventListener('online', this.#onWake);
    this.ownerDocument.removeEventListener('visibilitychange', this.#onWake);
    if (this.#poll) clearInterval(this.#poll);
    if (this.#end) clearTimeout(this.#end);
    this.#poll = this.#end = null;
  }

  attributeChangedCallback() {
    this.#applyTheme();
    this.#render();
  }

  /**
   * Fetches the notices again; a failed fetch keeps what is shown. Called while a fetch runs, it fetches once more
   * after it, so that a change made meanwhile is not missed.
   */
  refresh(): Promise<void> {
    if (this.#loading) {
      this.#again ??= this.#loading.then(() => {
        this.#again = null;
        return this.refresh();
      });
      return this.#again;
    }
    this.#loading = loadNotices().then((notices) => {
      this.#loading = null;
      this.#loadedAt = Date.now();
      const changed = notices !== null && JSON.stringify(notices) !== JSON.stringify(this.#notices);
      if (notices) this.#notices = notices;
      // "Show again" on the Banner page clears the closed revision in this tab.
      this.#closed = readClosed();
      this.#render();
      this.#loaded = true;
      // Also after the first fetch: the page may have read its state before maintenance mode began.
      if (changed) {
        // What it shows: a closed or ended banner does not count.
        const detail = { maintenance: this.#shown.has('maintenance'), banner: this.#shown.has('banner') };
        this.dispatchEvent(new CustomEvent('change', { bubbles: true, detail }));
      }
    });
    return this.#loading;
  }

  readonly #onWake = () => {
    if (this.ownerDocument.visibilityState === 'hidden') return;
    if (Date.now() - this.#loadedAt >= FRESH_MS) void this.refresh();
  };

  readonly #onStorage = (event: Event) => {
    if (event instanceof StorageEvent && event.key !== null && event.key !== CLOSED_KEY) return;
    this.#closed = readClosed();
    this.#render();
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

  #render(announce = this.#loaded) {
    const doc = this.ownerDocument;
    const locale = this.#locale();
    const t = NOTICE_MESSAGES[locale];
    const now = Date.now();
    const omit = new Set(this.getAttribute('omit')?.split(/\s+/));
    const rows = rowsOf(this.#notices, { now, locale, closed: this.#closed, path: doc.location.pathname, omit }, t);

    // Leaves at the banner's end by itself (timers count at most about 24 days).
    if (this.#end) clearTimeout(this.#end);
    this.#end = null;
    const end = this.#notices.banner?.endsAt;
    if (end && end > now && end - now < 2 ** 31 - 1) this.#end = setTimeout(() => this.#render(), end - now + 50);

    // The same rows stay as they are: new ones fade in.
    const drawing = JSON.stringify([locale, rows]);
    if (drawing !== this.#drawn) {
      this.#drawn = drawing;
      const focusKey = (() => {
        const active = this.#shadow.activeElement;
        return active instanceof HTMLElement ? active.dataset.key : undefined;
      })();

      this.#region.lang = locale;
      this.#region.setAttribute('aria-label', t.region);
      this.#region.hidden = rows.length === 0;
      const list = doc.createElement('ul');
      list.className = 'list';
      for (const row of rows) list.append(this.#row(row, t));
      this.#region.replaceChildren(...(rows.length ? [list] : []));
      if (focusKey) this.#shadow.querySelector<HTMLElement>(`[data-key="${focusKey}"]`)?.focus();
    }

    // New after the first load: announce it (politely).
    const shown = new Map(rows.map((row) => [row.key, `${row.title}. ${row.text}`]));
    if (announce) {
      const fresh = rows.filter((row) => this.#shown.get(row.key) !== shown.get(row.key));
      this.#live.textContent = fresh.map((row) => shown.get(row.key)).join(' ');
    }
    this.#shown = shown;
  }

  #row(row: Row, t: NoticeMessages): HTMLLIElement {
    const doc = this.ownerDocument;
    const item = doc.createElement('li');
    item.className = `n ${row.tone}`;
    item.classList.toggle('closable', row.closable !== null);
    item.part.add('notice');
    item.dataset.notice = row.key;
    const body = doc.createElement('div');
    body.className = 'body';
    const head = doc.createElement('span');
    head.className = 'head';
    const title = doc.createElement('strong');
    title.className = 'title';
    title.textContent = row.title;
    head.append(icon(doc, row.glyph), title);
    body.append(head);
    if (row.text) {
      const text = doc.createElement('span');
      text.className = 'text';
      text.textContent = row.text;
      body.append(doc.createTextNode(' '), text);
    }
    item.append(body);
    if (row.link) {
      const link = doc.createElement('a');
      link.className = 'act';
      link.part.add('link');
      link.href = row.link.href;
      link.dataset.key = `${row.key}:link`;
      link.textContent = row.link.label;
      if (row.link.external) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      link.append(icon(doc, row.link.external ? 'arrowUpRight' : 'arrowRight'));
      body.append(doc.createTextNode(' '), link);
    }
    if (row.closable !== null) {
      const revision = row.closable;
      const close = doc.createElement('button');
      close.type = 'button';
      close.className = 'close';
      close.part.add('close');
      close.dataset.key = `${row.key}:close`;
      close.setAttribute('aria-label', t.close);
      close.title = t.close;
      close.append(icon(doc, 'close'));
      close.addEventListener('click', () => {
        this.#closed = revision;
        closeBanner(revision);
        this.#render();
        this.dispatchEvent(new CustomEvent('dismiss', { bubbles: true, detail: { revision } }));
        // The button is gone: focus stays in the bar on what is left, if anything.
        this.#shadow.querySelector<HTMLElement>('a, button')?.focus();
      });
      item.append(close);
    }
    return item;
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, RoedyNoticeBar);

declare global {
  interface HTMLElementTagNameMap {
    [TAG]: RoedyNoticeBar;
  }
}
