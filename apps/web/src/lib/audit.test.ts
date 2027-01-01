// Taken over from Roedy Mail (`apps/web/src/lib/audit.test.ts`) with the hub's areas, times and errors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import auditTexts from '../../../../crates/server/src/api/audit/texts.rs?raw';
import { dayLabel, exportName, untilNextDay, type AuditTime } from '#lib/audit-time.ts';
import {
  AUDIT_CATS,
  AUDIT_KEEP,
  AUDIT_SEARCH_DELAY,
  auditDays,
  auditPath,
  AuditPage,
  csvRows,
  entriesText,
  type AuditCounts,
  type AuditEntry,
} from '#lib/audit.svelte.ts';
import { downloadBlob } from '#lib/download.ts';
import { icons, ui } from '@roedy/ui';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

vi.mock('#lib/download.ts', () => ({ downloadBlob: vi.fn(() => true) }));

const TIME: AuditTime = { now: Date.parse('2026-11-05T12:00:00Z'), tz: 'Europe/Berlin', lang: 'en' };

function entry(id: number, at: string, over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id,
    at,
    cat: 'login',
    icon: 'ti-login-2',
    who: 'Alex Example',
    act: ' signed in',
    meta: '192.0.2.x',
    warn: false,
    ...over,
  };
}

const COUNTS: AuditCounts = { all: 8, login: 2, users: 2, apps: 1, settings: 1, system: 2 };
const FIRST = entry(12, '2026-11-05T09:26:00.000Z');

function data(entries: AuditEntry[] = [FIRST], next: number | null = null, counts: AuditCounts = COUNTS) {
  return { body: { entries, counts, total: 20, next } };
}

/** The export as the server writes it: BOM, header, one line per entry, CRLF, every field quoted. */
function csv(n: number) {
  const line = (fields: string[]) => `${fields.map((f) => `"${f.replaceAll('"', '""')}"`).join(';')}\r\n`;
  const rows = Array.from({ length: n }, (_, i) => line([FIRST.at, 'Sign-in', `Alex "${i}"`, 'signed in', '']));
  return { raw: `\u{feff}${line(['Time', 'Area', 'Who', 'What', 'Details'])}${rows.join('')}` };
}

type Answer = { status?: number; body?: unknown; raw?: string };

