/**
 * The search across apps in the header (desktop: the field and its popover;
 * mobile: the search screen), canvas "Startseite" and docs/app-contract.md ›
 * Search across apps.
 *
 * The apps are what the user sees of them: an app with entries is its
 * entries, each like an app of its own (`shownEntries`). Where it looks
 * (`scope`): everywhere or in one app. Everywhere it finds the user's apps by
 * name and the hub's own pages (settings; administration for administrators)
 * by name and description – at once, in the browser – and asks every app
 * with `search` (`GET search/<slug>`, an entry with `&entry=<id>`) in
 * parallel, shortly after the last keystroke ({@link DEBOUNCE_MS}); each
 * app's group shows as soon as it answers, three hits and "n more in the
 * app". An app that does not answer (503 or no connection) is named below the
 * hits. A newer search
 * cancels the requests of the one before. The field takes at most
 * {@link MAX_QUERY_CHARS} characters ({@link limitQuery}), so the apps are
 * asked with exactly what the user sees. When
 * the user's apps change (`appsChanged`), a scope whose app is gone falls
 * back to everywhere and the current text asks the apps it did not ask yet.
 *
 * Without text the popover shows the recent searches ({@link RECENT_MAX}, in
 * this browser per account, `localStorage`) or a hint. The arrow keys move
 * over the rows (recent searches, otherwise the hits in order), Enter opens
 * the marked one or the first hit, Escape empties the field, then closes.
 */
import { api, ApiError, type IconName } from '@roedy/ui';
import { shownEntries, type HomeApp, type ShownEntry } from '#lib/apps.ts';
import { m } from '#lib/paraglide/messages.js';
import { panelGroups, type PanelRoute } from '#lib/settings-nav.ts';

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
/** Hits shown per group. */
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
  /** `all` or an app's (entry's) `key`. */
  scope = $state('all');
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
  #timer: ReturnType<typeof setTimeout> | null = null;
  #abort: AbortController | null = null;
  /** The text and the apps the last `#schedule` asked (`#asking`), so that an unchanged list asks nobody again. */
  #asked = '';

  constructor(apps: () => HomeApp[], user: () => string | null) {
    this.#apps = apps;
    this.#user = user;
  }

  /** The apps (entries) asked in the current scope. */
  searchable(): ShownEntry[] {
    return shownEntries(this.#apps()).filter((e) => e.search && (this.scope === 'all' || this.scope === e.key));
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

  /** The user's apps changed: drops a scope whose app is gone, asks the apps the current text did not ask yet. */
  appsChanged(): void {
    if (this.scope !== 'all' && !shownEntries(this.#apps()).some((e) => e.search && e.key === this.scope)) {
      this.scope = 'all';
      this.idx = -1;
    }
    if (this.#asking().key !== this.#asked) this.#schedule();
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
    this.#abort?.abort();
    this.#abort = null;
    const { q, apps, key } = this.#asking();
    this.#asked = key;
    this.results = Object.fromEntries(apps.map((a): [string, AppResult] => [a.key, { state: 'pending' }]));
    if (!apps.length) return;
    this.#timer = setTimeout(() => this.#run(q, apps), DEBOUNCE_MS);
  }

  #run(q: string, apps: ShownEntry[]): void {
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
          this.results[app.key] =
            error instanceof ApiError && error.status === 404
              ? { state: 'done', hits: [], total: 0 }
              : { state: 'late' };
        });
    }
  }
}

// ---- Values for the view ----

/** A row the arrow keys reach. */
export interface SearchRow {
  /** Position among the rows (`idx`). */
  n: number;
  kind: 'recent' | 'app' | 'page' | 'hit';
  /** The title around the match: `pre`, the match itself, `post`; a recent search is `pre` only. */
  pre: string;
  hit: string;
  post: string;
  meta: string;
  /** Recent search: the text. */
  text: string;
  /** Where the row leads: an app's address (`external`), a hub page (`route`). */
  href: string;
  route: PanelRoute | null;
  /** An app's icon (address); the symbol or initials of a hit. */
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
  /** `all` or an app's (entry's) `key`. */
  key: string;
  label: string;
  /** An app's (entry's) icon (address); `null` for "Everywhere". */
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
  /** Name of the scope button: "Search in: Everywhere". */
  scopeLabel: string;
  /** Index of the marked row among `rows`, `-1` for none. */
  active: number;
}

