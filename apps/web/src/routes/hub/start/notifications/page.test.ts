import { network } from '@roedy/ui';
import { fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { inbox } from '#lib/state/inbox.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { INBOX, INBOX_SESSION, inboxBody, mixed, sent, type Sent } from '#lib/test/inbox.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { dateTime, PREFS_KEY } from '../../../../frame/time.ts';
import Page from './+page.svelte';

// The live count: the tests play the stream.
const live = vi.hoisted(() => ({ listeners: new Set<(unread: number) => void>() }));
vi.mock('../../../../frame/live.ts', () => ({
  subscribe: (listener: (unread: number) => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  },
}));
/** A new number of unread ones from the hub. */
const count = (unread: number) => {
  for (const listener of live.listeners) listener(unread);
};

beforeEach(() => {
  // Noon, so that the hours before are today's.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 28, 12) });
});

afterEach(() => {
  resetSignedIn();
  vi.useRealTimers();
});

const show = (api: ApiRoutes, role: 'admin' | 'user' = 'user') =>
  renderSignedIn(Page, { role, api, path: '/hub/start/notifications' });

/** The page with this list, once it is there. */
async function listed(notifications: Sent[], api: ApiRoutes = {}) {
  const view = show({ [INBOX]: [{ body: inboxBody(notifications) }], ...api });
  await view.findByRole('radio', { name: /^All/ });
  return view;
}

/** What the bell and the sidebar know before the page opens: the newest ones, with older ones after them. */
async function bellKnows(notifications: Sent[]) {
  mockApi({ 'GET notifications?limit=30': [{ body: { ...inboxBody(notifications), more: true } }] });
  onTestFinished(inbox.connect({}));
  await vi.waitFor(() => expect(inbox.view.kind).toBe('ready'));
}

/** The first row's day and time in full, and as the bell writes them now. */
const fullTime = (root: Element) => root.querySelector<HTMLElement>('[data-row] time')?.title;
const inBell = (root: Element) =>
  dateTime(Date.parse(root.querySelector<HTMLTimeElement>('[data-row] time')!.dateTime), 'en', 'full');
const titles = (root: Element) => [...root.querySelectorAll('[data-row] .title')].map((title) => title.textContent);
/** The browser refuses to read or to store from here on. */
function refuse(what: 'getItem' | 'setItem') {
  const spy = vi.spyOn(Storage.prototype, what).mockImplementation(() => {
    throw new DOMException('refused', what === 'getItem' ? 'SecurityError' : 'QuotaExceededError');
  });
  onTestFinished(() => spy.mockRestore());
}

describe('notifications', () => {
  test('lists them by day with where they come from, the unread ones marked', async () => {
    const view = await listed(mixed());
    expect(view.getByRole('heading', { level: 1, name: 'Notifications' })).toBeInTheDocument();
    expect(view.getByText('What the hub and your apps have told you.')).toBeInTheDocument();
    const today = view.getByRole('list', { name: 'Today' });
    const before = view.getByRole('list', { name: 'Earlier' });
    expect(titles(today)).toEqual(['Team meeting at 14:00', 'Robin Example has joined']);
    expect(titles(before)).toEqual(['New sign-in', 'Update available']);

    // Of an app: its icon and name, the link to what it is about.
    const meeting = within(today).getByRole('link', { name: /^Unread: Team meeting/ });
    expect(meeting).toHaveAttribute('href', '/calendar/event/1');
    expect(meeting).toHaveTextContent('Room 2');
    expect(meeting.querySelector('.meta')).toHaveTextContent('Calendar · 1 h');
    expect(meeting.querySelector('img')).toHaveAttribute('src', '/api/v1/apps/calendar/icon.svg?v=1');
    expect(meeting.querySelector('.dot')).not.toBeNull();
    // Of the hub, without a link: a button; its entry and topic as the source.
    const joined = within(today).getByRole('button', { name: /^Unread: Robin Example has joined/ });
    expect(joined.querySelector('.meta')).toHaveTextContent('Admin · Users · 3 h');
    expect(joined.querySelector('img')).toBeNull();
    // Read ones: neither the dot nor the word; only security stands out.
    const signIn = within(before).getByRole('link', { name: /^New sign-in/ });
    expect(signIn.querySelector('.dot')).toBeNull();
    expect(signIn.querySelector('.tile')).toHaveClass('danger');
    // Day and time in full, in the account's time format, also when its settings come after the list.
    const time = signIn.querySelector('time')!;
    expect(time.title).toMatch(/^Friday, November 27, 2026, \d\d:\d\d$/);
    prefs.set({ time_format: '12h' });
    await vi.waitFor(() => expect(time.title).toMatch(/^Friday, November 27, 2026, \d{1,2}:\d\d [AP]M$/));
    expect(before.querySelector('[data-row="N1"] .tile')).not.toHaveClass('danger');
    expect(before.querySelector('[data-row="N1"] .body')).toBeNull();

    expect(view.getByRole('radio', { name: 'All 4' })).toBeChecked();
    expect(view.getByRole('radio', { name: 'Unread 2' })).not.toBeChecked();
    expect(view.getByRole('link', { name: 'Notification settings' })).toHaveAttribute(
      'href',
      '/hub/account/notifications',
    );
  });

  test('writes the times in full in the time format another tab chose, as the bell does', async () => {
    const view = await listed(mixed());
    expect(fullTime(view.container)).toMatch(/, \d\d:\d\d$/);
    localStorage.setItem(PREFS_KEY, JSON.stringify({ time_format: '12h' }));
    dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
    // Chosen here after that, this tab's counts again, also where the browser refuses to store it.
    refuse('setItem');
    prefs.set({ time_format: '24h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d\d:\d\d$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ time_format: '12h' });
  });

  test('writes them as the bell does also after another tab has cleared the storage', async () => {
    const view = await listed(mixed());
    prefs.set({ time_format: '12h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/));
    localStorage.clear();
    // The event of `clear()` has no key.
    dispatchEvent(new StorageEvent('storage'));
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d\d:\d\d$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
    // Nothing is stored now: also when the browser refuses this tab's and another one clears once more.
    refuse('setItem');
    prefs.set({ time_format: '24h' });
    prefs.set({ time_format: '12h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/));
    expect(localStorage.getItem(PREFS_KEY)).toBeNull();
    dispatchEvent(new StorageEvent('storage'));
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d\d:\d\d$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
  });

  test('writes them as the bell does also once the storage can no longer be read', async () => {
    const view = await listed(mixed());
    prefs.set({ time_format: '12h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/));
    refuse('getItem');
    const otherTab = (stored: object) =>
      dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY, newValue: JSON.stringify(stored) }));
    otherTab({ theme: 'dark', time_format: '12h' });
    await tick();
    expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/);
    expect(fullTime(view.container)).toBe(inBell(view.container));
    otherTab({ theme: 'dark', time_format: '24h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d\d:\d\d$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
  });

  test('writes them as the bell does also where the browser blocks the storage', async () => {
    refuse('getItem');
    const view = await listed(mixed());
    prefs.set({ time_format: '12h' });
    await vi.waitFor(() => expect(fullTime(view.container)).toMatch(/, \d{1,2}:\d\d [AP]M$/));
    expect(fullTime(view.container)).toBe(inBell(view.container));
  });

  test('asks the hub once for everything it keeps', async () => {
    const view = await listed(mixed());
    expect(view.calls.map((c) => `${c.method} ${c.path}`)).toEqual([INBOX]);
  });

  test('shows the newest ones the hub lists when it has more, but not the first few of the bell', async () => {
    await bellKnows(mixed().slice(0, 2));
    let answer = () => {};
    const list = new Promise<{ body: object }>((resolve) => {
      answer = () => resolve({ body: { ...inboxBody(mixed()), more: true } });
    });
    const view = show({ [INBOX]: [() => list], 'DELETE notifications/N4': [{ status: 204 }] });
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(titles(view.container)).toEqual([]);
    answer();
    expect(await view.findByRole('radio', { name: 'All 4' })).toBeChecked();
    expect(titles(view.container)).toHaveLength(4);
    // One fewer than asked for, and still all the page shows.
    await fireEvent.click(view.getByRole('button', { name: 'Remove: Team meeting at 14:00' }));
    expect(view.getByRole('radio', { name: 'All 3' })).toBeInTheDocument();
    expect(titles(view.container)).toHaveLength(3);
  });

  test('shows only the unread ones with the filter and all of them again', async () => {
    const view = await listed(mixed());
    await fireEvent.click(view.getByRole('radio', { name: 'Unread 2' }));
    expect(view.getByRole('radio', { name: 'Unread 2' })).toBeChecked();
    expect(titles(view.container)).toEqual(['Team meeting at 14:00', 'Robin Example has joined']);
    expect(view.queryByRole('list', { name: 'Earlier' })).toBeNull();
    // The numbers are those of the whole list. The arrow keys choose too.
    expect(view.getByRole('radio', { name: 'All 4' })).toBeInTheDocument();
    await fireEvent.keyDown(view.getByRole('radio', { name: 'Unread 2' }), { key: 'ArrowLeft' });
    expect(view.getByRole('radio', { name: 'All 4' })).toBeChecked();
    expect(view.getByRole('radio', { name: 'All 4' })).toHaveFocus();
    expect(titles(view.container)).toHaveLength(4);
  });

  test('keeps the filter for the way back to the page', async () => {
    const first = await listed(mixed());
    await fireEvent.click(first.getByRole('radio', { name: 'Unread 2' }));
    first.unmount();
    const view = await listed(mixed());
    expect(view.getByRole('radio', { name: 'Unread 2' })).toBeChecked();
    expect(titles(view.container)).toHaveLength(2);
  });

  test('marks a row as read when it is opened; without a link that is all it does', async () => {
    const view = await listed(mixed(), {
      'POST notifications/read': [{ body: { unread: 1 } }, { body: { unread: 0 } }],
      // Two in quick succession: the hub is asked which number holds.
      [INBOX]: [{ body: inboxBody(mixed()) }, { body: inboxBody(mixed().map((n) => ({ ...n, read: true }))) }],
    });
    await fireEvent.click(view.getByRole('button', { name: /^Unread: Robin/ }));
    const joined = view.getByRole('button', { name: /^Robin Example has joined/ });
    expect(joined.querySelector('.dot')).toBeNull();
    expect(view.getByRole('radio', { name: 'Unread 1' })).toBeInTheDocument();
    const meeting = view.getByRole('link', { name: /^Unread: Team meeting/ });
    meeting.addEventListener('click', (event) => event.preventDefault());
    await fireEvent.click(meeting);
    expect(view.getByRole('link', { name: /^Team meeting/ })).toBeInTheDocument();
    expect(view.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { ids: ['N3'], session: INBOX_SESSION },
      { ids: ['N4'], session: INBOX_SESSION },
    ]);
    await vi.waitFor(() => expect(inbox.unread).toBe(0));
  });

  test('moves the focus on when a row leaves the unread ones', async () => {
    const view = await listed(mixed(), { 'POST notifications/read': [{ body: { unread: 1 } }] });
    await fireEvent.click(view.getByRole('radio', { name: 'Unread 2' }));
    const joined = view.getByRole('button', { name: /^Unread: Robin/ });
    joined.focus();
    await fireEvent.click(joined);
    expect(titles(view.container)).toEqual(['Team meeting at 14:00']);
    expect(view.getByRole('link', { name: /^Unread: Team meeting/ })).toHaveFocus();
  });

  test('marks all as read, then there is nothing left to mark', async () => {
    const view = await listed(mixed(), { 'POST notifications/read': [{ body: { unread: 0 } }] });
    const all = view.getByRole('button', { name: 'Mark all as read' });
    expect(all).toHaveAttribute('aria-disabled', 'false');
    await fireEvent.click(all);
    expect(view.container.querySelector('.dot')).toBeNull();
    expect(view.getByRole('radio', { name: 'Unread 0' })).toBeInTheDocument();
    expect(all).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(all);
    expect(view.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { all: true, session: INBOX_SESSION },
    ]);
  });

  test('removes a row and moves the focus to the next one, at last to the empty card', async () => {
    const view = await listed(mixed().slice(0, 2), {
      'DELETE notifications/N4': [{ status: 204 }],
      'DELETE notifications/N3': [{ status: 204 }],
    });
    const remove = view.getByRole('button', { name: 'Remove: Team meeting at 14:00' });
    remove.focus();
    await fireEvent.click(remove);
    expect(titles(view.container)).toEqual(['Robin Example has joined']);
    expect(view.getByRole('button', { name: /^Unread: Robin/ })).toHaveFocus();
    expect(view.getByRole('radio', { name: 'All 1' })).toBeInTheDocument();
    const last = view.getByRole('button', { name: 'Remove: Robin Example has joined' });
    last.focus();
    await fireEvent.click(last);
    expect(view.getByRole('status')).toHaveTextContent('No notifications');
    expect(view.getByRole('status').parentElement).toHaveFocus();
    expect(view.calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
  });

  test('puts a row back that the hub does not remove', async () => {
    let refuse = () => {};
    const answer = new Promise<{ status: number; body: object }>((resolve) => {
      refuse = () => resolve({ status: 500, body: { error: 'internal' } });
    });
    const view = await listed(mixed(), { 'DELETE notifications/N3': [() => answer] });
    await fireEvent.click(view.getByRole('button', { name: 'Remove: Robin Example has joined' }));
    expect(titles(view.container)).toHaveLength(3);
    refuse();
    await vi.waitFor(() => expect(titles(view.container)).toHaveLength(4));
    expect(titles(view.container)[1]).toBe('Robin Example has joined');
  });

  test('says so when there is none, without "Show all"', async () => {
    const view = await listed([]);
    const empty = view.getByRole('status');
    expect(empty).toHaveTextContent('No notifications');
    expect(empty).toHaveTextContent('As soon as the hub or an app reports something, it shows here.');
    expect(view.queryByRole('button', { name: 'Show all' })).toBeNull();
    expect(view.getByRole('radio', { name: 'All 0' })).toBeChecked();
    expect(view.getByRole('button', { name: 'Mark all as read' })).toHaveAttribute('aria-disabled', 'true');
    // The same with the other filter: there is nothing to show.
    await fireEvent.click(view.getByRole('radio', { name: 'Unread 0' }));
    expect(view.getByRole('status')).toHaveTextContent('No notifications');
  });

  test('says so when all are read, with "Show all", which puts the focus on that choice', async () => {
    const view = await listed(mixed().map((n) => ({ ...n, read: true })));
    expect(titles(view.container)).toHaveLength(4);
    await fireEvent.click(view.getByRole('radio', { name: 'Unread 0' }));
    expect(view.getByRole('status')).toHaveTextContent('All caught up');
    expect(view.getByRole('status')).toHaveTextContent('You have no unread notifications.');
    await fireEvent.click(view.getByRole('button', { name: 'Show all' }));
    expect(titles(view.container)).toHaveLength(4);
    await vi.waitFor(() => expect(view.getByRole('radio', { name: 'All 4' })).toHaveFocus());
  });

  test('shows what arrives, and follows what is read or removed elsewhere', async () => {
    const list = mixed();
    const arrived = sent('N5', 0, { title: 'Just in' });
    const view = await listed(list, {
      [INBOX]: [
        { body: inboxBody(list) },
        { body: inboxBody([arrived, ...list]) },
        { body: inboxBody([{ ...arrived, read: true }, ...list.slice(1)]) },
      ],
    });
    count(3);
    expect(await view.findByRole('link', { name: /^Unread: Just in/ })).toBeInTheDocument();
    expect(titles(view.container)[0]).toBe('Just in');
    expect(view.getByRole('radio', { name: 'All 5' })).toBeInTheDocument();
    count(1);
    await vi.waitFor(() => expect(titles(view.container)).toHaveLength(4));
    expect(view.getByRole('link', { name: /^Just in/ })).toBeInTheDocument();
  });

  test('shows placeholders while it takes longer', async () => {
    const view = show({ [INBOX]: [() => new Promise(() => {})] });
    expect(view.queryByRole('status')).toBeNull();
    expect(await view.findByRole('status', { name: 'Loading data from the server' })).toBeInTheDocument();
    // Nothing to filter or to mark yet; the way to the settings is there.
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(view.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    expect(view.getByRole('link', { name: 'Notification settings' })).toBeInTheDocument();
  });

  test('offers "Try again" when the hub refuses the list, and puts the focus on the list then', async () => {
    const view = show({
      [INBOX]: [
        { status: 500, body: { error: 'internal' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 30 } },
        { body: inboxBody(mixed()) },
      ],
    });
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load your notifications');
    const retry = view.getByRole('button', { name: 'Try again' });
    retry.focus();
    await fireEvent.click(retry);
    // The card stays while it runs, its button busy; another refusal says its own reason.
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('30 seconds'));
    expect(view.getByRole('button', { name: 'Try again' })).toHaveFocus();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('link', { name: /^Unread: Team meeting/ })).toHaveFocus();
    expect(view.queryByRole('alert')).toBeNull();
  });

  test('keeps the list when fetching it again is refused', async () => {
    const view = await listed(mixed(), {
      [INBOX]: [{ body: inboxBody(mixed()) }, { status: 500, body: { error: 'internal' } }],
    });
    count(5);
    await vi.waitFor(() => expect(inbox.failure?.status).toBe(500));
    expect(titles(view.container)).toHaveLength(4);
    expect(view.queryByRole('alert')).toBeNull();
  });

  test('covers the page with "No connection" without an answer and loads once the hub answers', async () => {
    const view = show({
      [INBOX]: [() => Promise.reject(new TypeError('offline')), { body: inboxBody(mixed()) }],
      'GET public/config': [{ body: { setup_required: false } }],
    });
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog).toHaveTextContent('Your notifications show again as soon as you’re back online.');
    expect(dialog.querySelector('.end.here .tabler-icon-device-desktop')).not.toBeNull();
    setPhone(true);
    await vi.waitFor(() =>
      expect(dialog.querySelector('.end.here .tabler-icon-device-mobile'), 'on the phone').not.toBeNull(),
    );
    expect(view.queryByRole('alert')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    expect(await view.findByRole('link', { name: /^Unread: Team meeting/ })).toBeInTheDocument();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  test('says that loading failed, without covering the page, when only the list gets no answer', async () => {
    const lost = () => Promise.reject(new TypeError('offline'));
    const view = show({
      [INBOX]: [lost, lost, { body: inboxBody(mixed()) }],
      [ASKED]: [{ body: {} }, { body: {} }],
    });
    expect(await view.findByRole('alert')).toHaveTextContent('That didn’t work');
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await vi.waitFor(() => expect(view.calls).toHaveLength(2));
    // Without an answer again: the card stays.
    const again = await view.findByRole('button', { name: 'Try again' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(again).toBeInTheDocument();
    expect(view.queryByRole('alertdialog')).toBeNull();
    await fireEvent.click(again);
    expect(await view.findByRole('link', { name: /^Unread: Team meeting/ })).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
  });

  test('counts the list’s answer as one of the hub, also while that is still being asked', async () => {
    const asked = vi.fn(() => new Promise<never>(() => {}));
    const view = show({
      [INBOX]: [() => Promise.reject(new TypeError('offline')), { body: inboxBody(mixed()) }],
      [ASKED]: [asked],
    });
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    // Whatever else fails meanwhile shares the question.
    const there = network.failed('/api/v1/settings');
    count(3);
    expect(await view.findByRole('radio', { name: 'All 4' })).toBeInTheDocument();
    expect(await there).toBe(true);
    expect(network.offline).toBe(false);
  });

  test('tells the other pages that the connection is back when the list comes by itself', async () => {
    const lost = () => Promise.reject(new TypeError('offline'));
    const view = show({ [INBOX]: [lost, lost, { body: inboxBody(mixed()) }] });
    await view.findByRole('alertdialog', { name: 'No connection' });
    const back = vi.fn();
    onTestFinished(network.onReturn(back));
    const { failure } = inbox;
    count(3);
    // Without an answer again.
    await vi.waitFor(() => expect(inbox.failure).not.toBe(failure));
    await tick();
    expect(back).not.toHaveBeenCalled();
    count(4);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(view.getByRole('radio', { name: 'All 4' })).toBeInTheDocument();
    expect(back).toHaveBeenCalledOnce();
    expect(network.offline).toBe(false);
  });

  test('tries at once when the browser is back online, also while an attempt still hangs', async () => {
    const view = show({
      [INBOX]: [{ body: inboxBody(mixed().slice(1)) }, { body: inboxBody(mixed()) }],
      // The attempt begun without the connection hangs, the next one is answered.
      'GET public/config': [() => new Promise(() => {}), { body: { setup_required: false } }],
    });
    await view.findByRole('radio', { name: 'All 3' });
    window.dispatchEvent(new Event('offline'));
    await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(await view.findByRole('radio', { name: 'All 4' })).toBeInTheDocument();
  });

  test.each([
    ['a list just fetched', 1],
    ['one the bell fetches again by itself', 60],
  ])('fetches the list once after an outage: %s', async (_, seconds) => {
    const list = () => ({ body: inboxBody(mixed()) });
    const view = await listed(mixed(), {
      [INBOX]: [list(), list(), list()],
      'GET public/config': [{ body: { setup_required: false } }],
    });
    window.dispatchEvent(new Event('offline'));
    await view.findByRole('alertdialog', { name: 'No connection' });
    vi.setSystemTime(Date.now() + seconds * 1000);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    const asked = () => view.calls.filter((call) => `GET ${call.path}` === INBOX).length;
    await vi.waitFor(() => expect(asked()).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toBe(2);
  });

  test('says nothing of a failure from before it opened', async () => {
    const before = show({ [INBOX]: [{ status: 500, body: { error: 'internal' } }] });
    await before.findByRole('alert');
    before.unmount();
    const view = show({ [INBOX]: [() => new Promise(() => {})] });
    expect(view.queryByRole('alert')).toBeNull();
    expect(await view.findByRole('status')).toBeInTheDocument();
  });

  test('loads the list again on the way back when that had failed before', async () => {
    await bellKnows(mixed().slice(0, 2));
    const before = show({ [INBOX]: [{ status: 500, body: { error: 'internal' } }] });
    await before.findByRole('alert');
    before.unmount();
    const view = show({ [INBOX]: [{ body: inboxBody(mixed()) }] });
    expect(view.queryByRole('alert')).toBeNull();
    expect(await view.findByRole('radio', { name: 'All 4' })).toBeChecked();
    expect(view.calls).toHaveLength(1);
  });

  test('checks the session when the hub does not know the account any more', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue();
    const view = show({ [INBOX]: [{ status: 401, body: { error: 'unauthorized' } }] });
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(view.queryByRole('alert')).toBeNull();
    refresh.mockRestore();
  });

  test('has the actions as icons beside the title on the phone, and numbers at the groups', async () => {
    setPhone(true);
    const view = await listed(mixed(), { 'POST notifications/read': [{ body: { unread: 0 } }] });
    const line = view.getByRole('heading', { level: 1 }).parentElement!;
    const all = within(line).getByRole('button', { name: 'Mark all as read' });
    expect(all).not.toHaveTextContent(/\S/);
    expect(within(line).getByRole('link', { name: 'Notification settings' })).toBeInTheDocument();
    expect([...view.container.querySelectorAll('.group')].map((group) => group.textContent.trim())).toEqual([
      'Today 2',
      'Earlier 2',
    ]);
    expect(view.getByRole('list', { name: 'Today' })).toBeInTheDocument();
    await fireEvent.click(all);
    expect(all).toHaveAttribute('aria-disabled', 'true');
  });

  test('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const view = await listed(mixed());
    expect(view.getByRole('heading', { level: 1, name: 'Benachrichtigungen' })).toBeInTheDocument();
    expect(view.getByText('Was der Hub und Ihre Apps Ihnen gemeldet haben.')).toBeInTheDocument();
    expect(view.getByRole('radio', { name: 'Alle 4' })).toBeChecked();
    expect(view.getByRole('radio', { name: 'Ungelesen 2' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Alle als gelesen markieren' })).toBeInTheDocument();
    expect(view.getByRole('list', { name: 'Heute' })).toBeInTheDocument();
    expect(view.container.querySelector('[data-row="N3"] .meta')).toHaveTextContent('Admin · Benutzer · 3 Std.');
  });
});
