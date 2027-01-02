/**
 * The search across apps in the header (desktop: the field and its popover;
 * mobile: the search screen), canvas "Startseite" and docs/app-contract.md ›
 * Search across apps.
 *
 * The apps are what the user sees of them: an app with entries is its
 * entries, each like an app of its own (`shownEntries`). Where it looks
 * (`scope`): everywhere, in one entry of the hub – Start, Account and, for
 * administrators, Admin, as in the apps menu – or in one app; the empty field
 * says it ("Search everywhere …", "Search Mail …"). The hub's own
 * hits are found at once, in the browser: under "Apps" (Start) its entries,
 * then the user's apps, by name; under Start its page Notifications, under
 * Account and Admin their pages, by name and by what is on them ({@link
 * PAGE_WORDS}); three of each and "n more", in the entry chosen as the scope
 * all of them. Every app with `search` is
 * asked (`GET search/<slug>`, an entry with `&entry=<id>`) in
 * parallel, shortly after the last keystroke ({@link DEBOUNCE_MS}); each
 * app's group shows as soon as it answers, three hits and "n more in the
 * app". An app that does not answer (503 or no connection) is named below the
 * hits. A newer search
 * cancels the requests of the one before. The field takes at most
 * {@link MAX_QUERY_CHARS} characters ({@link limitQuery}), so the apps are
 * asked with exactly what the user sees. When
 * the user's apps or role change (`accessChanged`), a scope that is gone falls
 * back to everywhere and the current text asks the apps it did not ask yet.
 *
 * Without text the popover shows the recent searches ({@link RECENT_MAX}, in
 * this browser per account, `localStorage`) or a hint. The arrow keys move
 * over the rows (recent searches, otherwise the hits in order), Enter opens
 * the marked one or the first hit, Escape empties the field, then closes.
 * Every other page starts with an empty search, everywhere ({@link
 * HubSearch.reset}).
 */
import type { Attachment } from 'svelte/attachments';
import { api, ApiError, type IconName } from '@roedy/ui';
import { shownEntries, type HomeApp, type ShownEntry } from '#lib/apps.ts';
import type { HubEntryKey } from '#lib/brand.ts';
import type { HubAccess } from '#lib/hub-access.ts';
import { m } from '#lib/paraglide/messages.js';
import { NOTIFICATIONS_PATH, hubPageName } from '#lib/routes.ts';
import { panelGroups, sectionName, type PanelRoute } from '#lib/settings-nav.ts';

/** The scope "Everywhere". */
export const EVERYWHERE = '*';
/** The scope of an entry of the hub, each a slug no app can have: `hub` is Start's. */
export type HubScope = 'hub' | 'account' | 'admin';
/** The logo of an entry of the hub. */
type HubLogo = HubAccess['app'];

/** Wait after the last keystroke before the apps are asked. */
export const DEBOUNCE_MS = 150;
/** Longest search text, in characters (`roedy_hub_contract::search::MAX_QUERY_CHARS`). */
export const MAX_QUERY_CHARS = 200;

/**
 * The text the field keeps: at most {@link MAX_QUERY_CHARS} characters after
 * the leading spaces, counted like the server (code points, not UTF-16 units,
 * which a `maxlength` would count); the rest of a longer paste is dropped.
 */
export function limitQuery(text: string): string {
  const lead = text.length - text.trimStart().length;
  const chars = [...text.slice(lead)];
  return chars.length <= MAX_QUERY_CHARS ? text : text.slice(0, lead) + chars.slice(0, MAX_QUERY_CHARS).join('');
}

/**
 * An edit of the field from `before` to `after` within the limit: of what was
 * typed or pasted only as much as fits is kept, wherever the caret is (a full
 * field stays as it was; deleting and replacing a selection work as usual).
 * `caret` is the field's caret after the edit (`selectionStart`): the text
 * after it is the old text's end, which places the edit where letters repeat.
 * The answer's `caret` is where the caret goes when the text had to be cut.
 */
