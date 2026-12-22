// Taken over from Roedy Mail (`apps/web/src/lib/no-connection.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NET_CHECK_MS, NET_PROBE_MS, NET_WAIT, Reconnect, netWait } from './no-connection.svelte.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('netWait', () => {
  it('waits 5, 10, 20, then every 30 seconds', () => {
    expect(NET_WAIT).toEqual([5, 10, 20, 30]);
    expect([0, 1, 2, 3, 4, 9].map(netWait)).toEqual([5, 10, 20, 30, 30, 30]);
    expect(netWait(-1)).toBe(5);
  });
});

describe('Reconnect', () => {
  it('retries by itself on the schedule and closes on the first answer', async () => {
    vi.useFakeTimers();
    const answers = [false, false, false, false, true];
    const probe = vi.fn(() => Promise.resolve(answers.shift() ?? true));
    const net = new Reconnect({ probe });
    net.show();
    expect([net.open, net.left, net.total]).toEqual([true, 5, 5]);

    const attemptAfter = async (seconds: number) => {
      await vi.advanceTimersByTimeAsync(seconds * 1000 - 250);
      const before = probe.mock.calls.length;
      await vi.advanceTimersByTimeAsync(250);
      expect(probe.mock.calls.length).toBe(before + 1);
      expect(net.busy).toBe(true);
      // "Checking …" lasts at least 1.2 s without an answer.
      await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    };
    await attemptAfter(5);
    expect([net.busy, net.tries, net.total]).toEqual([false, 1, 10]);
    await attemptAfter(10);
    expect(net.total).toBe(20);
    await attemptAfter(20);
    expect(net.total).toBe(30);
    await attemptAfter(30);
    expect(net.total).toBe(30);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(net.open).toBe(false);
    expect(probe).toHaveBeenCalledTimes(5);
  });

  it('attempts at once on "Try now" and shakes if the message stays', async () => {
    vi.useFakeTimers();
    const stayed = vi.fn();
    const probe = vi.fn(() => Promise.resolve(false));
    const net = new Reconnect({ probe, stayed });
    net.show();
    const pending = net.attempt(true);
    expect(net.busy).toBe(true);
    // A second press while checking does nothing.
    void net.attempt(true);
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    await pending;
    expect(probe).toHaveBeenCalledOnce();
    expect(stayed).toHaveBeenCalledOnce();
    expect([net.open, net.tries, net.left]).toEqual([true, 1, 10]);
    // Automatic attempts do not shake.
    await vi.advanceTimersByTimeAsync(10_000 + NET_CHECK_MS);
    expect(stayed).toHaveBeenCalledOnce();
    net.close();
  });

  it('counts a failing probe as no answer and does nothing while closed', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(() => Promise.reject(new Error('down')));
    const net = new Reconnect({ probe });
    await net.attempt();
    expect(probe).not.toHaveBeenCalled();
    net.show();
    net.show();
    const pending = net.attempt();
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    await pending;
    expect([net.open, net.tries]).toEqual([true, 1]);
    net.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledOnce();
  });

  it('lets an attempt of an earlier opening change nothing once the message opened again', async () => {
    vi.useFakeTimers();
    const pending: ((answered: boolean) => void)[] = [];
    const probe = vi.fn(() => new Promise<boolean>((resolve) => pending.push(resolve)));
    const net = new Reconnect({ probe });
    net.show();
    void net.attempt(true);
    expect(net.busy).toBe(true);
    // Closed (the administration left) and opened again while the first probe still runs.
    net.close();
    net.show();
    void net.attempt(true);
    expect([net.busy, probe.mock.calls.length]).toEqual([true, 2]);
    // The first probe fails: the second attempt stays busy, its count and wait untouched.
    pending[0]!(false);
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect([net.open, net.busy, net.tries]).toEqual([true, true, 0]);
    pending[1]!(false);
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect([net.open, net.busy, net.tries, net.total]).toEqual([true, false, 1, 10]);
  });

  it('ends a hanging attempt as no answer and goes on retrying', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const probe = vi.fn((s: AbortSignal) => {
      signal = s;
      return new Promise<boolean>(() => {});
    });
    const answered = vi.fn();
    const net = new Reconnect({ probe, answered });
    net.show();
    const pending = net.attempt();
    await vi.advanceTimersByTimeAsync(NET_PROBE_MS);
    await pending;
    expect(signal?.aborted).toBe(true);
    expect([net.open, net.busy, net.tries]).toEqual([true, false, 1]);
    probe.mockImplementation(() => Promise.resolve(true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(net.open).toBe(false);
    expect(answered).toHaveBeenCalledOnce();
  });

  it('attempts at once when the browser is back online, in place of an attempt that still runs', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const answers: Promise<boolean>[] = [];
    const stayed = vi.fn();
    const net = new Reconnect({
      probe: (signal) => {
        signals.push(signal);
        return answers.shift()!;
      },
      stayed,
    });
    // Nothing to do while closed.
    net.online();
    expect(signals).toHaveLength(0);
    net.show();
    // "Try now" hangs; the attempt in its place gets no answer either: it counts once and shakes for the press.
    let late: (answered: boolean) => void = () => {};
    answers.push(new Promise((resolve) => (late = resolve)), Promise.resolve(false));
    void net.attempt(true);
    net.online();
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    // What the replaced attempt still brings changes nothing.
    late(true);
    await vi.advanceTimersByTimeAsync(0);
    expect([net.open, net.busy, net.tries]).toEqual([true, true, 0]);
    expect(stayed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(NET_PROBE_MS);
    expect([net.open, net.busy, net.tries, net.total]).toEqual([true, false, 1, 10]);
    expect(stayed).toHaveBeenCalledOnce();
    // In place of an automatic one, here in the rest of its "Checking …", it does not shake.
    answers.push(Promise.resolve(false), Promise.resolve(false));
    void net.attempt();
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS / 2);
    expect(net.busy).toBe(true);
    net.online();
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect([net.open, net.busy, net.tries]).toEqual([true, false, 2]);
    // Nor without one running, after a "Try now" from before.
    answers.push(Promise.resolve(false), Promise.resolve(true));
    net.online();
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(stayed).toHaveBeenCalledOnce();
    net.online();
    await vi.advanceTimersByTimeAsync(0);
    expect([net.open, signals.length]).toEqual([false, 6]);
  });

  it('ends a running probe when the message closes, and leaves one that answered alone', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const answers = [new Promise<boolean>(() => {}), Promise.resolve(true)];
    const net = new Reconnect({
      probe: (signal) => {
        signals.push(signal);
        return answers.shift()!;
      },
    });
    net.show();
    void net.attempt(true);
    expect(signals[0]?.aborted).toBe(false);
    net.close();
    expect(signals[0]?.aborted).toBe(true);
    // Opened again, the attempt gets an answer: the message closes, the probe's signal stays as it was.
    net.show();
    await net.attempt();
    expect(net.open).toBe(false);
    expect(signals[1]?.aborted).toBe(false);
  });
});
