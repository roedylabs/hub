// Settings › Notifications without the page: the banner's counts and tone, the pause, the test email, what the page
// loads (`NotificationsPage`), and the topics' channels (`NotificationSettings`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTime, ui } from '@roedy/ui';
import { NotificationSettings, type Channel, type NotificationSource } from '#lib/notification-settings.svelte.ts';
import {
  countsOf,
  NotificationsPage,
  pauseEnd,
  pauseText,
  pausedUntil,
  TestEmail,
  tomorrowAt,
  toneOf,
} from '#lib/notifications-page.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { push } from '#lib/push.svelte.ts';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

// Changes are sent for the signed-in account only.
beforeEach(() => signIn('user'));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  push.reset();
  ui.reset();
  resetSignedIn();
});

const HOUR = 3_600_000;

interface Reply {
  status?: number;
  body?: unknown;
}

/** An answer that comes when the test gives it. */
function later() {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  return { reply: () => promise, answer: resolve };
}

const FAILS: Reply = { status: 500, body: {} };
/** A request without an answer. */
const lost = () => Promise.reject(new TypeError('offline'));

/** Gives what has been answered the time to arrive. */
const arrived = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Every topic that can be switched off is off. */
function quiet(): NotificationSource[] {
  return sourcesOf().map((s) => ({
    ...s,
    topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })),
  }));
}

describe('banner', () => {
  it('counts the kinds of notice and where they arrive', () => {
    const rest = { others: 2, restorable: true };
    expect(countsOf(sourcesOf(), true)).toEqual({ total: 3, on: 3, bell: 3, email: 2, push: 0, min: false, ...rest });
    // With the bell off none counts there.
    expect(countsOf(sourcesOf(), false).bell).toBe(0);
    expect(countsOf(quiet(), true)).toEqual({ total: 3, on: 1, bell: 1, email: 1, push: 0, min: true, ...rest });
  });

  it('knows that only security is left, whether it comes by push or not', () => {
    const sources = quiet();
    sources[0]!.topics[0]!.channels = ['app', 'email', 'push'];
    expect(countsOf(sources, true)).toMatchObject({ on: 1, push: 1, min: true });
    sources[1]!.topics[0]!.channels = ['push'];
    expect(countsOf(sources, true)).toMatchObject({ on: 2, push: 2, min: false });
  });

  it('knows that nothing is turned off where security is all there is', () => {
    const [hub] = sourcesOf();
    expect(countsOf([hub!], true)).toMatchObject({ total: 1, on: 1, others: 0, min: false });
    hub!.topics[0]!.channels = ['app', 'email', 'push'];
    expect(countsOf([hub!], true)).toMatchObject({ total: 1, on: 1, others: 0, min: false });
    // Nor before the topics have loaded.
    expect(countsOf([], true).min).toBe(false);
  });

  it('knows whether "Recommended settings" would turn anything on', () => {
    const sources = quiet();
    const [invitations, reminders] = sources[1]!.topics;
    invitations!.defaults = [];
    expect(countsOf(sources, true)).toMatchObject({ min: true, restorable: true });
    reminders!.defaults = [];
    expect(countsOf(sources, true)).toMatchObject({ min: true, restorable: false });
  });

  it('says paused before the bell off before only security', () => {
    const all = countsOf(sourcesOf(), true);
    const min = countsOf(quiet(), true);
    expect(toneOf(true, false, min)).toBe('pause');
    expect(toneOf(false, false, min)).toBe('off');
    expect(toneOf(false, true, min)).toBe('min');
    expect(toneOf(false, true, all)).toBe('ok');
  });
});

