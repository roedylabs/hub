import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_HEADER, connectAccount } from './account.ts';
import { api, apiBlob, ApiError, isApiError } from './api.ts';
import { appFetch, network } from './state/network.svelte.ts';

const ANNA = '01JANNA';
const MAX = '01JMAX';

/** Whose the page is; `undefined` while nobody is known. */
let shown: string | undefined;
const refused = vi.fn();

beforeEach(() => {
  shown = ANNA;
  connectAccount({ id: () => shown, refused });
});

afterEach(() => {
  connectAccount(null);
  refused.mockReset();
  vi.unstubAllGlobals();
  network.forget();
});

/** `fetch` that answers with `reply`; lists the account each request names, `null` for none. */
function hub(reply: () => Response = () => new Response('{}')) {
  const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(reply()),
  );
  vi.stubGlobal('fetch', fetch);
  const headers = () =>
    fetch.mock.calls.map(([input, init]) => new Headers(init?.headers ?? (input as Partial<Request>).headers));
  return { fetch, headers, named: () => headers().map((sent) => sent.get(ACCOUNT_HEADER)) };
}

const error = (status: number, code: string) => () => new Response(JSON.stringify({ error: code }), { status });

describe('the account of the page', () => {
  it('is named in every request to its own origin, the hub’s API and the app’s own', async () => {
    const { named, headers } = hub();
    await appFetch('/mail/api/v1/messages');
    await appFetch(new URL('/mail/api/v1/messages', location.href), { method: 'POST', body: '{}' });
    await appFetch('/mail/api/v1/messages', { headers: { 'X-Requested-With': 'fetch' }, keepalive: true });
    await appFetch(new Request(new URL('/mail/x', location.href), { headers: { 'X-Requested-With': 'fetch' } }));
    await api('GET', 'apps');
    await api('POST', 'notifications/read', { all: true });
    await apiBlob('POST', 'admin/audit/export');
    expect(named()).toEqual(Array(7).fill(ANNA));
    // What the request carries itself stays.
    const marked = headers().map((sent) => sent.get('X-Requested-With'));
    expect(marked).toEqual([null, null, 'fetch', 'fetch', 'fetch', 'fetch', 'fetch']);
  });

  it('stays out of requests to another origin, and of what is for whoever asks', async () => {
    const { named } = hub();
    await appFetch('https://mail.example.test/jmap/');
    await api('GET', 'session');
    await api('GET', 'public/config');
    await api('GET', 'auth/me', undefined, { account: null });
    expect(named()).toEqual([null, null, null, null]);
  });

  it('goes to no other origin with a redirect, where that can be told without harm', async () => {
    const { fetch } = hub();
    const url = new URL('/x', location.href);
    await appFetch('/x');
    await appFetch('/x', { method: 'head', mode: 'cors' });
    await appFetch(new Request(url));
    await api('GET', 'apps');
    // With `Referrer-Policy: no-referrer`, as the hub's own pages have it, Firefox and Safari would send `Origin: null`.
    await appFetch('/x', { method: 'POST' });
    await appFetch(new Request(url, { method: 'PUT' }));
    // Without an account, and to another origin from the start, everything is up to the caller.
    await appFetch('https://mail.example.test/jmap/');
    shown = undefined;
    await appFetch('/x');
    const modes = fetch.mock.calls.map(([, init]) => init?.mode);
    expect(modes).toEqual([...Array<string>(4).fill('same-origin'), ...Array<undefined>(4).fill(undefined)]);
  });

  it('is named only once it is known, and leaves the request as it is until then', async () => {
    const { fetch, named } = hub();
    shown = undefined;
    await appFetch('/x', { method: 'POST' });
    expect(fetch).toHaveBeenCalledWith('/x', { method: 'POST' });
    shown = ANNA;
    await appFetch('/x', { method: 'POST' });
    connectAccount(null);
    await appFetch('/x', { method: 'POST' });
    expect(named()).toEqual([null, ANNA, null]);
  });

  it('is waited for while it is being asked whose the page is, but by nothing that needs no answer to that', async () => {
    const { named } = hub();
    shown = '';
    const answered = Promise.withResolvers<void>();
    connectAccount({ id: () => shown, asked: () => (shown === '' ? answered.promise : undefined), refused });
    const waiting = [appFetch('/x'), api('GET', 'apps'), apiBlob('GET', 'auth/me/export/download')];
    await api('GET', 'session');
    await api('GET', 'settings', undefined, { account: null });
    await api('PUT', 'settings', {}, { account: MAX });
    await appFetch('/x', { headers: { [ACCOUNT_HEADER]: MAX } });
    expect(named()).toEqual([null, null, MAX, MAX]);
    shown = ANNA;
    answered.resolve();
    await Promise.all(waiting);
    expect(named().slice(4)).toEqual([ANNA, ANNA, ANNA]);
  });

  it('leaves nothing behind on a signal that outlives the wait', async () => {
    hub();
    shown = '';
    const answered = Promise.withResolvers<void>();
    connectAccount({ id: () => shown, asked: () => (shown === '' ? answered.promise : undefined), refused });
    const { signal } = new AbortController();
    const added = vi.spyOn(signal, 'addEventListener');
    const removed = vi.spyOn(signal, 'removeEventListener');
    const waiting = appFetch('/x', { signal });
    shown = ANNA;
    answered.resolve();
    await waiting;
    expect(added).toHaveBeenCalledOnce();
    expect(removed.mock.calls.map(([type, listener]) => [type, listener])).toEqual(
      added.mock.calls.map(([type, listener]) => [type, listener]),
    );
  });

  it('gives way to the one a request is for', async () => {
    const { named } = hub();
    await api('PUT', 'settings', {}, { account: MAX });
    await appFetch('/x', { headers: { [ACCOUNT_HEADER]: MAX } });
    shown = undefined;
    await api('PUT', 'settings', {}, { account: MAX });
    expect(named()).toEqual([MAX, MAX, MAX]);
  });

  it('hears of a refusal before the sender does; nobody sends the request again', async () => {
    const { fetch } = hub(error(409, 'account_mismatch'));
    const order: string[] = [];
    refused.mockImplementation(() => order.push('page'));
    const answer = await appFetch('/x').finally(() => order.push('sender'));
    expect(order).toEqual(['page', 'sender']);
    // The sender can still read the answer.
    expect([answer.status, await answer.json()]).toEqual([409, { error: 'account_mismatch' }]);

    const failure = await api('DELETE', 'auth/sessions/01J').catch((e: unknown) => e);
    expect(isApiError(failure, 409, 'account_mismatch')).toBe(true);
    await expect(apiBlob('GET', 'auth/me/export/file')).rejects.toBeInstanceOf(ApiError);
    expect(refused).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('hears of nothing any more once it has gone, whoever is there instead', async () => {
    for (const named of [ANNA, '']) {
      shown = named;
      connectAccount({ id: () => shown, refused });
      const late = Promise.withResolvers<Response>();
      vi.stubGlobal(
        'fetch',
        vi.fn(() => late.promise),
      );
      const waiting = appFetch('/x');
      const next = vi.fn();
      connectAccount({ id: () => ANNA, refused: next });
      late.resolve(error(409, 'account_mismatch')());
      expect((await waiting).status).toBe(409);
      expect([refused.mock.calls, next.mock.calls]).toEqual([[], []]);
    }
  });

  it.each([
    ['appFetch', () => appFetch('/x')],
    ['api', () => api('GET', 'apps').catch(() => {})],
  ])('has nothing to do with a request of %s that has waited since the page before it', async (_, send) => {
    const { named } = hub(error(409, 'account_mismatch'));
    const answered = Promise.withResolvers<void>();
    connectAccount({ id: () => '', asked: () => answered.promise, refused });
    const waiting = send();
    const next = vi.fn();
    connectAccount({ id: () => ANNA, refused: next });
    answered.resolve();
    await waiting;
    expect(named()).toEqual(['']);
    expect([refused.mock.calls, next.mock.calls]).toEqual([[], []]);
  });

  it('does not hear of other answers, nor of a refusal that is not about it', async () => {
    hub(error(409, 'version_mismatch'));
    await appFetch('/x');
    hub(() => new Response('no JSON', { status: 409 }));
    await appFetch('/x');
    const broken = () => new ReadableStream({ start: (c) => c.error(new TypeError('network error')) });
    hub(() => new Response(broken(), { status: 409 }));
    await appFetch('/x');
    hub(error(403, 'account_mismatch'));
    await appFetch('/x');

    hub(error(409, 'account_mismatch'));
    await appFetch('https://mail.example.test/jmap/');
    await api('GET', 'session').catch(() => undefined);
    // For someone else than the page shows, or no longer shows.
    await api('PUT', 'settings', {}, { account: MAX }).catch(() => undefined);
    const late = Promise.withResolvers<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => late.promise),
    );
    const run = appFetch('/x');
    shown = MAX;
    late.resolve(error(409, 'account_mismatch')());
    await run;
    expect(refused).not.toHaveBeenCalled();
  });
});