export function fitQuery(
  before: string,
  after: string,
  caret: number | null = null,
): { q: string; caret: number | null } {
  if (limitQuery(after) === after) return { q: after, caret: null };
  const a = [...before];
  const b = [...after];
  let tail = 0;
  const rest = caret === null ? null : after.slice(caret);
  if (rest !== null && rest.length <= before.length && before.endsWith(rest)) {
    tail = [...rest].length;
  } else {
    while (tail < a.length && tail < b.length && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  }
  let head = 0;
  while (head < a.length - tail && head < b.length - tail && a[head] === b[head]) head++;
  const start = b.slice(0, head).join('');
  const end = b.slice(b.length - tail).join('');
  const typed = b.slice(head, b.length - tail);
  const fits = (n: number) => {
    const text = start + typed.slice(0, n).join('') + end;
    return limitQuery(text) === text;
  };
  // The longest start of the typed text that fits (leading spaces do not count).
  let lo = 0;
  let hi = typed.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  const kept = start + typed.slice(0, lo).join('');
  return { q: limitQuery(kept + end), caret: kept.length };
}

/** Recent searches kept. */
export const RECENT_MAX = 5;
/** Hits shown per group; in the entry of the hub that is chosen as the scope, all. */
export const PER_GROUP = 3;
export const RECENT_KEY = 'roedy.hub.recent-searches';

/** A hit of an app (`GET search/<slug>`). */
export interface AppHit {
  title: string;
  detail: string | null;
  url: string;
  icon: string | null;
  initials: string | null;
}

export type AppResult =
  | { state: 'pending' }
  | { state: 'done'; hits: AppHit[]; total: number }
  /** No answer: offline, too slow, or no connection. */
  | { state: 'late' };

/** The symbols of the contract (`icon` of a hit) as the hub draws them. */
export const HIT_ICONS: Readonly<Record<string, IconName>> = {
  mail: 'ti-mail',
  event: 'ti-calendar-event',
  contact: 'ti-user',
  document: 'ti-file-text',
  folder: 'ti-folder',
  task: 'ti-list-check',
  note: 'ti-note',
  chat: 'ti-messages',
  link: 'ti-link',
  file: 'ti-file',
};

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The recent searches of `user` in this browser. */
export function readRecent(user: string): string[] {
  try {
    const raw = JSON.parse(storage()?.getItem(RECENT_KEY) ?? 'null') as { user?: unknown; items?: unknown } | null;
    if (raw?.user !== user || !Array.isArray(raw.items)) return [];
    return raw.items.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function writeRecent(user: string, items: string[]): void {
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify({ user, items }));
  } catch {
    // Without storage the list lives as long as the page.
  }
}

/** Forgets the recent searches of this browser (sign-out). */
export function forgetRecent(): void {
  try {
    storage()?.removeItem(RECENT_KEY);
  } catch {
    // Nothing stored.
  }
}

export class HubSearch {
  q = $state('');
  /**
   * {@link EVERYWHERE}, a {@link HubScope} or an app's (entry's) `key`. No app's key is one of the hub's: "*" is no
   * slug, the names of its entries are reserved ones (docs/app-contract.md › Reserved paths).
   */
  scope = $state<string>(EVERYWHERE);
  /** Desktop: the popover under the field is open. */
  open = $state(false);
  /** Mobile: the search screen is open. */
  screen = $state(false);
  /** Marked row (arrow keys), `-1` for none. */
  idx = $state(-1);
  recent = $state<string[]>([]);
  /** The apps' answers to the current search, by `key`. */
  results = $state<Record<string, AppResult>>({});

  #apps: () => HomeApp[];
  #user: () => string | null;
  #isAdmin: () => boolean;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #abort: AbortController | null = null;
  /** The text and the apps the last `#schedule` asked (`#asking`), so that an unchanged list asks nobody again. */
  #asked = '';

  constructor(apps: () => HomeApp[], user: () => string | null, isAdmin: () => boolean) {
    this.#apps = apps;
    this.#user = user;
    this.#isAdmin = isAdmin;
  }

  /** Whether the search looks in `scope`: there or everywhere. */
  looksIn(scope: string): boolean {
    return this.scope === EVERYWHERE || this.scope === scope;
  }

  /** The apps (entries) asked in the current scope; an entry of the hub asks none. */
  searchable(): ShownEntry[] {
    return shownEntries(this.#apps()).filter((e) => e.search && this.looksIn(e.key));
  }

  loadRecent(): void {
    const user = this.#user();
    this.recent = user ? readRecent(user) : [];
  }

  setQuery(q: string): void {
    this.q = limitQuery(q);
    this.idx = -1;
    this.open = true;
    this.#schedule();
  }

  setScope(scope: string): void {
    this.scope = scope;
    this.idx = -1;
    this.#schedule();
  }

  clear(): void {
    this.q = '';
    this.idx = -1;
    this.#schedule();
  }

  close(): void {
    this.open = false;
    this.idx = -1;
  }

  /** Another page or account: closed and empty, everywhere. */
  reset(): void {
    this.open = false;
    this.screen = false;
    this.scope = EVERYWHERE;
    this.clear();
  }

  /** Mobile: leaves the search screen, empty. */
  closeScreen(): void {
    this.screen = false;
    this.clear();
  }

  /** Moves the mark by `by` rows over `count` rows, round. */
  move(by: 1 | -1, count: number): void {
    if (!count) return;
    this.open = true;
    this.idx = this.idx < 0 ? (by > 0 ? 0 : count - 1) : (this.idx + by + count) % count;
  }

  /** Keeps `q` first among the recent searches. */
  remember(q: string = this.q): void {
    const text = q.trim();
    const user = this.#user();
    if (!text || !user) return;
    const lower = text.toLowerCase();
    this.recent = [text, ...this.recent.filter((x) => x.toLowerCase() !== lower)].slice(0, RECENT_MAX);
    writeRecent(user, this.recent);
  }

  forget(q: string): void {
    const user = this.#user();
    this.recent = this.recent.filter((x) => x !== q);
    this.idx = -1;
    if (user) writeRecent(user, this.recent);
  }

  /** The user's apps or role changed: drops a scope that is gone, asks the apps the current text did not ask yet. */
  accessChanged(): void {
    if (!this.#offered()) {
      this.scope = EVERYWHERE;
      this.idx = -1;
    }
    if (this.#asking().key !== this.#asked) this.#schedule();
  }

  /**
   * The hub, and with it every app, writes in another language by now: asks them once more for the current text. Their
   * hits stay until the new ones are there, or if none come.
   */
  renew(): void {
    // They are still to be asked.
    if (this.#timer) return;
    this.#abort?.abort();
    const { q, apps } = this.#asking();
    this.#run(q, apps);
  }

  /** The chosen scope is still there: Admin for an administrator, an app the user can open and search. */
  #offered(): boolean {
    switch (this.scope) {
      case EVERYWHERE:
      case 'hub':
      case 'account':
        return true;
      case 'admin':
        return this.#isAdmin();
      default:
        return this.searchable().length > 0;
    }
  }

  dispose(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#abort?.abort();
  }

  /** The text the apps get (trimmed) and the apps to ask. */
  #asking(): { q: string; apps: ShownEntry[]; key: string } {
    const q = this.q.trim();
    const apps = q ? this.searchable() : [];
    return { q, apps, key: [q, ...apps.map((a) => a.key)].join('\n') };
  }

  #schedule(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#abort?.abort();
    this.#abort = null;
    const { q, apps, key } = this.#asking();
    this.#asked = key;
    this.results = Object.fromEntries(apps.map((a): [string, AppResult] => [a.key, { state: 'pending' }]));
    if (!apps.length) return;
    this.#timer = setTimeout(() => this.#run(q, apps), DEBOUNCE_MS);
  }

  #run(q: string, apps: ShownEntry[]): void {
    this.#timer = null;
    const abort = new AbortController();
    this.#abort = abort;
    for (const app of apps) {
      const entry = app.id === null ? '' : `&entry=${encodeURIComponent(app.id)}`;
      api<{ results: AppHit[]; total: number }>(
        'GET',
        `search/${encodeURIComponent(app.slug)}?q=${encodeURIComponent(q)}${entry}`,
        undefined,
        { signal: abort.signal },
      )
        .then(({ results, total }) => {
          if (!abort.signal.aborted) this.results[app.key] = { state: 'done', hits: results, total };
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return;
          // An app (entry) the user can no longer open (404) is left out quietly.
          if (error instanceof ApiError && error.status === 404)
            this.results[app.key] = { state: 'done', hits: [], total: 0 };
          else if (this.results[app.key]?.state !== 'done') this.results[app.key] = { state: 'late' };
        });
    }
  }
}

