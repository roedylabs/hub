/**
 * The signed-in user's notifications as the frame's bell (`bell.ts`) and the
 * hub's page with all of them (`/hub/start/notifications`) show them: one list
 * per document, so that both have the same rows and the same number at any time
 * and the hub is asked once (docs/app-contract.md › Notification bell). Plain
 * TypeScript without dependencies at runtime, like the frame it is part of.
 *
 * Who shows them connects (`connect`) and listens to what changes (`listen`).
 * The first one fetches `GET /api/v1/notifications` and follows the live
 * count (`live.ts`), the last one to leave ends that. The list holds the
 * newest ones, as many as the one who shows the most needs. It is fetched
 * again when a count comes while someone shows it or one that has grown
 * (something new to announce; at a full bell it need not grow for that), when
 * the tab is visible again or the connection is back with a list that is out
 * of date or older than 30 s, once the hub writes in another language
 * (`onNewLanguage`), and on `refresh`; otherwise a count only marks
 * it as out of date (`freshen`). So does a fetch that fails, which keeps the
 * list there is: while someone looks at it, one more follows by itself after
 * a moment, then it waits for the next occasion. It belongs to the account:
 * the hub's web app forgets it when that changes (`reset`); an app's page is
 * loaded anew after a sign-in.
 *
 * Reading and removing show at once and are taken back when the hub refuses
 * them. A count or a list from the hub that came meanwhile holds: which of
 * two is later cannot be told from outside, so where they differ the hub is
 * asked again – also where a count came during the fetch of a list. Only a
 * row whose removal is under way stays out of every list and its number until
 * the hub has answered; it keeps its place for the case that it comes back.
 *
 * What is sent names the account of the list. With someone else signed in by
 * now, in another tab for instance, the hub refuses it and the list starts
 * over, for them – as it does when another part of the frame finds out
 * (`onReplaced`). What is read names the session of the list as well: once
 * that is another one, nothing turns read, and the list is fetched anew.
 */
import { localPath, onNewLanguage, onReplaced, request } from './base.ts';
import { subscribe } from './live.ts';
import { fill, type BellMessages, type Locale } from './messages.ts';

export { localPath };

export const LIST_URL = '/api/v1/notifications';
export const READ_URL = '/api/v1/notifications/read';
/** The bell shows this many of the newest ones; no list is fetched for fewer. */
export const PAGE = 30;
/** The most the hub lists at once, which is also the most the bell holds: all of them. The oldest leaves for a new one. */
export const ALL = 200;
/** Data older than this is fetched again when someone looks at it. */
export const STALE_MS = 30_000;
/** How long after a fetch that failed the one more follows. */
export const ONCE_MORE_MS = 5_000;

/** The app that sent a notification (`null`: the hub). */
export interface NotificationApp {
  slug: string;
  name: string;
  icon: string | null;
}

/** A notification of `GET /api/v1/notifications`. */
export interface NotificationItem {
  id: string;
  app: NotificationApp | null;
  topic: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: number;
  read: boolean;
}

export interface NotificationList {
  /** The newest first. */
  items: NotificationItem[];
  unread: number;
  /** There are older ones. */
  more: boolean;
  /** The ID of the session the hub answered in; `null` if it does not say. */
  session: string | null;
  /** The ID of the account whose they are; `null` if the hub does not say. */
  account: string | null;
}

/** Why a list could not be fetched: the hub's error, or no answer at all (`status` `null`). */
export interface LoadFailure {
  kind: 'failed';
  status: number | null;
  body: Record<string, unknown>;
}

export type NotificationsView =
  | { kind: 'loading' }
  | LoadFailure
  | { kind: 'signed-out' }
  /** The newest ones, `limit` of them asked for; without `more` these are all. The rest as in `NotificationList`. */
  | ({ kind: 'ready'; limit: number } & Omit<NotificationList, 'unread'>);

/** What changed; without any of them a fetch has failed and the list stays. */
export interface NotificationsChange {
  /** Rows came, went or are unread again: to be drawn anew. Otherwise rows have at most turned read where they are. */
  list?: boolean;
  /** The number of unread ones is another one. */
  count?: boolean;
  /** Unread ones that arrived since the last list. */
  fresh?: NotificationItem[];
}

