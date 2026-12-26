// Administration › Audit log, state by state; the requests, their races and the words of an entry are in
// `#lib/audit.test.ts`. Taken over from Roedy Mail (`apps/web/src/routes/admin/audit-log/page.test.ts`).
import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditCounts, AuditEntry } from '#lib/audit.svelte.ts';
import { downloadBlob } from '#lib/download.ts';
import type { Call } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { network, ui } from '@roedy/ui';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/download.ts', () => ({ downloadBlob: vi.fn(() => true) }));

/** Thursday, 12:00 in Berlin. */
const NOW = Date.parse('2026-11-05T11:00:00Z');

const entry = (id: number, at: string, patch: Partial<AuditEntry>): AuditEntry => ({
  id,
  at,
  cat: 'login',
  icon: 'ti-login-2',
  who: 'Jordan Hale',
  act: ' signed in',
  meta: '192.0.2.x',
  warn: false,
  ...patch,
});

const ENTRIES = [
  entry(4, '2026-11-05T08:26:00.000Z', {}),
  entry(3, '2026-11-05T07:00:00.000Z', {
    cat: 'users',
    icon: 'ti-user-shield',
    who: 'Sam Rivera',
    act: ' reset the administrator access',
    meta: '',
    warn: true,
  }),
  entry(2, '2026-11-04T15:10:00.000Z', {
    cat: 'settings',
    icon: 'ti-mail-cog',
    who: 'Alex Example',
    act: ' changed the email settings',
    meta: '',
  }),
  entry(1, '2026-11-02T09:00:00.000Z', {
    cat: 'apps',
    icon: 'ti-apps',
    who: 'Robin Lee',
    act: ' opened an app',
    meta: 'Mail',
  }),
];
const COUNTS: AuditCounts = { all: 1284, login: 1100, users: 90, apps: 50, settings: 40, system: 4 };
const DATA = { entries: ENTRIES, counts: COUNTS, total: 1284, next: null };
const NONE = {
  entries: [],
  counts: { all: 0, login: 0, users: 0, apps: 0, settings: 0, system: 0 },
  total: 1284,
  next: null,
};
/** The first page of two: the last day goes on, and one more follows. */
const FIRST = { ...DATA, entries: ENTRIES.slice(0, 1), next: 4 };
const DOWN = { status: 500, body: { error: 'internal' } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  prefs.set({ time_zone_auto: false, time_zone: 'Europe/Berlin', time_format: '24h' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  resetSignedIn();
});

function renderPage(routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/audit-log',
    api: {
      'GET admin/audit': [{ body: DATA }],
      'GET admin/audit/retention': [{ body: { days: 90 } }],
      ...routes,
    },
  });
}

type Answer = { status?: number; body?: unknown; raw?: string };