/** Response that only arrives on `release()`. */
function later(answer: Answer) {
  let release = () => {};
  const reply = () =>
    new Promise<Answer>((resolve) => {
      release = () => resolve(answer);
    });
  return { reply, release: () => release() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const loaded = (p: AuditPage) => vi.waitFor(() => expect(p.loading).toBe(false));

beforeEach(() => {
  prefs.set({ time_format: '24h', number_format: '1,234.56' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  ui.toasts.dismiss();
  prefs.reset();
  session.user = null;
});

describe('auditPath', () => {
  it('leaves out empty values', () => {
    expect(auditPath('admin/audit', [], '')).toBe('admin/audit');
  });

  it('names the areas, the search and the page', () => {
    expect(auditPath('admin/audit', ['apps'], 'é & B', 5)).toBe('admin/audit?cat=apps&q=%C3%A9%20%26%20B&before=5');
    expect(auditPath('admin/audit/export', ['login', 'users'], '')).toBe('admin/audit/export?cat=login,users');
  });
});

describe('exportName', () => {
  it('takes the date in the time zone, not the one in UTC', () => {
    const late = Date.parse('2026-11-05T23:30:00Z');
    expect(exportName(late, 'Europe/Berlin')).toBe('audit-log-2026-11-06.csv');
    expect(exportName(late, 'UTC')).toBe('audit-log-2026-11-05.csv');
  });
});

describe('untilNextDay', () => {
  const at = (iso: string) => Date.parse(iso);

  it('counts to midnight in the time zone', () => {
    expect(untilNextDay(at('2026-11-05T22:59:30.250Z'), 'Europe/Berlin')).toBe(29_750);
    expect(untilNextDay(at('2026-11-05T22:59:30Z'), 'UTC')).toBe(3_630_000);
  });

  it('allows for a change to or from summer time before midnight', () => {
    // March 29, 2026: 02:00 becomes 03:00 in Berlin, the day has 23 hours.
    expect(untilNextDay(at('2026-03-28T23:30:00Z'), 'Europe/Berlin')).toBe(22.5 * 3_600_000);
    // October 25, 2026: 03:00 becomes 02:00, the day has 25 hours.
    expect(untilNextDay(at('2026-10-24T22:30:00Z'), 'Europe/Berlin')).toBe(24.5 * 3_600_000);
  });

  it('wakes when the date changes even if midnight is skipped', () => {
    // September 6, 2026, in Santiago: 23:59:59 on the 5th is followed by 01:00 on the 6th (04:00 UTC).
    expect(untilNextDay(at('2026-09-06T02:00:00Z'), 'America/Santiago')).toBe(2 * 3_600_000);
    expect(untilNextDay(at('2026-09-05T04:00:00Z'), 'America/Santiago')).toBe(24 * 3_600_000);
  });

  it('waits at least a second', () => {
    expect(untilNextDay(at('2026-11-05T22:59:59.900Z'), 'Europe/Berlin')).toBe(1000);
  });
});

describe('csvRows', () => {
  it('counts the lines after the header, also with line breaks and quotation marks in a field', () => {
    expect(csvRows(csv(3).raw)).toBe(3);
    expect(csvRows('"Time";"Who"\r\n"a";"two\r\nlines ""quoted"""\r\n')).toBe(1);
    expect(csvRows('\u{feff}"Time";"Who"\r\n')).toBe(0);
    expect(csvRows('')).toBe(0);
  });
});

describe('entriesText', () => {
  it('uses the singular and the number format of the settings', () => {
    expect([0, 1, 2, 1284].map(entriesText)).toEqual(['0 entries', '1 entry', '2 entries', '1,284 entries']);
    prefs.set({ number_format: '1.234,56' });
    expect(entriesText(1284)).toBe('1.284 entries');
  });
});

describe('auditDays', () => {
  it('builds days in the time zone with “Today”, “Yesterday” and the date', () => {
    const days = auditDays(
      [
        entry(4, '2026-11-05T09:26:00.000Z'),
        // Already the 5th in Berlin, still the 4th in UTC.
        entry(3, '2026-11-04T23:30:00.000Z'),
        entry(2, '2026-11-04T08:00:00.000Z'),
        entry(1, '2026-11-02T08:00:00.000Z'),
      ],
      TIME,
    );
    expect(days.map((d) => [d.key, d.label, d.today, d.rows.map((r) => r.id)])).toEqual([
      ['2026-11-05', 'Today', true, [4, 3]],
      ['2026-11-04', 'Yesterday', false, [2]],
      ['2026-11-02', 'Monday, November 2', false, [1]],
    ]);
  });

  it('names a day only once, even if the server clock jumped back', () => {
    const days = auditDays(
      [
        entry(3, '2026-11-05T09:26:00.000Z'),
        entry(2, '2026-11-04T09:26:00.000Z'),
        entry(1, '2026-11-05T08:00:00.000Z'),
      ],
      TIME,
    );
    expect(days.map((d) => [d.label, d.rows.map((r) => r.id)])).toEqual([
      ['Today', [3, 1]],
      ['Yesterday', [2]],
    ]);
  });

  it('gives each entry its sentence, time, area and detail', () => {
    expect(auditDays([FIRST], TIME)[0]!.rows).toEqual([
      {
        id: 12,
        icon: 'ti-login-2',
        text: 'Alex Example signed in',
        time: '10:26',
        area: 'Sign-in',
        meta: '192.0.2.x',
        warn: false,
      },
    ]);
  });

  it('names every area, and one it does not know by its key', () => {
    const areas = [...AUDIT_CATS.map(({ cat }) => cat), 'backups' as never].map(
      (cat) => auditDays([entry(1, FIRST.at, { cat })], TIME)[0]!.rows[0]!.area,
    );
    expect(areas).toEqual(['Sign-in', 'Users', 'Apps', 'Settings', 'System', 'backups']);
  });

  it('writes the time in the format of the account, the days in its language', () => {
    prefs.set({ time_format: '12h' });
    const at = [entry(1, '2026-11-02T14:05:00.000Z')];
    expect(auditDays(at, TIME)[0]!.rows[0]!.time).toBe('3:05 PM');
    expect(auditDays(at, { ...TIME, lang: 'de' })[0]!.label).toBe('Montag, 2. November');
    expect(auditDays(at, { ...TIME, tz: 'America/New_York' })[0]!.rows[0]!.time).toBe('9:05 AM');
  });

  it('adds the year to a day of another year', () => {
    expect(dayLabel(Date.parse('2025-11-06T08:00:00Z'), TIME)).toBe('Thursday, November 6, 2025');
    expect(dayLabel(Date.parse('2025-11-06T08:00:00Z'), { ...TIME, lang: 'de' })).toBe('Donnerstag, 6. November 2025');
  });

  it('replaces an unknown icon', () => {
    const [row] = auditDays([entry(1, FIRST.at, { icon: 'ti-does-not-exist' })], TIME)[0]!.rows;
    expect(row!.icon).toBe('ti-history');
  });

  it('knows every icon the server catalogue names', () => {
    const named = [...auditTexts.matchAll(/"(ti-[a-z0-9-]+)"/g)].map((match) => match[1]!);
    expect(named.length).toBeGreaterThan(30);
    expect(named.filter((name) => !(name in icons))).toEqual([]);
  });
});

describe('list', () => {
  it('loads the first page with its counts', async () => {
    const api = mockApi({ 'GET admin/audit': [data()] });
    const p = new AuditPage();
    // Until the first response there is nothing to show.
    expect(p).toMatchObject({ ready: false, counts: null, found: null, error: null, retrying: false });
    await p.load();
    expect(api.calls.map((c) => c.path)).toEqual(['admin/audit']);
    expect(p).toMatchObject({ ready: true, counts: COUNTS, found: 8, total: 20, loading: false, filtered: false });
    expect(p.entries.map((e) => e.id)).toEqual([12]);
  });

  it('takes several areas at once and adds up what they hold', async () => {
    const api = mockApi({
      'GET admin/audit': [data(), data()],
      'GET admin/audit?cat=login': [data()],
      'GET admin/audit?cat=login,system': [data()],
    });
    const p = new AuditPage();
    await p.load();
    p.setCats(['login']);
    await loaded(p);
    expect(p).toMatchObject({ found: 2, total: 20, filtered: true });
    p.setCats(['login', 'system']);
    await loaded(p);
    expect(p.found).toBe(4);
    p.setCats([]);
    await loaded(p);
    expect(p).toMatchObject({ found: 8, filtered: false });
    expect(api.calls.map((c) => c.path)).toEqual([
      'admin/audit',
      'admin/audit?cat=login',
      'admin/audit?cat=login,system',
      'admin/audit',
    ]);
  });

  it('keeps the previous list with its counts while the areas change until the new one is there', async () => {
    const answer = later(data([entry(9, FIRST.at, { cat: 'users' })], null, { ...COUNTS, users: 5 }));
    mockApi({ 'GET admin/audit': [data()], 'GET admin/audit?cat=users': [answer.reply] });
    const p = new AuditPage();
    await p.load();
    p.setCats(['users']);
    expect(p).toMatchObject({ loading: true, ready: true, counts: COUNTS, found: 8, retrying: false });
    expect(p.entries.map((e) => e.id)).toEqual([12]);
    answer.release();
    await loaded(p);
    expect(p.entries.map((e) => e.id)).toEqual([9]);
    expect(p.found).toBe(5);
  });

  it('does not reload for the same areas', async () => {
    const api = mockApi({ 'GET admin/audit': [data()], 'GET admin/audit?cat=login,users': [data()] });
    const p = new AuditPage();
    await p.load();
    p.setCats([]);
    expect(api.calls).toHaveLength(1);
    p.setCats(['login', 'users']);
    await loaded(p);
    p.setCats(['users', 'login']);
    expect(api.calls).toHaveLength(2);
  });

  it('discards the response of a superseded request and aborts it', async () => {
    const old = later(data([entry(1, FIRST.at)]));
    mockApi({ 'GET admin/audit': [old.reply], 'GET admin/audit?cat=system': [data([entry(2, FIRST.at)])] });
    const p = new AuditPage();
    const first = p.load();
    const signal = vi.mocked(fetch).mock.calls[0]![1]!.signal!;
    expect(signal.aborted).toBe(false);
    p.setCats(['system']);
    expect(signal.aborted).toBe(true);
    await loaded(p);
    old.release();
    await first;
    expect(p.entries.map((e) => e.id)).toEqual([2]);
    expect(p.loading).toBe(false);
  });

  it('keeps the newest of overlapping changes, whatever order the answers come in', async () => {
    const users = later(data([entry(3, FIRST.at)]));
    const both = later(data([entry(4, FIRST.at)]));
    mockApi({
      'GET admin/audit': [data()],
      'GET admin/audit?cat=users': [users.reply],
      'GET admin/audit?cat=users,apps': [both.reply],
    });
    const p = new AuditPage();
    await p.load();
    p.setCats(['users']);
    p.setCats(['users', 'apps']);
    both.release();
    await loaded(p);
    users.release();
    await settle();
    expect(p.entries.map((e) => e.id)).toEqual([4]);
    expect(p.cats).toEqual(['users', 'apps']);
  });

  it('a superseded failure neither shows a card nor ends the loading', async () => {
    const old = later({ status: 500 });
    const fresh = later(data());
    mockApi({ 'GET admin/audit': [old.reply], 'GET admin/audit?cat=users': [fresh.reply] });
    const p = new AuditPage();
    void p.load();
    p.setCats(['users']);
    old.release();
    await settle();
    expect(p).toMatchObject({ error: null, loading: true });
    fresh.release();
    await loaded(p);
    expect(p.entries).toHaveLength(1);
  });

  it('keeps a failure on show until “Try again” brings a list', async () => {
    const last = later(data());
    mockApi({
      'GET admin/audit': [{ status: 500 }, { status: 500 }, last.reply],
      'GET admin/audit/retention': [{ body: { days: 90 } }],
    });
    const p = new AuditPage();
    p.open();
    await vi.waitFor(() => expect(p.error).toBe('That didn’t work. Please try again.'));
    expect(p).toMatchObject({ ready: false, retrying: false });
    await settle();
    await p.retry();
    expect(p).toMatchObject({ ready: false, retrying: false, error: 'That didn’t work. Please try again.' });
    const retry = p.retry();
    expect(p).toMatchObject({ retrying: true, error: 'That didn’t work. Please try again.' });
    last.release();
    await retry;
    expect(p).toMatchObject({ ready: true, retrying: false, error: null });
  });

  it('says a first load is slow only after a moment', async () => {
    vi.useFakeTimers();
    const answer = later(data());
    mockApi({ 'GET admin/audit': [answer.reply] });
    const p = new AuditPage();
    const load = p.load();
    expect(p.pace.slow).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.pace.slow).toBe(true);
    answer.release();
    await load;
    expect(p.pace.slow).toBe(false);
  });

  it('names the wait after too many searches; the counts are unknown then', async () => {
    vi.useFakeTimers();
    mockApi({
      'GET admin/audit': [data([FIRST], 12), data()],
      'GET admin/audit?q=ma': [{ status: 429, body: { error: 'rate_limited', retry_after: 42 } }],
    });
    const p = new AuditPage();
    await p.load();
    p.setQuery('ma');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(p).toMatchObject({
      ready: true,
      error: 'Too many requests. Try again in 42 seconds.',
      entries: [],
      counts: null,
      found: null,
      next: null,
    });
    p.reset();
    await vi.advanceTimersByTimeAsync(0);
    expect(p).toMatchObject({ error: null, found: 8 });
  });

  it('names “No connection” without a connection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const p = new AuditPage();
    await p.load();
    expect(p.error).toBe('No connection. Please try again.');
  });

  it('reloads the account without a session or role', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue(undefined);
    mockApi({
      'GET admin/audit': [{ status: 403, body: { error: 'forbidden' } }],
      'GET admin/audit/retention': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    const p = new AuditPage();
    p.open();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    refresh.mockRestore();
  });

  it('ignores responses after leaving the page and aborts the request', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue(undefined);
    const answer = later(data());
    const keep = later({ status: 401, body: { error: 'unauthorized' } });
    mockApi({ 'GET admin/audit': [answer.reply], 'GET admin/audit/retention': [keep.reply] });
    const p = new AuditPage();
    p.open();
    p.dispose();
    expect(vi.mocked(fetch).mock.calls[0]![1]!.signal!.aborted).toBe(true);
    answer.release();
    keep.release();
    await settle();
    expect(p).toMatchObject({ entries: [], ready: false, loading: true });
    expect(p.keep.status).toBe('loading');
    expect(refresh).not.toHaveBeenCalled();
    refresh.mockRestore();
  });

  it('starts nothing after leaving the page', async () => {
    const api = mockApi({});
    const p = new AuditPage();
    p.dispose();
    p.open();
    p.reload();
    await p.retry();
    await p.exportCsv('UTC');
    expect(api.calls).toHaveLength(0);
  });
});

describe('more entries', () => {
  it('appends the next page and keeps areas and search', async () => {
    vi.useFakeTimers();
    const api = mockApi({
      'GET admin/audit?cat=users,apps&q=max': [data([FIRST], 12)],
      'GET admin/audit?cat=users,apps&q=max&before=12': [data([entry(5, '2026-11-02T08:00:00.000Z')])],
    });
    const p = new AuditPage();
    p.cats = ['users', 'apps'];
    p.setQuery(' max ');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(p).toMatchObject({ next: 12, loadingMore: false });
    await p.more();
    expect(api.calls.map((c) => c.path)).toEqual([
      'admin/audit?cat=users,apps&q=max',
      'admin/audit?cat=users,apps&q=max&before=12',
    ]);
    expect(p.entries.map((e) => e.id)).toEqual([12, 5]);
    expect(p.next).toBeNull();
  });

  it('keeps searching with the text of the shown list, even if the input has changed', async () => {
    vi.useFakeTimers();
    const api = mockApi({
      'GET admin/audit?q=max': [data([FIRST], 12)],
      'GET admin/audit?q=max&before=12': [data([])],
    });
    const p = new AuditPage();
    p.setQuery('max');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    p.setQuery('maxi');
    await p.more();
    expect(api.calls.at(-1)?.path).toBe('admin/audit?q=max&before=12');
  });

  it('does not start twice and not on the last page', async () => {
    const answer = later(data([]));
    const api = mockApi({
      'GET admin/audit': [data([FIRST], 12)],
      'GET admin/audit?before=12': [answer.reply],
    });
    const p = new AuditPage();
    await p.load();
    const more = p.more();
    expect(p).toMatchObject({ loadingMore: true, next: 12 });
    await p.more();
    answer.release();
    await more;
    await p.more();
    expect(api.calls).toHaveLength(2);
  });

  it('loads nothing more while the list loads anew', async () => {
    const answer = later(data());
    const api = mockApi({ 'GET admin/audit': [data([FIRST], 12)], 'GET admin/audit?cat=system': [answer.reply] });
    const p = new AuditPage();
    await p.load();
    p.setCats(['system']);
    expect(p).toMatchObject({ next: 12, loadingMore: false });
    void p.more();
    answer.release();
    await loaded(p);
    expect(api.calls.map((c) => c.path)).toEqual(['admin/audit', 'admin/audit?cat=system']);
  });

  it('discards the page if the selection has changed meanwhile and aborts it', async () => {
    const answer = later(data([entry(5, FIRST.at)]));
    mockApi({
      'GET admin/audit': [data([FIRST], 12)],
      'GET admin/audit?before=12': [answer.reply],
      'GET admin/audit?cat=system': [data([entry(2, FIRST.at)])],
    });
    const p = new AuditPage();
    await p.load();
    const more = p.more();
    const signal = vi.mocked(fetch).mock.calls[1]![1]!.signal!;
    p.setCats(['system']);
    expect(signal.aborted).toBe(true);
    await loaded(p);
    answer.release();
    await more;
    expect(p.entries.map((e) => e.id)).toEqual([2]);
    expect(p.loadingMore).toBe(false);
  });

  it('discards the page after leaving', async () => {
    const answer = later(data([entry(5, FIRST.at)]));
    mockApi({ 'GET admin/audit': [data([FIRST], 12)], 'GET admin/audit?before=12': [answer.reply] });
    const p = new AuditPage();
    await p.load();
    const more = p.more();
    p.dispose();
    answer.release();
    await more;
    expect(p.entries.map((e) => e.id)).toEqual([12]);
  });

  it('reports a failure as a toast and keeps the list', async () => {
    mockApi({ 'GET admin/audit': [data([FIRST], 12)], 'GET admin/audit?before=12': [{ status: 500 }] });
    const p = new AuditPage();
    await p.load();
    await p.more();
    expect(ui.toast).toMatchObject({ error: true, text: 'That didn’t work. Please try again.' });
    expect(p).toMatchObject({ error: null, next: 12, loadingMore: false, found: 8 });
    expect(p.entries).toHaveLength(1);
  });

  it('credits the makers of the places of every page once', async () => {
    const source = (name: string) => ({ name, url: `https://${name.toLowerCase()}.example` });
    const page = (next: number | null, ...names: string[]) => ({
      body: { ...data([FIRST], next).body, place_sources: names.map(source) },
    });
    mockApi({ 'GET admin/audit': [page(12, 'One')], 'GET admin/audit?before=12': [page(null, 'One', 'Two')] });
    const p = new AuditPage();
    await p.load();
    expect(p.placeSources).toEqual([source('One')]);
    await p.more();
    expect(p.placeSources).toEqual([source('One'), source('Two')]);
  });
});

describe('search', () => {
  it('sends only after the typing pause and only the last text', async () => {
    vi.useFakeTimers();
    const api = mockApi({ 'GET admin/audit': [data()], 'GET admin/audit?q=ma': [data()] });
    const p = new AuditPage();
    await p.load();
    p.setQuery('m');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY - 1);
    p.setQuery('ma ');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY - 1);
    expect(api.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.calls.map((c) => c.path)).toEqual(['admin/audit', 'admin/audit?q=ma']);
    expect(p).toMatchObject({ q: 'ma ', filtered: true });
  });

  it('sends nothing when only spaces are added, which do not filter either', async () => {
    vi.useFakeTimers();
    const api = mockApi({ 'GET admin/audit': [data()] });
    const p = new AuditPage();
    await p.load();
    p.setQuery('  ');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(api.calls).toHaveLength(1);
    expect(p.filtered).toBe(false);
  });

  it('takes a pending search along when the areas change', async () => {
    vi.useFakeTimers();
    const api = mockApi({ 'GET admin/audit?cat=login&q=ma': [data()] });
    const p = new AuditPage();
    p.setQuery('ma');
    p.setCats(['login']);
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(api.calls.map((c) => c.path)).toEqual(['admin/audit?cat=login&q=ma']);
  });

  it('a search typed while the list loads supersedes it', async () => {
    vi.useFakeTimers();
    const first = later(data([entry(1, FIRST.at)]));
    mockApi({ 'GET admin/audit': [first.reply], 'GET admin/audit?q=ma': [data([entry(2, FIRST.at)])] });
    const p = new AuditPage();
    void p.load();
    p.setQuery('ma');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    first.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.entries.map((e) => e.id)).toEqual([2]);
  });

  it('“Reset filters” clears search and areas at once with one request', async () => {
    vi.useFakeTimers();
    const api = mockApi({ 'GET admin/audit?cat=apps&q=ma': [data()], 'GET admin/audit': [data()] });
    const p = new AuditPage();
    p.setQuery('ma');
    p.setCats(['apps']);
    await vi.advanceTimersByTimeAsync(0);
    p.reset();
    expect(p).toMatchObject({ q: '', cats: [], filtered: false });
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(api.calls.map((c) => c.path)).toEqual(['admin/audit?cat=apps&q=ma', 'admin/audit']);
  });

  it('cancels a pending search when resetting, without a request', async () => {
    vi.useFakeTimers();
    const api = mockApi({});
    const p = new AuditPage();
    p.setQuery('ma');
    p.reset();
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(api.calls).toHaveLength(0);
  });

  it('sends nothing more after leaving the page', async () => {
    vi.useFakeTimers();
    const api = mockApi({});
    const p = new AuditPage();
    p.setQuery('ma');
    p.dispose();
    p.setQuery('max');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the connection returns', () => {
  const KEEP = { body: { days: 90 } };

  it('loads list and retention again', async () => {
    const api = mockApi({
      'GET admin/audit': [data(), data([entry(13, FIRST.at), FIRST])],
      'GET admin/audit/retention': [KEEP, { body: { days: 30 } }],
    });
    const p = new AuditPage();
    p.open();
    await loaded(p);
    await vi.waitFor(() => expect(p.keep.value).toBe(90));
    await settle();
    p.reload();
    await loaded(p);
    expect(p.entries).toHaveLength(2);
    await vi.waitFor(() => expect(p.keep.value).toBe(30));
    expect(api.calls).toHaveLength(4);
  });

  it('keeps a list with further pages for who reads further down', async () => {
    const api = mockApi({
      'GET admin/audit': [data([FIRST], 12)],
      'GET admin/audit?before=12': [data([entry(5, FIRST.at)])],
      'GET admin/audit/retention': [KEEP, KEEP],
    });
    const p = new AuditPage();
    p.open();
    await loaded(p);
    await p.more();
    p.reload();
    await settle();
    expect(p.entries.map((e) => e.id)).toEqual([12, 5]);
    expect(api.calls.filter((c) => c.path === 'admin/audit')).toHaveLength(1);
  });

  it('does not drop the next page on its way for that', async () => {
    const answer = later(data([entry(5, FIRST.at)]));
    const api = mockApi({
      'GET admin/audit': [data([FIRST], 12), data([FIRST], 12)],
      'GET admin/audit?before=12': [answer.reply],
      'GET admin/audit/retention': [KEEP, KEEP],
    });
    const p = new AuditPage();
    p.open();
    await loaded(p);
    const more = p.more();
    p.reload();
    expect(p).toMatchObject({ loading: false, loadingMore: true });
    answer.release();
    await more;
    expect(p.entries.map((e) => e.id)).toEqual([12, 5]);
    expect(api.calls.filter((c) => c.path === 'admin/audit')).toHaveLength(1);
  });

  it('does not drop the first load for that, but sends it once more if it fails', async () => {
    const first = later({ status: 502 });
    const api = mockApi({
      'GET admin/audit': [first.reply, data()],
      'GET admin/audit/retention': [KEEP, KEEP],
    });
    const p = new AuditPage();
    p.open();
    p.reload();
    expect(vi.mocked(fetch).mock.calls[0]![1]!.signal!.aborted).toBe(false);
    first.release();
    await vi.waitFor(() => expect(p.ready).toBe(true));
    expect(api.calls.filter((c) => c.path === 'admin/audit')).toHaveLength(2);
    expect(p.error).toBeNull();
  });

  it('tries a failed search again', async () => {
    mockApi({
      'GET admin/audit': [data()],
      'GET admin/audit?cat=apps': [{ status: 502 }, data()],
      'GET admin/audit/retention': [KEEP, KEEP],
    });
    const p = new AuditPage();
    p.open();
    await loaded(p);
    p.setCats(['apps']);
    await loaded(p);
    expect(p.error).not.toBeNull();
    p.reload();
    expect(p.retrying).toBe(true);
    await loaded(p);
    expect(p).toMatchObject({ error: null, found: 1 });
  });

  it('does not ask for the retention while a new one is being saved', async () => {
    const saving = later({ body: { days: 30 } });
    const api = mockApi({
      'GET admin/audit': [data(), data(), data()],
      'GET admin/audit/retention': [KEEP],
      'PUT admin/audit/retention': [saving.reply],
    });
    const p = new AuditPage();
    p.open();
    await vi.waitFor(() => expect(p.keep.value).toBe(90));
    const save = p.setKeep(30);
    p.reload();
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === 'PUT')).toBe(true));
    saving.release();
    await save;
    expect(p.keep.value).toBe(30);
    expect(api.calls.filter((c) => c.path === 'admin/audit/retention' && c.method === 'GET')).toHaveLength(1);
  });
});

