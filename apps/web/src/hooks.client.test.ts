// A file of a page did not load: "No connection" and the page after it, a full load, or the error page.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { NET_PROBE_MS, network, Reconnect } from '@roedy/ui';
import { handleError } from './hooks.client.ts';

const nav = vi.hoisted(() => ({ navigating: { to: null as { url: URL } | null } }));
vi.mock('$app/state', () => nav);

const PAGE = 'http://localhost/hub/account/profile';
const QUESTION = '/api/v1/public/config';

/**
 * The hub: `silent` gives no answer at all, `blocked` none for a page, `status` is what it says to one, after `wait` if
 * there is that.
 */
let hub: {
  silent: boolean;
  blocked: boolean;
  status: number;
  wait?: ((signal: AbortSignal) => Promise<void>) | undefined;
  asked: string[];
};
/** Without end, unless the request ends. */
const hangs = (signal: AbortSignal) =>
  new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
let assign: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
/** The open page's "No connection", unless it has none. */
let net: Reconnect | undefined;
/** How often the page was told to say it. */
let told: number;

beforeEach(() => {
  hub = { silent: false, blocked: false, status: 200, asked: [] };
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const question = String(input) === QUESTION;
    hub.asked.push(`${init.method ?? 'GET'} ${String(input)}`);
    if (!question) await hub.wait?.(init.signal!);
    if (hub.silent || (hub.blocked && !question)) throw new TypeError('Failed to fetch');
    return new Response(null, { status: question ? 200 : hub.status });
  });
  at('http://localhost/hub/account');
  net = new Reconnect({ probe: () => Promise.resolve(!hub.silent) });
  told = 0;
  const onoffline = () => {
    told++;
    net?.show();
  };
  window.addEventListener('offline', onoffline);
  onTestFinished(() => window.removeEventListener('offline', onoffline));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  network.forget();
});

afterEach(() => {
  net?.close();
  nav.navigating.to = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  network.forget();
});

function at(href: string) {
  assign = vi.fn();
  reload = vi.fn();
  vi.stubGlobal('location', Object.assign(new URL(href), { assign, reload }));
}

/** The error of a file that did not load, as Vite reports it. */
function missingFile(): Error {
  const error = new TypeError(`Failed to fetch dynamically imported module: http://localhost/_hub/nodes/7.js`);
  window.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: error }));
  return error;
}

/**
 * The router on the way to `href` has `error`: what the hook says of it, in `said` once it does. Until then the page that
 * is open stays, and no test may end meanwhile: the hook would go on in the next one.
 */
