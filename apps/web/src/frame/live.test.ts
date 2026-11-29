import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF_MS, LIVE_NAME, STREAM_URL, parseUnread, subscribe } from './live.ts';

/** An `EventSource` the test drives. */
class FakeSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = FakeSource.OPEN;
  closed = false;
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSource.all.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = FakeSource.CLOSED;
  }
  send(data: string) {
    this.dispatchEvent(new MessageEvent('unread', { data }));
  }
}

/** A `BroadcastChannel` that records what is posted and lets the test deliver messages. */
class FakeChannel extends EventTarget {
  static all: FakeChannel[] = [];
  posted: unknown[] = [];
  closed = false;
  readonly name: string;
  constructor(name: string) {
    super();
    this.name = name;
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    this.posted.push(data);
  }
  close() {
    this.closed = true;
  }
  deliver(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

/** Web Locks: `leader` decides whether this tab gets the lock. */
function fakeLocks(leader: boolean) {
  const request = vi.fn((_name: string, options: { signal: AbortSignal }, callback: () => Promise<void>) => {
    if (leader) return callback();
    return new Promise<void>((_, reject) =>
      options.signal.addEventListener('abort', () => reject(new Error('aborted'))),
    );
  });
  vi.stubGlobal('navigator', { ...navigator, locks: { request } });
  return request;
}

beforeEach(() => {
  FakeSource.all = [];
  FakeChannel.all = [];
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parseUnread', () => {
  it('takes whole counts only', () => {
    expect(parseUnread({ unread: 3 })).toBe(3);
    expect(parseUnread({ unread: -1 })).toBeNull();
    expect(parseUnread({ unread: 1.5 })).toBeNull();
    expect(parseUnread(null)).toBeNull();
  });
});

describe('subscribe', () => {
  it('takes over when a waiting tab is granted the lock', async () => {
    const acquired = Promise.withResolvers<void>();
    const request = vi.fn(async (_name, _options, lead: () => Promise<void>) => {
      await acquired.promise;
      await lead();
    });
    vi.stubGlobal('navigator', { ...navigator, locks: { request } });
    const seen = vi.fn();
    const stop = subscribe(seen);
    try {
      FakeChannel.all[0]!.deliver({ unread: 3 });
      expect(seen.mock.calls).toEqual([[3]]);
      expect(FakeSource.all).toHaveLength(0);

      acquired.resolve();
      await acquired.promise;
      expect(FakeSource.all.map((s) => s.url)).toEqual([STREAM_URL]);
      FakeSource.all[0]!.send('{"unread":0}');
      expect(seen.mock.calls).toEqual([[3], [0]]);
      expect(FakeChannel.all[0]!.posted).toEqual([{ unread: 0 }]);
    } finally {
      stop();
    }
    await request.mock.results[0]!.value;
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(FakeChannel.all[0]!.closed).toBe(true);
  });

  it('the tab with the lock keeps the stream and passes every count on', () => {
    const request = fakeLocks(true);
    const seen: number[] = [];
    const stop = subscribe((n) => seen.push(n));
    const other = subscribe(() => {});
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![0]).toBe(LIVE_NAME);
    expect(FakeSource.all.map((s) => s.url)).toEqual([STREAM_URL]);
    FakeSource.all[0]!.send('{"unread":4}');
    FakeSource.all[0]!.send('broken');
    expect(seen).toEqual([4]);
    expect(FakeChannel.all[0]!.name).toBe(LIVE_NAME);
    expect(FakeChannel.all[0]!.posted).toEqual([{ unread: 4 }]);
    stop();
    expect(FakeSource.all[0]!.closed).toBe(false);
    other();
    expect(FakeSource.all[0]!.closed).toBe(true);
    expect(FakeChannel.all[0]!.closed).toBe(true);
  });

  it('the other tabs only listen on the channel', () => {
    fakeLocks(false);
    const seen: number[] = [];
    const stop = subscribe((n) => seen.push(n));
    expect(FakeSource.all).toHaveLength(0);
    FakeChannel.all[0]!.deliver({ unread: 2 });
    FakeChannel.all[0]!.deliver({ nope: true });
    expect(seen).toEqual([2]);
    stop();
  });

  it('cancels a pending lock request when the last follower leaves', () => {
    const request = fakeLocks(false);
    const stop = subscribe(vi.fn());
    try {
      const signal = request.mock.calls[0]![1].signal;
      expect(signal.aborted).toBe(false);
      stop();
      expect(signal.aborted).toBe(true);
      expect(FakeChannel.all[0]!.closed).toBe(true);
      expect(FakeSource.all).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it('without Web Locks every tab has its own stream', () => {
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    const stop = subscribe(() => {});
    expect(FakeSource.all).toHaveLength(1);
    stop();
    expect(FakeSource.all[0]!.closed).toBe(true);
  });

  it('tries again after a pause when the stream was refused', () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    const stop = subscribe(() => {});
    const first = FakeSource.all[0]!;
    // The browser reconnects by itself: nothing to do.
    first.readyState = FakeSource.CONNECTING;
    first.dispatchEvent(new Event('error'));
    expect(FakeSource.all).toHaveLength(1);
    // Refused (401 after the session ended): a new attempt after the pause.
    first.readyState = FakeSource.CLOSED;
    first.dispatchEvent(new Event('error'));
    vi.advanceTimersByTime(BACKOFF_MS[0] - 1);
    expect(FakeSource.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSource.all).toHaveLength(2);
    const second = FakeSource.all[1]!;
    second.readyState = FakeSource.CLOSED;
    second.dispatchEvent(new Event('error'));
    vi.advanceTimersByTime(BACKOFF_MS[1]);
    expect(FakeSource.all).toHaveLength(3);
    stop();
    expect(FakeSource.all[2]!.closed).toBe(true);
  });

  it('caps the retry delay, resets it on recovery, and cancels a pending retry on unsubscribe', () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    const seen = vi.fn();
    const stop = subscribe(seen);
    function refuseStream() {
      const source = FakeSource.all.at(-1)!;
      source.readyState = FakeSource.CLOSED;
      source.dispatchEvent(new Event('error'));
    }
    function expectRetryAfter(delay: number) {
      const attempts = FakeSource.all.length;
      refuseStream();
      vi.advanceTimersByTime(delay - 1);
      expect(FakeSource.all).toHaveLength(attempts);
      vi.advanceTimersByTime(1);
      expect(FakeSource.all).toHaveLength(attempts + 1);
    }

    try {
      for (const delay of [5_000, 15_000, 60_000, 300_000, 300_000]) expectRetryAfter(delay);
      FakeSource.all.at(-1)!.send('{"unread":7}');
      expect(seen).toHaveBeenCalledExactlyOnceWith(7);
      expectRetryAfter(5_000);
      refuseStream();
    } finally {
      stop();
    }
    const attempts = FakeSource.all.length;
    vi.runAllTimers();
    expect(FakeSource.all).toHaveLength(attempts);
  });
});
