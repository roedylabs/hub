// The mark of a required setup whose recovery codes were not confirmed (`#lib/codes-pending.ts`): the next start of
// the web app ends that session first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCodesPending, endUnconfirmedSetup, markCodesPending } from '#lib/codes-pending.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

const KEY = 'roedy.hub.mfa.pending';

afterEach(() => {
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
  });
});