function failed(error: unknown, { href = PAGE, kind = 'unknown', opened = false } = {}) {
  const url = new URL(href);
  if (!opened) nav.navigating.to = { url };
  const hook = { said: [] as unknown[] };
  const input = { kind, error, event: { url, params: {}, route: { id: null } } };
  void Promise.resolve(handleError(input as Parameters<typeof handleError>[0])).then((error) => hook.said.push(error));
  return hook;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
/** Any answer of the hub, as to an attempt of the message. */
const answered = () => network.record(location.origin, true);

describe('a page whose file did not load', () => {
  it('has the open one say "No connection" while the hub is silent, and opens once that answers', async () => {
    hub.silent = true;
    const hook = failed(missingFile());
    await settled();
    expect([told, net!.open, network.offline]).toEqual([1, true, true]);
    hub.silent = false;
    expect(assign).not.toHaveBeenCalled();
    answered();
    await settled();
    expect(assign.mock.calls).toEqual([[new URL(PAGE)]]);
    // The open page stays until then: no error page in between.
    expect([hook.said, told]).toEqual([[], 1]);
  });

  it('waits again when the connection is lost once more before the page is there', async () => {
    hub.silent = true;
    failed(missingFile());
    await settled();
    // An answer, but none to the question for the page.
    answered();
    await settled();
    expect([told, network.offline, assign.mock.calls]).toEqual([2, true, []]);
    hub.silent = false;
    answered();
    await settled();
    expect([told, assign.mock.calls.length]).toEqual([2, 1]);
  });

  it('leaves its place to the offline page where the open one has no "No connection"', async () => {
    net = undefined;
    hub.silent = true;
    const hook = failed(missingFile());
    await vi.waitFor(() => expect(hook.said).toEqual([{ offline: true }]));
    expect([told, network.offline, assign.mock.calls]).toEqual([1, true, []]);
  });

  it('is loaded at once when the hub is there and has it: only the old name of the file is gone', async () => {
    const hook = failed(missingFile());
    await settled();
    expect(hub.asked).toEqual([`HEAD ${PAGE}`]);
    expect(assign.mock.calls).toEqual([[new URL(PAGE)]]);
    expect([hook.said, told]).toEqual([[], 0]);
  });

  it('is loaded anew where the address is its own by then, as after a step back', async () => {
    at(`${PAGE}#email`);
    failed(missingFile(), { href: `${PAGE}#email` });
    await settled();
    expect([reload.mock.calls.length, assign.mock.calls]).toEqual([1, []]);
  });

  it.each([
    ['the hub, or a proxy while it starts, answers with an error', { status: 502 }],
    ['the hub is there and only the page has no answer', { blocked: true }],
  ])('leads to the error page, not to a load, when %s', async (_, state) => {
    Object.assign(hub, state);
    const hook = failed(missingFile());
    await vi.waitFor(() => expect(hook.said).toEqual([undefined]));
    expect([told, assign.mock.calls, reload.mock.calls]).toEqual([0, [], []]);
  });

  it('is asked for anew when the connection is lost and back while the request for it hangs', async () => {
    hub.wait = hangs;
    failed(missingFile());
    await settled();
    network.record(location.origin, false);
    hub.wait = undefined;
    answered();
    await settled();
    expect(hub.asked).toEqual([`HEAD ${PAGE}`, `HEAD ${PAGE}`]);
    expect([told, assign.mock.calls]).toEqual([0, [[new URL(PAGE)]]]);
  });

  describe('and the request for it hangs', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      onTestFinished(() => void vi.useRealTimers());
      hub.wait = hangs;
    });

    it('has the open one say "No connection" after a while when the hub is silent, and opens after that', async () => {
      hub.silent = true;
      const hook = failed(missingFile());
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS - 1);
      expect([told, network.offline]).toEqual([0, false]);
      await vi.advanceTimersByTimeAsync(1);
      expect([told, network.offline]).toEqual([1, true]);
      hub.silent = false;
      hub.wait = undefined;
      answered();
      await vi.advanceTimersByTimeAsync(0);
      expect([hook.said, assign.mock.calls]).toEqual([[], [[new URL(PAGE)]]]);
    });

    it.each([
      ['opens when a second one is answered', false],
      ['leads to the error page when a second one hangs as well', true],
    ])('%s although the hub is there', async (_, again) => {
      const hook = failed(missingFile());
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS - 1);
      if (!again) hub.wait = undefined;
      await vi.advanceTimersByTimeAsync(1);
      expect(hub.asked).toEqual([`HEAD ${PAGE}`, `GET ${QUESTION}`, `HEAD ${PAGE}`]);
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS);
      expect([hook.said, assign.mock.calls.length]).toEqual(again ? [[undefined], 0] : [[], 1]);
      expect([told, vi.getTimerCount()]).toEqual([0, 0]);
    });
  });

  it.each([
    ['has it', false],
    ['is silent', true],
  ])('changes nothing any more once somebody went elsewhere while the hub was asked, which %s', async (_, silent) => {
    let go = () => {};
    hub.wait = () => new Promise((resolve) => (go = resolve));
    const hook = failed(missingFile());
    await settled();
    nav.navigating.to = { url: new URL('http://localhost/hub/start') };
    hub.silent = silent;
    go();
    await vi.waitFor(() => expect(hook.said).toEqual([undefined]));
    expect([told, assign.mock.calls]).toEqual([0, []]);
  });

  it('is not opened any more once somebody went elsewhere meanwhile', async () => {
    hub.silent = true;
    const hook = failed(missingFile());
    await settled();
    nav.navigating.to = null;
    hub.silent = false;
    hub.asked.length = 0;
    expect(hook.said).toEqual([]);
    answered();
    await settled();
    expect([hook.said, hub.asked, assign.mock.calls]).toEqual([[undefined], [], []]);
  });

  it.each([
    [true, { offline: true }],
    [false, undefined],
  ])('never loads again by itself as the first one of the tab (hub silent: %s)', async (silent, error) => {
    hub.silent = silent;
    const hook = failed(missingFile(), { opened: true });
    await vi.waitFor(() => expect(hook.said).toEqual([error]));
    answered();
    await settled();
    expect([told, assign.mock.calls, reload.mock.calls]).toEqual([0, [], []]);
  });
});

describe('any other error', () => {
  it.each([
    ['a page’s own', 'unknown', new TypeError('x is not a function'), 1],
    ['an unknown address', 'framework', { status: 404, message: 'Not Found' }, 0],
  ])('is left to the router and logged as without a hook: %s', async (_, kind, error, logged) => {
    const hook = failed(error, { kind });
    await vi.waitFor(() => expect(hook.said).toEqual([undefined]));
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(logged);
    expect([hub.asked, told, assign.mock.calls]).toEqual([[], 0, []]);
  });
});