export interface SearchContext {
  apps: HomeApp[];
  isAdmin: boolean;
  /** The hub's language, for the list of late apps. */
  lang: string;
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
  const idle = !q;
  const blank = {
    text: '',
    href: '',
    route: null,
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

  const groups: SearchGroup[] = [];
  const push = (
    key: string,
    title: string,
    rows: Omit<SearchRow, 'n' | 'selected'>[],
    total: number,
    more: (k: number) => string,
  ) => {
    if (!rows.length) return;
    const shown = rows.slice(0, PER_GROUP);
    const rest = Math.max(total, rows.length) - shown.length;
    groups.push({ key, title, more: rest > 0 ? more(rest) : null, rows: shown.map(row) });
  };

  const shown = shownEntries(ctx.apps);
  if (!idle && s.scope === 'all') {
    const apps = shown.filter((a) => a.name.toLowerCase().includes(lower));
    push(
      'apps',
      m.search_group_apps(),
      apps.map((a) => ({
        ...blank,
        kind: 'app',
        ...marked(a.name, q),
        meta: a.description,
        href: a.url,
        appIcon: a.icon,
      })),
      apps.length,
      (k) => m.search_more_hub({ n: k }),
    );
    const pages = (['account', 'admin'] as const)
      .filter((section) => section === 'account' || ctx.isAdmin)
      .flatMap((section) =>
        panelGroups(section).flatMap((g) =>
          g.pages.map((p) => ({
            title: `${section === 'admin' ? m.search_prefix_admin() : m.search_prefix_account()} › ${p.label}`,
            desc: p.desc,
            route: p.route,
            icon: p.icon,
          })),
        ),
      )
      .filter((p) => p.title.toLowerCase().includes(lower) || p.desc.toLowerCase().includes(lower));
    push(
      'pages',
      m.search_group_pages(),
      pages.map((p) => ({ ...blank, kind: 'page', ...marked(p.title, q), meta: p.desc, route: p.route, icon: p.icon })),
      pages.length,
      (k) => m.search_more_hub({ n: k }),
    );
  }
  const late: string[] = [];
  for (const app of idle ? [] : s.searchable()) {
    const result = s.results[app.key];
    if (result?.state === 'late') late.push(app.name);
    if (result?.state !== 'done') continue;
    push(
      app.key,
      app.name,
      result.hits.map((h) => ({
        ...blank,
        kind: 'hit',
        ...marked(h.title, q),
        meta: h.detail ?? '',
        href: h.url,
        icon: h.initials ? null : (HIT_ICONS[h.icon ?? ''] ?? 'ti-file'),
        initials: h.initials,
      })),
      result.total,
      (k) => m.search_more({ n: k }),
    );
  }

  const pending = !idle && s.searchable().some((a) => s.results[a.key]?.state === 'pending');
  const rows = idle ? recent : groups.flatMap((g) => g.rows);
  const scopes: SearchScope[] = [
    { key: 'all', label: m.search_all(), icon: null, on: s.scope === 'all' },
    ...shown.filter((a) => a.search).map((a) => ({ key: a.key, label: a.name, icon: a.icon, on: s.scope === a.key })),
  ];
  const scopeName = scopes.find((x) => x.on)?.label ?? m.search_all();
  return {
    idle,
    recent,
    groups,
    rows,
    none: !idle && !pending && !groups.length,
    noneTitle: m.search_none_title({ q }),
    noneText: s.scope === 'all' ? m.search_none_text_all() : m.search_none_text(),
    late: late.length
      ? late.length === 1
        ? m.search_late_one({ app: late[0] ?? '' })
        : m.search_late_many({ apps: listOf(late, ctx.lang) })
      : null,
    scopes,
    scoped: s.scope !== 'all',
    scopeLabel: m.search_scope_in({ scope: scopeName }),
    active: s.idx >= 0 && s.idx < rows.length ? s.idx : -1,
  };
}

/**
 * Keys in the search field: ↑/↓ mark a row (round), Enter opens the marked
 * one or the first hit, Escape empties the field first, then closes (on the
 * phone it leaves the search screen), Tab closes the desktop popover.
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
  if (event.key === 'Tab' && !mobile) return s.close();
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
