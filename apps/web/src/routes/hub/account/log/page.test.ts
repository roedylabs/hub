// Page tests of Account › Log (`DialogHost` renders `ui.pageDialog` as the layout does); the entries' texts and the
// filters' rules are in `#lib/own-log.test.ts`.
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { ui } from '@roedy/ui';
import type { LogDevice, LogEntry } from '#lib/own-log.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const FIREFOX: LogDevice = { key: 'Firefox|Linux|desktop', label: 'Firefox on Linux', kind: 'desktop' };
const SAFARI: LogDevice = { key: 'Safari|iPhone|mobile', label: 'Safari on iPhone', kind: 'mobile' };
const entry = (
  id: number,
  at: string,
  action: string,
  cat: LogEntry['cat'],
  device: LogDevice | null,
  extra: Partial<LogEntry> = {},
): LogEntry => ({
  id,
  at,
  action,
  cat,
  details: {},
  device,
  place: device ? 'Berlin, Germany' : null,
  ip: device ? '198.51.x.x' : null,
  by_admin: false,
  bad: false,
  unknown: false,
  ...extra,
});
/** Two sign-ins (one blocked, from an unknown device), two of security, one each of profile and settings. */
const ENTRIES: LogEntry[] = [
  entry(6, '2026-10-26T10:00:00Z', 'auth.login', 'in', FIREFOX),
  entry(5, '2026-10-24T09:00:00Z', 'auth.login_failed', 'in', SAFARI, {
    details: { reason: 'password' },
    place: 'Warsaw, Poland',
    bad: true,
    unknown: true,
  }),
  entry(4, '2026-10-23T09:00:00Z', 'auth.password_change', 'sec', FIREFOX),
  entry(3, '2026-10-10T09:00:00Z', 'auth.avatar_change', 'prof', FIREFOX),
  entry(2, '2026-09-12T09:00:00Z', 'settings.change', 'set', FIREFOX, { details: { keys: ['mode'] } }),
  entry(1, '2026-08-20T09:00:00Z', 'users.role', 'sec', null, { details: { role: 'admin' }, by_admin: true }),
];
const SESSIONS = [{ current: true }, { current: false }, { current: false }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(goto).mockClear();
  resetSignedIn();
});

function renderPage(routes: ApiRoutes = {}, path = '/hub/account/log') {
  return renderSignedIn(DialogHost, {
    role: 'user',
    path,
    api: {
      'GET auth/log': [{ body: { days: 90, more: false, entries: ENTRIES } }],
      'GET auth/sessions': [{ body: { sessions: SESSIONS } }],
      ...routes,
    },
  });
}

/** An answer of the API that comes when the test says so (`answer`). */
function later() {
  type Answer = { status?: number; body?: unknown };
  let answer: (value: Answer) => void = () => {};
  const promise = new Promise<Answer>((resolve) => (answer = resolve));
  return { answer, reply: () => promise };
}

type View = ReturnType<typeof renderPage>;
const loaded = (view: View) => view.findByText('Sign-in blocked');
/** Where screen readers hear that the page loads. */
const said = (view: View) => view.container.querySelector<HTMLElement>('.page > [aria-live="polite"]')!;
const chip = (view: View, name: string) => view.getByRole('checkbox', { name });
/** The categories as screen readers name them, "All" first. */
const chips = (view: View) =>
  within(view.getByRole('group', { name: 'Category' }))
    .getAllByRole('checkbox')
    .map((box) => box.getAttribute('aria-label'));
const helpCard = (view: View) => view.getByRole('region', { name: 'Something unfamiliar?' });
/** Opens the confirmation of "Sign out other devices" once the devices are known. */
async function askToSignOut(view: View): Promise<HTMLElement> {
  await fireEvent.click(await within(helpCard(view)).findByRole('button', { name: 'Sign out all others' }));
  return view.findByRole('alertdialog', { name: 'Sign out all other devices?' });
}
/** How often the other devices were signed out. */
const signedOut = (view: View) => view.calls.filter((call) => call.path === 'auth/sessions/revoke-others').length;
/** The titles of the entries that show, in their order. */
const titles = (view: View) =>
  [...view.container.querySelectorAll('[id^="st-l-ev-"]')].map((label) => label.textContent.trim());
