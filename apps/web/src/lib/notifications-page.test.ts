// Settings › Notifications without the page: the banner's counts and tone, the pause, the test email, the recent
// notices, and the topics' channels (`NotificationSettings`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTime, ui } from '@roedy/ui';
import { NotificationSettings, type NotificationSource } from '#lib/notification-settings.svelte.ts';
import {
  countsOf,
  pauseEnd,
  pauseText,
  pausedUntil,
  RecentNotices,
  TestEmail,
  tomorrowAt,
  toneOf,
} from '#lib/notifications-page.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

// Changes are sent for the signed-in account only.
beforeEach(() => signIn('user'));

afterEach(() => {
  vi.unstubAllGlobals();
  ui.reset();
  resetSignedIn();
});

const HOUR = 3_600_000;

/** Every topic that can be switched off is off. */
function quiet(): NotificationSource[] {
  return sourcesOf().map((s) => ({
    ...s,
    topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })),
  }));
}

describe('banner', () => {
  it('counts the kinds of notice and where they arrive', () => {
    expect(countsOf(sourcesOf(), true)).toEqual({ total: 3, on: 3, bell: 3, email: 2, push: 0, min: false });
    // With the bell off none counts there.
    expect(countsOf(sourcesOf(), false).bell).toBe(0);
    expect(countsOf(quiet(), true)).toEqual({ total: 3, on: 1, bell: 1, email: 1, push: 0, min: true });
    expect(countsOf([], true).min).toBe(false);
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
    // 25 October 2026: Berlin goes from summer to winter time at night.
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
});

describe('recent notices', () => {
  const notice = (id: string, read = false) => ({
    id,
    title: `Notice ${id}`,
    created_at: '2026-10-26T11:00:00Z',
    read,
  });

  it('keeps the newest four and the unread count; a failed load keeps them', async () => {
    mockApi({
      'GET notifications': [
        { body: { notifications: ['1', '2', '3', '4', '5'].map((id) => notice(id)), unread: 7 } },
        { status: 500, body: {} },
      ],
    });
    const recent = new RecentNotices();
    await recent.load();
    expect([recent.items.map((n) => n.id), recent.unread, recent.loaded]).toEqual([['1', '2', '3', '4'], 7, true]);
    await recent.load();
    expect(recent.items).toHaveLength(4);
  });

  it('knows a list it could not read from one that is empty', async () => {
    mockApi({ 'GET notifications': [{ status: 500, body: {} }, { body: { notifications: [] } }] });
    const recent = new RecentNotices();
    await recent.load();
    expect([recent.loaded, recent.failed]).toEqual([false, true]);
    await recent.load();
    expect([recent.loaded, recent.failed, recent.items]).toEqual([true, false, []]);
  });

  it('applies only the latest of two loads', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({
      'GET notifications': [
        () => new Promise((resolve) => (answer = resolve)),
        { body: { notifications: [notice('new', true)] } },
      ],
    });
    const recent = new RecentNotices();
    const older = recent.load();
    await recent.load();
    answer({ body: { notifications: [notice('old')] } });
    await older;
    expect([recent.items.map((n) => n.id), recent.unread]).toEqual([['new'], 0]);
  });
});

describe('topics', () => {
  it('shows the failure of the first load and loads again', async () => {
    mockApi({
      'GET notifications/settings': [{ status: 500, body: {} }, { body: { sources: sourcesOf() } }],
    });
    const p = new NotificationSettings();
    await p.load();
    expect([p.status, p.failure]).toEqual(['failed', 'That didn’t work. Please try again.']);
    p.retry();
    expect(p.status).toBe('loading');
    await vi.waitFor(() => expect(p.status).toBe('ready'));
  });

  it('switches a channel at once and leaves locked ones alone', async () => {
    const { calls } = mockApi({
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
      'PUT notifications/settings': [{ body: { sources: sourcesOf() } }],
    });
    const p = new NotificationSettings();
    await p.load();
    const security = p.sources[0]!.topics[0]!;
    const reminders = p.sources[1]!.topics[1]!;
    void p.toggle(null, security, 'email');
    void p.toggle('calendar', reminders, 'push');
    expect(reminders.channels).toEqual(['app', 'email', 'push']);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    expect(calls.at(-1)?.body).toEqual({
      app: 'calendar',
      topic: 'reminders',
      channels: ['app', 'email', 'push'],
      session: '01SESSION',
    });
  });

  it('"Recommended settings" sends only the topics off their defaults', async () => {
    let first: (reply: { body: unknown }) => void = () => {};
    // The last answer names a topic as only the server can: the page must show that one.
    const last = sourcesOf();
    last[0]!.topics[0]!.name = 'Security (server)';
    let second: (reply: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET notifications/settings': [{ body: { sources: quiet() } }],
      'PUT notifications/settings': [
        () => new Promise((resolve) => (first = resolve)),
        () => new Promise((resolve) => (second = resolve)),
      ],
    });
    const p = new NotificationSettings();
    await p.load();
    const done = p.recommend();
    expect(p.sources.flatMap((s) => s.topics.map((t) => t.channels))).toEqual([
      ['app', 'email'],
      ['app'],
      ['app', 'email'],
    ]);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    // The first answer (older) does not replace what shows; only the last one does.
    const optimistic = p.sources.flatMap((s) => s.topics.map((t) => t.channels));
    first({ body: { sources: quiet() } });
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(p.sources.flatMap((s) => s.topics.map((t) => t.channels))).toEqual(optimistic);
    second({ body: { sources: last } });
    expect(await done).toBe(true);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { app: 'calendar', topic: 'invitations', channels: null, session: '01SESSION' },
      { app: 'calendar', topic: 'reminders', channels: null, session: '01SESSION' },
    ]);
    expect(p.sources[0]!.topics[0]!.name).toBe('Security (server)');
    expect(countsOf(p.sources, true).on).toBe(3);
  });

  it('after a failed change, toasts and loads again once the queued changes are through', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf(false) } }],
      'PUT notifications/settings': [
        { status: 500, body: {} },
        async () => {
          await gate;
          return { body: { sources: sourcesOf(false) } };
        },
      ],
    });
    const p = new NotificationSettings();
    await p.load();
    void p.toggle('calendar', p.sources[1]!.topics[1]!, 'app');
    void p.toggle('calendar', p.sources[1]!.topics[0]!, 'app');
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(ui.toast).toMatchObject({ text: 'Couldn’t save the change', error: true });
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    release();
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    await vi.waitFor(() => expect(p.sources[1]!.topics[0]!.channels).toEqual([]));
  });

  it('shows the confirmed channels again when a failed change cannot be read back', async () => {
    mockApi({
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { status: 500, body: {} }],
      'PUT notifications/settings': [{ status: 500, body: {} }],
    });
    const p = new NotificationSettings();
    await p.load();
    const before = p.sources[1]!.topics[0]!.channels;
    const saved = await p.toggle('calendar', p.sources[1]!.topics[0]!, 'app');
    expect(saved).toBe(false);
    await vi.waitFor(() => expect(p.sources[1]!.topics[0]!.channels).toEqual(before));
  });

  it('keeps a newer change when a failed one cannot be read back', async () => {
    let reload: (reply: { status: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET notifications/settings': [
        { body: { sources: sourcesOf() } },
        () => new Promise((resolve) => (reload = resolve)),
      ],
      'PUT notifications/settings': [{ status: 500, body: {} }, () => new Promise(() => {})],
    });
    const p = new NotificationSettings();
    await p.load();
    const failed = p.toggle('calendar', p.sources[1]!.topics[0]!, 'app');
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    // While the failed change is read back, another one comes (its answer still on its way).
    void p.toggle('calendar', p.sources[1]!.topics[1]!, 'push');
    reload({ status: 500, body: {} });
    expect(await failed).toBe(false);
    expect(p.sources[1]!.topics[1]!.channels).toContain('push');
  });

  it('sends nothing for an account that signed out or was replaced meanwhile', async () => {
    let first: (reply: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
      'PUT notifications/settings': [() => new Promise((resolve) => (first = resolve))],
    });
    const p = new NotificationSettings();
    await p.load();
    void p.toggle('calendar', p.sources[1]!.topics[1]!, 'push');
    const waiting = p.toggle('calendar', p.sources[1]!.topics[0]!, 'app');
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    // The same account signs in again (a new session) before the queue drains – or another one: the session differs.
    session.current = { ...session.current!, id: '01JNEWSESSION' };
    first({ body: { sources: sourcesOf() } });
    expect(await waiting).toBe(false);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    // The change not sent does not stay on screen: the settings are read again, without a toast.
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    expect(p.sources[1]!.topics[0]!.channels).toEqual(sourcesOf()[1]!.topics[0]!.channels);
    expect(ui.toast).toBeNull();
  });

  it('reads the settings again, without a toast, when the server refuses a change for another session', async () => {
    const { calls } = mockApi({
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
      'PUT notifications/settings': [{ status: 409, body: { error: 'session_mismatch' } }],
    });
    const p = new NotificationSettings();
    await p.load();
    expect(await p.toggle('calendar', p.sources[1]!.topics[1]!, 'push')).toBe(false);
    expect(ui.toast).toBeNull();
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    expect(p.sources[1]!.topics[1]!.channels).not.toContain('push');
  });

  it('changes nothing once the page is left', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({ 'GET notifications/settings': [() => new Promise((resolve) => (answer = resolve))] });
    const p = new NotificationSettings();
    const loading = p.load();
    p.dispose();
    answer({ body: { sources: sourcesOf() } });
    await loading;
    expect([p.status, p.sources]).toEqual(['loading', []]);
  });
});