// ---- Values for the view ----

/** A row the arrow keys reach. */
export interface SearchRow {
  /** Position among the rows (`idx`). */
  n: number;
  /** `entry`: of the hub; `page`: of the hub itself, Account or Administration; `hit`: of an app. */
  kind: 'recent' | 'entry' | 'app' | 'page' | 'hit';
  /** The title around the match: `pre`, the match itself, `post`; a recent search is `pre` only. */
  pre: string;
  hit: string;
  post: string;
  meta: string;
  /** Recent search: the text. */
  text: string;
  /** Where the row leads: an address of an app or of the hub. */
  href: string;
  /** The entry that is open: it only closes the search. */
  here: boolean;
  /** An entry's logo; an app's icon (address); the symbol or initials of a hit. */
  logo: HubLogo | null;
  appIcon: string | null;
  icon: IconName | null;
  initials: string | null;
  selected: boolean;
}

export interface SearchGroup {
  key: string;
  title: string;
  /** "n more in the app"; `null` without more. */
  more: string | null;
  rows: SearchRow[];
}

export interface SearchScope {
  /** {@link EVERYWHERE}, a {@link HubScope} or an app's (entry's) `key`. */
  key: string;
  label: string;
  /** The logo of an entry of the hub, or an app's (entry's) icon (address); neither for "Everywhere". */
  logo: HubLogo | null;
  icon: string | null;
  on: boolean;
}

