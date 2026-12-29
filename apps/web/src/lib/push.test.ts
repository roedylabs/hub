import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { base64UrlBytes } from '#lib/push-keys.ts';
import { isAppleMobile, OWNER_KEY, Push, pushSupport, type PushEnv } from '#lib/push.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

const KEY = 'BAECAwQ'; // Bytes 4, 1, 2, 3, 4
const OTHER_KEY = 'BAUGBwg';
const ENDPOINT = 'https://push.example.test/abc';

function entry(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    endpoint: ENDPOINT,
    device: 'Firefox on Linux',
    created_at: '2026-11-04T10:00:00Z',
    expires_at: null,
    current: true,
    ...over,
  };
}

/** A browser with the hub's registration (once registered) and a subscription (once subscribed). */
function fakeBrowser(
  opts: {
    permission?: NotificationPermission;
    answer?: NotificationPermission;
    key?: string;
    owner?: string;
    registered?: boolean;
  } = {},
) {
  let subscription: PushSubscription | null = null;
  const unsubscribe = vi.fn(() => {
    subscription = null;
    return Promise.resolve(true);
  });
  const make = (key: string) =>
    ({
      endpoint: ENDPOINT,
      options: { applicationServerKey: base64UrlBytes(key).buffer, userVisibleOnly: true },
      toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe,
    }) as unknown as PushSubscription;
  if (opts.key) subscription = make(opts.key);
  const subscribe = vi.fn((options: PushSubscriptionOptionsInit) => {
    const bytes = options.applicationServerKey as Uint8Array;
    subscription = make(
      btoa(String.fromCharCode(...bytes))
        .replace(/=+$/, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_'),
    );
    return Promise.resolve(subscription);
  });
  let permission: NotificationPermission = opts.permission ?? 'default';
  const requestPermission = vi.fn(() => {
    permission = opts.answer ?? 'granted';
    return Promise.resolve(permission);
  });
  const registration = {
    pushManager: { getSubscription: () => Promise.resolve(subscription), subscribe },
  } as unknown as ServiceWorkerRegistration;
  let registered = opts.registered ?? opts.key !== undefined;
  const register = vi.fn(() => {
    registered = true;
    return Promise.resolve(registration);
  });
  const store = new Map<string, string>(opts.owner ? [[OWNER_KEY, opts.owner]] : []);
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const env: PushEnv = {
    support: () => 'yes',
    permission: () => permission,
    requestPermission,
    register,
    existing: () => Promise.resolve(registered ? registration : null),
    storage: () => storage,
  };
  return { env, subscribe, unsubscribe, requestPermission, register, store, current: () => subscription };
}

let push: Push;
let show: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  push = new Push();
  show = vi.spyOn(ui.toasts, 'show').mockImplementation(() => {});
  error = vi.spyOn(ui.toasts, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('support', () => {
  const nav = (userAgent: string, extra: Record<string, unknown> = {}, maxTouchPoints = 0) =>
    ({ navigator: { userAgent, maxTouchPoints, ...extra }, ...extra }) as unknown as Window & typeof globalThis;
  const full = { serviceWorker: {}, PushManager: {}, Notification: {} };

  it('recognizes browsers with and without push', () => {
    expect(pushSupport(nav('Mozilla/5.0 (X11; Linux x86_64) Firefox/150.0', full))).toBe('yes');
    expect(pushSupport(nav('Mozilla/5.0 (X11; Linux x86_64) Firefox/150.0'))).toBe('none');
  });

  it('iPhone and iPad need the home screen', () => {
    expect(pushSupport(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', { standalone: false }))).toBe(
      'ios',
    );
    expect(pushSupport(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { standalone: false }, 5))).toBe('ios');
    expect(
      pushSupport(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', { ...full, standalone: true })),
    ).toBe('yes');
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(
      false,
    );
  });

  it('states none, ios and denied', () => {
    push.env = { ...fakeBrowser().env, support: () => 'none' };
    push.readEnv();
    expect(push.status).toBe('none');
    push.env = { ...fakeBrowser().env, support: () => 'ios' };
    push.readEnv();
    expect(push.status).toBe('ios');
    push.env = fakeBrowser({ permission: 'denied' }).env;
    push.readEnv();
    expect(push.status).toBe('denied');
  });
});

describe('turning on', () => {
  it('asks, registers the hub’s worker, subscribes and remembers the account', async () => {
    const browser = fakeBrowser();
    push.env = browser.env;
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ status: 201, body: entry() }],
    });
    await push.resume('u1');
    expect(push.status).toBe('ask');
    const done = push.request();
    expect(push.status).toBe('busy');
    await done;
    expect(browser.requestPermission).toHaveBeenCalledOnce();
    expect(browser.register).toHaveBeenCalledOnce();
    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: base64UrlBytes(KEY),
    });
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      endpoint: ENDPOINT,
      expirationTime: null,
      keys: { p256dh: 'p', auth: 'a' },
    });
    expect(push.status).toBe('active');
    expect(browser.store.get(OWNER_KEY)).toBe('u1');
    expect(show).toHaveBeenCalledWith('Push turned on for this browser', 'ti-device-mobile-message');
  });

  it('without a decision nothing is subscribed', async () => {
    const browser = fakeBrowser({ answer: 'default' });
    push.env = browser.env;
    await push.request();
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(push.status).toBe('ask');
    expect(show).toHaveBeenCalledWith('The browser didn’t ask or got no answer');
  });

  it('a failure toasts and stays off', async () => {
    push.env = fakeBrowser().env;
    mockApi({ 'GET push/vapid-public-key': [{ status: 500, body: { error: 'internal' } }] });
    await push.request();
    expect(push.status).toBe('ask');
    expect(error).toHaveBeenCalledWith('Couldn’t set up push notifications');
  });
});

