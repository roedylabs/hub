// The mark of a required setup whose recovery codes were not confirmed (`#lib/codes-pending.ts`): the next start of
// the web app ends that session first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearCodesPending,
  codesPending,
  END_REQUEST_MS,
  endUnconfirmedSetup,
  markCodesPending,
} from '#lib/codes-pending.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

const KEY = 'roedy.hub.mfa.pending';

afterEach(() => {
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
    expect(localStorage.getItem(KEY)).toBe('1');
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
    expect(localStorage.getItem(KEY)).toBe('1');
    expect(await endUnconfirmedSetup()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('1');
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
});