describe('pause', () => {
  it('ends tomorrow at a given hour in the account’s time zone, across a change of daylight saving time', () => {
    // October 25, 2026: Berlin goes from summer to winter time at night.
    const now = Date.parse('2026-10-24T20:00:00Z');
    expect(tomorrowAt(now, 8, 'Europe/Berlin')).toBe(Date.parse('2026-10-25T07:00:00Z'));
    expect(tomorrowAt(now, 8, 'UTC')).toBe(Date.parse('2026-10-25T08:00:00Z'));
    expect(tomorrowAt(Date.parse('2026-10-24T23:30:00Z'), 8, 'Europe/Berlin')).toBe(Date.parse('2026-10-26T07:00:00Z'));
    // An unknown zone falls back to the device's (Europe/Berlin in the tests).
    expect(tomorrowAt(now, 8, 'Nowhere/Invalid')).toBe(Date.parse('2026-10-25T07:00:00Z'));
  });

  it('pauses for one hour, three hours or until tomorrow morning', () => {
    const now = Date.parse('2026-10-26T12:00:00Z');
    expect(pauseEnd('1', now, 'UTC')).toBe(now + HOUR);
    expect(pauseEnd('3', now, 'UTC')).toBe(now + 3 * HOUR);
    expect(pauseEnd('tom', now, 'UTC')).toBe(Date.parse('2026-10-27T08:00:00Z'));
  });

  it('names the next morning as "tomorrow", other ends by their time', () => {
    const now = Date.parse('2026-10-26T12:00:00Z');
    const morning = pauseEnd('tom', now, 'UTC');
    expect(pauseText(morning, now, 'UTC')).toBe(`tomorrow, ${formatTime(morning)}`);
    expect(pauseText(now + HOUR, now, 'UTC')).toBe(formatTime(now + HOUR));
  });

  it('knows a running pause only', () => {
    const now = Date.parse('2026-10-26T12:00:00Z');
    expect(pausedUntil('2026-10-26T13:00:00Z', now)).toBe(now + HOUR);
    expect(pausedUntil('2026-10-26T11:00:00Z', now)).toBeNull();
    expect(pausedUntil('not a date', now)).toBeNull();
    expect(pausedUntil(null, now)).toBeNull();
  });
});

describe('test email', () => {
  it('sends the test email once at a time and says where it went', async () => {
    let answer: (a: { status?: number }) => void = () => {};
    const { calls } = mockApi({
      'POST notifications/test-email': [() => new Promise((resolve) => (answer = resolve))],
    });
    const test = new TestEmail();
    const sending = test.send('alex@example.com');
    void test.send('alex@example.com');
    expect(test.busy).toBe(true);
    answer({ status: 204 });
    await sending;
    expect([test.busy, test.sent, calls.length]).toEqual([false, true, 1]);
    expect(ui.toast?.text).toBe('Test email sent to alex@example.com');
  });

  it('reports a failure, and the wait after too many requests', async () => {
    mockApi({
      'POST notifications/test-email': [
        { status: 500, body: {} },
        { status: 429, body: { error: 'rate_limited', retry_after: 120 } },
      ],
    });
    const test = new TestEmail();
    await test.send('alex@example.com');
    expect(ui.toast).toMatchObject({ text: 'Couldn’t send the test email', error: true });
    await test.send('alex@example.com');
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 2 minutes.', error: true });
    expect(test.sent).toBe(false);
  });

  it('tells nobody else who has signed in meanwhile', async () => {
    const [sent, failed] = [later(), later()];
    mockApi({ 'POST notifications/test-email': [sent.reply, failed.reply] });
    for (const [answer, reply] of [
      [sent.answer, { status: 204 }],
      [failed.answer, FAILS],
    ] as const) {
      const sending = new TestEmail().send('alex@example.com');
      session.current = { ...session.current!, id: `${session.current!.id}2` };
      answer(reply);
      await sending;
      expect(ui.toast).toBeNull();
    }
  });
});