export interface SearchView {
  idle: boolean;
  recent: SearchRow[];
  groups: SearchGroup[];
  /** Every row in order, for the arrow keys and Enter. */
  rows: SearchRow[];
  none: boolean;
  noneTitle: string;
  noneText: string;
  /** "Calendar didn't answer in time."; `null` while every app answered. */
  late: string | null;
  scopes: SearchScope[];
  scoped: boolean;
  /** What the empty field says: "Search everywhere …", with a scope "Search Mail …". */
  placeholder: string;
  /** Name of the scope button: "Search in: Everywhere". */
  scopeLabel: string;
  /** Index of the marked row among `rows`, `-1` for none. */
  active: number;
}

/** The hub's addresses as the layout opens them, its entries' the same as in the apps menu. */
export interface HubLinks {
  /** The entry that is open; `null` where none of them is ("Access denied"). */
  current: HubEntryKey | null;
  homeHref: string;
  accountHref: string;
  /** `null` without administrator rights, which leaves Admin and its pages out. */
  adminHref: string | null;
  pageHref: (route: PanelRoute | typeof NOTIFICATIONS_PATH) => string;
}

export interface SearchContext {
  apps: HomeApp[];
  hub: HubLinks;
  /** The hub's language, for the list of late apps. */
  lang: string;
}