/** A response that only arrives on `release()`. */
function held(answer: Answer) {
  let release = () => {};
  const reply = new Promise<Answer>((resolve) => {
    release = () => resolve(answer);
  });
  return { reply: () => reply, release: () => release() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const text = (el: Element | null | undefined) => el?.textContent.replace(/\s+/g, ' ').trim() ?? '';
const card = (name: string) => screen.findByRole('region', { name });
const titles = () => screen.queryAllByRole('heading', { level: 2 }).map(text);
/** The rows of a card: label, description and value. */
const rowsOf = (el: HTMLElement) =>
  [...el.querySelectorAll('.row')].map((row) =>
    [row.querySelector('.lbl'), row.querySelector('.desc'), row.querySelector('.val, .val2')].map(text).filter(Boolean),
  );
const tileOf = (label: string) =>
  screen.getByText(label).closest('.row')!.querySelector<HTMLElement>('.tile')!.style.cssText;
const chip = (name: RegExp) => screen.getByRole('checkbox', { name });
const search = () => screen.getByRole('searchbox', { name: 'Search audit log' });
const resets = () => screen.queryAllByRole('button', { name: 'Reset filters' });
const exportButton = () => screen.queryByRole('button', { name: 'Export as CSV' });
const more = () => screen.findByRole('button', { name: 'Load more entries' });
const keep = (name: string) =>
  within(screen.getByRole('radiogroup', { name: 'Keep entries' })).getByRole('radio', { name });
const listCalls = (calls: Call[]) =>
  calls.filter((c) => c.method === 'GET' && !c.path.endsWith('retention')).map((c) => c.path);

describe('Administration › Audit log', () => {
  it('shows the filters, the entries by day and the retention', async () => {
    const view = renderPage();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Audit log');
    expect(view.getByText('Track changes and sign-ins.')).toBeInTheDocument();

    const filters = await card('Filter');
    expect(within(filters).getByText('1,284 of 1,284 entries')).toBeInTheDocument();
    expect(search()).toHaveAttribute('placeholder', 'Person, action, or location');
    const chips = within(within(filters).getByRole('group', { name: 'Area' })).getAllByRole('checkbox');
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual([
      'All, 1,284 entries',
      'Sign-in, 1,100 entries',
      'Users, 90 entries',
      'Apps, 50 entries',
      'Settings, 40 entries',
      'System, 4 entries',
    ]);
    expect(chips.map((c) => c.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(chips.map(text)).toEqual(['All1,284', 'Sign-in1,100', 'Users90', 'Apps50', 'Settings40', 'System4']);
    expect(resets()).toEqual([]);

    expect(titles()).toEqual(expect.arrayContaining(['Filter', 'Today', 'Yesterday', 'Monday, November 2']));
    const today = await card('Today');
    expect(within(today).getByText('2 entries')).toBeInTheDocument();
    expect(rowsOf(today)).toEqual([
      ['Jordan Hale signed in', '09:26 · 192.0.2.x', 'Sign-in'],
      // Without a detail only the time.
      ['Sam Rivera reset the administrator access', '08:00', 'Users'],
    ]);
    const monday = await card('Monday, November 2');
    expect(within(monday).getByText('1 entry')).toBeInTheDocument();
    expect(rowsOf(monday)).toEqual([['Robin Lee opened an app', '10:00 · Mail', 'Apps']]);
    // What was refused or is urgent has a red tile.
    expect(tileOf('Sam Rivera reset the administrator access')).toContain('var(--errsoft)');
    expect(tileOf('Jordan Hale signed in')).not.toContain('var(--errsoft)');

    const retention = await card('Retention');
    expect(within(retention).getByText('Applies to all areas of the audit log.')).toBeInTheDocument();
    expect(await within(retention).findByText('Entries older than 90 days are deleted')).toBeInTheDocument();
    expect(exportButton()).not.toHaveAttribute('aria-disabled');
    expect(view.queryByRole('button', { name: 'Load more entries' })).toBeNull();
    expect(view.container.querySelector('.credit')).toBeNull();
  });

  it('speaks German, with the account’s time format and separators', async () => {
    prefs.set({ lang: 'de', time_format: '12h', time_zone: 'America/New_York', number_format: '1.234,56' });
    const old = entry(9, '2025-12-04T12:00:00.000Z', { who: 'Kim Ito' });
    renderPage({ 'GET admin/audit': [{ body: { ...DATA, entries: [...ENTRIES, old] } }] });
    expect(await screen.findByText('1.284 von 1.284 Einträgen')).toBeInTheDocument();
    expect(titles()).toEqual(
      expect.arrayContaining(['Heute', 'Gestern', 'Montag, 2. November', 'Donnerstag, 4. Dezember 2025']),
    );
    expect(rowsOf(await card('Heute'))[0]).toEqual(['Jordan Hale signed in', '3:26 AM · 192.0.2.x', 'Anmeldung']);
    expect(screen.getByRole('checkbox', { name: 'Alle, 1.284 Einträge' })).toBeChecked();
  });

  it('a slow first load: the skeleton, without filters and export', async () => {
    const list = held({ body: DATA });
    const view = renderPage({ 'GET admin/audit': [list.reply] });
    await settle();
    expect(view.queryByText('Loading data …')).toBeNull();
    expect(await view.findByText('Loading data …')).toBeInTheDocument();
    // Nothing around it is busy, so that screen readers say it.
    expect(view.container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(titles()).toEqual([]);
    expect(exportButton()).toBeNull();
    list.release();
    await card('Today');
    expect(view.queryByText('Loading data …')).toBeNull();
    expect(exportButton()).toBeInTheDocument();
  });

  it('takes several areas at once; the previous list stays until the answer', async () => {
    const apps = held({ body: { ...DATA, entries: ENTRIES.slice(3) } });
    const view = renderPage({
      'GET admin/audit?cat=apps': [apps.reply],
      'GET admin/audit?cat=apps,login': [{ body: { ...DATA, entries: [ENTRIES[0], ENTRIES[3]] } }],
    });
    await card('Today');
    await fireEvent.click(chip(/^Apps/));
    expect(chip(/^Apps/)).toBeChecked();
    expect(chip(/^All/)).not.toBeChecked();
    expect(view.getByText('Jordan Hale signed in')).toBeInTheDocument();
    expect(view.getByText('1,284 of 1,284 entries')).toBeInTheDocument();
    expect(resets()).toHaveLength(1);
    apps.release();
    await vi.waitFor(() => expect(view.queryByText('Jordan Hale signed in')).toBeNull());
    expect(view.getByText('50 of 1,284 entries')).toBeInTheDocument();
    await fireEvent.click(chip(/^Sign-in/));
    expect(await view.findByText('1,150 of 1,284 entries')).toBeInTheDocument();
    expect(chip(/^Apps/)).toBeChecked();
    expect(chip(/^Sign-in/)).toBeChecked();
    expect(listCalls(view.calls)).toEqual(['admin/audit', 'admin/audit?cat=apps', 'admin/audit?cat=apps,login']);
  });

  it('searches after the typing pause, and “Reset filters” brings everything back with the focus on “All”', async () => {
    const view = renderPage({
      'GET admin/audit': [{ body: DATA }, { body: DATA }],
      'GET admin/audit?q=robin': [
        { body: { ...DATA, entries: ENTRIES.slice(3), counts: { ...NONE.counts, all: 1, apps: 1 } } },
      ],
    });
    await card('Today');
    await fireEvent.input(search(), { target: { value: 'robin' } });
    expect(resets()).toHaveLength(1);
    expect(await view.findByText('1 of 1,284 entries')).toBeInTheDocument();
    expect(view.queryByText('Jordan Hale signed in')).toBeNull();
    expect(chip(/^Sign-in/)).toHaveAccessibleName('Sign-in, 0 entries');
    const reset = within(await card('Filter')).getByRole('button', { name: 'Reset filters' });
    reset.focus();
    await fireEvent.click(reset);
    expect(search()).toHaveValue('');
    await vi.waitFor(() => expect(chip(/^All/)).toHaveFocus());
    expect(resets()).toEqual([]);
    expect(await view.findByText('Jordan Hale signed in')).toBeInTheDocument();
    expect(listCalls(view.calls)).toEqual(['admin/audit', 'admin/audit?q=robin', 'admin/audit']);
  });

  it('nothing found: says so in the entries’ place, with a way back', async () => {
    const view = renderPage({
      'GET admin/audit': [{ body: DATA }, { body: DATA }],
      'GET admin/audit?q=kim': [{ body: NONE }],
    });
    await card('Today');
    await fireEvent.input(search(), { target: { value: 'kim' } });
    const none = await card('No entries found');
    expect(within(none).getByRole('status')).toHaveTextContent('Try another search or area.');
    expect(view.getByText('0 of 1,284 entries')).toBeInTheDocument();
    expect(titles()).toEqual(['Filter', 'Retention']);
    expect(resets()).toHaveLength(2);
    await fireEvent.click(within(none).getByRole('button', { name: 'Reset filters' }));
    expect(await view.findByText('Jordan Hale signed in')).toBeInTheDocument();
    await vi.waitFor(() => expect(chip(/^All/)).toHaveFocus());
  });

  it('a failed first load takes the whole page, busy until “Try again” has its answer', async () => {
    const again = held({ body: DATA });
    const view = renderPage({ 'GET admin/audit': [DOWN, again.reply] });
    const err = await card('Couldn’t load the audit log');
    expect(within(err).getByRole('alert')).toHaveTextContent('That didn’t work. Please try again.');
    expect(titles()).toEqual([]);
    expect(exportButton()).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('alert')).toBeInTheDocument();
    again.release();
    await card('Today');
    expect(view.queryByRole('alert')).toBeNull();
    expect(exportButton()).toBeInTheDocument();
  });

  it('a search that fails later shows its card in the entries’ place; filters and retention stay', async () => {
    const view = renderPage({
      'GET admin/audit': [{ body: DATA }, { body: DATA }],
      'GET admin/audit?cat=users': [{ status: 429, body: { error: 'rate_limited', retry_after: 40 } }, DOWN],
    });
    await card('Today');
    await fireEvent.click(chip(/^Users/));
    const err = await card('Couldn’t load the audit log');
    expect(within(err).getByRole('alert')).toHaveTextContent('Too many requests. Try again in 40 seconds.');
    expect(titles()).toEqual(['Filter', 'Retention']);
    // Its counts are unknown now: no number at the chips and none in the card's head.
    expect(chip(/^Users/)).toHaveAttribute('aria-label', 'Users');
    expect(text(chip(/^All/))).toBe('All');
    expect(view.queryByText(/of 1,284 entries/)).toBeNull();
    expect(exportButton()).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByText('That didn’t work. Please try again.')).toBeInTheDocument();
    // Other filters try as well.
    await fireEvent.click(chip(/^All/));
    await card('Today');
    expect(view.queryByRole('alert')).toBeNull();
    expect(chip(/^Users/)).toHaveAccessibleName('Users, 90 entries');
  });

  it('credits the makers of the places’ databases under the last day', async () => {
    const maxmind = { name: 'MaxMind GeoLite2', url: 'https://www.maxmind.com' };
    const dbip = { name: 'DB-IP', url: 'https://db-ip.com' };
    const view = renderPage({
      'GET admin/audit': [{ body: { ...DATA, place_sources: [maxmind, dbip] } }],
      'GET admin/audit?cat=system': [{ body: { ...NONE, place_sources: [dbip] } }],
    });
    const last = await card('Monday, November 2');
    const link = within(last).getByRole('link', { name: 'MaxMind GeoLite2' });
    expect(link).toHaveAttribute('href', 'https://www.maxmind.com');
    expect(text(link.parentElement)).toBe('IP geolocation by MaxMind GeoLite2, DB-IP');
    expect(within(last).getByRole('link', { name: 'DB-IP' })).toHaveAttribute('href', 'https://db-ip.com');
    expect(view.container.querySelectorAll('.credit')).toHaveLength(1);
    await fireEvent.click(chip(/^System/));
    await card('No entries found');
    expect(view.container.querySelector('.credit')).toBeNull();
  });

  it('moves “Today” and “Yesterday” on at midnight in the account’s time zone', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    // 23:59 in Berlin.
    vi.setSystemTime(Date.parse('2026-11-05T22:59:00Z'));
    const view = renderPage();
    const days = () => titles().filter((title) => title !== 'Filter' && title !== 'Retention');
    await vi.waitFor(() => expect(days()).toEqual(['Today', 'Yesterday', 'Monday, November 2']));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(days()).toEqual(['Yesterday', 'Wednesday, November 4', 'Monday, November 2']);
    expect(listCalls(view.calls)).toHaveLength(1);
  });

  it('loads again when the connection returns, and leaves nothing behind', async () => {
    const list = held({ body: DATA });
    const view = renderPage({
      'GET admin/audit': [{ body: FIRST }, { body: DATA }, list.reply],
      'GET admin/audit/retention': [{ body: { days: 90 } }, { body: { days: 30 } }, { body: { days: 30 } }],
    });
    await more();
    await view.findByText('Entries older than 90 days are deleted');
    network.simulate(true);
    network.simulate(false);
    await card('Monday, November 2');
    expect(await view.findByText('Entries older than 30 days are deleted')).toBeInTheDocument();
    await fireEvent.input(search(), { target: { value: 'alex' } });
    view.unmount();
    expect(ui.pageAction).toBeNull();
    network.simulate(true);
    network.simulate(false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(listCalls(view.calls)).toEqual(['admin/audit', 'admin/audit']);
  });
});

describe('Load more entries', () => {
  /** The next page: today goes on, two more days follow. */
  const REST = { ...DATA, entries: ENTRIES.slice(1) };

  it('adds the next page under the last day', async () => {
    const page = held({ body: REST });
    const view = renderPage({ 'GET admin/audit': [{ body: FIRST }], 'GET admin/audit?before=4': [page.reply] });
    const button = await more();
    expect(await card('Today')).toContainElement(button);
    await fireEvent.click(button);
    // While loading: "Loading …", but not `disabled` (the focus stays).
    expect(button).toHaveTextContent('Loading …');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toBeEnabled();
    await fireEvent.click(button);
    page.release();
    await card('Monday, November 2');
    expect(within(await card('Today')).getByText('2 entries')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Load more entries' })).toBeNull();
    expect(listCalls(view.calls)).toEqual(['admin/audit', 'admin/audit?before=4']);
  });

  it('adds it also when its answer is what brings the connection back', async () => {
    const view = renderPage({
      'GET admin/audit': [{ body: FIRST }, { body: FIRST }],
      'GET admin/audit?before=4': [{ body: REST }],
    });
    const button = await more();
    await view.findByText('Entries older than 90 days are deleted');
    network.record(location.origin, false);
    expect(network.offline).toBe(true);
    await fireEvent.click(button);
    await card('Monday, November 2');
    expect(network.offline).toBe(false);
    expect(listCalls(view.calls)).toEqual(['admin/audit', 'admin/audit?before=4']);
  });

  it('keeps the focus on the button, which moves on to the new last day', async () => {
    renderPage({
      'GET admin/audit': [{ body: FIRST }],
      'GET admin/audit?before=4': [{ body: { ...DATA, entries: ENTRIES.slice(1, 3), next: 2 } }],
    });
    const button = await more();
    button.focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await fireEvent.click(button);
    const yesterday = await card('Yesterday');
    await vi.waitFor(() => expect(within(yesterday).getByRole('button', { name: 'Load more entries' })).toHaveFocus());
    expect(button).not.toBeInTheDocument();
    // The view stays where it is.
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it('moves the focus to the first new entry when the last page takes the button away', async () => {
    const view = renderPage({ 'GET admin/audit': [{ body: FIRST }], 'GET admin/audit?before=4': [{ body: REST }] });
    const button = await more();
    button.focus();
    await fireEvent.click(button);
    await vi.waitFor(() => expect(view.getByText('Sam Rivera reset the administrator access')).toHaveFocus());
    expect(button).not.toBeInTheDocument();
  });

  it('leaves the focus where the user moved it meanwhile, also to the page itself', async () => {
    for (const move of [() => search().focus(), (button: HTMLElement) => button.blur()]) {
      const page = held({ body: REST });
      const view = renderPage({ 'GET admin/audit': [{ body: FIRST }], 'GET admin/audit?before=4': [page.reply] });
      const button = await more();
      button.focus();
      await fireEvent.click(button);
      move(button);
      const focused = document.activeElement;
      page.release();
      await card('Monday, November 2');
      await settle();
      expect(document.activeElement).toBe(focused);
      view.unmount();
    }
  });

  it('says when that failed; entries and button stay', async () => {
    const view = renderPage({ 'GET admin/audit': [{ body: FIRST }], 'GET admin/audit?before=4': [DOWN] });
    const button = await more();
    button.focus();
    await fireEvent.click(button);
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ error: true, text: 'That didn’t work. Please try again.' }),
    );
    expect(view.getByText('Jordan Hale signed in')).toBeInTheDocument();
    expect(await more()).toHaveFocus();
    expect(view.queryByRole('alert')).toBeNull();
  });
});

describe('Export as CSV', () => {
  /** The file as the server writes it: header and `n` entries. */
  const file = (n: number) => ({ raw: `\u{feff}"Time";"Who"\r\n${'"2026-11-05";"Jordan Hale"\r\n'.repeat(n)}` });

  it('exports what the filters leave, busy meanwhile, with the date in the account’s time zone', async () => {
    vi.setSystemTime(Date.parse('2026-11-05T23:30:00Z'));
    const answer = held(file(1284));
    const view = renderPage({
      'GET admin/audit?cat=login': [{ body: DATA }, { body: DATA }],
      'POST admin/audit/export?cat=login': [answer.reply],
    });
    await screen.findByText('Jordan Hale signed in');
    await fireEvent.click(chip(/^Sign-in/));
    await vi.waitFor(() => expect(view.getByText('1,100 of 1,284 entries')).toBeInTheDocument());
    await fireEvent.click(exportButton()!);
    expect(view.getByRole('button', { name: 'Exporting …' })).toHaveAttribute('aria-disabled', 'true');
    answer.release();
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ error: false, text: '1,284 entries exported', icon: 'ti-download' }),
    );
    expect(vi.mocked(downloadBlob).mock.calls[0]![0]).toBe('audit-log-2026-11-06.csv');
    expect(exportButton()).not.toHaveAttribute('aria-disabled');
    // The export is itself an entry.
    await vi.waitFor(() => expect(listCalls(view.calls)).toHaveLength(3));
  });

  it('says why it did not work: too large, too often, or otherwise', async () => {
    for (const [reply, words] of [
      [{ status: 422, body: { error: 'export_too_large', max_bytes: 16777216 } }, 'Too many entries. Use the filters.'],
      [
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
        'Too many requests. Try again in 6 minutes.',
      ],
      [DOWN, 'That didn’t work. Please try again.'],
    ] as const) {
      const view = renderPage({ 'POST admin/audit/export': [reply] });
      await card('Today');
      await fireEvent.click(exportButton()!);
      await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true, text: words }));
      expect(exportButton()).not.toHaveAttribute('aria-disabled');
      ui.toasts.dismiss();
      view.unmount();
    }
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});

