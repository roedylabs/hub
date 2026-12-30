// Taken over from Roedy Mail (`apps/web/src/lib/state/network.test.ts`) without the JMAP client's error type and the
// Stalwart sign-in: an app's own errors without a response are set as `network.unanswered`.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { NetworkError, api, apiBlob } from '../api.ts';
import { devLog } from './devlog.svelte.ts';
import { ASK_MS, Network, PROBE_MS, appFetch, isUnanswered, network, pollVisible } from './network.svelte.ts';

/** Window with `navigator.onLine` that can fire `online`/`offline`. */
function fakeWindow(onLine: boolean | undefined) {
  const target = new EventTarget();
  const state = { navigator: { onLine } };
  return { win: Object.assign(target, state) as unknown as Window, state };
}

afterEach(() => {
  network.simulated = false;
  network.online = true;
  network.forget();
  network.unanswered = isUnanswered;
  devLog.clear();
  vi.unstubAllGlobals();
});

describe('Network', () => {
  it('reads the connection when attaching; without information it counts as there', () => {
    const net = new Network();
    net.attach(fakeWindow(false).win);
    expect(net.online).toBe(false);
    expect(net.offline).toBe(true);
    net.attach(fakeWindow(undefined).win);
    expect(net.online).toBe(true);
    expect(net.offline).toBe(false);
    expect(devLog.entries).toEqual([]);
  });

  it('reports the end of an offline phase once, until the listener unsubscribes', () => {
    const net = new Network();
    const { win, state } = fakeWindow(true);
    net.attach(win);
    const returned = vi.fn();
    const stop = net.onReturn(returned);

    win.dispatchEvent(new Event('online'));
    expect(returned).not.toHaveBeenCalled();
    state.navigator.onLine = false;
    win.dispatchEvent(new Event('offline'));
    expect(returned).not.toHaveBeenCalled();
    state.navigator.onLine = true;
    win.dispatchEvent(new Event('online'));
    expect(returned).toHaveBeenCalledTimes(1);

    net.simulate(true);
    net.simulate(false);
    expect(returned).toHaveBeenCalledTimes(2);

    stop();
    net.simulate(true);
    net.simulate(false);
    expect(returned).toHaveBeenCalledTimes(2);
  });

  it('reports nothing while the other source is still offline', () => {
    const net = new Network();
    const { win, state } = fakeWindow(true);
    net.attach(win);
    const returned = vi.fn();
    net.onReturn(returned);

    state.navigator.onLine = false;
    win.dispatchEvent(new Event('offline'));
    net.simulate(true);
    net.simulate(false);
    expect(returned).not.toHaveBeenCalled();

    net.simulate(true);
    state.navigator.onLine = true;
    win.dispatchEvent(new Event('online'));
    expect(returned).not.toHaveBeenCalled();
    net.simulate(false);
    expect(returned).toHaveBeenCalledTimes(1);
  });

  it('follows the browser and records it in the log until detached', () => {
    const net = new Network();
    const { win, state } = fakeWindow(true);
    const detach = net.attach(win);

    state.navigator.onLine = false;
    win.dispatchEvent(new Event('offline'));
    expect(net.offline).toBe(true);
    state.navigator.onLine = true;
    win.dispatchEvent(new Event('online'));
    expect(net.offline).toBe(false);
    expect(devLog.entries.map((e) => [e.level, e.msg])).toEqual([
      ['info', 'Back online'],
      ['warning', 'Connection lost'],
    ]);

    detach();
    state.navigator.onLine = false;
    win.dispatchEvent(new Event('offline'));
    expect(net.online).toBe(true);
  });

  it('follows the requests instead of the browser: one origin with a response is enough', () => {
    const net = new Network();
    net.attach(fakeWindow(false).win);
    expect(net.offline).toBe(true);
    // Network without a default route: the browser reports offline, the backend answers.
    net.record('https://app.example.test', true);
    expect(net.offline).toBe(false);
    // A mail server without response is not offline as long as another origin answers.
    net.record('https://mail.example.test', false);
    expect(net.offline).toBe(false);
    net.record('https://app.example.test', false);
    expect(net.offline).toBe(true);
    net.record('https://mail.example.test', true);
    expect(net.offline).toBe(false);
  });

  it('counts as offline when all origins stayed without response last, even if the browser reports online', () => {
    const net = new Network();
    net.attach(fakeWindow(true).win);
    net.record('https://app.example.test', false);
    expect(net.offline).toBe(true);
    expect(devLog.entries.map((e) => [e.level, e.msg])).toEqual([['warning', 'Connection lost']]);
  });

  it('also reports the end of an offline phase when a request gets a response again', () => {
    const net = new Network();
    net.attach(fakeWindow(false).win);
    const returned = vi.fn();
    net.onReturn(returned);
    net.record('https://app.example.test', false);
    expect(returned).not.toHaveBeenCalled();
    net.record('https://app.example.test', true);
    expect(returned).toHaveBeenCalledOnce();
    net.record('https://app.example.test', true);
    net.record('https://mail.example.test', true);
    expect(returned).toHaveBeenCalledOnce();
    expect(devLog.entries.map((e) => [e.level, e.msg])).toEqual([['info', 'Back online']]);
  });

  it('stays offline in the simulation even if a response still arrives, and does not log it', () => {
    const net = new Network();
    net.simulate(true);
    devLog.clear();
    net.record('https://app.example.test', true);
    expect(net.offline).toBe(true);
    expect(devLog.entries).toEqual([]);
    net.simulate(false);
    expect(net.offline).toBe(false);
  });

  it('forgets earlier outcomes with the simulation and reports the return when the browser reports online', () => {
    const net = new Network();
    net.attach(fakeWindow(true).win);
    const returned = vi.fn();
    net.onReturn(returned);
    net.record('https://app.example.test', false);
    net.simulate(true);
    expect(net.reached.size).toBe(0);
    net.record('https://app.example.test', false);
    net.simulate(false);
    expect(net.reached.size).toBe(0);
    expect(net.offline).toBe(false);
    expect(returned).toHaveBeenCalledOnce();
  });

  it('logs no return in a network without a default route at start', () => {
    const net = new Network();
    net.attach(fakeWindow(false).win);
    const returned = vi.fn();
    net.onReturn(returned);
    net.record('https://app.example.test', true);
    expect(net.offline).toBe(false);
    expect(returned).toHaveBeenCalledOnce();
    expect(devLog.entries).toEqual([]);
  });

  it('`lost` counts as offline, also only according to the browser, but not in the simulation', () => {
    const net = new Network();
    net.attach(fakeWindow(false).win);
    expect([net.offline, net.lost]).toEqual([true, true]);
    net.record('https://app.example.test', true);
    expect(net.lost).toBe(false);
    net.record('https://app.example.test', false);
    expect(net.lost).toBe(true);
    net.record('https://mail.example.test', true);
    expect(net.lost).toBe(false);
    net.record('https://mail.example.test', false);
    net.simulate(true);
    net.record('https://app.example.test', false);
    expect(net.lost).toBe(false);
  });

  it.each(['online', 'offline'])('forgets the outcomes on the `%s` event, then the browser counts', (event) => {
    const net = new Network();
    const { win, state } = fakeWindow(false);
    net.attach(win);
    net.record('https://app.example.test', true);
    win.dispatchEvent(new Event(event));
    expect(net.reached.size).toBe(0);
    expect(net.offline).toBe(true);

    net.record('https://app.example.test', false);
    state.navigator.onLine = true;
    win.dispatchEvent(new Event('online'));
    expect(net.reached.size).toBe(0);
    expect(net.offline).toBe(false);
  });

  it('logs start and end of the simulation once each', () => {
    const net = new Network();
    net.simulate(true);
    net.simulate(true);
    expect(net.offline).toBe(true);
    net.simulate(false);
    net.simulate(false);
    expect(net.offline).toBe(false);
    expect(devLog.entries.map((e) => [e.level, e.msg])).toEqual([
      ['warning', 'Offline simulation ended'],
      ['warning', 'Offline simulation started'],
    ]);
  });
});