describe('what the page loads', () => {
  const notice = (id: string, read = false) => ({
    id,
    title: `Notice ${id}`,
    created_at: '2026-10-26T11:00:00Z',
    read,
  });
  /** The notices that show, the unread ones, and how the newest load ended. */
  const shown = ({ recent }: NotificationsPage) => [
    recent.last?.items.map((n) => n.id),
    recent.last?.unread,
    recent.status,
  ];

  it('keeps the newest four notices and the unread count, also when a later load fails', async () => {
    mockApi({
      'GET notifications': [
        { body: { notifications: ['1', '2', '3', '4', '5'].map((id) => notice(id)), unread: 7 } },
        FAILS,
      ],
    });
    const p = new NotificationsPage();
    await p.recent.load();
    expect(shown(p)).toEqual([['1', '2', '3', '4'], 7, 'ready']);
    await p.recent.load();
    expect(shown(p)).toEqual([['1', '2', '3', '4'], 7, 'failed']);
  });

  it('knows a list it could not read from one that is empty', async () => {
    mockApi({ 'GET notifications': [FAILS, { body: {} }, { body: { notifications: [] } }] });
    const p = new NotificationsPage();
    await p.recent.load();
    expect(shown(p)).toEqual([undefined, undefined, 'failed']);
    // Nor is an answer without a list an empty one.
    await p.recent.load();
    expect(shown(p)).toEqual([undefined, undefined, 'failed']);
    await p.recent.load();
    expect(shown(p)).toEqual([[], 0, 'ready']);
  });

  it('applies only the latest of two loads', async () => {
    const older = later();
    mockApi({ 'GET notifications': [older.reply, { body: { notifications: [notice('new', true)] } }] });
    const p = new NotificationsPage();
    const first = p.recent.load();
    await p.recent.load();
    older.answer({ body: { notifications: [notice('old')] } });
    await first;
    await arrived();
    expect(shown(p)).toEqual([['new'], 0, 'ready']);
  });

  it('loads what is missing once the connection is back, and nothing that is there', async () => {
    const { calls } = mockApi({
      'GET notifications/settings': [FAILS, { body: { sources: sourcesOf() } }],
      'GET notifications': [FAILS, { body: { notifications: [notice('1')] } }],
      'GET push/subscriptions': [FAILS, { body: { subscriptions: [{}, {}] } }],
    });
    const p = new NotificationsPage();
    p.start();
    await vi.waitFor(() =>
      expect([p.topics.status, p.recent.status, p.devices.status]).toEqual(['failed', 'failed', 'failed']),
    );
    expect(p.devices.value).toBeNull();
    p.reload();
    await vi.waitFor(() => expect([p.topics.status, p.recent.status, p.devices.value]).toEqual(['ready', 'ready', 2]));
    p.reload();
    expect(calls).toHaveLength(6);
  });

  it('registers this browser for push again if that failed without a connection', () => {
    mockApi({});
    const resume = vi.spyOn(push, 'resume').mockResolvedValue();
    const p = new NotificationsPage();
    p.start();
    expect(resume.mock.calls).toEqual([[session.user!.id]]);
    // Not allowed, or not known yet.
    p.reload();
    push.permission = 'granted';
    // Being turned on or off right now: that reports itself.
    push.busy = true;
    p.reload();
    push.busy = false;
    // It is registered.
    push.current = { id: 'me', endpoint: '', device: '', created_at: '', expires_at: null, current: true };
    p.reload();
    expect(resume).toHaveBeenCalledTimes(1);
    push.current = null;
    p.reload();
    expect(resume).toHaveBeenCalledTimes(2);
    push.permission = 'default';
  });
});