/** What is on a page, in a few words: under its name in the hits, and what the search finds it by. */
const PAGE_WORDS: Readonly<Record<PanelRoute, () => string>> = {
  '/hub/account/profile': m.search_page_profile,
  '/hub/account/security': m.search_page_security,
  '/hub/account/notifications': m.search_page_notifications,
  '/hub/account/log': m.search_page_log,
  '/hub/account/appearance': m.search_page_appearance,
  '/hub/account/language': m.search_page_language,
  '/hub/account/general': m.search_page_general,
  '/hub/admin/users': m.search_page_users,
  '/hub/admin/apps': m.search_page_apps,
  '/hub/admin/security': m.search_page_admin_security,
  '/hub/admin/email': m.search_page_email,
  '/hub/admin/maintenance': m.search_page_maintenance,
  '/hub/admin/updates': m.search_page_updates,
  '/hub/admin/banner': m.search_page_banner,
  '/hub/admin/audit-log': m.search_page_audit,
};

/** Further words a page is found by, which its row does not show. */
const ALSO: Readonly<Partial<Record<PanelRoute, () => string>>> = {
  '/hub/account/general': m.search_also_source,
  '/hub/admin/apps': m.search_also_source,
};

/** A page the search finds by its name and by what is on it (`words`). */
interface FoundPage {
  route: Parameters<HubLinks['pageHref']>[0];
  label: string;
  icon: IconName;
  words: string;
  /** Further words it is found by, which its row does not show. */
  also?: string | undefined;
}

/**
 * The pages of an entry of the hub. Start's is Notifications – its dashboard is the entry itself –, also found by
 * the words of the page in Account where they are set.
 */
function pagesOf(entry: HubScope): FoundPage[] {
  if (entry !== 'hub')
    return panelGroups(entry)
      .flatMap((g) => g.pages)
      .map((p) => ({ ...p, words: PAGE_WORDS[p.route](), also: ALSO[p.route]?.() }));
  return [
    {
      route: NOTIFICATIONS_PATH,
      label: hubPageName('notifications'),
      icon: 'ti-bell',
      words: m.inbox_lead(),
      also: m.search_page_notifications(),
    },
  ];
}

/** An entry of the hub: its short name (the same in every language), what it is and where it leads. */
interface HubEntry {
  key: HubScope;
  logo: HubLogo;
  name: string;
  /** Words it is found by too, from their start: the area's own name ("Administration"), "Settings" for Account. */
  words: string[];
  desc: string;
  href: string;
  here: boolean;
}

/** The hub's entries in the order of the apps menu. */
function hubEntries({ current, homeHref, accountHref, adminHref }: HubLinks): HubEntry[] {
  const entries: HubEntry[] = [
    {
      key: 'hub',
      logo: 'start',
      name: m.switcher_hub(),
      words: [],
      desc: m.search_hub_desc(),
      href: homeHref,
      here: current === 'home',
    },
    {
      key: 'account',
      logo: 'account',
      name: m.switcher_account(),
      words: [sectionName('account'), m.search_account_word()],
      desc: m.search_account_desc(),
      href: accountHref,
      here: current === 'account',
    },
  ];
  if (adminHref !== null)
    entries.push({
      key: 'admin',
      logo: 'admin',
      name: m.switcher_admin(),
      words: [sectionName('admin')],
      desc: m.search_admin_desc(),
      href: adminHref,
      here: current === 'admin',
    });
  return entries;
}

/** `title` split around the first match of `q` (case-insensitive). */
export function marked(title: string, q: string): Pick<SearchRow, 'pre' | 'hit' | 'post'> {
  const at = q ? title.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return { pre: title, hit: '', post: '' };
  return { pre: title.slice(0, at), hit: title.slice(at, at + q.length), post: title.slice(at + q.length) };
}

