/**
 * Administration › Audit log against `admin/audit`: search, areas with counts (several at once), entries by day,
 * export and retention.
 *
 * Texts, icons and counts come ready-made from the server in the administrator's language; only the days (`auditDays`)
 * and times are built here, from `at` (UTC, RFC 3339) in the account's time zone, time format and language. The search
 * only goes out after a typing pause: on the server it reads all rows of the retention period and counts towards a
 * per-administrator limit. The export is `POST` and loads the file via `fetch`; the toast counts the file's lines. It
 * is itself logged, so the list loads again afterwards, as it does after a changed retention period.
 *
 * Request sequencing: every list request (first page, further pages) belongs to a generation (`#seq`); a newer
 * `load()` supersedes the running one (its response is dropped and the request aborted), a further page that comes back
 * after a change of area or search is dropped too, and nothing writes state after `dispose()`.
 *
 * Loading: until a list has come once (`ready`) there is nothing to show; a failure then takes the whole page. When
 * area or search change, the previous list with its counts stays until the response. If that fails, the card stands in
 * the entries' place and the counts are unknown; filters and retention stay. A failure stays on show until a list
 * comes, "Try again" busy meanwhile (`retrying`). Further pages are loaded only by the button below the last day. The
 * retention is loaded on its own (`Aside`): a failure shows on its card alone. Once the hub writes in another language,
 * the entries shown are loaded again in place (`renew`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/audit.svelte.ts`) with the area `apps`, several areas at once, the
 * year on days of another year, and the hub's errors (429 `rate_limited`, 422 `export_too_large`).
 */
import { lostAccess } from '#lib/access.ts';
import {
  api,
  apiBlob,
  failText,
  formatNumber,
  formatTime,
  type IconName,
  isApiError,
  isIconName,
  loadFailText,
  Loading,
  network,
  retryAfter,
  ui,
  waitText,
} from '@roedy/ui';
import { downloadBlob } from '#lib/download.ts';
import { dayLabel, dayNumber, exportName, isoDate, type AuditTime } from '#lib/audit-time.ts';
import { Aside, Failure, Retry } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { placeSources, type PlaceSource } from '#lib/place-source.ts';

export type AuditCat = 'login' | 'users' | 'apps' | 'settings' | 'system';
export type KeepDays = 30 | 90 | 365;

/** Entry from `GET admin/audit`; `act` follows `who`, `at` in UTC. */
export interface AuditEntry {
  id: number;
  at: string;
  cat: AuditCat;
  icon: string;
  who: string;
  act: string;
  meta: string;
  warn: boolean;
}

/** What the search finds, in all areas and in each. */
export type AuditCounts = Record<'all' | AuditCat, number>;

/** Response of `GET admin/audit`. */
export interface AuditData {
  entries: AuditEntry[];
  counts: AuditCounts;
  /** Every entry the log holds, whatever the search and the areas. */
  total: number;
  /** `before` of the next page; `null` on the last one. */
  next: number | null;
  /** Whom to credit for the places of the page's sign-ins (GeoIP). */
  place_sources?: unknown;
}

/** The areas in display order, as the server counts them. */
export const AUDIT_CATS: readonly { cat: AuditCat; label: () => string; icon: IconName }[] = [
  { cat: 'login', label: m.audit_cat_login, icon: 'ti-login-2' },
  { cat: 'users', label: m.audit_cat_users, icon: 'ti-users' },
  { cat: 'apps', label: m.audit_cat_apps, icon: 'ti-grid-dots' },
  { cat: 'settings', label: m.audit_cat_settings, icon: 'ti-settings' },
  { cat: 'system', label: m.audit_cat_system, icon: 'ti-server' },
];

/** Selectable retention periods (the server's `KEEP_CHOICES`), each as a choice and in a sentence ("one year"). */
export const AUDIT_KEEP: readonly { days: KeepDays; label: () => string; period: () => string }[] = [
  { days: 30, label: m.audit_keep_30, period: m.audit_keep_30 },
  { days: 90, label: m.audit_keep_90, period: m.audit_keep_90 },
  { days: 365, label: m.audit_keep_365, period: m.audit_keep_year },
];

/** Typing pause of the search in milliseconds; every search reads all rows on the server. */
export const AUDIT_SEARCH_DELAY = 400;

const LIST = 'admin/audit';
const EXPORT = 'admin/audit/export';
const RETENTION = 'admin/audit/retention';

/** Entries per page, as the server sends them unless it is asked for a number. */
const PAGE = 100;

/** Path of the request; empty values are left out, several areas are separated by commas. */
export function auditPath(
  base: string,
  cats: readonly AuditCat[],
  q: string,
  before: number | null = null,
  limit = PAGE,
): string {
  const query: string[] = [];
  if (cats.length) query.push(`cat=${cats.join(',')}`);
  if (q) query.push(`q=${encodeURIComponent(q)}`);
  if (before !== null) query.push(`before=${before}`);
  if (limit !== PAGE) query.push(`limit=${limit}`);
  return query.length ? `${base}?${query.join('&')}` : base;
}