describe('topics', () => {
  /** The calendar's topics by their place in `sourcesOf`. */
  const [INVITATIONS, REMINDERS] = [0, 1];
  const channels = (p: NotificationSettings, topic: number) => p.sources[1]!.topics[topic]!.channels;
  const flip = (p: NotificationSettings, topic: number, channel: Channel) =>
    p.toggle('calendar', p.sources[1]!.topics[topic]!, channel);
  /** `GET` or `PUT notifications/settings` with these answers; `sent` counts the calls of a method. */
  function settings(
    get: (Reply | (() => Promise<Reply>))[],
    put: (Reply | (() => Promise<Reply>))[] = [],
    there = true,
  ) {
    const { calls } = mockApi({
      'GET notifications/settings': get,
      'PUT notifications/settings': put,
      ...(there ? { [ASKED]: [{ body: {} }] } : {}),
    });
    return { calls, sent: (method: string) => calls.filter((c) => c.method === method).length };
  }
  const has = (sources: NotificationSource[]): Reply => ({ body: { sources } });
  async function loaded() {
    const p = new NotificationSettings();
    await p.load();
    return p;
  }

  it('keeps the failure of the first load until "Try again" brings the settings', async () => {
    const second = later();
    const { sent } = settings([FAILS, second.reply]);
    const p = await loaded();
    expect([p.status, p.failure]).toEqual(['failed', 'That didn’t work. Please try again.']);
    const again = p.retry();
    // A second click does nothing.
    await p.retry();
    expect([p.status, p.retrying, sent('GET')]).toEqual(['failed', true, 2]);
    second.answer(has(sourcesOf()));
    await again;
    expect([p.status, p.retrying]).toEqual(['ready', false]);
  });

  it('asks for the account again when the session has ended', async () => {
    settings([{ status: 401, body: { error: 'unauthorized' } }]);
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue();
    await loaded();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('switches a channel at once and leaves locked ones alone', async () => {
    const { calls, sent } = settings([has(sourcesOf())], [has(sourcesOf())]);
    const p = await loaded();
    void p.toggle(null, p.sources[0]!.topics[0]!, 'email');
    void flip(p, REMINDERS, 'push');
    expect(channels(p, REMINDERS)).toEqual(['app', 'email', 'push']);
    await vi.waitFor(() => expect(sent('PUT')).toBe(1));
    expect(calls.at(-1)?.body).toEqual({
      app: 'calendar',
      topic: 'reminders',
      channels: ['app', 'email', 'push'],
      session: '01SESSION',
    });
  });

  it('"Recommended settings" sends only the topics off their defaults', async () => {
    const [first, second] = [later(), later()];
    const { calls, sent } = settings([has(quiet())], [first.reply, second.reply]);
    const p = await loaded();
    const all = () => p.sources.flatMap((s) => s.topics.map((t) => t.channels));
    const done = p.recommend();
    const recommended = [['app', 'email'], ['app'], ['app', 'email']];
    expect(all()).toEqual(recommended);
    expect(p.recommending).toBe(true);
    await vi.waitFor(() => expect(sent('PUT')).toBe(1));
    // The first answer is from before the second change, which shows all the same.
    const half = quiet();
    half[1]!.topics[INVITATIONS]!.channels = ['app'];
    first.answer(has(half));
    await vi.waitFor(() => expect(sent('PUT')).toBe(2));
    expect(all()).toEqual(recommended);
    // The last answer names a topic as only the server can: the page shows that one.
    const last = sourcesOf();
    last[0]!.topics[0]!.name = 'Security (server)';
    second.answer(has(last));
    expect(await done).toBe(true);
    expect(p.recommending).toBe(false);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { app: 'calendar', topic: 'invitations', channels: null, session: '01SESSION' },
      { app: 'calendar', topic: 'reminders', channels: null, session: '01SESSION' },
    ]);
    expect(p.sources[0]!.topics[0]!.name).toBe('Security (server)');
    expect(countsOf(p.sources, true).on).toBe(3);
  });

  it('takes a failed change back at once, not the one after it, whose answer has everything', async () => {
    const second = later();
    const { sent } = settings([has(sourcesOf())], [FAILS, second.reply]);
    const p = await loaded();
    const failed = flip(p, REMINDERS, 'app');
    const saved = flip(p, INVITATIONS, 'app');
    expect([channels(p, INVITATIONS), channels(p, REMINDERS)]).toEqual([[], ['email']]);
    expect(await failed).toBe(false);
    expect(ui.toast).toMatchObject({ text: m.error_pref(), error: true });
    expect([channels(p, INVITATIONS), channels(p, REMINDERS)]).toEqual([[], ['app', 'email']]);
    second.answer(has(sourcesOf(false)));
    expect(await saved).toBe(true);
    expect([channels(p, INVITATIONS), channels(p, REMINDERS)]).toEqual([[], ['app', 'email']]);
    expect(sent('GET')).toBe(1);
  });

  it('shows a change whose answer got lost as soon as it is read back', async () => {
    const { sent } = settings([has(sourcesOf()), has(sourcesOf(false))], [lost]);
    const p = await loaded();
    expect(await flip(p, INVITATIONS, 'app')).toBe(false);
    expect(ui.toast?.error).toBe(true);
    expect(channels(p, INVITATIONS)).toEqual(['app']);
    await vi.waitFor(() => expect(channels(p, INVITATIONS)).toEqual([]));
    expect(sent('GET')).toBe(2);
  });

  it('reads what could not be read back once the connection is back, then nothing more', async () => {
    const { sent } = settings([has(sourcesOf()), lost, has(sourcesOf(false))], [lost], false);
    const p = await loaded();
    expect(await flip(p, INVITATIONS, 'app')).toBe(false);
    await vi.waitFor(() => expect(sent('GET')).toBe(2));
    await arrived();
    expect([p.status, channels(p, INVITATIONS)]).toEqual(['ready', ['app']]);
    p.reload();
    await vi.waitFor(() => expect(channels(p, INVITATIONS)).toEqual([]));
    p.reload();
    expect(sent('GET')).toBe(3);
  });

  it('reads again when the tab shows again: once, unless an answer on its way tells, and after an outage', async () => {
    const [first, put] = [later(), later()];
    const { calls } = mockApi({
      'GET notifications/settings': [first.reply, lost, { body: { sources: quiet() } }],
      'PUT notifications/settings': [put.reply],
      [ASKED]: [lost],
    });
    const s = new NotificationSettings();
    const loading = s.load();
    // The first load is still on its way.
    s.follow();
    expect(calls).toHaveLength(1);
    first.answer({ body: { sources: sourcesOf() } });
    await loading;
    const saved = s.toggle('calendar', s.sources[1]!.topics[0]!, 'app');
    s.follow();
    await arrived();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
    put.answer({ body: { sources: sourcesOf(false) } });
    await saved;
    s.follow();
    await arrived();
    expect([s.status, s.sources, calls.length]).toEqual(['ready', sourcesOf(false), 3]);
    // No answer to that: due once the connection is back.
    s.reload();
    await vi.waitFor(() => expect(s.sources).toEqual(quiet()));
    s.reload();
    expect(calls).toHaveLength(4);
  });

  it('goes on with the next change while a failed one is still being read back, and keeps its answer', async () => {
    const back = later();
    const { sent } = settings([has(sourcesOf()), back.reply], [FAILS, has(sourcesOf(false))]);
    const p = await loaded();
    expect(await flip(p, REMINDERS, 'push')).toBe(false);
    expect(sent('GET')).toBe(2);
    expect(await flip(p, INVITATIONS, 'app')).toBe(true);
    // What is read back now began before that change.
    back.answer(has(sourcesOf()));
    await arrived();
    expect(channels(p, INVITATIONS)).toEqual([]);
  });

  it('shows what is read while a change is on its way, with the change over it', async () => {
    const [back, second] = [later(), later()];
    settings([has(sourcesOf()), back.reply], [FAILS, second.reply]);
    const p = await loaded();
    await flip(p, REMINDERS, 'push');
    const changing = flip(p, REMINDERS, 'push');
    // Another tab has turned the invitations off.
    back.answer(has(sourcesOf(false)));
    await vi.waitFor(() => expect(channels(p, INVITATIONS)).toEqual([]));
    expect(channels(p, REMINDERS)).toEqual(['app', 'email', 'push']);
    second.answer(FAILS);
    expect(await changing).toBe(false);
    expect([channels(p, INVITATIONS), channels(p, REMINDERS)]).toEqual([[], ['app', 'email']]);
  });

  it('does not drop a load for the connection that returns meanwhile, but repeats it once if it fails', async () => {
    const [first, second] = [later(), later()];
    const { sent } = settings([first.reply, second.reply]);
    const p = new NotificationSettings();
    const loading = p.load();
    p.reload();
    expect(sent('GET')).toBe(1);
    first.answer(FAILS);
    await vi.waitFor(() => expect(sent('GET')).toBe(2));
    expect(p.status).toBe('loading');
    second.answer(FAILS);
    await loading;
    expect([p.status, sent('GET')]).toEqual(['failed', 2]);
  });

  it('sends nothing for an account that signed out or was replaced meanwhile', async () => {
    const first = later();
    const { sent } = settings([has(sourcesOf()), has(sourcesOf())], [first.reply]);
    const p = await loaded();
    const sending = flip(p, REMINDERS, 'push');
    const waiting = flip(p, INVITATIONS, 'app');
    await vi.waitFor(() => expect(sent('PUT')).toBe(1));
    // The same account signs in again (a new session) before the queue drains – or another one: the session differs.
    session.current = { ...session.current!, id: '01JNEWSESSION' };
    first.answer(has(sourcesOf()));
    // Whoever is signed in now did not save anything.
    expect(await sending).toBe(false);
    expect(await waiting).toBe(false);
    // The change not sent does not stay on screen: the settings are read again, without a toast.
    expect([sent('PUT'), sent('GET')]).toEqual([1, 2]);
    expect(channels(p, INVITATIONS)).toEqual(['app']);
    expect(ui.toast).toBeNull();
  });

  it('reads the settings again, without a toast, when the server refuses a change for another session', async () => {
    const { sent } = settings(
      [has(sourcesOf()), has(sourcesOf())],
      [{ status: 409, body: { error: 'session_mismatch' } }],
    );
    const p = await loaded();
    expect(await flip(p, REMINDERS, 'push')).toBe(false);
    expect(ui.toast).toBeNull();
    expect(sent('GET')).toBe(2);
    expect(channels(p, REMINDERS)).not.toContain('push');
  });

  it('still sends what waits when the page is left, and says what failed, but changes nothing on it', async () => {
    const first = later();
    const { sent } = settings([has(sourcesOf())], [first.reply, FAILS]);
    const p = await loaded();
    const saved = flip(p, INVITATIONS, 'app');
    const failed = flip(p, REMINDERS, 'app');
    p.dispose();
    first.answer(has(sourcesOf()));
    expect(await saved).toBe(true);
    expect(await failed).toBe(false);
    expect(ui.toast?.text).toBe(m.error_pref());
    expect([sent('PUT'), sent('GET')]).toEqual([2, 1]);
    expect([channels(p, INVITATIONS), channels(p, REMINDERS)]).toEqual([[], ['email']]);
  });

  it('changes nothing once the page is left', async () => {
    const first = later();
    settings([first.reply]);
    const p = new NotificationSettings();
    const loading = p.load();
    p.dispose();
    first.answer(has(sourcesOf()));
    await loading;
    expect([p.status, p.sources]).toEqual(['loading', []]);
  });
});
