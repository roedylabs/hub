// The mark of a required setup whose recovery codes were not confirmed (`#lib/codes-pending.ts`): the next start of
// the web app ends that session first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_MS,
  clearCodesPending,
  codesPending,
  END_REQUEST_MS,
  endUnconfirmedSetup,
  markCodesPending,
  whileChecking,
} from '#lib/codes-pending.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

const KEY = 'roedy.hub.mfa.pending';

/** The Web Locks API (jsdom has none): one lock at a time, the others wait in turn or, `ifAvailable`, get `null`. */
function fakeLocks() {
  let held = false;
  const queue: (() => void)[] = [];
  async function request(
    name: string,
    options: LockOptions | LockGrantedCallback<unknown>,
    callback?: LockGrantedCallback<unknown>,
  ): Promise<unknown> {
    const opts = typeof options === 'function' ? {} : options;
    const granted = typeof options === 'function' ? options : callback;
    if (!granted) throw new TypeError('no callback');
    if (held) {
      if (opts.ifAvailable) return granted(null);
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    held = true;
    try {
      return await granted({ name, mode: 'exclusive' });
    } finally {
      const next = queue.shift();
      if (next) next();
      else held = false;
    }
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('codes pending', () => {
  it('without a mark the start sends nothing', async () => {
    const { calls } = mockApi({});
    expect(await endUnconfirmedSetup()).toBe(false);
    expect(calls).toEqual([]);
  });

  it('with a mark the start signs out first and drops it; no session (401) drops it too', async () => {
    markCodesPending();
    expect(localStorage.getItem(KEY)).toBe('shown');
    const { calls } = mockApi({
      'POST auth/logout': [{ status: 204 }, { status: 401, body: { error: 'unauthorized' } }],
    });
    expect(await endUnconfirmedSetup()).toBe(false);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST auth/logout']);
    expect(localStorage.getItem(KEY)).toBeNull();

    markCodesPending();
    expect(await endUnconfirmedSetup()).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps the mark and says so when the sign-out gets no answer or fails', async () => {
    markCodesPending();
    mockApi({
      'POST auth/logout': [
        () => Promise.reject(new TypeError('Failed to fetch')),
        { status: 500, body: { error: 'internal' } },
      ],
    });
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('shown');
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('shown');
    clearCodesPending();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(codesPending()).toBe(false);
  });

  it('counts a sign-out the server does not answer as no answer', async () => {
    markCodesPending();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError')));
    // A server that takes the request and never answers: only the signal ends it.
    vi.stubGlobal(
      'fetch',
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          const signal = init.signal;
          if (signal?.aborted) reject(signal.reason as Error);
          signal?.addEventListener('abort', () => reject(signal.reason as Error));
        }),
    );
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(timeout).toHaveBeenCalledWith(END_REQUEST_MS);
    expect(codesPending()).toBe(true);
  });

  it('leaves a check running in another tab: no sign-out, the mark stays, the start shows the sign-in', async () => {
    markCodesPending('checking');
    const mark = localStorage.getItem(KEY);
    expect(mark).toMatch(/^checking:\d+$/);
    const { calls } = mockApi({});
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(calls).toEqual([]);
    expect(localStorage.getItem(KEY)).toBe(mark);
  });

  it('keeps a check that starts while the sign-out runs', async () => {
    markCodesPending();
    const reply = Promise.withResolvers<{ status: number }>();
    mockApi({ 'POST auth/logout': [() => reply.promise] });
    const ended = endUnconfirmedSetup();
    // Another tab's check begins before the sign-out's answer.
    markCodesPending('checking');
    reply.resolve({ status: 204 });
    expect(await ended).toBe(true);
    expect(localStorage.getItem(KEY)).toMatch(/^checking:/);
  });

  it('signs out after a check whose mark is stale (the check has ended without its answer)', async () => {
    localStorage.setItem(KEY, `checking:${Date.now() - CHECK_MS - 1}`);
    const { calls } = mockApi({ 'POST auth/logout': [{ status: 401, body: { error: 'unauthorized' } }] });
    expect(await endUnconfirmedSetup()).toBe(false);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST auth/logout']);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('leaves a check that holds the lock: no sign-out, the start shows the sign-in', async () => {
    fakeLocks();
    // An older mark of codes left unconfirmed, and another tab's check that has the lock.
    markCodesPending();
    const check = Promise.withResolvers<undefined>();
    const running = whileChecking(() => check.promise);
    const { calls } = mockApi({});
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(calls).toEqual([]);
    expect(localStorage.getItem(KEY)).toBe('shown');
    check.resolve(undefined);
    await running;
  });

  it('lets a check wait until the start’s sign-out and the storage it clears are done', async () => {
    fakeLocks();
    markCodesPending();
    const reply = Promise.withResolvers<{ status: number }>();
    mockApi({
      'POST auth/logout': [
        async () => {
          const answer = await reply.promise;
          // `Clear-Site-Data: "cache", "storage"` of the sign-out.
          localStorage.clear();
          return answer;
        },
      ],
    });
    const ended = endUnconfirmedSetup();
    // Another tab's check begins while the sign-out is on its way: it waits.
    const marked = vi.fn(() => {
      markCodesPending('checking');
      return Promise.resolve();
    });
    const check = whileChecking(marked);
    await Promise.resolve();
    expect(marked).not.toHaveBeenCalled();
    reply.resolve({ status: 204 });
    expect(await ended).toBe(false);
    await check;
    expect(marked).toHaveBeenCalledOnce();
    expect(localStorage.getItem(KEY)).toMatch(/^checking:/);
  });

  it('without Web Locks gives a check that began during the sign-out its mark back after the storage was cleared', async () => {
    markCodesPending();
    const reply = Promise.withResolvers<{ status: number }>();
    mockApi({
      'POST auth/logout': [
        async () => {
          const answer = await reply.promise;
          // `Clear-Site-Data: "cache", "storage"` of the sign-out.
          localStorage.clear();
          return answer;
        },
      ],
    });
    const ended = endUnconfirmedSetup();
    // Another tab's check begins while the sign-out is on its way (its write reaches this tab as a `storage` event).
    const mark = `checking:${Date.now()}`;
    dispatchEvent(new StorageEvent('storage', { key: KEY, oldValue: 'shown', newValue: mark }));
    reply.resolve({ status: 204 });
    expect(await ended).toBe(true);
    expect(localStorage.getItem(KEY)).toBe(mark);
  });

  it('without Web Locks restores nothing when that check dropped its mark itself (a refused code)', async () => {
    markCodesPending();
    const reply = Promise.withResolvers<{ status: number }>();
    mockApi({
      'POST auth/logout': [
        async () => {
          const answer = await reply.promise;
          localStorage.clear();
          return answer;
        },
      ],
    });
    const ended = endUnconfirmedSetup();
    dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: `checking:${Date.now()}` }));
    dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null }));
    reply.resolve({ status: 204 });
    // That tab's check is over without a session; this start shows the sign-in all the same.
    expect(await ended).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