/** What one who shows the notifications needs. */
export interface NotificationsNeed {
  /** How many of the newest ones it shows; `PAGE` without it. */
  rows?: number;
  /** Whether it shows the list right now (not only the number): a new count then fetches it at once. */
  shown?: () => boolean;
}

function parseApp(value: unknown): NotificationApp | null {
  const app = value as Record<string, unknown> | null;
  if (typeof app?.slug !== 'string' || typeof app.name !== 'string') return null;
  return { slug: app.slug, name: app.name, icon: localPath(app.icon) };
}

/** The list of a `GET /api/v1/notifications` body; entries without the needed fields are left out. */
export function parseList(body: unknown): NotificationList | null {
  const b = body as Record<'notifications' | 'unread' | 'more' | 'session' | 'account', unknown> | null;
  if (!Array.isArray(b?.notifications)) return null;
  const items = b.notifications.flatMap((entry: Record<string, unknown> | null): NotificationItem[] => {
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
  const id = (value: unknown) => (typeof value === 'string' ? value : null);
  return { items, unread, more: b.more === true, session: id(b.session), account: id(b.account) };
}

/**
 * "Just now", "5 min", "3 h" (today), "Yesterday", a weekday within a week, else the date ("Nov 12": the hub keeps
 * them for 90 days, so that it needs no year). Day and time in full, `dateTime` of `time.ts`, are its tooltip.
 */
export function when(at: number, now: number, t: BellMessages, locale: Locale): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t.now;
  if (minutes < 60) return fill(t.minutes, { count: minutes });
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return fill(t.hours, { count: Math.floor(minutes / 60) });
  if (days === 1) return t.yesterday;
  if (days < 7) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(at);
    // German abbreviates with a period, which `Intl` leaves out of a weekday on its own ("Mo").
    return locale === 'de' ? `${weekday.replace(/\.$/, '')}.` : weekday;
  }
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(at);
}

/** The groups the notifications show in: today's, and the earlier ones. */
export function byDay(
  items: NotificationItem[],
  now: number,
): [today: NotificationItem[], earlier: NotificationItem[]] {
  const day = new Date(now).toDateString();
  const isToday = (n: NotificationItem) => new Date(n.createdAt).toDateString() === day;
  return [items.filter(isToday), items.filter((n) => !isToday(n))];
}

/** Where the hub's own notifications show what an app's show as the app: the entry, as in the apps menu, and the topic. */
const HUB_SOURCES = new Map<string, (t: BellMessages) => [entry: string, topic: string]>([
  ['security', (t) => [t.account, t.topicSecurity]],
  ['updates', (t) => [t.admin, t.topicUpdates]],
  ['apps', (t) => [t.admin, t.topicApps]],
  ['users', (t) => [t.admin, t.topicUsers]],
]);

/** Where a notification comes from: the app's name, of the hub's own "Account · Security"; empty if unknown. */
export function sourceOf(item: NotificationItem, t: BellMessages): string {
  return item.app?.name ?? HUB_SOURCES.get(item.topic)?.(t).join(' · ') ?? '';
}

/** Marks `what` as read, as long as the session of its `list` is the one signed in: else the hub refuses it (409). */
function postRead(
  what: { ids: string[] } | { all: true },
  { session, account }: Pick<NotificationList, 'session' | 'account'>,
  init: RequestInit = {},
) {
  const body = JSON.stringify(session === null ? what : { ...what, session });
  return request(READ_URL, { method: 'POST', body, ...init }, account);
}

/** The number of unread ones in the answer to reading them, else `null`. */
async function unreadOf(response: Response): Promise<number | null> {
  const { unread } = (await response.json()) as { unread?: unknown };
  return typeof unread === 'number' ? unread : null;
}

/**
 * The newest `rows` ones of `view`, or all there are; `null` for a list of fewer, or none. The list may hold more of
 * them, for one who shows more.
 */
export function newest(view: NotificationsView, rows: number): NotificationItem[] | null {
  return view.kind === 'ready' && (!view.more || view.limit >= rows) ? view.items.slice(0, rows) : null;
}

type Loaded = LoadFailure | { kind: 'signed-out' } | ({ kind: 'ready' } & NotificationList);

/** A removal the hub has not answered yet. */
interface Removal {
  /** The row in the list it was removed from: one fetched since may end before it. */
  item: NotificationItem;
  /** `#counted` as of the number that is without the row. */
  counted: number;
}

