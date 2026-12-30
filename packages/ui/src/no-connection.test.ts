// Taken over from Roedy Mail (`apps/web/src/lib/no-connection.test.ts`).
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { api, NetworkError } from './api.ts';
import { NET_CHECK_MS, NET_PROBE_MS, NET_WAIT, Reconnect, netWait } from './no-connection.svelte.ts';
import { network } from './state/network.svelte.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  network.forget();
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

  it('knows whether any page has its message open', async () => {
    vi.useFakeTimers();
    // Without the messages that other tests have left open.
    vi.resetModules();
    const fresh = await import('./no-connection.svelte.ts');
    const probe = () => Promise.resolve(false);
    const [frame, page] = [new fresh.Reconnect({ probe }), new fresh.Reconnect({ probe })];
    const seen = [fresh.Reconnect.anyOpen];
    for (const step of [() => frame.show(), () => page.show(), () => page.close(), () => frame.close()]) {
      step();
      seen.push(fresh.Reconnect.anyOpen);
    }
    expect(seen).toEqual([false, true, true, true, false]);
  });

  describe('and those who wait for the return (`network.onReturn`)', () => {
    /** Counts the returns `network` reports. */
    function returns() {
      const returned = vi.fn();
      onTestFinished(network.onReturn(returned));
      return returned;
    }
    /** An attempt as the pages make it: any answer of the hub counts, an error too. */
    async function probe(signal: AbortSignal): Promise<boolean> {
      try {
        await api('GET', 'public/config', undefined, { signal });
        return true;
      } catch (error) {
        return !(error instanceof NetworkError);
      }
    }
    /** The hub: `answers` one after the other, the last one from then on; `false` is no answer. */
    function hub(...answers: boolean[]) {
      const fetch = vi.fn(() => {
        const there = answers.length > 1 ? answers.shift()! : answers[0]!;
        return there ? Promise.resolve(new Response('{}')) : Promise.reject(new TypeError('Failed to fetch'));
      });
      vi.stubGlobal('fetch', fetch);
      return fetch;
    }

    it('tells them when only the browser had reported the outage', async () => {
      hub(true);
      await probe(new AbortController().signal);
      const returned = returns();
      const net = new Reconnect({ probe, answered: () => expect(net.open).toBe(false) });
      net.show();
      await net.attempt();
      expect(net.open).toBe(false);
      expect(returned).toHaveBeenCalledOnce();
      // The next outage of the kind again.
      net.show();
      await net.attempt();
      expect(returned).toHaveBeenCalledTimes(2);
    });

    it('leaves it at the one time when a request had shown the outage: its own answer has told them', async () => {
      hub(false, true);
      await expect(probe(new AbortController().signal)).resolves.toBe(false);
      expect(network.offline).toBe(true);
      const returned = returns();
      const net = new Reconnect({ probe });
      net.show();
      await net.attempt();
      expect(net.open).toBe(false);
      expect(returned).toHaveBeenCalledOnce();
    });

    it('leaves it at the one time when its first attempt got no answer', async () => {
      vi.useFakeTimers();
      hub(true, false, true);
      await probe(new AbortController().signal);
      const returned = returns();
      const net = new Reconnect({ probe });
      net.show();
      await vi.advanceTimersByTimeAsync(5000 + NET_CHECK_MS);
      expect([net.open, net.tries, network.offline]).toEqual([true, 1, true]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect([net.open, network.offline]).toEqual([false, false]);
      expect(returned).toHaveBeenCalledOnce();
    });

    it('tells them once, too, when its attempts ask past `network`, which then knows better again', async () => {
      network.record(location.origin, false);
      const returned = returns();
      const net = new Reconnect({ probe: () => Promise.resolve(true) });
      net.show();
      await net.attempt();
      expect(network.offline).toBe(false);
      expect(returned).toHaveBeenCalledOnce();
    });

    it('attempts at once when the hub has answered someone else, and tells nobody a second time', async () => {
      vi.useFakeTimers();
      const fetch = hub(false, false, true);
      await probe(new AbortController().signal);
      const returned = returns();
      const net = new Reconnect({ probe });
      net.show();
      await vi.advanceTimersByTimeAsync(5000 + NET_CHECK_MS);
      expect([net.open, net.total, fetch.mock.calls.length]).toEqual([true, 10, 2]);
      // Another request, a second later: nine more would be left of the countdown.
      await vi.advanceTimersByTimeAsync(1000);
      network.record(location.origin, true);
      await vi.advanceTimersByTimeAsync(0);
      expect([net.open, fetch.mock.calls.length]).toEqual([false, 3]);
      expect(returned).toHaveBeenCalledOnce();
      // Closed, it does not listen any more.
      network.record(location.origin, false);
      network.record(location.origin, true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['first', ['network', 'page']],
      ['last', ['page', 'network']],
      ['alone', ['network']],
    ])('sends one request for the browser’s `online` event when `network` hears it %s', async (_, order) => {
      vi.useFakeTimers();
      const fetch = hub(false, true);
      await probe(new AbortController().signal);
      const returned = returns();
      const net = new Reconnect({ probe });
      net.show();
      const online = () => net.online();
      for (const who of order) {
        if (who === 'network') onTestFinished(network.attach(window));
        else window.addEventListener('online', online);
      }
      onTestFinished(() => window.removeEventListener('online', online));
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
      expect([net.open, fetch.mock.calls.length]).toEqual([false, 2]);
      expect(returned).toHaveBeenCalledOnce();
    });

    it('takes no answer from before the browser lost the connection once more, and asks anew instead', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const detach = network.attach(window);
      onTestFinished(() => {
        detach();
        online.mockRestore();
        network.online = true;
      });
      const [first, second] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
      const answers = [first, second];
      const probed = vi.fn(() => answers.shift()!.promise);
      const returned = returns();
      const net = new Reconnect({ probe: probed });
      net.show();
      const attempt = net.attempt(true);
      window.dispatchEvent(new Event('offline'));
      first.resolve(true);
      await vi.waitFor(() => expect(probed).toHaveBeenCalledTimes(2));
      expect([net.open, net.busy, network.offline]).toEqual([true, true, true]);
      expect(returned).not.toHaveBeenCalled();
      second.resolve(true);
      await attempt;
      expect([net.open, network.offline]).toEqual([false, false]);
      expect(returned).toHaveBeenCalledOnce();
    });

    it('attempts anew without a wait when the hub has answered someone else while its own request hung', async () => {
      vi.useFakeTimers();
      network.record(location.origin, false);
      const answers = [new Promise<boolean>(() => {}), Promise.resolve(false), Promise.resolve(true)];
      const probed = vi.fn(() => answers.shift()!);
      const stayed = vi.fn();
      const net = new Reconnect({ probe: probed, stayed });
      net.show();
      void net.attempt(true);
      await vi.advanceTimersByTimeAsync(3000);
      // It may be its own answer, on the way to it: the attempt goes on.
      network.record(location.origin, true);
      expect(probed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS - 3000);
      expect([net.open, net.busy, net.tries, probed.mock.calls.length]).toEqual([true, true, 0, 2]);
      expect(stayed).not.toHaveBeenCalled();
      // Without an answer all the same it waits as ever, and shakes for the "Try now" from before.
      await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
      expect([net.open, net.busy, net.tries, net.total]).toEqual([true, false, 1, 10]);
      expect(stayed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(net.open).toBe(false);
    });

    it('takes a request that hangs until the deadline for a lost connection, as everyone does then', async () => {
      vi.useFakeTimers();
      hub(true);
      await probe(new AbortController().signal);
      vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
        return new Promise((__, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error));
        });
      });
      const net = new Reconnect({ probe });
      net.show();
      void net.attempt();
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS - 1);
      expect(network.offline).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(network.offline).toBe(true);
      // An attempt that ends early says nothing about the connection.
      network.forget();
      void net.attempt();
      net.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(network.reached.size).toBe(0);
    });
  });
});