describe('Retention', () => {
  it('saves a new period at once and says so', async () => {
    const view = renderPage({
      'GET admin/audit': [{ body: DATA }, { body: DATA }],
      'PUT admin/audit/retention': [{ body: { days: 365 } }],
    });
    await view.findByText('Entries older than 90 days are deleted');
    expect(keep('90 days')).toBeChecked();
    await fireEvent.click(keep('1 year'));
    expect(view.getByText('Entries older than one year are deleted')).toBeInTheDocument();
    expect(keep('1 year')).toBeChecked();
    expect(keep('90 days')).not.toBeChecked();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Retention changed', icon: 'ti-history' }));
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body])).toEqual([
      ['admin/audit/retention', { days: 365 }],
    ]);
    // The change is itself an entry.
    await vi.waitFor(() => expect(listCalls(view.calls)).toHaveLength(2));
  });

  it('goes back to the old period when that failed', async () => {
    const view = renderPage({
      'GET admin/audit/retention': [{ body: { days: 90 } }, { body: { days: 90 } }],
      'PUT admin/audit/retention': [DOWN],
    });
    await view.findByText('Entries older than 90 days are deleted');
    await fireEvent.click(keep('30 days'));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    expect(keep('90 days')).toBeChecked();
    expect(view.getByText('Entries older than 90 days are deleted')).toBeInTheDocument();
  });

  it('may still be loading when the entries show', async () => {
    const days = held({ body: { days: 90 } });
    renderPage({ 'GET admin/audit/retention': [days.reply] });
    const retention = await card('Retention');
    expect(within(retention).getByText('Loading data …')).toBeInTheDocument();
    expect(within(retention).queryByRole('radiogroup')).toBeNull();
    days.release();
    expect(await within(retention).findByText('Entries older than 90 days are deleted')).toBeInTheDocument();
    expect(within(retention).queryByText('Loading data …')).toBeNull();
  });

  it('that could not be loaded says so on its card alone, busy until “Try again” has its answer', async () => {
    const again = held({ body: { days: 30 } });
    const view = renderPage({ 'GET admin/audit/retention': [DOWN, again.reply] });
    const retention = await card('Retention');
    const alert = await within(retention).findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load the retention setting');
    expect(alert).toHaveTextContent('That didn’t work. Please try again.');
    expect(view.getByText('Jordan Hale signed in')).toBeInTheDocument();
    await fireEvent.click(within(retention).getByRole('button', { name: 'Try again' }));
    expect(within(retention).getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    again.release();
    expect(await view.findByText('Entries older than 30 days are deleted')).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
    expect(keep('30 days')).toBeChecked();
  });
});