describe('silent registration', () => {
  it('registers this account’s subscription again for the new session', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ body: entry() }],
    });
    await push.resume('u1');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET push/vapid-public-key', 'POST push/subscriptions']);
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(push.status).toBe('active');
  });

  it('a new key replaces the subscription', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: OTHER_KEY, owner: 'u1' });
    push.env = browser.env;
    mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ status: 201, body: entry() }],
    });
    await push.resume('u1');
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.subscribe).toHaveBeenCalledOnce();
    expect(push.status).toBe('active');
  });

  it('another account’s subscription goes instead', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u0' });
    push.env = browser.env;
    const { calls } = mockApi({});
    await push.resume('u1');
    expect(calls).toEqual([]);
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.store.has(OWNER_KEY)).toBe(false);
    expect(push.status).toBe('ask');
  });

  it('without permission or a registration nothing happens', async () => {
    const { calls } = mockApi({});
    push.env = fakeBrowser({ key: KEY, owner: 'u1' }).env;
    await push.resume('u1');
    push.env = fakeBrowser({ permission: 'granted' }).env;
    await push.resume('u1');
    expect(calls).toEqual([]);
    expect(push.status).toBe('ask');
  });

  it('answers after signing out do not count', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    mockApi({
      'GET push/vapid-public-key': [
        async () => {
          await gate;
          return { body: { key: KEY } };
        },
      ],
      'POST push/subscriptions': [{ body: entry() }],
    });
    const done = push.resume('u1');
    push.reset();
    release();
    await done;
    expect(push.current).toBeNull();
  });
});

