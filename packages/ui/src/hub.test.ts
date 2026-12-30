import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_HEADER, pageAccount } from './account.ts';
import { api } from './api.ts';
import { firstDayOfWeek, formatDate, formatNumber, formatTime } from './date.ts';
import { connectHub, hubLang, hubPrefs, type SignedInUser } from './hub.svelte.ts';
import { Reconnect } from './no-connection.svelte.ts';
import { DEFAULT_PREFS, PREFS_KEY } from './prefs.ts';
import { settings } from './settings.svelte.ts';
import { appFetch, network } from './state/network.svelte.ts';
import { ui } from './state/ui.svelte.ts';

let disconnect: (() => void) | undefined;

afterEach(() => {
  disconnect?.();
  disconnect = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  network.forget();
});

function stubSession(prefs: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetch = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(status === 200 ? { prefs } : { error: 'unauthorized' }), { status })),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const t = Date.parse('2026-10-25T14:57:00Z');

describe('connectHub', () => {
  it('applies the copy at once, then the session', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ font_size: 'large', language: 'de', theme: 'dark' }));
    let answer: (value: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    const root = document.createElement('html');
    disconnect = connectHub({ root });
    flushSync();
    expect(root.dataset.fontSize).toBe('large');
    expect(settings().lang()).toBe('de');
    expect(settings().mode()).toBe('dark');
    expect(hubPrefs().density).toBe(DEFAULT_PREFS.density);

    answer(
      new Response(
        JSON.stringify({
          prefs: {
            ...DEFAULT_PREFS,
            density: 'compact',
            animations: false,
            time_zone: 'Asia/Tokyo',
            time_zone_auto: false,
            date_format: 'us',
            time_format: '12h',
            week_start: 'saturday',
            number_format: '1.234,56',
            undo_delay: 10,
            confirm_delete: false,
            shortcuts: false,
            developer: true,
          },
        }),
      ),
    );
    await vi.waitFor(() => expect(hubPrefs().density).toBe('compact'));
    flushSync();
    expect(root.dataset).toMatchObject({ fontSize: 'medium', density: 'compact', animations: 'off' });
    expect(settings().lang()).toBe('en');
    expect(settings().timeZone()).toBe('Asia/Tokyo');
    expect(formatDate(t)).toBe('10/25/2026');
    expect(formatTime(t)).toBe('11:57 PM');
    expect(firstDayOfWeek()).toBe(6);
    expect(formatNumber(1234.5, { minimumFractionDigits: 2 })).toBe('1.234,50');
    expect(ui.undoMs).toBe(10_000);
    expect(ui.motion).toBe(false);
    expect([ui.confirmDelete, ui.shortcuts, ui.developer]).toEqual([false, false, true]);
  });

  it('sets the attributes before it returns: the first page to render has them', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ font_size: 'large', density: 'compact' }));
    const root = document.createElement('html');
    disconnect = connectHub({ root, session: false });
    expect(root.dataset).toMatchObject({ fontSize: 'large', density: 'compact' });
  });

  it('follows changes in another tab', () => {
    stubSession(null, 401);
    disconnect = connectHub({ root: null });
    expect(hubPrefs().week_start).toBe('monday');
    localStorage.setItem(PREFS_KEY, JSON.stringify({ week_start: 'sunday' }));
    window.dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    expect(hubPrefs().week_start).toBe('sunday');
    expect(settings().weekStart()).toBe('sunday');
    // Other keys are not the hub's settings.
    localStorage.setItem(PREFS_KEY, JSON.stringify({ week_start: 'monday' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'roedy.mail.x' }));
    expect(hubPrefs().week_start).toBe('sunday');
  });

  it('keeps a change from another tab that arrives while the session loads', async () => {
    let answer: (value: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    disconnect = connectHub({ root: null });
    localStorage.setItem(PREFS_KEY, JSON.stringify({ font_size: 'large' }));
    window.dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    // The answer was read before that change.
    answer(new Response(JSON.stringify({ prefs: { ...DEFAULT_PREFS, font_size: 'medium' } })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hubPrefs().font_size).toBe('large');
  });

  it('follows a choice in the account menu of the same tab, which a session read before it does not undo', async () => {
    let answer: (value: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    disconnect = connectHub({ root: null });
    const menu = document.createElement('div');
    document.body.append(menu);
    const change = (detail: unknown) => menu.dispatchEvent(new CustomEvent('change', { bubbles: true, detail }));
    change({ prefs: { ...DEFAULT_PREFS, theme: 'dark', language: 'de', time_format: '12h', region: 'XX' } });
    expect(hubPrefs()).toMatchObject({ theme: 'dark', language: 'de', time_format: '12h', region: null });
    expect(settings().lang()).toBe('de');
    answer(new Response(JSON.stringify({ prefs: DEFAULT_PREFS })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hubPrefs().theme).toBe('dark');

    // Fields and other parts of the frame have events of the same name.
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    for (const detail of [null, 3, { unread: 2 }, { prefs: null }, { prefs: 'x' }]) change(detail);
    expect(hubPrefs().theme).toBe('dark');

    disconnect();
    disconnect = undefined;
    change({ prefs: { ...DEFAULT_PREFS, theme: 'light' } });
    expect(hubPrefs().theme).toBe('dark');
    menu.remove();
  });

  it('keeps the copy when signed out and drops what it does not know', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ undo_delay: 3 }));
    const fetch = stubSession(null, 401);
    disconnect = connectHub({ root: null });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(hubPrefs().undo_delay).toBe(3);

    disconnect();
    stubSession({ undo_delay: 4, region: 'XX', density: 'comfortable' });
    disconnect = connectHub({ root: null });
    await vi.waitFor(() => expect(hubPrefs().density).toBe('comfortable'));
    expect(hubPrefs().undo_delay).toBe(DEFAULT_PREFS.undo_delay);
    expect(hubPrefs().region).toBeNull();
  });

  it('can take a session the app already loaded', () => {
    const fetch = stubSession({});
    disconnect = connectHub({ root: null, session: { prefs: { region: 'AT' } } });
    return vi.waitFor(() => {
      expect(settings().region()).toBe('AT');
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it('returns to the defaults when disconnected', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ developer: true }));
    disconnect = connectHub({ root: null, session: false });
    expect(ui.developer).toBe(true);
    disconnect();
    disconnect = undefined;
    expect(ui.developer).toBe(false);
  });

  it('resolves `system` to the browser language', () => {
    expect(hubLang({ language: 'system' }, 'de')).toBe('de');
    expect(hubLang({ language: 'en' }, 'de')).toBe('en');
  });
});