const ALL = [
  'Sign-in',
  'Sign-in blocked',
  'Password changed',
  'Profile picture changed',
  'Color scheme changed',
  'An administrator gave you the Administrator role',
];

describe('Account › Log', () => {
  it('shows the entries by period: the last seven days, then each month', async () => {
    const view = renderPage();
    await loaded(view);
    expect(view.getByRole('heading', { level: 1, name: 'Log' })).toBeInTheDocument();
    expect(titles(view)).toEqual(ALL);
    const cards = ['Last 7 days', 'October 2026', 'September 2026', 'August 2026'];
    for (const title of cards) expect(view.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    const week = view.getByRole('region', { name: 'Last 7 days' });
    expect(within(week).getByText('3 entries')).toBeInTheDocument();
    expect(within(week).getByText('Wrong password · Safari on iPhone · Warsaw, Poland')).toBeInTheDocument();
    expect(within(view.getByRole('region', { name: 'October 2026' })).getByText('1 entry')).toBeInTheDocument();
    expect(view.getByText('By an administrator')).toBeInTheDocument();
    expect(view.getByText('6 of 6 entries')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Reset filters' })).toBeNull();
  });

  it('offers the categories as chips with their counts, "All" on', async () => {
    const view = renderPage();
    await loaded(view);
    const group = view.getByRole('group', { name: 'Category' });
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((box) => `${box.getAttribute('aria-label')}: ${box.getAttribute('aria-checked')}`),
    ).toEqual([
      'All, 6 entries: true',
      'Sign-ins, 2 entries: false',
      'Security, 2 entries: false',
      'Profile, 1 entry: false',
      'Settings, 1 entry: false',
    ]);
  });

  it('filters by one category, by several at once, and back to all', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.click(chip(view, 'Sign-ins, 2 entries'));
    expect(titles(view)).toEqual(['Sign-in', 'Sign-in blocked']);
    expect(chip(view, 'All, 6 entries')).not.toBeChecked();
    expect(view.getByText('2 of 6 entries')).toBeInTheDocument();

    await fireEvent.click(chip(view, 'Profile, 1 entry'));
    expect(titles(view)).toEqual(['Sign-in', 'Sign-in blocked', 'Profile picture changed']);
    expect(chip(view, 'Sign-ins, 2 entries')).toBeChecked();
    expect(chip(view, 'Profile, 1 entry')).toBeChecked();

    await fireEvent.click(chip(view, 'Sign-ins, 2 entries'));
    expect(titles(view)).toEqual(['Profile picture changed']);

    await fireEvent.click(chip(view, 'All, 6 entries'));
    expect(titles(view)).toEqual(ALL);
    expect(chip(view, 'All, 6 entries')).toBeChecked();
    expect(chip(view, 'Profile, 1 entry')).not.toBeChecked();
  });

  it('takes every category picked as all', async () => {
    const view = renderPage();
    await loaded(view);
    for (const name of ['Sign-ins, 2 entries', 'Security, 2 entries', 'Profile, 1 entry', 'Settings, 1 entry']) {
      await fireEvent.click(chip(view, name));
    }
    expect(chip(view, 'All, 6 entries')).toBeChecked();
    expect(chip(view, 'Settings, 1 entry')).not.toBeChecked();
    expect(titles(view)).toEqual(ALL);
  });

  it('opens filtered to the categories of the address and follows a new address', async () => {
    const view = renderPage({}, '/hub/account/log?cat=in,sec');
    await loaded(view);
    expect(chip(view, 'Sign-ins, 2 entries')).toBeChecked();
    expect(chip(view, 'Security, 2 entries')).toBeChecked();
    expect(chip(view, 'All, 6 entries')).not.toBeChecked();
    expect(titles(view)).toEqual([
      'Sign-in',
      'Sign-in blocked',
      'Password changed',
      'An administrator gave you the Administrator role',
    ]);

    page.url = new URL('http://localhost/hub/account/log?cat=prof');
    await vi.waitFor(() => expect(titles(view)).toEqual(['Profile picture changed']));
    expect(chip(view, 'Sign-ins, 2 entries')).not.toBeChecked();
  });

  it('resets every filter, with the focus on “All”', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.click(chip(view, 'Security, 2 entries'));
    const reset = view.getByRole('button', { name: 'Reset filters' });
    reset.focus();
    await fireEvent.click(reset);
    expect(titles(view)).toEqual(ALL);
    expect(chip(view, 'All, 6 entries')).toBeChecked();
    expect(view.queryByRole('button', { name: 'Reset filters' })).toBeNull();
    expect(chip(view, 'All, 6 entries')).toHaveFocus();
  });

  it('searches the entries, and the chips count what the search leaves', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.input(view.getByRole('searchbox', { name: 'Search' }), { target: { value: 'warsaw' } });
    expect(titles(view)).toEqual(['Sign-in blocked']);
    expect(chip(view, 'All, 1 entry')).toBeChecked();
    expect(chip(view, 'Sign-ins, 1 entry')).toBeInTheDocument();
    expect(chip(view, 'Security, 0 entries')).toBeInTheDocument();
    expect(view.getByText('1 of 6 entries')).toBeInTheDocument();
  });

  it('says so when nothing matches and resets from there', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.input(view.getByRole('searchbox', { name: 'Search' }), { target: { value: 'Tokyo' } });
    expect(titles(view)).toEqual([]);
    const none = view.getByRole('region', { name: 'No entries' });
    expect(within(none).getByText('Nothing matches these filters in the last 90 days.')).toBeInTheDocument();
    expect(view.getByText('0 of 6 entries')).toBeInTheDocument();
    await fireEvent.click(within(none).getByRole('button', { name: 'Reset filters' }));
    expect(titles(view)).toEqual(ALL);
    expect(chip(view, 'All, 6 entries')).toHaveFocus();
  });

  it('narrows the period, the device and to what looks unusual', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.click(view.getByRole('radio', { name: '7 days' }));
    expect(titles(view)).toEqual(['Sign-in', 'Sign-in blocked', 'Password changed']);
    expect(chip(view, 'All, 3 entries')).toBeChecked();
    await fireEvent.click(view.getByRole('radio', { name: '90 days' }));

    await fireEvent.click(view.getByRole('switch', { name: 'Only unusual' }));
    expect(titles(view)).toEqual(['Sign-in blocked']);
    await fireEvent.click(view.getByRole('switch', { name: 'Only unusual' }));

    await fireEvent.click(view.getByRole('button', { name: /All devices/ }));
    await fireEvent.click(view.getByRole('option', { name: 'Safari on iPhone' }));
    expect(titles(view)).toEqual(['Sign-in blocked']);
    await fireEvent.click(view.getByRole('button', { name: /Safari on iPhone/ }));
    await fireEvent.click(view.getByRole('option', { name: 'Unknown devices' }));
    expect(titles(view)).toEqual(['Sign-in blocked']);
  });

  it('says that only the newest entries show when there are more than 1000', async () => {
    const view = renderPage({ 'GET auth/log': [{ body: { days: 90, more: true, entries: ENTRIES } }] });
    await loaded(view);
    const last = view.getByRole('region', { name: 'August 2026' });
    expect(within(last).getByText('Showing the newest 1000 entries of the last 90 days.')).toBeInTheDocument();
    expect(within(view.getByRole('region', { name: 'Last 7 days' })).queryByText(/newest 1000/)).toBeNull();
  });

  it('counts nothing until the entries are there', async () => {
    const { answer, reply } = later();
    const view = renderPage({ 'GET auth/log': [reply] });
    const filters = view.getByRole('region', { name: 'Filters' });
    expect(chips(view)).toEqual(['All', 'Sign-ins', 'Security', 'Profile', 'Settings']);
    expect(within(filters).queryByText(/\d+ entries/)).toBeNull();
    answer({ body: { days: 90, more: false, entries: [] } });
    expect(await within(filters).findByText('0 of 0 entries')).toBeInTheDocument();
    expect(chips(view)[0]).toBe('All, 0 entries');
  });

  it('writes thousands with their separator', async () => {
    // Only the last of them shows, the others count at the chips.
    const entries = [...Array.from({ length: 999 }, (_, i) => ({ ...ENTRIES[0]!, id: 1000 - i })), ENTRIES[3]!];
    const view = renderPage(
      { 'GET auth/log': [{ body: { days: 90, more: false, entries } }] },
      '/hub/account/log?cat=prof',
    );
    expect(await view.findByText('1 of 1,000 entries')).toBeInTheDocument();
    expect(chips(view)).toEqual([
      'All, 1,000 entries',
      'Sign-ins, 999 entries',
      'Security, 0 entries',
      'Profile, 1 entry',
      'Settings, 0 entries',
    ]);
    // Before the address loses its filter: all of them would show.
    view.unmount();
  });

  it('waits for the entries without calling the log empty, and says so once that takes a moment', async () => {
    const { answer, reply } = later();
    const view = renderPage({ 'GET auth/log': [reply] });
    expect(titles(view)).toEqual([]);
    expect(view.queryByRole('region', { name: 'No entries' })).toBeNull();
    expect(view.queryByRole('alert')).toBeNull();
    // The region is there before its text, and nothing around it is busy: so screen readers say it.
    const region = said(view);
    expect(region.textContent).toBe('');
    expect(region.closest('[aria-busy]')).toBeNull();
    await vi.waitFor(() => expect(region).toHaveTextContent('Loading data …'));
    expect(titles(view)).toEqual([]);
    answer({ body: { days: 90, more: false, entries: ENTRIES } });
    await loaded(view);
    expect(titles(view)).toEqual(ALL);
    expect(said(view)).toBe(region);
    expect(region.textContent).toBe('');
  });

  it('says that loading failed and tries again', async () => {
    const { answer, reply } = later();
    const view = renderPage({
      'GET auth/log': [
        { status: 500, body: { error: 'internal' } },
        reply,
        { body: { days: 90, more: false, entries: ENTRIES } },
      ],
    });
    const failed = await view.findByRole('region', { name: 'Couldn’t load your log' });
    expect(within(failed).getByRole('alert')).toHaveTextContent('That didn’t work. Please try again.');
    // Nothing else shows, neither the filters nor the help.
    expect(view.queryByRole('group', { name: 'Category' })).toBeNull();
    expect(view.getAllByRole('region')).toEqual([failed]);

    // While it tries again, another click sends nothing.
    await fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    const trying = within(failed).getByRole('button', { name: 'Loading …' });
    expect(trying).toHaveAttribute('aria-busy', 'true');
    // Nothing around it is busy, so that screen readers say it.
    expect(failed.closest('[aria-busy]')).toBeNull();
    await fireEvent.click(trying);
    expect(view.calls.filter((call) => call.path === 'auth/log')).toHaveLength(2);

    answer({ status: 500, body: { error: 'internal' } });
    await fireEvent.click(await within(failed).findByRole('button', { name: 'Try again' }));
    await loaded(view);
    expect(view.queryByRole('alert')).toBeNull();
    expect(titles(view)).toEqual(ALL);
  });

  it('leads to the password when something looks unfamiliar', async () => {
    const view = renderPage();
    await loaded(view);
    const password = within(helpCard(view)).getByRole('link', { name: 'Change password' });
    expect(password).toHaveAttribute('href', '/hub/account/security?change=password');
    await fireEvent.click(password);
    expect(goto).toHaveBeenCalledWith('/hub/account/security?change=password');
  });

  it('signs the other devices out after a confirmation', async () => {
    const { answer, reply } = later();
    const view = renderPage({ 'POST auth/sessions/revoke-others': [reply] });
    await loaded(view);
    const help = helpCard(view);
    expect(await within(help).findByText('2 other devices are signed in')).toBeInTheDocument();
    const dialog = await askToSignOut(view);
    expect(ui.pageDialog?.()).toMatchObject({ title: 'Sign out all other devices?', bare: true });
    expect(dialog).toHaveAccessibleDescription(/^Every device except this one will be signed out\./);
    expect(signedOut(view)).toBe(0);

    // While it signs them out, neither another click nor Cancel does anything.
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out all others' }));
    const running = within(dialog).getByRole('button', { name: 'Signing out …' });
    await fireEvent.click(running);
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(dialog).toBeInTheDocument();
    expect(signedOut(view)).toBe(1);

    answer({ status: 204 });
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(ui.toast?.text).toBe('Other devices signed out');
    expect(within(help).getByText('Only this device is signed in')).toBeInTheDocument();
    expect(within(help).queryByRole('button', { name: 'Sign out all others' })).toBeNull();
  });

  it('signs nothing out after Cancel', async () => {
    const view = renderPage();
    await loaded(view);
    const dialog = await askToSignOut(view);
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(ui.pageDialog).toBeNull();
    expect(signedOut(view)).toBe(0);
    expect(within(helpCard(view)).getByText('2 other devices are signed in')).toBeInTheDocument();
  });

  it('keeps asking when signing the others out failed', async () => {
    const view = renderPage({
      'POST auth/sessions/revoke-others': [{ status: 500, body: { error: 'internal' } }, { status: 204 }],
    });
    await loaded(view);
    const dialog = await askToSignOut(view);
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out all others' }));
    await vi.waitFor(() => expect(ui.toast?.error).toBe(true));
    expect(dialog).toBeInTheDocument();
    expect(within(helpCard(view)).getByText('2 other devices are signed in')).toBeInTheDocument();
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out all others' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(within(helpCard(view)).getByText('Only this device is signed in')).toBeInTheDocument();
  });

  it('names a single other device', async () => {
    const view = renderPage({
      'GET auth/sessions': [{ body: { sessions: [{ current: true }, { current: false }] } }],
    });
    await loaded(view);
    const help = helpCard(view);
    expect(await within(help).findByText('1 other device is signed in')).toBeInTheDocument();
    expect(within(help).getByRole('button', { name: 'Sign out all others' })).toBeInTheDocument();
  });

  it('offers nothing to sign out while this is the only device', async () => {
    const view = renderPage({ 'GET auth/sessions': [{ body: { sessions: [{ current: true }] } }] });
    await loaded(view);
    expect(await view.findByText('Only this device is signed in')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Sign out all others' })).toBeNull();
  });

  it('offers it without a number when the devices could not be loaded', async () => {
    const view = renderPage({ 'GET auth/sessions': [{ status: 500, body: { error: 'internal' } }] });
    await loaded(view);
    const help = helpCard(view);
    expect(await within(help).findByRole('button', { name: 'Sign out all others' })).toBeInTheDocument();
    expect(within(help).queryByText(/signed in$/)).toBeNull();
    expect(titles(view)).toEqual(ALL);
  });

  describe('on the phone', () => {
    beforeEach(() => setPhone(true));

    it('keeps period, device and "unusual" behind "More filters"', async () => {
      const view = renderPage();
      await loaded(view);
      expect(view.getByRole('group', { name: 'Category' })).toHaveClass('mob');
      expect(view.queryByRole('switch', { name: 'Only unusual' })).toBeNull();
      expect(view.getByText('90 days · All devices')).toBeInTheDocument();

      await fireEvent.click(view.getByRole('link', { name: 'More filters' }));
      expect(view.getByRole('switch', { name: 'Only unusual' })).toBeInTheDocument();
      expect(view.getByRole('radio', { name: '30 days' })).toBeInTheDocument();
      await fireEvent.click(view.getByRole('link', { name: 'Fewer filters' }));
      expect(view.queryByRole('switch', { name: 'Only unusual' })).toBeNull();
    });

    it('shows them without the link once one of them is set', async () => {
      const view = renderPage();
      await loaded(view);
      await fireEvent.click(view.getByRole('link', { name: 'More filters' }));
      await fireEvent.click(view.getByRole('switch', { name: 'Only unusual' }));
      expect(view.queryByRole('link', { name: 'Fewer filters' })).toBeNull();
      expect(view.getByRole('switch', { name: 'Only unusual' })).toBeChecked();
      expect(titles(view)).toEqual(['Sign-in blocked']);
    });

    it('filters with the chips as on the desktop', async () => {
      const view = renderPage();
      await loaded(view);
      await fireEvent.click(chip(view, 'Settings, 1 entry'));
      expect(titles(view)).toEqual(['Color scheme changed']);
    });
  });
});