/**
 * Entries in the exported CSV: the server ends every line with CRLF and puts every field in quotation marks (`""`
 * inside), so line ends outside quotation marks count the lines; the first one is the header.
 */
export function csvRows(csv: string): number {
  let lines = 0;
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv.charCodeAt(i);
    if (c === 34) quoted = !quoted;
    else if (c === 10 && !quoted) lines++;
  }
  return Math.max(0, lines - 1);
}

/** "1 entry", "1,284 entries". */
export function entriesText(n: number): string {
  return n === 1 ? m.log_n1() : m.log_nn({ n: formatNumber(n) });
}

// --- State ------------------------------------------------------------------

/** Text of the error toast of the export: its own limits first. */
function exportFailText(error: unknown): string {
  if (isApiError(error, 422, 'export_too_large')) return m.audit_export_too_large();
  if (isApiError(error, 429)) return m.error_limit({ wait: waitText(retryAfter(error)) });
  return failText(error);
}

export class AuditPage {
  /** Search input; the search runs after the typing pause. */
  q = $state('');
  /** The chosen areas; none means all. */
  cats = $state.raw<readonly AuditCat[]>([]);
  entries = $state.raw<AuditEntry[]>([]);
  /** Counts at the areas; `null` while unknown: before the first list and after a failure. */
  counts = $state.raw<AuditCounts | null>(null);
  total = $state(0);
  /** `before` of the next page; `null` on the last one. */
  next = $state<number | null>(null);
  /** Whom to credit for the places of the pages loaded (`place_sources`). */
  placeSources = $state.raw<PlaceSource[]>([]);
  /** A list has come once: from then on filters and retention show, whatever happens to the entries. */
  ready = $state(false);
  /** A request for the first page is running. */
  loading = $state(false);
  loadingMore = $state(false);
  /** Whether a load takes longer than the skeleton's delay. */
  readonly pace = new Loading();
  readonly #failure = new Failure();
  /** Reason of the last failure, until a list comes; `null` = no error. */
  readonly error = $derived(this.#failure.text || null);
  exporting = $state(false);
  /** The retention period. */
  readonly keep = new Aside(() =>
    api<{ days: KeepDays }>('GET', RETENTION).then(
      ({ days }) => days,
      (error: unknown) => {
        // After leaving the page the account is not loaded again: it would land on the next page.
        if (!this.#disposed) lostAccess(error);
        throw error;
      },
    ),
  );

  /** The first load and "Try again". */
  readonly #retry = new Retry();
  /** Search text of the shown list (or the one on its way); the input may already be further. */
  #sent = '';
  /** The areas of the shown list; newly chosen ones apply to it only with their answer. */
  #shown = $state.raw<readonly AuditCat[]>([]);
  /** Generation of the list: every `load()` counts up, older responses are dropped. */
  #seq = 0;
  /** Aborts the list requests of the current generation (on the next `load()` and on `dispose()`). */
  #abort: AbortController | null = null;
  /** The running `load()`, for the export that waits for it. */
  #current: Promise<void> = Promise.resolve();
  /** The latest load is that of `renew`. */
  #renewing = false;
  /** It has failed: the entries shown are still from before. */
  #due = false;
  /** The latest further page (`more`). */
  #paging: Promise<void> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** The list shows more than its first page. */
  #further = false;
  #saving = false;
  #disposed = false;

  open(): void {
    if (this.#disposed) return;
    void this.retry();
    void this.keep.load();
  }

  dispose(): void {
    this.#disposed = true;
    this.#stopTimer();
    this.#abort?.abort();
    this.#abort = null;
    this.keep.dispose();
  }

  #stopTimer(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** How many entries the search and the areas of the shown list leave; `null` while unknown. */
  get found(): number | null {
    const counts = this.counts;
    if (!counts) return null;
    return this.#shown.length ? this.#shown.reduce((n, cat) => n + counts[cat], 0) : counts.all;
  }

  /** A search or areas are set. */
  get filtered(): boolean {
    return this.q.trim() !== '' || this.cats.length > 0;
  }

  /** The card of the failure waits for the answer of a new attempt. */
  get retrying(): boolean {
    return this.error !== null && this.loading;
  }

  /** Loads the first page of the current selection; a later request supersedes a running one. */
  load(): Promise<void> {
    return this.#load(false);
  }

  /**
   * The hub writes in another language by now: loads the entries shown once more, along with a further page that is on
   * its way. They stay until the answer, or if none comes. A list on its way loads anew.
   */
  async renew(): Promise<void> {
    if (this.loading && !this.#renewing) return this.load();
    await this.#paging;
    // A search that is still to go out, or has gone out since, brings the new language by itself.
    const asked = this.#timer !== undefined || (this.loading && !this.#renewing);
    if (this.ready && this.error === null && !asked) return this.#load(true);
  }

  /**
   * The entries shown as the hub writes them now, without newer ones, which would move them. A search goes by what the
   * hub writes: it may find others in another language, and brings the newest of those, no fewer than there were.
   */
  async #again(signal: AbortSignal): Promise<AuditData> {
    const [first] = this.entries;
    const wanted = Math.max(this.entries.length, PAGE);
    const entries: AuditEntry[] = [];
    let sources: PlaceSource[] = [];
    let before = first && !this.#sent ? first.id + 1 : null;
    for (;;) {
      const path = auditPath(LIST, this.cats, this.#sent, before, wanted - entries.length);
      const data = await api<AuditData>('GET', path, undefined, { signal });
      entries.push(...data.entries);
      sources = placeSources(data.place_sources, sources);
      before = data.next;
      // The server cuts a page that is too long.
      if (before === null || entries.length >= wanted) return { ...data, entries, place_sources: sources };
    }
  }

  #load(renew: boolean): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    this.#stopTimer();
    const seq = ++this.#seq;
    this.#abort?.abort();
    const { signal } = (this.#abort = new AbortController());
    const q = (this.#sent = this.q.trim());
    const cats = this.cats;
    this.loading = true;
    this.#renewing = renew;
    this.#due = false;
    this.loadingMore = false;
    const run = (async () => {
      try {
        const data = await (renew
          ? this.#again(signal)
          : this.pace.run(api<AuditData>('GET', auditPath(LIST, cats, q), undefined, { signal })));
        if (seq !== this.#seq || this.#disposed) return;
        this.entries = data.entries;
        this.#shown = cats;
        this.counts = data.counts;
        this.total = data.total;
        this.next = data.next;
        this.placeSources = placeSources(data.place_sources);
        this.#further &&= renew;
        this.#failure.error = null;
        this.ready = true;
      } catch (error) {
        if (seq !== this.#seq || this.#disposed) return;
        lostAccess(error);
        if (renew) {
          this.#due = true;
          return;
        }
        this.#failure.error = error;
        // The previous list no longer applies.
        this.entries = [];
        this.counts = null;
        this.next = null;
        this.placeSources = [];
      } finally {
        if (seq === this.#seq && !this.#disposed) this.loading = false;
      }
    })();
    this.#current = run;
    return run;
  }

  /** The first load, and "Try again" on the card of a failed one: it stays, its button busy, until the answer. */
  async retry(): Promise<void> {
    await this.#retry.run(
      () => this.load(),
      () => !this.#disposed && this.error !== null,
    );
  }

  /**
   * The connection is back (`network.onReturn`): list and retention load again; what is on its way with nothing to show
   * yet is not dropped for that. A list with further pages stays as it is: only its first one would come back, under
   * the eyes of who reads further down. So does a list whose next page is on its way: that very answer may be what
   * brought the connection back. Only if `renew` has failed do the entries shown load once more.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.#retry.running) this.#retry.again();
    else if (this.error !== null) void this.retry();
    else if ((this.loading && !this.#renewing) || !(this.#further || this.loadingMore)) void this.load();
    else if (this.#due) void this.renew();
    // While a new period is being saved, the old one could still come back.
    if (!this.#saving) void this.keep.load(true);
  }

  /** Appends the next page; if a `load()` comes in between, the response is dropped. */
  more(): Promise<void> {
    const before = this.next;
    if (before === null || this.loading || this.loadingMore || this.#disposed) return Promise.resolve();
    return (this.#paging = this.#more(before));
  }

  async #more(before: number): Promise<void> {
    const seq = this.#seq;
    const signal = this.#abort?.signal;
    this.loadingMore = true;
    try {
      const data = await api<AuditData>(
        'GET',
        auditPath(LIST, this.cats, this.#sent, before),
        undefined,
        signal ? { signal } : {},
      );
      if (seq !== this.#seq || this.#disposed) return;
      this.entries = [...this.entries, ...data.entries];
      this.placeSources = placeSources(data.place_sources, this.placeSources);
      this.counts = data.counts;
      this.total = data.total;
      this.next = data.next;
      this.#further = true;
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      ui.toasts.error(loadFailText(error));
    } finally {
      if (seq === this.#seq && !this.#disposed) this.loadingMore = false;
    }
  }

  /** Search input; spaces at the edges do not change the search. */
  setQuery(value: string): void {
    this.q = value;
    this.#stopTimer();
    if (this.#disposed) return;
    if (value.trim() !== this.#sent) this.#timer = setTimeout(() => void this.load(), AUDIT_SEARCH_DELAY);
  }

  /** Chooses the areas; none means all. A pending search goes along. */
  setCats(cats: readonly AuditCat[]): void {
    if (cats.length === this.cats.length && cats.every((cat) => this.cats.includes(cat))) return;
    this.cats = cats;
    void this.load();
  }

  /** "Reset filters": all areas and no search, at once. */
  reset(): void {
    const changed = this.#sent !== '' || this.cats.length > 0;
    this.q = '';
    this.cats = [];
    this.#stopTimer();
    if (changed) void this.load();
  }

  /**
   * Waits until the list shows the current areas and search: a pending search goes out at once, a running load (and any
   * that supersedes it) is awaited, a failed list is loaded again. `false` if it still fails.
   */
  async #settled(): Promise<boolean> {
    if (this.error !== null && !this.loading && this.#timer === undefined) await this.load();
    while (!this.#disposed && (this.#timer !== undefined || this.loading)) {
      await (this.#timer !== undefined ? this.load() : this.#current);
    }
    return !this.#disposed && this.error === null;
  }

  /**
   * "Export as CSV". A pending or running search goes first: the file applies to the list that is shown. The count in
   * the toast comes from the file itself: an entry written between list and export is in the file but not in the list's
   * counts.
   */
  async exportCsv(tz: string): Promise<void> {
    if (this.exporting || this.#disposed) return;
    this.exporting = true;
    try {
      if (!(await this.#settled())) return;
      const blob = await apiBlob('POST', auditPath(EXPORT, this.cats, this.#sent));
      const n = csvRows(await blob.text());
      // After leaving the page neither file nor toast: they would land on the next page.
      if (this.#disposed) return;
      if (!downloadBlob(exportName(Date.now(), tz), blob)) ui.toasts.error(m.error_act());
      else ui.toasts.show(n === 1 ? m.audit_exported_one() : m.audit_exported({ n: formatNumber(n) }), 'ti-download');
      // The export is itself an entry.
      void this.load();
    } catch (error) {
      if (this.#disposed) return;
      lostAccess(error);
      ui.toasts.error(exportFailText(error));
    } finally {
      this.exporting = false;
    }
  }

  /**
   * Chooses the retention period; it applies at once. Clicks while saving do not count, otherwise the server could see
   * the last choice before the second-to-last.
   */
  async setKeep(days: KeepDays): Promise<void> {
    const before = this.keep.value;
    if (before === null || days === before || this.#saving || this.#disposed) return;
    this.#saving = true;
    // A load still on its way must not undo the choice.
    this.keep.drop();
    this.keep.value = days;
    try {
      await api('PUT', RETENTION, { days });
      if (this.#disposed) return;
      ui.toasts.show(m.audit_keep_saved(), 'ti-history');
      // The change is itself an entry.
      void this.load();
    } catch (error) {
      // After leaving the page neither rollback nor toast nor `lostAccess()`: they would land on the next page.
      if (this.#disposed) return;
      this.keep.value = before;
      ui.toasts.error(failText(error));
      // The hub may have saved it all the same, and only its answer got lost. A lost connection loads on its return.
      if (!lostAccess(error) && !network.offline) void this.keep.load(true);
    } finally {
      this.#saving = false;
    }
  }
}

// --- Entries by day -----------------------------------------------------------

export interface AuditRow {
  id: number;
  icon: IconName;
  /** Who did what, one sentence. */
  text: string;
  time: string;
  /** Name of the area. */
  area: string;
  /** Address and place, or what the entry is about; may be empty. */
  meta: string;
  /** Refused or urgent: its tile is red. */
  warn: boolean;
}

export interface AuditDay {
  /** The date (`YYYY-MM-DD`). */
  key: string;
  label: string;
  today: boolean;
  rows: AuditRow[];
}

/** Name of an area; an unknown one (newer server) shows its key. */
function areaLabel(cat: string): string {
  return AUDIT_CATS.find((area) => area.cat === cat)?.label() ?? cat;
}

/**
 * The days of the list. The server sorts by `id`; if the server clock jumps back, a day must still appear only once.
 */
export function auditDays(entries: readonly AuditEntry[], time: AuditTime): AuditDay[] {
  const days: AuditDay[] = [];
  const today = dayNumber(time.now, time);
  for (const e of entries) {
    const at = Date.parse(e.at);
    const key = isoDate(at, time.tz);
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = { key, label: dayLabel(at, time), today: dayNumber(at, time) === today, rows: [] };
      days.push(day);
    }
    day.rows.push({
      id: e.id,
      icon: isIconName(e.icon) ? e.icon : 'ti-history',
      text: e.who + e.act,
      time: formatTime(at, undefined, time.tz),
      area: areaLabel(e.cat),
      meta: e.meta,
      warn: e.warn,
    });
  }
  return days;
}