function listOf(names: string[], lang: string): string {
  try {
    return new Intl.ListFormat(lang, { type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

export function searchValues(s: HubSearch, ctx: SearchContext): SearchView {
  const q = s.q.trim();
  const lower = q.toLowerCase();
  const found = (text: string) => text.toLowerCase().includes(lower);
  const idle = !q;
  const blank = {
    text: '',
    href: '',
    here: false,
    logo: null,
    appIcon: null,
    icon: null,
    initials: null,
    meta: '',
  } satisfies Partial<SearchRow>;
  let n = 0;
  const row = (r: Omit<SearchRow, 'n' | 'selected'>): SearchRow => {
    const at = n++;
    return { ...r, n: at, selected: s.idx === at };
  };

  const recent = idle
    ? s.recent.map((text) => row({ ...blank, kind: 'recent', text, pre: text, hit: '', post: '' }))
    : [];

  type Found = Omit<SearchRow, 'n' | 'selected'>;
  const groups: SearchGroup[] = [];
  const push = (key: string, title: string, rows: Found[], rest: number, more: (k: number) => string) => {
    if (rows.length) groups.push({ key, title, more: rest > 0 ? more(rest) : null, rows: rows.map(row) });
  };
  /** A group of the hub's own hits: all of them in the chosen scope, otherwise the first ones and "n more". */
  const pushHub = (key: string, title: string, rows: Found[]) => {
    const shown = s.scope === EVERYWHERE ? rows.slice(0, PER_GROUP) : rows;
    push(key, title, shown, rows.length - shown.length, (k) => m.search_more_hub({ n: k }));
  };

  const shown = shownEntries(ctx.apps);
  const entries = hubEntries(ctx.hub);
  if (!idle && s.looksIn('hub')) {
    const entryRow = (e: HubEntry): Found => ({
      ...blank,
      kind: 'entry',
      ...marked(e.name, q),
      meta: e.desc,
      href: e.href,
      here: e.here,
      logo: e.logo,
    });
    const appRow = (a: ShownEntry): Found => ({
      ...blank,
      kind: 'app',
      ...marked(a.name, q),
      meta: a.description,
      href: a.url,
      appIcon: a.icon,
    });
    // By name first: what an entry is found by otherwise must not come before an app ("Konto" before "Kontakte").
    const byWord = (e: HubEntry) => !found(e.name) && e.words.some((w) => w.toLowerCase().startsWith(lower));
    pushHub('apps', m.search_group_apps(), [
      ...entries.filter((e) => found(e.name)).map(entryRow),
      ...shown.filter((a) => found(a.name)).map(appRow),
      ...entries.filter(byWord).map(entryRow),
    ]);
  }
  for (const { key, name } of entries) {
    if (idle || !s.looksIn(key)) continue;
    const pages = pagesOf(key).filter((p) => found(p.label) || found(p.words) || found(p.also ?? ''));
    pushHub(
      key,
      name,
      pages.map((p) => ({
        ...blank,
        kind: 'page',
        ...marked(p.label, q),
        meta: p.words,
        href: ctx.hub.pageHref(p.route),
        icon: p.icon,
      })),
    );
  }
  const late: string[] = [];
  for (const app of idle ? [] : s.searchable()) {
    const result = s.results[app.key];
    if (result?.state === 'late') late.push(app.name);
    if (result?.state !== 'done') continue;
    const hits = result.hits.slice(0, PER_GROUP);
    push(
      app.key,
      app.name,
      hits.map((h) => ({
        ...blank,
        kind: 'hit',
        ...marked(h.title, q),
        meta: h.detail ?? '',
        href: h.url,
        icon: h.initials ? null : (HIT_ICONS[h.icon ?? ''] ?? 'ti-file'),
        initials: h.initials,
      })),
      Math.max(result.total, result.hits.length) - hits.length,
      (k) => m.search_more({ n: k }),
    );
  }

  const pending = !idle && s.searchable().some((a) => s.results[a.key]?.state === 'pending');
  const rows = idle ? recent : groups.flatMap((g) => g.rows);
  const scopes: SearchScope[] = [
    { key: EVERYWHERE, label: m.search_all(), logo: null, icon: null },
    ...entries.map((e) => ({ key: e.key, label: e.name, logo: e.logo, icon: null })),
    ...shown.filter((a) => a.search).map((a) => ({ key: a.key, label: a.name, logo: null, icon: a.icon })),
  ].map((x) => ({ ...x, on: s.scope === x.key }));
  const scoped = s.scope !== EVERYWHERE;
  const scopeName = scopes.find((x) => x.on)?.label ?? m.search_all();
  return {
    idle,
    recent,
    groups,
    rows,
    none: !idle && !pending && !groups.length,
    noneTitle: m.search_none_title({ q }),
    noneText: scoped ? m.search_none_text() : m.search_none_text_all(),
    late: late.length
      ? late.length === 1
        ? m.search_late_one({ app: late[0] ?? '' })
        : m.search_late_many({ apps: listOf(late, ctx.lang) })
      : null,
    scopes,
    scoped,
    placeholder: scoped ? m.search_placeholder_in({ scope: scopeName }) : m.search_placeholder(),
    scopeLabel: m.search_scope_in({ scope: scopeName }),
    active: s.idx >= 0 && s.idx < rows.length ? s.idx : -1,
  };
}

/** What a click on a row needs from the field or the screen around it. */
export interface RowActions {
  /** The focus into the search field. */
  focus: () => void;
  /** Closes the popover (desktop) or the search screen (phone). */
  close: () => void;
  /** Opens an address of the hub in place. */
  go: (href: string) => void;
}

/**
 * A click on a row. A recent search goes into the field. A hit is remembered; an app's address is the browser's to
 * open. An entry or a page of the hub opens in place on a plain click, the search empty again – with a modifier key
 * the browser follows the link –, and the entry that is open only closes the search, as in the apps menu.
 */
export function openRow(row: SearchRow, event: MouseEvent, s: HubSearch, on: RowActions): void {
  if (row.kind === 'recent') {
    event.preventDefault();
    s.setQuery(row.text);
    on.focus();
    return;
  }
  s.remember();
  if (row.kind !== 'entry' && row.kind !== 'page') return;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (row.here) return on.close();
  // Here too, not only with the new address: the hit may be the page that is open.
  s.reset();
  on.go(row.href);
}

/**
 * Escape on the buttons and the scopes around the search `field` (its own keys: {@link searchKey}) closes the open
 * search; while it is closed the key is the page's.
 */
export function escapeAround(
  s: HubSearch,
  field: () => HTMLElement | undefined,
  close: () => void,
): Attachment<HTMLElement> {
  return (node) => {
    function onkeydown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.target === field() || !(s.open || s.screen)) return;
      event.preventDefault();
      // The layout must not close anything else with the same press.
      event.stopPropagation();
      close();
    }
    node.addEventListener('keydown', onkeydown);
    return () => node.removeEventListener('keydown', onkeydown);
  };
}

/**
 * Keys in the search field: ↑/↓ mark a row (round), Enter opens the marked
 * one or the first hit, Escape empties the field first, then closes (on the
 * phone it leaves the search screen). Tab goes on to the field's buttons and
 * the scopes; the desktop popover closes once the focus leaves the search.
 */
export function searchKey(event: KeyboardEvent, s: HubSearch, v: SearchView, idBase: string, mobile: boolean): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    // The layout must not close anything else with the same press.
    event.stopPropagation();
    if (mobile) return s.closeScreen();
    if (s.q) return s.clear();
    s.close();
    (event.target as HTMLElement | null)?.blur();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!v.rows.length) return;
    event.preventDefault();
    s.move(event.key === 'ArrowDown' ? 1 : -1, v.rows.length);
    queueMicrotask(() => document.getElementById(`${idBase}-${s.idx}`)?.scrollIntoView?.({ block: 'nearest' }));
    return;
  }
  if (event.key === 'Delete' && v.idle && v.active >= 0) {
    const row = v.rows[v.active];
    if (row?.kind === 'recent') {
      event.preventDefault();
      s.forget(row.text);
    }
    return;
  }
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    const n = v.active >= 0 ? v.active : v.idle ? -1 : 0;
    if (n >= 0 && v.rows[n]) document.getElementById(`${idBase}-${n}`)?.click();
  }
}