/** Loads the newest `limit` notifications, of `account` if there is a list of its already. */
async function loadList(limit: number, account: string | null): Promise<Loaded> {
  try {
    const response = await request(`${LIST_URL}?limit=${limit}`, {}, account);
    if (response.status === 401) return { kind: 'signed-out' };
    const body: unknown = await response.json().catch((error: unknown) => {
      // No JSON is an answer too; a body that breaks off is none.
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    const list = response.ok ? parseList(body) : null;
    if (list) return { kind: 'ready', ...list };
    return { kind: 'failed', status: response.status, body: (body ?? {}) as Record<string, unknown> };
  } catch {
    return { kind: 'failed', status: null, body: {} };
  }
}

export class Notifications {
  /** The list as the hub sent it, also with the rows whose removal is under way (`view` is without them). */
  #list: NotificationsView = { kind: 'loading' };
  #unread = 0;
  #failure: LoadFailure | null = null;
  #loadedAt = 0;
  #stale = false;
  #loading: Promise<void> | null = null;
  #again = false;
  /** The one more fetch after one that failed, until it is due. */
  #onceMore: ReturnType<typeof setTimeout> | undefined;
  /** How many the latest fetch asked for. */
  #asked = 0;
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
  /** Removals sent and not answered yet, by ID. */
  readonly #removing = new Map<string, Removal>();
  /** The IDs seen so far and the time of the newest one: what is neither is new; `null` before the first list. */
  #seen: { ids: Set<string>; newest: number } | null = null;
  /** Counts `reset`: an answer to a request from before it is dropped. */
  #generation = 0;
  readonly #listeners = new Set<(change: NotificationsChange) => void>();
  readonly #needs = new Set<NotificationsNeed>();
  #unsubscribe: (() => void)[] = [];

  get view(): NotificationsView {
    const list = this.#list;
    if (list.kind !== 'ready' || this.#removing.size === 0) return list;
    return { ...list, items: list.items.filter((n) => !this.#removing.has(n.id)) };
  }

  /** How many are unread, also among those the list does not hold. */
  get unread(): number {
    return this.#unread;
  }

  /** Whose list this is, as far as that is known. */
  get #account(): string | null {
    return this.#list.kind === 'ready' ? this.#list.account : null;
  }

  /** Why the latest fetch failed, also while the list before it stays; `null` after one that worked. */
  get failure(): LoadFailure | null {
    return this.#failure;
  }

  /** Calls `listener` with every change; returns how to stop. Connecting is another matter (`connect`). */
  listen(listener: (change: NotificationsChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Keeps the notifications up to date for one who shows them, as `need` says; returns how to leave. After a time
   * without anyone the list there was shows until the hub has answered.
   */
  connect(need: NotificationsNeed): () => void {
    const first = this.#needs.size === 0;
    this.#needs.add(need);
    if (first) {
      this.#unsubscribe = [
        subscribe(this.#onCount),
        onReplaced(this.#onReplaced),
        onNewLanguage(() => void this.refresh()),
      ];
      document.addEventListener('visibilitychange', this.#onVisible);
      addEventListener('online', this.#onVisible);
    }
    const rows = this.#rows();
    if (this.#loading) this.#again ||= first || rows > this.#asked;
    else if (!newest(this.#list, rows) || (first && this.#stale)) void this.refresh();
    else if (need.shown?.()) this.freshen();
    return () => {
      if (!this.#needs.delete(need) || this.#needs.size > 0) return;
      for (const stop of this.#unsubscribe.splice(0)) stop();
      document.removeEventListener('visibilitychange', this.#onVisible);
      removeEventListener('online', this.#onVisible);
      // Nobody hears of the counts from now on.
      this.#stale = true;
    };
  }

  /** Forgets everything (signed out, another account); who is connected then gets the list anew. */
  reset(): void {
    const generation = ++this.#generation;
    this.#list = { kind: 'loading' };
    this.#failure = null;
    this.#loadedAt = 0;
    this.#stale = false;
    this.#loading = null;
    this.#again = false;
    clearTimeout(this.#onceMore);
    this.#asked = 0;
    this.#removing.clear();
    this.#seen = null;
    this.#emit({ list: true, count: this.#setUnread(0) });
    // Not at once: signing out takes away those who show them. Nor if someone has asked for them since.
    setTimeout(() => {
      if (generation === this.#generation && this.#needs.size > 0 && this.#asked === 0) void this.refresh();
    });
  }

  /** Fetches the newest ones again (a call during a fetch fetches once more after it). */
  refresh(): Promise<void> {
    return this.#fetch();
  }

  /** `last`: no other follows by itself if this one fails. */
  #fetch(last = false): Promise<void> {
    if (this.#loading) {
      this.#again = true;
      return this.#loading;
    }
    clearTimeout(this.#onceMore);
    const [answered, counted, generation] = [this.#answered, this.#counted, this.#generation];
    const limit = this.#rows();
    this.#asked = limit;
    this.#loading = loadList(limit, this.#account).then((loaded) => {
      if (generation !== this.#generation) return;
      this.#loading = null;
      // Fetch once more instead: the server confirmed a change meanwhile that this list may lack, or someone came
      // meanwhile for whom it has too few rows, unlike the one there is.
      const rows = this.#rows();
      if (
        loaded.kind === 'ready' &&
        this.#list.kind === 'ready' &&
        (this.#answered !== answered || (newest(this.#list, rows) && !newest({ ...loaded, limit }, rows)))
      ) {
        this.#again = false;
        return this.refresh();
      }
      this.#loadedAt = Date.now();
      this.#failure = loaded.kind === 'failed' ? loaded : null;
      // A count came meanwhile: the list may be from before it.
      const overtaken = this.#counted !== counted;
      const change: NotificationsChange = {};
      // Everyone has left meanwhile: nobody hears of the counts after it.
      this.#stale = loaded.kind === 'failed' || overtaken || this.#needs.size === 0;
      if (loaded.kind === 'ready') {
        const { items, more, session, account } = loaded;
        this.#list = { kind: 'ready', items, more, limit, session, account };
        this.#lists += 1;
        change.list = true;
        change.count = this.#takeNumber(loaded, overtaken);
        change.fresh = this.#arrived(loaded.items);
      } else if (loaded.kind === 'signed-out') {
        this.#list = loaded;
        change.list = true;
        change.count = this.#setUnread(0);
      } else if (this.#list.kind !== 'ready') {
        // A failed refresh keeps what is shown.
        this.#list = loaded;
        change.list = true;
      }
      this.#emit(change);
      if (this.#again) {
        this.#again = false;
        return this.refresh();
      }
      // The number goes on by itself, and nothing else may ask for a while: the rows would no longer go with it.
      if (loaded.kind === 'failed' && this.#list.kind === 'ready' && !last)
        this.#onceMore = setTimeout(() => this.#inSight() && void this.#fetch(true), ONCE_MORE_MS);
    });
    return this.#loading;
  }

  /**
   * After an outage that was noticed at `since`: fetches the list again, unless one has come since or comes now – it is
   * fetched by itself as well, when the browser is back online or with a count.
   */
  async recover(since: number): Promise<void> {
    await this.#loading;
    if (this.#failure || this.#loadedAt <= since) await this.refresh();
  }

  /** Fetches the list again if it is out of date: someone looks at it now. */
  freshen(): void {
    if (this.#stale || Date.now() - this.#loadedAt > STALE_MS) void this.refresh();
  }

  /** "Try again" after the first fetch failed: loading anew. */
  retry(): Promise<void> {
    this.#list = { kind: 'loading' };
    this.#emit({ list: true });
    return this.refresh();
  }

  /** Marks one as read. The request outlives a navigation that follows (`keepalive`). */
  markRead(id: string): void {
    const { view } = this;
    const item = this.#find(id);
    if (view.kind !== 'ready' || !item || item.read) return;
    item.read = true;
    this.#emit({ count: this.#setUnread(Math.max(0, this.#unread - 1)) });
    const [counted, generation] = [this.#counted, this.#generation];
    const sent = ++this.#reads;
    // Failed: unread again, and the server's state. The count back as
    // well (a refresh that fails too keeps what is shown) – unless a
    // count from the server replaced the optimistic one meanwhile, or the
    // row is gone: one whose removal fails counts again as it comes back.
    const failed = () => {
      if (generation !== this.#generation) return;
      // A "Mark all as read" sent after it went through: read on the server anyway.
      if (item.read && this.#allReadUpTo < sent) {
        item.read = false;
        this.#takeBack(this.#counted === counted && this.#find(id) ? this.#unread + 1 : this.#unread);
      }
      void this.refresh();
    };
    void postRead({ ids: [id] }, view, { keepalive: true })
      .then(async (response) => {
        if (generation !== this.#generation) return;
        if (!response.ok) return failed();
        this.#answered += 1;
        const unread = await unreadOf(response);
        if (unread !== null) this.#serverCount(unread, counted, generation);
      })
      .catch(failed);
  }

  /** "Mark all as read". */
  async markAll(): Promise<void> {
    const view = this.view;
    if (view.kind !== 'ready') return;
    const flipped = view.items.filter((n) => !n.read);
    for (const item of flipped) item.read = true;
    const before = this.#unread;
    this.#emit({ count: this.#setUnread(0) });
    const sent = ++this.#reads;
    // What it covers: the rows shown and those whose removal is under way (one that fails comes back).
    const covered = new Set([...view.items.map((n) => n.id), ...this.#removing.keys()]);
    const [counted, lists, generation] = [this.#counted, this.#lists, this.#generation];
    // Failed: unread again what it marked, as long as no list from the server replaced it and no later
    // "Mark all as read" went through; then the server's state.
    const failed = () => {
      if (generation !== this.#generation) return;
      if (this.#lists === lists && this.#allReadUpTo < sent) {
        for (const item of flipped) item.read = false;
        // Rows removed meanwhile no longer count (one whose removal fails counts again as it comes back); a row
        // whose own read or removal failed meanwhile counts already.
        const gone = flipped.filter((n) => !this.#find(n.id)).length;
        this.#takeBack(this.#counted === counted ? this.#unread + before - gone : this.#unread);
      }
      void this.refresh();
    };
    try {
      const response = await postRead({ all: true }, view);
      const unread = response.ok ? await unreadOf(response) : null;
      if (unread === null) return failed();
      if (generation !== this.#generation) return;
      this.#answered += 1;
      this.#allReadUpTo = Math.max(this.#allReadUpTo, sent);
      this.#serverCount(unread, counted, generation);
      // Read again what a read that failed meanwhile showed as unread, also a row that may come back; newer ones
      // stay as they are.
      const rows = this.#list.kind === 'ready' ? this.#list.items : [];
      const stale = rows.filter((n) => !n.read && covered.has(n.id));
      for (const item of stale) item.read = true;
      if (stale.length > 0) this.#emit({});
    } catch {
      failed();
    }
  }

  /** Removes one: at once out of the list and every one fetched until the hub has answered. */
  async remove(id: string): Promise<void> {
    const item = this.#find(id);
    if (!item) return;
    const removal: Removal = { item, counted: this.#counted };
    this.#removing.set(id, removal);
    this.#emit({ list: true, count: !item.read && this.#setUnread(Math.max(0, this.#unread - 1)) });
    const generation = this.#generation;
    let gone = false;
    try {
      const response = await request(`${LIST_URL}/${encodeURIComponent(id)}`, { method: 'DELETE' }, this.#account);
      gone = response.ok || response.status === 404;
    } catch {
      // No answer: not gone, as far as this one knows.
    }
    if (generation !== this.#generation) return;
    // Whether the number there is went down for it. One that came since did not: the stream's or a read's, which may
    // or may not hold the row, or that of a list from after the removal.
    const without = removal.counted === this.#counted;
    this.#removing.delete(id);
    const list = this.#list;
    const row = list.kind === 'ready' ? list.items.find((n) => n.id === id) : undefined;
    const { read } = row ?? item;
    if (!gone) {
      // Back in its place, if the list still has it, and in the number; then the server's state.
      if (!read && (row || without)) this.#takeBack(without ? this.#unread + 1 : this.#unread);
      else if (row) this.#emit({ list: true });
      void this.refresh();
      return;
    }
    this.#answered += 1;
    if (list.kind === 'ready' && row) this.#list = { ...list, items: list.items.filter((n) => n !== row) };
    // That the number held a row which the list ends before was only likely (`#takeNumber`).
    if (read || (without && row)) return;
    // The server's state decides.
    void this.refresh();
  }

  /** Whether someone shows the list right now. */
  #inSight(): boolean {
    return [...this.#needs].some((need) => need.shown?.());
  }

  /** How many the one who shows the most needs. */
  #rows(): number {
    return Math.max(PAGE, ...[...this.#needs].map((need) => need.rows ?? PAGE));
  }

  /** The rows as they are shown. */
  #shown(): NotificationItem[] {
    const view = this.view;
    return view.kind === 'ready' ? view.items : [];
  }

  #find(id: string): NotificationItem | undefined {
    return this.#shown().find((n) => n.id === id);
  }

  #emit(change: NotificationsChange): void {
    for (const listener of this.#listeners) listener(change);
  }

  /** Sets the number of unread ones (none: every one is read); returns whether it is another one. */
  #setUnread(unread: number): boolean {
    const changed = unread !== this.#unread;
    this.#unread = unread;
    if (unread === 0) for (const item of this.#shown()) item.read = true;
    return changed;
  }

  /** Takes back what the hub refused: `unread` ones again, but at least the rows shown as such, whatever counts came. */
  #takeBack(unread: number): void {
    const shown = this.#shown().filter((n) => !n.read).length;
    this.#emit({ list: true, count: this.#setUnread(Math.max(unread, shown)) });
  }

  /**
   * Takes over the number of unread ones from a list just fetched, without the rows whose removal is under way;
   * returns whether it is another one. Where a count came during the fetch (`overtaken`) and says otherwise, that one
   * stays, and the hub is asked again.
   */
  #takeNumber(list: NotificationList, overtaken: boolean): boolean {
    // How many unread ones come after the end of the list. A row it lacks is taken for one of them if it is older than
    // the last one; any other the hub has no more.
    let older = list.unread - list.items.filter((n) => !n.read).length;
    const end = list.items.at(-1)?.createdAt ?? 0;
    const leaving = [...this.#removing.values()].filter(({ item }) => {
      const row = list.items.find((n) => n.id === item.id);
      return row ? !row.read : !item.read && item.createdAt <= end && older-- > 0;
    });
    const unread = Math.max(0, list.unread - leaving.length);
    if (overtaken && unread !== this.#unread) {
      this.#again = true;
      return this.#setUnread(this.#unread);
    }
    this.#counted += 1;
    for (const removal of leaving) removal.counted = this.#counted;
    return this.#setUnread(unread);
  }

  /** The count a read was answered with; a newer one came meanwhile: the server's state decides. */
  #serverCount(unread: number, counted: number, generation: number): void {
    if (generation !== this.#generation) return;
    if (this.#counted !== counted) return void this.refresh();
    this.#counted += 1;
    this.#emit({ count: this.#setUnread(unread) });
  }

  /** Those of `items` that arrived since the last list: unread, not seen yet and no older than what was there. */
  #arrived(items: NotificationItem[]): NotificationItem[] {
    const seen = this.#seen;
    const fresh = seen ? items.filter((n) => !n.read && !seen.ids.has(n.id) && n.createdAt >= seen.newest) : [];
    this.#seen = {
      ids: new Set([...(seen?.ids ?? []), ...items.map((n) => n.id)]),
      newest: Math.max(seen?.newest ?? 0, ...items.map((n) => n.createdAt)),
    };
    return fresh;
  }

  /**
   * Someone else is signed in in the place of `account`: also when nobody is shown here, there is someone after all, and
   * when it is not known yet whose the list is, the answer on its way may be from before.
   */
  readonly #onReplaced = (account: string) => {
    if (this.#account === null || account === this.#account) this.reset();
  };

  readonly #onVisible = () => {
    if (document.visibilityState === 'visible') this.freshen();
  };

  /**
   * Whether the oldest one there is to see may be unread: the last of the list or, where older ones follow, one of
   * those. Whether the bell is full the list does not tell: one that is hidden with its app has a place there too.
   */
  #oldestUnread(): boolean {
    const { view } = this;
    if (view.kind !== 'ready') return false;
    if (view.more) return this.#unread > view.items.filter((n) => !n.read).length;
    return view.items.at(-1)?.read === false;
  }

  /** A new count from the stream: the list changed somewhere. */
  readonly #onCount = (unread: number) => {
    this.#counted += 1;
    // The same number can be a new one too: at a full bell the oldest leaves for it, and may have counted as well.
    const grew = unread > this.#unread || (unread === this.#unread && this.#oldestUnread());
    this.#emit({ count: this.#setUnread(unread) });
    this.#stale = true;
    // Shown, or with something new to announce: fetch now.
    if (grew || this.#inSight()) void this.refresh();
  };
}

/** The document's one list. */
export const notifications = new Notifications();