describe('export', () => {
  it('loads the file via POST, reports the count and then shows the new entry', async () => {
    const api = mockApi({
      'GET admin/audit?cat=users,apps': [
        data([FIRST]),
        data([entry(13, FIRST.at), FIRST], null, { ...COUNTS, all: 9, system: 3 }),
      ],
      'POST admin/audit/export?cat=users,apps': [csv(2)],
    });
    const p = new AuditPage();
    p.setCats(['users', 'apps']);
    await loaded(p);
    await p.exportCsv('UTC');
    expect(api.calls[1]).toMatchObject({ method: 'POST', headers: { 'X-Requested-With': 'fetch' } });
    const [name, blob] = vi.mocked(downloadBlob).mock.calls[0]!;
    expect(name).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(blob).toBeInstanceOf(Blob);
    expect(ui.toast).toMatchObject({ text: '2 entries exported', icon: 'ti-download', error: false });
    await vi.waitFor(() => expect(p.entries).toHaveLength(2));
  });

  it('uses the singular, and separators for thousands', async () => {
    mockApi({ 'GET admin/audit': [data(), data(), data()], 'POST admin/audit/export': [csv(1), csv(1284)] });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(ui.toast?.text).toBe('1 entry exported');
    await p.exportCsv('UTC');
    expect(ui.toast?.text).toBe('1,284 entries exported');
  });

  it('waits for a pending search so that file and count match the list', async () => {
    vi.useFakeTimers();
    const api = mockApi({
      'GET admin/audit': [data()],
      'GET admin/audit?q=ma': [data([FIRST], null, { ...COUNTS, all: 1 }), data()],
      'POST admin/audit/export?q=ma': [csv(1)],
    });
    const p = new AuditPage();
    await p.load();
    p.setQuery('ma');
    const exporting = p.exportCsv('UTC');
    expect(p.exporting).toBe(true);
    await exporting;
    expect(p.exporting).toBe(false);
    expect(api.calls.map((c) => `${c.method} ${c.path}`).slice(1, 3)).toEqual([
      'GET admin/audit?q=ma',
      'POST admin/audit/export?q=ma',
    ]);
    expect(ui.toast?.text).toBe('1 entry exported');
    await vi.advanceTimersByTimeAsync(AUDIT_SEARCH_DELAY);
  });

  it('waits for a running load without asking twice, and for one that supersedes it', async () => {
    const users = later(data([FIRST], null, { ...COUNTS, users: 5 }));
    const apps = later(data([FIRST], null, { ...COUNTS, apps: 1 }));
    const api = mockApi({
      'GET admin/audit': [data()],
      'GET admin/audit?cat=users': [users.reply],
      'GET admin/audit?cat=apps': [apps.reply, data()],
      'POST admin/audit/export?cat=apps': [csv(1)],
    });
    const p = new AuditPage();
    await p.load();
    p.setCats(['users']);
    const exporting = p.exportCsv('UTC');
    p.setCats(['apps']);
    users.release();
    await settle();
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    apps.release();
    await exporting;
    expect(api.calls.map((c) => `${c.method} ${c.path}`).slice(0, 4)).toEqual([
      'GET admin/audit',
      'GET admin/audit?cat=users',
      'GET admin/audit?cat=apps',
      'POST admin/audit/export?cat=apps',
    ]);
    expect(ui.toast?.text).toBe('1 entry exported');
  });

  it('counts the entries in the file, not those of the list before', async () => {
    // An entry written between list and export is in the file.
    mockApi({
      'GET admin/audit?cat=settings': [data(), data()],
      'POST admin/audit/export?cat=settings': [csv(2)],
    });
    const p = new AuditPage();
    p.setCats(['settings']);
    await loaded(p);
    await p.exportCsv('UTC');
    expect(ui.toast?.text).toBe('2 entries exported');
  });

  it('exports nothing if the list cannot be loaded', async () => {
    const api = mockApi({ 'GET admin/audit': [{ status: 500 }, { status: 500 }] });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(api.calls.every((c) => c.method === 'GET')).toBe(true);
    expect(api.calls).toHaveLength(2);
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(p.error).not.toBeNull();
  });

  it('reports a failure', async () => {
    mockApi({ 'GET admin/audit': [data()], 'POST admin/audit/export': [{ status: 500 }] });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(ui.toast).toMatchObject({ error: true, text: 'That didn’t work. Please try again.' });
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it('asks to narrow the search when the file would be too large', async () => {
    mockApi({
      'GET admin/audit': [data()],
      'POST admin/audit/export': [{ status: 422, body: { error: 'export_too_large', max_bytes: 16777216 } }],
    });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(ui.toast).toMatchObject({
      error: true,
      text: 'Too many entries. Use the filters.',
    });
  });

  it('names the wait after too many exports', async () => {
    mockApi({
      'GET admin/audit': [data()],
      'POST admin/audit/export': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }],
    });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(ui.toast).toMatchObject({ error: true, text: 'Too many requests. Try again in 6 minutes.' });
  });

  it('reports a browser that cannot offer the file and shows the export entry', async () => {
    vi.mocked(downloadBlob).mockReturnValueOnce(false);
    const api = mockApi({
      'GET admin/audit': [data(), data([entry(13, FIRST.at), FIRST])],
      'POST admin/audit/export': [csv(1)],
    });
    const p = new AuditPage();
    await p.load();
    await p.exportCsv('UTC');
    expect(ui.toast).toMatchObject({ error: true });
    await vi.waitFor(() => expect(p.entries).toHaveLength(2));
    expect(api.calls).toHaveLength(3);
  });

  it('does not start twice', async () => {
    const answer = later(csv(1));
    const api = mockApi({
      'GET admin/audit': [data(), data()],
      'POST admin/audit/export': [answer.reply],
    });
    const p = new AuditPage();
    await p.load();
    const first = p.exportCsv('UTC');
    await p.exportCsv('UTC');
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    answer.release();
    await first;
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('neither offers the file nor reports after leaving the page', async () => {
    const answer = later(csv(1));
    const api = mockApi({ 'GET admin/audit': [data(), data()], 'POST admin/audit/export': [answer.reply] });
    const p = new AuditPage();
    await p.load();
    const exporting = p.exportCsv('UTC');
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    p.dispose();
    answer.release();
    await exporting;
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(ui.toast).toBeNull();
    expect(api.calls).toHaveLength(2);
  });

  it('neither offers the file nor reports if the page is left while the file is read', async () => {
    let read: (text: string) => void = () => {};
    const text = vi.spyOn(Blob.prototype, 'text').mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
    const api = mockApi({ 'GET admin/audit': [data(), data()], 'POST admin/audit/export': [csv(1)] });
    const p = new AuditPage();
    await p.load();
    const exporting = p.exportCsv('UTC');
    await vi.waitFor(() => expect(text).toHaveBeenCalled());
    p.dispose();
    read(csv(1).raw);
    await exporting;
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(ui.toast).toBeNull();
    expect(api.calls).toHaveLength(2);
  });

  it('reports no failure after leaving the page', async () => {
    const answer = later({ status: 500 });
    const api = mockApi({ 'GET admin/audit': [data()], 'POST admin/audit/export': [answer.reply] });
    const p = new AuditPage();
    await p.load();
    const exporting = p.exportCsv('UTC');
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    p.dispose();
    answer.release();
    await exporting;
    expect(ui.toast).toBeNull();
  });
});

describe('retention', () => {
  it('offers the periods of the server, each with its words in a sentence', () => {
    expect(AUDIT_KEEP.map((k) => [k.days, k.label(), k.period()])).toEqual([
      [30, '30 days', '30 days'],
      [90, '90 days', '90 days'],
      [365, '1 year', 'one year'],
    ]);
  });

  it('saves at once, says so and reloads the list', async () => {
    const api = mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }],
      'PUT admin/audit/retention': [{ body: { days: 30 } }],
      'GET admin/audit': [data()],
    });
    const p = new AuditPage();
    await p.keep.load();
    const saving = p.setKeep(30);
    expect(p.keep.value).toBe(30);
    await saving;
    expect(api.calls[1]).toMatchObject({ method: 'PUT', body: { days: 30 } });
    expect(ui.toast).toMatchObject({ text: 'Retention changed', icon: 'ti-history', error: false });
    await vi.waitFor(() => expect(p.counts).not.toBeNull());
  });

  it('the list reloaded after saving supersedes a list still on its way', async () => {
    const old = later(data([entry(1, FIRST.at)]));
    mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }],
      'PUT admin/audit/retention': [{ body: { days: 30 } }],
      'GET admin/audit': [old.reply, data([entry(2, FIRST.at)])],
    });
    const p = new AuditPage();
    void p.load();
    await p.keep.load();
    await p.setKeep(30);
    await loaded(p);
    old.release();
    await settle();
    expect(p.entries.map((e) => e.id)).toEqual([2]);
  });

  it('a load of the retention still on its way does not undo the choice', async () => {
    const old = later({ body: { days: 90 } });
    mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }, old.reply],
      'PUT admin/audit/retention': [{ body: { days: 30 } }],
      'GET admin/audit': [data()],
    });
    const p = new AuditPage();
    await p.keep.load();
    void p.keep.load();
    await p.setKeep(30);
    old.release();
    await settle();
    expect(p.keep.value).toBe(30);
  });

  it('leaves a save alone after leaving the page: no rollback, no toast, no reload of account or list', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue(undefined);
    for (const reply of [{ status: 401, body: { error: 'unauthorized' } }, { body: { days: 30 } }]) {
      const answer = later(reply);
      const api = mockApi({
        'GET admin/audit/retention': [{ body: { days: 90 } }],
        'PUT admin/audit/retention': [answer.reply],
      });
      const p = new AuditPage();
      await p.keep.load();
      const saving = p.setKeep(30);
      await vi.waitFor(() => expect(api.calls).toHaveLength(2));
      p.dispose();
      answer.release();
      await saving;
      expect(p.keep.value).toBe(30);
      expect(ui.toast).toBeNull();
      expect(refresh).not.toHaveBeenCalled();
      expect(api.calls).toHaveLength(2);
    }
    refresh.mockRestore();
  });

  it('reverts the choice on a failure', async () => {
    mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }, { body: { days: 90 } }],
      'PUT admin/audit/retention': [{ status: 500 }],
    });
    const p = new AuditPage();
    await p.keep.load();
    await p.setKeep(30);
    expect(p.keep.value).toBe(90);
    expect(ui.toast).toMatchObject({ error: true });
    await vi.waitFor(() => expect(p.keep.busy).toBe(false));
    expect(p.keep).toMatchObject({ status: 'ready', value: 90 });
  });

  it('shows the period the hub has saved when only its answer got lost', async () => {
    const api = mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }, { body: { days: 30 } }],
      'PUT admin/audit/retention': [() => Promise.reject(new TypeError('Failed to fetch'))],
      [ASKED]: [{ body: {} }],
    });
    const p = new AuditPage();
    await p.keep.load();
    await p.setKeep(30);
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    await vi.waitFor(() => expect(p.keep.value).toBe(30));
    await settle();
    expect(api.calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
  });

  it('leaves that to the return of a lost connection, and says so once', async () => {
    const api = mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }],
      'PUT admin/audit/retention': [() => Promise.reject(new TypeError('Failed to fetch'))],
    });
    const p = new AuditPage();
    await p.keep.load();
    await p.setKeep(30);
    const said = ui.toast;
    expect(said).toMatchObject({ text: 'No connection. Please try again.', error: true });
    await settle();
    expect(ui.toast).toBe(said);
    expect(p.keep).toMatchObject({ status: 'ready', value: 90 });
    expect(api.calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  });

  it('sends nothing without a loaded period, for the same value and while saving', async () => {
    const answer = later({ body: { days: 30 } });
    const api = mockApi({
      'GET admin/audit/retention': [{ body: { days: 90 } }],
      'PUT admin/audit/retention': [answer.reply],
      'GET admin/audit': [data()],
    });
    const p = new AuditPage();
    await p.setKeep(30);
    expect(api.calls).toHaveLength(0);
    await p.keep.load();
    await p.setKeep(90);
    const saving = p.setKeep(30);
    await p.setKeep(365);
    expect(p.keep.value).toBe(30);
    await vi.waitFor(() => expect(api.calls.some((c) => c.method === 'PUT')).toBe(true));
    answer.release();
    await saving;
    expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('fails on its own, and “Try again” brings it', async () => {
    mockApi({
      'GET admin/audit': [data()],
      'GET admin/audit/retention': [{ status: 500 }, { body: { days: 30 } }],
    });
    const p = new AuditPage();
    p.open();
    await vi.waitFor(() => expect(p.keep.status).toBe('failed'));
    await vi.waitFor(() => expect(p).toMatchObject({ ready: true, error: null }));
    const again = p.keep.load();
    // Its card stays until the answer, the button busy.
    expect(p.keep).toMatchObject({ status: 'failed', busy: true });
    await again;
    expect(p.keep).toMatchObject({ status: 'ready', value: 30, busy: false });
  });
});