describe('connectHub: the account of the page', () => {
  const ANNA = { id: '01JANNA', name: 'Anna Example', email: 'anna@example.com' };
  const MAX = { id: '01JMAX', name: 'Max Example', email: 'max@example.com' };
  const SESSION = '/api/v1/session';

  /**
   * The hub with one browser session, `signedIn`'s: it refuses what another account is named for, as the gateway does
   * for the app's own API. `null`: signed out. `down`: no answers, `silent`: none about who is signed in.
   */
  function hub(signedIn: SignedInUser | null = ANNA) {
    const state = { signedIn, down: false, silent: false, sent: [] as string[] };
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        const account = new Headers(init?.headers).get(ACCOUNT_HEADER);
        state.sent.push(`${path} ${account}`);
        if (state.down) return Promise.reject(new TypeError('Failed to fetch'));
        if (path === SESSION) {
          if (state.silent) return Promise.resolve(answer(500, { error: 'internal' }));
          const user = state.signedIn;
          return Promise.resolve(user ? answer(200, { user, prefs: {} }) : answer(401, { error: 'unauthorized' }));
        }
        if (account !== null && state.signedIn && account !== state.signedIn.id) {
          return Promise.resolve(answer(409, { error: 'account_mismatch' }));
        }
        return Promise.resolve(answer(state.signedIn ? 200 : 401, {}));
      }),
    );
    return state;
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Questions for the session among what was sent. */
  const asked = (state: { sent: string[] }) => state.sent.filter((sent) => sent.startsWith(SESSION)).length;

  function stubReload() {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, href: window.location.href, reload });
    return reload;
  }

  it('is the session’s: the app’s own API waits for it and names it from then on, until the disconnect', async () => {
    const state = hub();
    disconnect = connectHub({ root: null });
    await Promise.all([appFetch('/mail/api/v1/a'), api('GET', 'apps')]);
    // At once by now: a request of a page that is being closed does not go out any later.
    const last = appFetch('/mail/api/v1/b', { method: 'POST', keepalive: true });
    expect(state.sent.at(-1)).toBe(`/mail/api/v1/b ${ANNA.id}`);
    await last;
    disconnect();
    disconnect = undefined;
    await appFetch('/mail/api/v1/c');
    expect(state.sent.shift()).toBe(`${SESSION} null`);
    expect(state.sent.toSorted()).toEqual([
      `/api/v1/apps ${ANNA.id}`,
      `/mail/api/v1/a ${ANNA.id}`,
      `/mail/api/v1/b ${ANNA.id}`,
      '/mail/api/v1/c null',
    ]);
  });

  it('keeps a request that is given up meanwhile from waiting, and one for another origin', async () => {
    const answered = Promise.withResolvers<Response>();
    const sent: string[] = [];
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path === SESSION) return answered.promise;
      sent.push(path);
      return init?.signal?.aborted ? Promise.reject(init.signal.reason as Error) : Promise.resolve(new Response('{}'));
    });
    disconnect = connectHub({ root: null });
    const given = new AbortController();
    const waiting = appFetch('/mail/api/v1/a', { signal: given.signal });
    await appFetch('https://mail.example.test/jmap/');
    await settled();
    expect(sent).toEqual(['https://mail.example.test/jmap/']);
    given.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    answered.resolve(new Response('{}'));
  });

  it('is nobody’s while the hub does not say: what gets through is refused, not answered for whoever it is', async () => {
    const state = hub();
    const reload = stubReload();
    state.silent = true;
    disconnect = connectHub({ root: null });
    expect((await appFetch('/mail/api/v1/a')).status).toBe(409);
    await settled();
    expect(reload).not.toHaveBeenCalled();
    // Someone else has signed in by the time it does: it is their page then, as it has shown nothing so far.
    state.signedIn = MAX;
    state.silent = false;
    expect((await appFetch('/mail/api/v1/b')).status).toBe(200);
    expect(state.sent.filter((sent) => sent.startsWith('/mail'))).toEqual([
      '/mail/api/v1/a ',
      `/mail/api/v1/b ${MAX.id}`,
    ]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('loads the page anew after a request refused as nobody’s, though it is known by then whose the page is', async () => {
    const reload = stubReload();
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const late = Promise.withResolvers<Response>();
    const silent = () => Promise.resolve(answer(500, { error: 'internal' }));
    const known = () => Promise.resolve(answer(200, { user: ANNA, prefs: {} }));
    // At the start, before the request, after its refusal, and before the next one.
    const said = [silent, silent, () => late.promise, known];
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path === SESSION) return said.shift()!();
      const named = new Headers(init?.headers).get(ACCOUNT_HEADER) === ANNA.id;
      return Promise.resolve(named ? answer(200, {}) : answer(409, { error: 'account_mismatch' }));
    });
    disconnect = connectHub({ root: null });
    await settled();
    expect((await appFetch('/mail/api/v1/a')).status).toBe(409);
    expect((await appFetch('/mail/api/v1/b')).status).toBe(200);
    expect(reload).not.toHaveBeenCalled();
    // The first one has not got what it asked for, and nobody sends it again.
    late.resolve(answer(200, { user: ANNA, prefs: {} }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it.each([
    ['the hub says whose', 200, ANNA.id],
    ['the hub does not say', 500, ''],
  ])('stays that of a request which waits when the page disconnects, when %s', async (_, status, named) => {
    const answered = Promise.withResolvers<Response>();
    const sent: (string | null)[] = [];
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path === SESSION) return answered.promise;
      sent.push(new Headers(init?.headers).get(ACCOUNT_HEADER));
      return Promise.resolve(new Response('{}'));
    });
    const prefs = { ...hubPrefs() };
    const close = connectHub({ root: null });
    const waiting = appFetch('/mail/api/v1/a', { method: 'POST' });
    close();
    answered.resolve(new Response(JSON.stringify({ user: ANNA, prefs: { density: 'compact' } }), { status }));
    await waiting;
    expect(sent).toEqual([named]);
    expect(hubPrefs()).toEqual(prefs);
  });

  it.each([
    ['loads the page anew also when that refusal arrives only once it is known', false],
    ['does not when the page it was sent from has gone by then', true],
  ])('%s', async (_, gone) => {
    const reload = stubReload();
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const refused = Promise.withResolvers<Response>();
    let known = false;
    vi.stubGlobal('fetch', (path: string) => {
      if (path === '/mail/api/v1/a') return refused.promise;
      if (path !== SESSION) return Promise.resolve(answer(200, {}));
      return Promise.resolve(known ? answer(200, { user: ANNA, prefs: {} }) : answer(500, { error: 'internal' }));
    });
    disconnect = connectHub({ root: null });
    const first = appFetch('/mail/api/v1/a');
    await settled();
    known = true;
    if (gone) {
      disconnect();
      disconnect = connectHub({ root: null });
    }
    expect((await appFetch('/mail/api/v1/b')).status).toBe(200);
    expect(pageAccount()).toBe(ANNA.id);
    refused.resolve(answer(409, { error: 'account_mismatch' }));
    expect((await first).status).toBe(409);
    await settled();
    expect(reload).toHaveBeenCalledTimes(gone ? 0 : 1);
  });

  it('is not waited for any longer than the hub may take to say it', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const sent: (string | null)[] = [];
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (path.startsWith('/mail')) {
        sent.push(new Headers(init?.headers).get(ACCOUNT_HEADER));
        return Promise.resolve(new Response('{}'));
      }
      // Nor does it say whether it is there at all, which `network` asks then.
      if (path !== SESSION) return new Promise(() => {});
      return new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
      });
    });
    disconnect = connectHub({ root: null });
    const waiting = appFetch('/mail/api/v1/a');
    await settled();
    expect(sent).toEqual([]);
    deadline.abort(new DOMException('Too late', 'TimeoutError'));
    // A service worker may answer it; the hub would refuse it.
    await vi.waitFor(() => expect(sent).toEqual(['']), { timeout: 500 });
    await waiting;
  });

  it.each([
    ['a proxy without the hub behind it', 404, '404 page not found'],
    ['a proxy that takes no more', 429, ''],
    ['a page in its place', 200, '<!doctype html><p>Maintenance</p>'],
    ['no user in it', 200, '{}'],
  ])('is still open when the answer is not the hub’s word on that: %s', async (_, status, body) => {
    const state = hub();
    const { fetch } = globalThis;
    // The first answer alone; the next one is the hub's.
    vi.stubGlobal('fetch', (path: string) => {
      vi.stubGlobal('fetch', fetch);
      state.sent.push(path);
      return Promise.resolve(new Response(body, { status }));
    });
    disconnect = connectHub({ root: null });
    await settled();
    await appFetch('/mail/api/v1/a');
    await appFetch('/mail/api/v1/b');
    expect(state.sent).toEqual([SESSION, `${SESSION} null`, `/mail/api/v1/a ${ANNA.id}`, `/mail/api/v1/b ${ANNA.id}`]);
  });

  it('is asked for with the first request when the session the app has loaded does not say it', async () => {
    const state = hub();
    disconnect = connectHub({ root: null, session: { prefs: {} } });
    await settled();
    expect(state.sent).toEqual([]);
    await appFetch('/mail/api/v1/a');
    expect(state.sent).toEqual([`${SESSION} null`, `/mail/api/v1/a ${ANNA.id}`]);
  });

  it('is nobody’s once the hub has said so, and what the page asks for then names none', async () => {
    const state = hub(null);
    disconnect = connectHub({ root: null });
    expect((await appFetch('/mail/api/v1/a')).status).toBe(401);
    // Whoever signs in elsewhere is not the one it shows, also once the connection was away.
    state.signedIn = MAX;
    network.simulate(true);
    network.simulate(false);
    await settled();
    await appFetch('/mail/api/v1/b');
    expect(state.sent).toEqual([`${SESSION} null`, '/mail/api/v1/a null', '/mail/api/v1/b null']);
  });

  it('is known at once from a session the app has loaded itself, and not without one', async () => {
    const state = hub();
    disconnect = connectHub({ root: null, session: { user: ANNA, prefs: {} } });
    await appFetch('/mail/api/v1/a');
    disconnect();
    disconnect = connectHub({ root: null, session: false });
    await appFetch('/mail/api/v1/b');
    await settled();
    expect(state.sent).toEqual([`/mail/api/v1/a ${ANNA.id}`, '/mail/api/v1/b null']);
  });

  it('tells the app who is signed in instead, once for all requests refused, and again only when it is done', async () => {
    const state = hub();
    const reload = stubReload();
    let done: () => void = () => {};
    const accountChanged = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    disconnect = connectHub({ root: null, accountChanged });
    await settled();
    state.signedIn = MAX;
    const answers = await Promise.all(['a', 'b', 'c'].map((path) => appFetch(`/mail/api/v1/${path}`)));
    await settled();
    expect(answers.map((res) => res.status)).toEqual([409, 409, 409]);
    expect(accountChanged.mock.calls).toEqual([[MAX]]);
    expect(asked(state)).toBe(2);

    // The app asks about a draft meanwhile: the hub goes on refusing, the app is not told again.
    expect((await appFetch('/mail/api/v1/d')).status).toBe(409);
    await settled();
    expect(accountChanged).toHaveBeenCalledOnce();
    // It stays where it is: the next request says so again.
    done();
    await settled();
    await appFetch('/mail/api/v1/e');
    await settled();
    expect(accountChanged).toHaveBeenCalledTimes(2);
    expect(state.sent.filter((sent) => sent.startsWith('/mail')).every((sent) => sent.endsWith(ANNA.id))).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('loads the page anew when the app does not say what to do', async () => {
    const state = hub();
    const reload = stubReload();
    disconnect = connectHub({ root: null });
    await settled();
    state.signedIn = MAX;
    await appFetch('/mail/api/v1/a', { method: 'POST' });
    await settled();
    expect(reload).toHaveBeenCalledOnce();
    // Nothing was sent again.
    expect(state.sent.filter((sent) => sent.startsWith('/mail'))).toHaveLength(1);
  });

  it('says when nobody is signed in any more, and nothing once the same account is back', async () => {
    const state = hub();
    const accountChanged = vi.fn();
    disconnect = connectHub({ root: null, accountChanged });
    await settled();
    /** A request refused for Max, while the question after it finds `now`. */
    const refusedThen = async (now: SignedInUser | null) => {
      state.signedIn = MAX;
      const run = appFetch('/mail/api/v1/a');
      state.signedIn = now;
      await run;
      await settled();
    };
    await refusedThen(ANNA);
    expect(accountChanged).not.toHaveBeenCalled();
    await refusedThen(null);
    expect(accountChanged.mock.calls).toEqual([[null]]);
  });

  it('asks again with the next refusal when the hub did not say who is signed in', async () => {
    const state = hub();
    const accountChanged = vi.fn();
    disconnect = connectHub({ root: null, accountChanged });
    await settled();
    state.signedIn = MAX;
    const run = appFetch('/mail/api/v1/a');
    state.down = true;
    await run;
    await settled();
    expect(accountChanged).not.toHaveBeenCalled();
    state.down = false;
    await appFetch('/mail/api/v1/b');
    await vi.waitFor(() => expect(accountChanged).toHaveBeenCalledWith(MAX));
  });

  it.each([
    ['', false],
    [', nor whether it is there at all', true],
  ])('asks again with the next refusal, too, when the hub never answered who is signed in%s', async (_, silent) => {
    const state = hub();
    const accountChanged = vi.fn();
    disconnect = connectHub({ root: null, accountChanged });
    await settled();
    state.signedIn = MAX;
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    const { fetch } = globalThis;
    // The question after this refusal gets no answer, and only that one.
    let first = true;
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
      if (silent && path === '/api/v1/public/config') return new Promise(() => {});
      if (path !== SESSION || !first) return fetch(path, init);
      first = false;
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error));
      });
    });
    expect((await appFetch('/mail/api/v1/a')).status).toBe(409);
    await settled();
    deadline.abort(new DOMException('Too late', 'TimeoutError'));
    await settled();
    expect(accountChanged).not.toHaveBeenCalled();
    expect((await appFetch('/mail/api/v1/b')).status).toBe(409);
    await vi.waitFor(() => expect(accountChanged.mock.calls).toEqual([[MAX]]), { timeout: 500 });
  });

  it('is asked for once the hub can be reached, when the page was opened without a connection', async () => {
    const state = hub();
    state.down = true;
    disconnect = connectHub({ root: null });
    await vi.waitFor(() => expect(network.offline).toBe(true));
    state.down = false;
    state.sent.length = 0;
    // For the settings, too, which nobody else asks for.
    network.simulate(true);
    network.simulate(false);
    await settled();
    expect(state.sent).toEqual([`${SESSION} null`]);
    await appFetch('/mail/api/v1/a');
    expect(state.sent).toEqual([`${SESSION} null`, `/mail/api/v1/a ${ANNA.id}`]);
    // Known for good: another return asks nothing.
    const before = asked(state);
    network.simulate(true);
    network.simulate(false);
    await settled();
    expect(asked(state)).toBe(before);
  });

  it('is asked for, too, once "No connection" has an answer after an outage that only the browser had reported', async () => {
    const state = hub();
    state.silent = true;
    disconnect = connectHub({ root: null });
    await settled();
    const net = new Reconnect({ probe: () => Promise.resolve(true) });
    net.show();
    expect(network.offline).toBe(false);
    state.silent = false;
    state.sent.length = 0;
    await net.attempt();
    await settled();
    expect(state.sent).toEqual([`${SESSION} null`]);
    await appFetch('/mail/api/v1/a');
    expect(state.sent.at(-1)).toBe(`/mail/api/v1/a ${ANNA.id}`);
  });
});
