import { afterEach, describe, expect, it, vi } from 'vitest';
import { probe } from '#lib/probe.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

afterEach(() => vi.unstubAllGlobals());

const signal = new AbortController().signal;
const CONFIG = 'GET public/config';
const silent = () => Promise.reject(new TypeError('Failed to fetch'));

describe('probe', () => {
  it('counts any answer of the hub, a server error too', async () => {
    const { calls } = mockApi({
      [CONFIG]: [{ body: { setup_required: false } }, { status: 503, body: { error: 'maintenance' } }],
    });
    expect([await probe(signal), await probe(signal)]).toEqual([true, true]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([CONFIG, CONFIG]);
  });

  it('fails without an answer', async () => {
    mockApi({ [CONFIG]: [silent] });
    expect(await probe(signal)).toBe(false);
  });

  it('hands the signal on, so that an attempt nobody waits for any more ends', async () => {
    mockApi({ [CONFIG]: [{ body: { setup_required: false } }] });
    await probe(signal);
    expect(vi.mocked(fetch).mock.lastCall?.[1]?.signal).toBe(signal);
  });

  it('leaves the answer to what comes next', async () => {
    mockApi({
      [CONFIG]: [{ body: { setup_required: true } }, { body: { setup_required: false } }, { status: 500 }, silent],
    });
    const next = vi.fn((config: { setup_required: boolean }) => Promise.resolve(config.setup_required));
    expect([await probe(signal, next), await probe(signal, next)]).toEqual([true, false]);
    // Without a configuration there is nothing to go on with.
    expect([await probe(signal, next), await probe(signal, next)]).toEqual([true, false]);
    expect(next).toHaveBeenCalledTimes(2);
  });
});