describe('Audit log on the phone', () => {
  beforeEach(() => setPhone(true));

  it('has the filters first, then the entries with their area under them, then the retention', async () => {
    renderPage();
    await card('Today');
    expect(titles()).toEqual(['Filter', 'Today', 'Yesterday', 'Monday, November 2', 'Retention']);
    expect(rowsOf(await card('Today'))).toEqual([
      ['Jordan Hale signed in', '09:26 · Sign-in · 192.0.2.x'],
      ['Sam Rivera reset the administrator access', '08:00 · Users'],
    ]);
    expect(rowsOf(await card('Monday, November 2'))).toEqual([['Robin Lee opened an app', '10:00 · Apps · Mail']]);
    expect(screen.getByText('Applies to all areas.')).toBeInTheDocument();
    expect(screen.queryByText('Applies to all areas of the audit log.')).toBeNull();
  });

  it('exports from the bar', async () => {
    const answer = held(DOWN);
    renderPage({ 'POST admin/audit/export': [answer.reply] });
    expect(ui.pageAction?.()).toBeNull();
    await card('Today');
    expect(exportButton()).toBeNull();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Export as CSV', icon: 'ti-download', tone: 'quiet' });
    ui.pageAction?.()?.onclick(new MouseEvent('click'));
    await vi.waitFor(() => expect(ui.pageAction?.()).toMatchObject({ busy: true, busyLabel: 'Exporting …' }));
    answer.release();
    await vi.waitFor(() => expect(ui.pageAction?.()).toMatchObject({ busy: false }));
  });
});