describe('signing out meanwhile', () => {
  it('a subscription posted after signing out is removed again', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [
        async () => {
          await gate;
          return { body: entry() };
        },
      ],
      'DELETE push/subscriptions/s1': [{ status: 204 }],
    });
    const done = push.resume('u1');
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    push.reset();
    release();
    await done;
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: 'push/subscriptions/s1' });
    expect(push.current).toBeNull();
  });

  // Turned on, or a test whose subscription is gone; the browser takes its time at one of the steps.
  it.each([
    ['request', 'the worker registers'],
    ['request', 'the key loads'],
    ['request', 'the browser subscribes'],
    ['test', 'the worker registers'],
    ['test', 'the key loads'],
    ['test', 'the browser subscribes'],
  ] as const)('%s turns nothing on for someone else who signs in while %s', async (what, step) => {
    const browser = fakeBrowser();
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const waits = vi.fn(() => gate);
    const register = browser.register.getMockImplementation()!;
    const subscribe = browser.subscribe.getMockImplementation()!;
    if (step === 'the worker registers') browser.register.mockImplementation(() => waits().then(register));
    if (step === 'the browser subscribes')
      browser.subscribe.mockImplementation((options) => waits().then(() => subscribe(options)));
    const key = { body: { key: KEY } };
    const { calls } = mockApi({
      'POST push/test': [{ status: 409, body: { error: 'no_subscription' } }, { body: { sent: 1 } }],
      'GET push/vapid-public-key': [step === 'the key loads' ? () => waits().then(() => key) : key, key],
      'POST push/subscriptions': [{ status: 201, body: entry() }],
      'DELETE push/subscriptions/s1': [{ status: 204 }],
    });
    await push.resume('u1');
    const done = push[what]();
    await vi.waitFor(() => expect(waits).toHaveBeenCalled());
    push.reset();
    await push.resume('u2');
    release();
    await done;
    // Nothing after the step it was at, neither at the hub nor in the browser.
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      ...(what === 'test' ? ['POST push/test'] : []),
      ...(step === 'the worker registers' ? [] : ['GET push/vapid-public-key']),
    ]);
    expect(browser.subscribe).toHaveBeenCalledTimes(step === 'the browser subscribes' ? 1 : 0);
    expect(push.current).toBeNull();
    expect(browser.store.has(OWNER_KEY)).toBe(false);
    expect(show).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('turning off after waiting for a registration of an earlier session deletes nothing', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [
        async () => {
          await gate;
          return { body: { key: KEY } };
        },
      ],
      'POST push/subscriptions': [{ body: entry() }],
      'DELETE push/subscriptions/s1': [{ status: 204 }],
    });
    const resumed = push.resume('u1');
    // The registration waits for the key; turning off waits for it.
    await vi.waitFor(() => expect(calls.some((c) => c.path === 'push/vapid-public-key')).toBe(true));
    const done = push.off();
    push.reset();
    push.current = entry({ id: 's2' });
    release();
    await Promise.all([resumed, done]);
    expect(calls.filter((c) => c.method === 'DELETE' && c.path === 'push/subscriptions/s2')).toEqual([]);
    expect(browser.unsubscribe).not.toHaveBeenCalled();
  });

  it('when that removal fails, the browser’s subscription ends instead', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [
        async () => {
          await gate;
          return { body: entry() };
        },
      ],
      'DELETE push/subscriptions/s1': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    const done = push.resume('u1');
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    push.reset();
    release();
    await done;
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
  });

  it('a 404 for that removal ends the browser’s subscription too', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [
        async () => {
          await gate;
          return { body: entry() };
        },
      ],
      'DELETE push/subscriptions/s1': [{ status: 404, body: { error: 'not_found' } }],
    });
    const done = push.resume('u1');
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    push.reset();
    release();
    await done;
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
  });

  it('a late answer leaves the entry of a newer session that took the browser over', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }, { body: { key: KEY } }, { body: { key: KEY } }],
      'POST push/subscriptions': [
        async () => {
          await gate;
          return { body: entry() };
        },
        { body: entry() },
        { body: entry() },
      ],
      'DELETE push/subscriptions/s1': [{ status: 204 }],
    });
    const stale = push.resume('u1');
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    push.reset();
    // u2 signs in on this browser and turns push on; the hub moves the endpoint (same ID) to u2's session.
    const resumed = push.resume('u2');
    await push.request();
    expect(browser.store.get(OWNER_KEY)).toBe('u2');
    release();
    await Promise.all([stale, resumed]);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(browser.unsubscribe).not.toHaveBeenCalled();
    expect(push.status).toBe('active');
  });

  it('adopted while that removal is on its way, the newer session registers again', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let releasePost: () => void = () => {};
    const post = new Promise<void>((resolve) => (releasePost = resolve));
    let releaseDelete: () => void = () => {};
    const removal = new Promise<void>((resolve) => (releaseDelete = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }, { body: { key: KEY } }, { body: { key: KEY } }],
      'POST push/subscriptions': [
        async () => {
          await post;
          return { body: entry() };
        },
        { body: entry() },
        { body: entry() },
      ],
      'DELETE push/subscriptions/s1': [
        async () => {
          await removal;
          return { status: 204 };
        },
      ],
    });
    const stale = push.resume('u1');
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    push.reset();
    releasePost();
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    // u2 signs in and this browser counts as theirs while the DELETE is pending.
    const resumed = push.resume('u2');
    browser.store.set(OWNER_KEY, 'u2');
    releaseDelete();
    await Promise.all([stale, resumed]);
    // Three registrations: the stale one, u2's, and the repair after the DELETE; wait for the repair to finish.
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(3));
    // Let the repair's answer land, then check nothing failed after it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(push.status).toBe('active');
    expect(calls.filter((c) => c.path === 'push/vapid-public-key')).toHaveLength(3);
    const methods = calls.map((c) => c.method);
    expect(methods.lastIndexOf('POST')).toBeGreaterThan(methods.indexOf('DELETE'));
    expect(browser.unsubscribe).not.toHaveBeenCalled();
  });

  it('turning off leaves the browser alone once another session began', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ body: entry() }],
      'DELETE push/subscriptions/s1': [
        async () => {
          await gate;
          return { status: 204 };
        },
      ],
    });
    await push.resume('u1');
    const done = push.off();
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    push.reset();
    browser.store.set(OWNER_KEY, 'u2');
    release();
    await done;
    expect(browser.unsubscribe).not.toHaveBeenCalled();
    expect(browser.store.get(OWNER_KEY)).toBe('u2');
  });
});

describe('test and turning off', () => {
  it('a test after the session ended registers again and tries once more', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    const { calls } = mockApi({
      'POST push/test': [{ status: 409, body: { error: 'no_subscription' } }, { body: { sent: 1 } }],
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ body: entry() }],
    });
    await push.test();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST push/test',
      'GET push/vapid-public-key',
      'POST push/subscriptions',
      'POST push/test',
    ]);
    expect(show).toHaveBeenCalledWith('Test sent', 'ti-send');
  });

  it('turning off removes the subscription at the hub and in the browser', async () => {
    const browser = fakeBrowser({ permission: 'granted', key: KEY, owner: 'u1' });
    push.env = browser.env;
    const { calls } = mockApi({
      'GET push/vapid-public-key': [{ body: { key: KEY } }],
      'POST push/subscriptions': [{ body: entry() }],
      'DELETE push/subscriptions/s1': [{ status: 204 }],
    });
    await push.resume('u1');
    await push.off();
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: 'push/subscriptions/s1' });
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.current()).toBeNull();
    expect(browser.store.has(OWNER_KEY)).toBe(false);
    expect(push.status).toBe('ask');
    expect(show).toHaveBeenCalledWith('Push turned off for this browser', 'ti-bell-off');
  });
});