describe('pollVisible', () => {
  afterEach(() => vi.useRealTimers());

  it('probes every `PROBE_MS` while all origins stayed without response', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const stop = pollVisible(window, 60_000, () => true, run);
    vi.advanceTimersByTime(PROBE_MS);
    expect(run).not.toHaveBeenCalled();
    network.record('https://app.example.test', false);
    vi.advanceTimersByTime(PROBE_MS);
    expect(run).toHaveBeenCalledOnce();
    network.record('https://app.example.test', true);
    // The return itself triggers once, afterwards only the interval again.
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(PROBE_MS * 2);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    network.record('https://app.example.test', false);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('appFetch', () => {
  it('passes through to fetch without simulation', async () => {
    const response = new Response('{}');
    const fetch = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal('fetch', fetch);
    await expect(appFetch('/x', { method: 'POST' })).resolves.toBe(response);
    expect(fetch).toHaveBeenCalledWith('/x', { method: 'POST' });
  });

  it('fails in the simulation as without a network, without sending a request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    network.simulated = true;
    await expect(appFetch('/x')).rejects.toBeInstanceOf(TypeError);
    await expect(api('GET', 'auth/me')).rejects.toBeInstanceOf(NetworkError);
    expect(fetch).not.toHaveBeenCalled();
  });

  describe('Outcome of requests', () => {
    const settled = () => new Promise((resolve) => setTimeout(resolve));
    const reached = () => Object.fromEntries(network.reached);

    it('remembers a response per origin, also an error response of the server', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn((input: string) => Promise.resolve(new Response('{}', { status: input.includes('mail') ? 500 : 200 }))),
      );
      network.online = false;
      expect(network.offline).toBe(true);
      await appFetch('https://app.example.test/api/v1/auth/me');
      await appFetch('https://mail.example.test/jmap/');
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': true, 'https://mail.example.test': true });
      expect(network.offline).toBe(false);
    });

    it('says nothing about the connection when the caller cancels, whatever the reason', async () => {
      const reason = new TypeError('cancelled');
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(reason)),
      );
      network.record('https://app.example.test', true);
      const ctrl = new AbortController();
      ctrl.abort(reason);
      await expect(appFetch('https://app.example.test/api/v1/x', { signal: ctrl.signal })).rejects.toBe(reason);
      await expect(appFetch(new Request('https://app.example.test/api/v1/y', { signal: ctrl.signal }))).rejects.toBe(
        reason,
      );
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': true });
    });

    it('still counts a deadline and a request whose signal `init` dropped', async () => {
      const failed = new TypeError('Failed to fetch');
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(failed)),
      );
      // `AbortSignal.timeout()` expired: no answer in time.
      const timeout = new AbortController();
      timeout.abort(new DOMException('too long', 'TimeoutError'));
      network.record('https://app.example.test', true);
      await expect(appFetch('https://app.example.test/api/v1/x', { signal: timeout.signal })).rejects.toBe(failed);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': false });

      // `signal: null` replaces the request's own (cancelled) signal: the failure is the network's.
      const cancelled = new AbortController();
      cancelled.abort();
      network.record('https://app.example.test', true);
      const request = new Request('https://app.example.test/api/v1/y', { signal: cancelled.signal });
      await expect(appFetch(request, { signal: null })).rejects.toBe(failed);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': false });
    });

    it('remembers a network error or a timeout and passes the error on', async () => {
      const error = new TypeError('Failed to fetch');
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(error)),
      );
      network.record('https://app.example.test', true);
      await expect(appFetch('https://app.example.test/api/v1/auth/me')).rejects.toBe(error);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': false });
      expect(network.offline).toBe(true);

      const timeout = new DOMException('too long', 'TimeoutError');
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(timeout)),
      );
      network.record('https://mail.example.test', true);
      await expect(appFetch(new URL('https://mail.example.test/jmap/'))).rejects.toBe(timeout);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': false, 'https://mail.example.test': false });
    });

    it('forgets outcomes of requests that began before a browser or simulation event', async () => {
      let finish: (r: Response) => void = () => {};
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
      );
      const run = appFetch('https://app.example.test/x');
      network.simulate(true);
      network.simulate(false);
      finish(new Response('{}'));
      await run;
      await settled();
      expect(reached()).toEqual({});
    });

    it("counts an app's own errors without a response (e.g. its JMAP client's time limit) once it sets them", async () => {
      class Unreachable extends Error {}
      const timeout = new Unreachable('timeout');
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(timeout)),
      );
      network.record('https://mail.example.test', true);
      await expect(appFetch('https://mail.example.test/jmap/')).rejects.toBe(timeout);
      await settled();
      expect(reached()).toEqual({ 'https://mail.example.test': true });

      network.unanswered = (error) => isUnanswered(error) || error instanceof Unreachable;
      await expect(appFetch('https://mail.example.test/jmap/')).rejects.toBe(timeout);
      await settled();
      expect(reached()).toEqual({ 'https://mail.example.test': false });
    });

    it('reports the requests of `api()`', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response('{}'))),
      );
      await api('GET', 'auth/me');
      await settled();
      expect(reached()).toEqual({ [location.origin]: true });
    });

    it.each([
      ['aborted by itself', new DOMException('aborted', 'AbortError')],
      ['aborted with its own reason', new Error('ping')],
    ])('changes nothing if the request was %s', async (_, error) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(error)),
      );
      network.record('https://app.example.test', true);
      await expect(appFetch('https://app.example.test/x')).rejects.toBe(error);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': true });
    });

    it('assigns relative addresses and requests to the right origin', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response('{}'))),
      );
      await appFetch('/api/v1/auth/me');
      await appFetch(new Request('https://mail.example.test/jmap/'));
      await settled();
      expect(reached()).toEqual({ [location.origin]: true, 'https://mail.example.test': true });
    });

    it('changes nothing in the simulation: no request goes out', async () => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      network.record('https://app.example.test', true);
      network.simulated = true;
      await expect(appFetch('https://app.example.test/x')).rejects.toBeInstanceOf(TypeError);
      await settled();
      expect(reached()).toEqual({ 'https://app.example.test': true });
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('a request to the hub without an answer', () => {
    const QUESTION = 'GET /api/v1/public/config';
    const USERS = 'GET /api/v1/users';
    const failed = new TypeError('Failed to fetch');
    type Reply = (signal?: AbortSignal | null) => Promise<Response>;
    const answers: Reply = () => Promise.resolve(new Response('{}'));
    const fails: Reply = () => Promise.reject(failed);
    /** No answer until the request is cancelled. */
    const hangs: Reply = (signal) =>
      new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)));
    /** An answer or a failure that comes when the test says so. */
    function later() {
      const { promise, resolve, reject } = Promise.withResolvers<Response>();
      return { reply: () => promise, answer: () => resolve(new Response('{}')), fail: () => reject(failed) };
    }

    /** `fetch` with replies per `METHOD path`, one after the other, the last one from then on. Lists what was sent. */
    function hub(routes: Record<string, Reply[]>): string[] {
      const sent: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const request = input instanceof Request ? input : null;
          const { pathname } = new URL(input instanceof Request ? input.url : input, location.href);
          const key = `${init?.method ?? request?.method ?? 'GET'} ${pathname}`;
          sent.push(key);
          const replies = routes[key]!;
          return (replies.length > 1 ? replies.shift()! : replies[0]!)(init?.signal);
        }),
      );
      return sent;
    }
    /** Counts the returns of the connection. */
    function returns() {
      const returned = vi.fn();
      onTestFinished(network.onReturn(returned));
      return returned;
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve));

    describe('whose body breaks off after the headers, as `api` finds out', () => {
      /** The headers come at once; the body breaks off when the test says so. */
      function begun() {
        const { promise, resolve } = Promise.withResolvers<unknown>();
        const start = (body: ReadableStreamDefaultController) => void promise.then((error) => body.error(error));
        return { reply: () => Promise.resolve(new Response(new ReadableStream({ start }))), fail: resolve };
      }
      const breaksOff: Reply = () =>
        Promise.resolve(new Response(new ReadableStream({ start: (body) => body.error(failed) })));

      it.each([
        ['api', () => api('GET', 'users'), {}],
        ['apiBlob', async () => (await apiBlob('GET', 'users')).text(), '{}'],
      ])('goes out once more all the same (`%s`)', async (_, run, result) => {
        const sent = hub({ [USERS]: [breaksOff, answers], [QUESTION]: [answers] });
        const returned = returns();
        expect(await run()).toEqual(result);
        expect(sent).toEqual([USERS, QUESTION, USERS]);
        expect(network.offline).toBe(false);
        expect(returned).not.toHaveBeenCalled();
      });

      // Headers have counted as an answer: if the body breaks off, the hub is asked again whether it is still there.
      const NEITHER = [USERS, QUESTION, USERS];
      it.each([
        ['neither had headers', fails, fails, NEITHER],
        ['the second one broke off', fails, breaksOff, [...NEITHER, QUESTION]],
        ['the first one broke off', breaksOff, fails, NEITHER],
        ['both broke off', breaksOff, breaksOff, [...NEITHER, QUESTION]],
      ])('has two tries, no third one: %s', async (_, first, second, all) => {
        const sent = hub({ [USERS]: [first, second, answers], [QUESTION]: [answers] });
        await expect(api('GET', 'users')).rejects.toBeInstanceOf(NetworkError);
        expect(sent).toEqual(all);
        expect(network.offline).toBe(false);
      });

      it.each([
        ['no headers', fails],
        ['a body that broke off', breaksOff],
      ])('means a lost connection on the second try, too, if the hub is silent by then: after %s', async (_, first) => {
        const sent = hub({ [USERS]: [first, breaksOff], [QUESTION]: [answers, fails] });
        await expect(api('GET', 'users')).rejects.toBeInstanceOf(NetworkError);
        expect(sent).toEqual([USERS, QUESTION, USERS, QUESTION]);
        expect(network.offline).toBe(true);
      });

      it('goes out anew with both its tries if its own headers brought the connection back', async () => {
        const sent = hub({ [USERS]: [breaksOff, breaksOff, answers], [QUESTION]: [answers] });
        network.record(location.origin, false);
        const returned = returns();
        expect(await api('GET', 'users')).toEqual({});
        expect(sent.filter((request) => request === USERS)).toHaveLength(3);
        expect(returned).toHaveBeenCalledOnce();
      });

      it('has two tries, no third one, once it has gone out anew without headers', async () => {
        const first = Promise.withResolvers<Response>();
        const sent = hub({ [USERS]: [() => first.promise, breaksOff, breaksOff, answers], [QUESTION]: [answers] });
        const run = api('GET', 'users').catch((error: unknown) => error);
        await settled();
        for (const online of [false, true]) network.record(location.origin, online);
        first.reject(failed);
        expect(await run).toBeInstanceOf(NetworkError);
        expect(sent.filter((request) => request === USERS)).toHaveLength(3);
      });

      it.each([
        ['is a POST: it has arrived', 'POST', null],
        ['was cancelled', 'GET', new DOMException('gone', 'AbortError')],
        ['has run out of time', 'GET', new DOMException('too long', 'TimeoutError')],
      ] as const)('stays the only one when it %s', async (_, method, reason) => {
        const own = `${method} /api/v1/users`;
        const first = begun();
        const sent = hub({ [own]: [first.reply, answers], [QUESTION]: [answers] });
        const ctrl = new AbortController();
        const run = api(method, 'users', undefined, { signal: ctrl.signal }).catch((error: unknown) => error);
        await settled();
        for (const online of [false, true]) network.record(location.origin, online);
        if (reason) ctrl.abort(reason);
        first.fail(reason ?? failed);
        expect(await run).toBeInstanceOf(NetworkError);
        expect(sent.filter((request) => request === own)).toHaveLength(1);
        expect(network.offline).toBe(false);
      });
    });

    it.each(['GET', 'HEAD'])('goes out once more as a %s when the hub is there: nothing was lost', async (method) => {
      const own = `${method} /api/v1/users`;
      const sent = hub({ [own]: [fails, answers], [QUESTION]: [answers] });
      const returned = returns();
      expect((await appFetch('/api/v1/users', { method })).ok).toBe(true);
      expect(sent).toEqual([own, QUESTION, own]);
      await appFetch(new Request(new URL('/api/v1/users', location.href), { method }));
      expect(network.offline).toBe(false);
      expect(returned).not.toHaveBeenCalled();
      expect(devLog.entries).toEqual([]);
    });

    it('fails with its own error when it stays without one, and brings no return about', async () => {
      const sent = hub({ [USERS]: [fails], [QUESTION]: [answers], 'GET /api/v1/apps': [answers] });
      const returned = returns();
      await expect(appFetch('/api/v1/users')).rejects.toBe(failed);
      expect(sent).toEqual([USERS, QUESTION, USERS]);
      expect(network.offline).toBe(false);
      await appFetch('/api/v1/apps');
      expect(returned).not.toHaveBeenCalled();
      expect(devLog.entries).toEqual([]);
    });

    /** Who tells that the connection is lost, and that it is back. */
    const TELLERS = ['another request', 'the browser'] as const;
    function connection(teller: (typeof TELLERS)[number]): (online: boolean) => void {
      if (teller === 'another request') return (online) => network.record(location.origin, online);
      const { win, state } = fakeWindow(true);
      onTestFinished(network.attach(win));
      return (online) => {
        state.navigator.onLine = online;
        win.dispatchEvent(new Event(online ? 'online' : 'offline'));
      };
    }

    it('that fails only after the browser is back online goes out anew, also if nothing was lost', async () => {
      // A network without a default route: the hub answers all the same.
      const { win, state } = fakeWindow(false);
      onTestFinished(network.attach(win));
      network.record(location.origin, true);
      const first = later();
      const sent = hub({ [USERS]: [first.reply, answers] });
      const returned = returns();
      const run = appFetch('/api/v1/users');
      state.navigator.onLine = true;
      win.dispatchEvent(new Event('online'));
      first.fail();
      expect((await run).ok).toBe(true);
      expect(sent).toEqual([USERS, USERS]);
      expect(returned).not.toHaveBeenCalled();
    });

    describe.each(TELLERS)('that fails only after the connection was lost and is back, as %s tells', (teller) => {
      it('goes out anew with both its tries: the failure is from before', async () => {
        const change = connection(teller);
        const first = later();
        const sent = hub({ [USERS]: [first.reply, fails, answers], [QUESTION]: [answers] });
        const returned = returns();
        const run = appFetch('/api/v1/users');
        change(false);
        change(true);
        first.fail();
        expect((await run).ok).toBe(true);
        expect(sent.filter((request) => request === USERS)).toHaveLength(3);
        expect(returned).toHaveBeenCalledOnce();
      });

      it('has no more than those', async () => {
        const change = connection(teller);
        const first = later();
        const sent = hub({ [USERS]: [first.reply, fails], [QUESTION]: [answers] });
        const run = appFetch('/api/v1/users').catch((error: unknown) => error);
        change(false);
        change(true);
        first.fail();
        expect(await run).toBe(failed);
        expect(sent.filter((request) => request === USERS)).toHaveLength(3);
        expect(network.offline).toBe(false);
      });

      it('fails at once while the connection is lost again: the next return is still to come', async () => {
        const change = connection(teller);
        const first = later();
        const sent = hub({ [USERS]: [first.reply, answers], [QUESTION]: [answers] });
        const run = appFetch('/api/v1/users').catch((error: unknown) => error);
        for (const online of [false, true, false]) change(online);
        first.fail();
        expect(await run).toBe(failed);
        expect(sent).toEqual([USERS]);
        expect(network.offline).toBe(true);
      });

      it.each([
        ['is a POST, which may have arrived', 'POST', null],
        ['was cancelled', 'GET', new DOMException('gone', 'AbortError')],
        ['has run out of time', 'GET', new DOMException('too long', 'TimeoutError')],
      ])('stays the only one when it %s', async (_, method, reason) => {
        const change = connection(teller);
        const own = `${method} /api/v1/users`;
        const first = later();
        const sent = hub({ [own]: [reason ? hangs : first.reply, answers], [QUESTION]: [answers] });
        const ctrl = new AbortController();
        const run = appFetch('/api/v1/users', { method, signal: ctrl.signal }).catch((error: unknown) => error);
        change(false);
        change(true);
        if (reason) ctrl.abort(reason);
        else first.fail();
        expect(await run).toBe(reason ?? failed);
        expect(sent.filter((request) => request === own)).toHaveLength(1);
      });
    });

    it('means a lost connection when the hub is silent too, known by the time the request fails', async () => {
      const sent = hub({ [USERS]: [fails], [QUESTION]: [fails] });
      let offline: boolean | null = null;
      await appFetch('/api/v1/users').catch((error: unknown) => {
        expect(error).toBe(failed);
        offline = network.offline;
      });
      expect(offline).toBe(true);
      expect(sent).toEqual([USERS, QUESTION]);
      expect(devLog.entries.map((e) => e.msg)).toEqual(['Connection lost']);
    });

    it('asks no more while the connection counts as lost; the next answer brings it back', async () => {
      const sent = hub({ [USERS]: [fails, fails, answers], [QUESTION]: [fails] });
      const returned = returns();
      for (let i = 0; i < 2; i++) await expect(appFetch('/api/v1/users')).rejects.toBe(failed);
      expect(sent).toEqual([USERS, QUESTION, USERS]);
      expect(returned).not.toHaveBeenCalled();
      await appFetch('/api/v1/users');
      expect(returned).toHaveBeenCalledOnce();
      expect(network.offline).toBe(false);
    });

    it('waits for the hub no longer than `ASK_MS`', async () => {
      vi.useFakeTimers();
      onTestFinished(() => void vi.useRealTimers());
      let asked: AbortSignal | null | undefined;
      hub({
        [USERS]: [fails],
        [QUESTION]: [
          (signal) => {
            asked = signal;
            return hangs(signal);
          },
        ],
      });
      const run = appFetch('/api/v1/users').catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(ASK_MS - 1);
      expect(network.offline).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(network.offline).toBe(true);
      expect(await run).toBe(failed);
      expect(asked?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('asks once for all that fail meanwhile', async () => {
      const question = later();
      const paths = ['users', 'apps', 'settings'].map((path) => `/api/v1/${path}`);
      const sent = hub({
        ...Object.fromEntries(paths.map((path) => [`GET ${path}`, [fails, answers]])),
        [QUESTION]: [question.reply],
      });
      const runs = paths.map((path) => appFetch(path));
      await settled();
      expect(sent).toEqual([...paths.map((path) => `GET ${path}`), QUESTION]);
      question.answer();
      expect((await Promise.all(runs)).map((response) => response.ok)).toEqual([true, true, true]);
      expect(sent).toHaveLength(7);
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('never sends a %s twice: it may have arrived', async (method) => {
      const own = `${method} /api/v1/users`;
      const sent = hub({ [own]: [fails, answers], [QUESTION]: [answers] });
      await expect(appFetch('/api/v1/users', { method })).rejects.toBe(failed);
      expect(sent).toEqual([own, QUESTION]);
      expect(network.offline).toBe(false);
    });

    it('asks nothing when the caller cancelled it', async () => {
      const sent = hub({ [USERS]: [hangs], [QUESTION]: [answers] });
      const ctrl = new AbortController();
      const run = appFetch('/api/v1/users', { signal: ctrl.signal });
      ctrl.abort();
      await expect(run).rejects.toBe(ctrl.signal.reason);
      expect(sent).toEqual([USERS]);
      expect(network.reached.size).toBe(0);
    });

    it('ends at once when the caller cancels it while the hub is asked, without another try', async () => {
      const question = later();
      const sent = hub({ [USERS]: [fails, answers], [QUESTION]: [question.reply] });
      const ctrl = new AbortController();
      const run = appFetch('/api/v1/users', { signal: ctrl.signal }).catch((error: unknown) => error);
      await settled();
      ctrl.abort();
      // Not only when the question runs out of time.
      expect(await Promise.race([run, settled()])).toBe(failed);
      question.answer();
      await settled();
      expect(sent).toEqual([USERS, QUESTION]);
      expect(network.offline).toBe(false);
    });

    it.each([
      { when: 'ends the request', meanwhile: false, there: true },
      { when: 'ends the request', meanwhile: false, there: false },
      { when: 'ends while the hub is asked', meanwhile: true, there: true },
      { when: 'ends while the hub is asked', meanwhile: true, there: false },
    ])(
      'does not try again after a deadline that $when, but fails knowing whether the hub is there: $there',
      async ({ meanwhile, there }) => {
        const question = later();
        const sent = hub({ [USERS]: [meanwhile ? fails : hangs, answers], [QUESTION]: [question.reply] });
        const ctrl = new AbortController();
        let offline: boolean | null = null;
        const run = appFetch('/api/v1/users', { signal: ctrl.signal }).catch((error: unknown) => {
          offline = network.offline;
          return error;
        });
        if (meanwhile) await settled();
        ctrl.abort(new DOMException('too long', 'TimeoutError'));
        await settled();
        expect(offline).toBeNull();
        if (there) question.answer();
        else question.fail();
        expect(await run).toBe(meanwhile ? failed : ctrl.signal.reason);
        expect(offline).toBe(!there);
        expect(sent).toEqual([USERS, QUESTION]);
      },
    );

    it('leaves it to the browser when that reports something while the hub is asked', async () => {
      const { win, state } = fakeWindow(true);
      onTestFinished(network.attach(win));
      const question = later();
      hub({ [USERS]: [fails], [QUESTION]: [question.reply] });
      const run = appFetch('/api/v1/users').catch((error: unknown) => error);
      await settled();
      state.navigator.onLine = false;
      win.dispatchEvent(new Event('offline'));
      question.answer();
      expect(await run).toBe(failed);
      expect(network.reached.size).toBe(0);
      expect(network.offline).toBe(true);
    });

    it('sends nothing more when the simulation begins while the hub is asked', async () => {
      const question = later();
      const sent = hub({ [USERS]: [fails, answers], [QUESTION]: [question.reply] });
      const run = appFetch('/api/v1/users').catch((error: unknown) => error);
      await settled();
      network.simulate(true);
      question.answer();
      expect(await run).toBeInstanceOf(TypeError);
      expect(sent).toEqual([USERS, QUESTION]);
      network.simulate(false);
      expect(network.reached.size).toBe(0);
    });

    it.each([true, false])(
      'is not asked about when it is the question itself (the browser online: %s)',
      async (online) => {
        onTestFinished(network.attach(fakeWindow(online).win));
        const sent = hub({ [QUESTION]: [fails] });
        await expect(api('GET', 'public/config')).rejects.toBeInstanceOf(NetworkError);
        expect(sent).toEqual([QUESTION]);
        expect(network.reached.get(location.origin)).toBe(false);
      },
    );

    it.each([
      ['the question', USERS],
      ['the question itself, asked by a page,', QUESTION],
    ])('takes any other answer of the hub for one when %s is blocked as well', async (_, own) => {
      const other = later();
      const sent = hub({ [own]: [fails], [QUESTION]: [fails], 'GET /api/v1/apps': [other.reply] });
      const returned = returns();
      const running = appFetch('/api/v1/apps');
      const run = appFetch(own.slice(4)).catch((error: unknown) => error);
      await settled();
      expect(network.offline).toBe(false);
      other.answer();
      await running;
      expect(await run).toBe(failed);
      expect(network.offline).toBe(false);
      expect(returned).not.toHaveBeenCalled();
      expect(sent.filter((request) => request === own)).toHaveLength(2);
    });

    it('means a lost connection once the last request on its way has failed as well', async () => {
      const other = later();
      hub({ [USERS]: [fails], [QUESTION]: [fails], 'GET /api/v1/apps': [other.reply] });
      const runs = ['/api/v1/apps', '/api/v1/users'].map((path) => appFetch(path).catch((error: unknown) => error));
      await settled();
      expect(network.offline).toBe(false);
      other.fail();
      expect(await Promise.all(runs)).toEqual([failed, failed]);
      expect(network.offline).toBe(true);
    });

    it('waits only for requests since the browser’s last event', async () => {
      const { win } = fakeWindow(true);
      onTestFinished(network.attach(win));
      const [before, other] = [later(), later()];
      hub({ 'GET /api/v1/apps': [before.reply, other.reply], [USERS]: [fails], [QUESTION]: [fails] });
      const send = (path: string) => appFetch(path).catch((error: unknown) => error);
      const runs = [send('/api/v1/apps')];
      win.dispatchEvent(new Event('online'));
      // Only the one from before is still on its way.
      expect(await Promise.race([send('/api/v1/users'), settled()])).toBe(failed);
      expect(network.offline).toBe(true);

      win.dispatchEvent(new Event('online'));
      runs.push(send('/api/v1/apps'), send('/api/v1/users'));
      await settled();
      before.fail();
      await settled();
      expect(network.offline).toBe(false);
      other.answer();
      await Promise.all(runs);
      expect(network.offline).toBe(false);
    });

    it('counts for another origin as before, without asking the hub', async () => {
      const sent = hub({ 'GET /jmap/': [fails], [QUESTION]: [answers] });
      await expect(appFetch('https://mail.example.test/jmap/')).rejects.toBe(failed);
      expect(sent).toEqual(['GET /jmap/']);
      expect(network.offline).toBe(true);
    });
  });
});
