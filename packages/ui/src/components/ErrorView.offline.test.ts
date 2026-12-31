// The offline page of `ErrorView`: the server does not answer as the app starts, and the page tries again by itself.
import { fireEvent, render, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { BOARD } from '../logos.test.data.ts';
import { NET_CHECK_MS } from '../no-connection.svelte.ts';
import { connectSettings } from '../settings.svelte.ts';
import { network } from '../state/network.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import { violations } from '../testing/axe.ts';
import ErrorView from './ErrorView.svelte';

const DESKTOP = window.innerWidth;
const TEXT = {
  en: 'Check your internet connection. Roedy Hub opens as soon as you’re back online.',
  de: 'Prüfen Sie Ihre Internetverbindung. Roedy Hub öffnet sich, sobald die Verbindung wieder steht.',
};
const SHAKE = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-10px)' },
  { transform: 'translateX(8px)' },
  { transform: 'translateX(-5px)' },
  { transform: 'translateX(3px)' },
  { transform: 'translateX(0)' },
];

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  phone(false);
  connectSettings({});
  ui.animations = true;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  ui.reset();
});

/** The phone's width (390 px) or the desktop's. */
function phone(on: boolean) {
  Object.defineProperty(window, 'innerWidth', { value: on ? 390 : DESKTOP, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

/** The offline page; by default no attempt gets an answer. */
function offline(retry: (signal?: AbortSignal) => unknown = () => Promise.resolve(false)) {
  return render(ErrorView, { code: 'offline', logo: BOARD, appName: 'Roedy Hub', retry });
}

type View = ReturnType<typeof offline>;

const status = (view: View) => view.container.querySelector('.panel-status')!.textContent.trim();
const bar = (view: View) => view.container.querySelector<HTMLElement>('.fill')!;
const tryNow = (view: View) => view.getByRole('button', { name: 'Try now' });

/** `Element.animate`, which jsdom lacks: the card's shake. */
function stubAnimate() {
  const animate = vi.fn();
  Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true, writable: true });
  return animate;
}

describe.each([
  ['en', 'No connection', 'Try now', 'Trying again in 5 seconds'],
  ['de', 'Keine Verbindung', 'Jetzt versuchen', 'Neuer Versuch in 5 Sekunden'],
] as const)('the offline page in %s', (lang, title, action, waiting) => {
  it('shows the scene, the countdown and only "Try now" on desktop and phone', () => {
    connectSettings({ lang: () => lang });
    for (const mobile of [false, true]) {
      phone(mobile);
      const view = offline();
      const card = view.getByRole('main');
      expect(within(card).getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(within(card).getByText(TEXT[lang])).toHaveClass('text');
      expect(document.title).toBe(`${title} – Roedy Hub`);
      // Brand and kicker: in the card's top row on the desktop, in the bar on top on the phone.
      const top = mobile ? view.getByRole('banner') : card.querySelector<HTMLElement>('.brand-row')!;
      expect(within(top).getByText('Roedy Hub')).toBeInTheDocument();
      expect(within(top).getByText('Offline')).toHaveClass('kicker');
      // The scene in place of the tile: this device, the plug chip in the broken line, the server.
      expect(card.querySelector('.tile')).toBeNull();
      const scene = card.querySelector('.pic')!;
      expect(scene).toHaveAttribute('aria-hidden', 'true');
      expect(scene).not.toHaveClass('busy');
      expect(scene.querySelector(`.here .tabler-icon-device-${mobile ? 'mobile' : 'desktop'}`)).not.toBeNull();
      expect(scene.querySelector('.gap .tabler-icon-plug-connected-x')).not.toBeNull();
      expect(scene.querySelector('.there .tabler-icon-server')).not.toBeNull();
      // The status panel counts down to the first attempt, its bar full.
      expect(status(view)).toBe(waiting);
      expect(card.querySelector('.panel-status .tabler-icon-clock')).not.toBeNull();
      expect(parseFloat(bar(view).style.width)).toBe(100);
      // "Try now" alone: in the card, on the phone in the bar at the bottom; no "Go to overview", no link.
      const button = view.getByRole('button', { name: action });
      expect(button).toHaveClass('pill');
      expect(button.firstElementChild!.querySelector('.tabler-icon-refresh')).not.toBeNull();
      expect(card.contains(button)).toBe(!mobile);
      expect(view.getAllByRole('button')).toHaveLength(1);
      expect(view.queryByRole('link')).toBeNull();
      // It has the focus from entering; the deck behind the card on the desktop only.
      expect(button).toHaveFocus();
      expect(!!view.container.querySelector('.deck')).toBe(!mobile);
      view.unmount();
    }
  });

  it('shows "Checking" while an attempt runs', async () => {
    connectSettings({ lang: () => lang });
    const view = offline(() => new Promise(() => {}));
    await fireEvent.click(view.getByRole('button', { name: action }));
    const checking = lang === 'en' ? 'Checking the connection …' : 'Verbindung wird geprüft …';
    const button = view.getByRole('button', { name: checking });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button.querySelector('.turn .tabler-icon-loader-2')).not.toBeNull();
    expect(status(view)).toBe(checking);
    expect(view.container.querySelector('.panel-status .tabler-icon-refresh')).not.toBeNull();
    // The line runs, the chip spins, the bar sweeps.
    expect(view.container.querySelector('.pic')).toHaveClass('busy');
    expect(view.container.querySelector('.gap .tabler-icon-loader-2')).not.toBeNull();
    expect(bar(view)).toHaveClass('sweep');
    expect(bar(view)).toHaveInlineStyle({ width: '34%' });
  });
});

describe('the offline page’s attempts', () => {
  it('tries again by itself after 5, 10, 20 and then every 30 seconds', async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve(false));
    const view = offline(retry);
    for (const [n, wait] of [5, 10, 20, 30, 30, 30].entries()) {
      expect(status(view)).toBe(`Trying again in ${wait} seconds`);
      await vi.advanceTimersByTimeAsync(1000);
      // The bar runs empty towards the attempt.
      expect(parseFloat(bar(view).style.width)).toBeCloseTo((100 * (wait - 1)) / wait, 2);
      await vi.advanceTimersByTimeAsync(wait * 1000 - 1250);
      expect(retry).toHaveBeenCalledTimes(n);
      await vi.advanceTimersByTimeAsync(250);
      expect(retry).toHaveBeenCalledTimes(n + 1);
      expect(status(view)).toBe('Checking the connection …');
      await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    }
  });

  it('tries at once on "Try now" and on the browser’s `online` event, never twice at a time', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const answers = [new Promise(() => {}), Promise.resolve(false)];
    const retry = vi.fn((signal?: AbortSignal) => {
      signals.push(signal!);
      return answers.shift() ?? Promise.resolve(false);
    });
    const view = offline(retry);
    await fireEvent.click(tryNow(view));
    expect(retry).toHaveBeenCalledOnce();
    // While it runs, the button does not start another.
    await fireEvent.click(view.getByRole('button', { name: 'Checking the connection …' }));
    expect(retry).toHaveBeenCalledOnce();
    // The event does, in its place: that one began without the connection and may hang.
    window.dispatchEvent(new Event('online'));
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(status(view)).toBe('Trying again in 10 seconds');
    window.dispatchEvent(new Event('online'));
    expect(retry).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(status(view)).toBe('Trying again in 20 seconds');
  });

  it('shows "Checking" for at least 1.2 s without an answer', async () => {
    vi.useFakeTimers();
    const view = offline();
    await fireEvent.click(tryNow(view));
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS - 1);
    expect(view.getByRole('button', { name: 'Checking the connection …' })).toHaveAttribute('aria-busy', 'true');
    await vi.advanceTimersByTimeAsync(1);
    expect(tryNow(view)).toHaveAttribute('aria-busy', 'false');
    expect(view.container.querySelector('.pic')).not.toHaveClass('busy');
  });

  it('shakes the card when "Try now" gets no answer, says when the next attempt comes and waits for it', async () => {
    vi.useFakeTimers();
    const animate = stubAnimate();
    const view = offline();
    const said = view.getByRole('status');
    expect(said.textContent).toBe('');
    await fireEvent.click(tryNow(view));
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(animate).toHaveBeenCalledOnce();
    expect(animate.mock.contexts[0]).toBe(view.container.querySelector('.card'));
    expect(animate).toHaveBeenCalledWith(SHAKE, { duration: 460, easing: 'ease-out' });
    expect(said).toHaveTextContent('Trying again in 10 seconds');
    expect(status(view)).toBe('Trying again in 10 seconds');
    // An attempt by itself stays quiet: no shake, nothing said anew.
    await vi.advanceTimersByTimeAsync(10_000 + NET_CHECK_MS);
    expect(animate).toHaveBeenCalledOnce();
    expect(said).toHaveTextContent('Trying again in 10 seconds');
    expect(status(view)).toBe('Trying again in 20 seconds');
    // The next "Try now" clears it while it runs, so that the screen reader hears the outcome again.
    await fireEvent.click(tryNow(view));
    expect(said.textContent).toBe('');
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(said).toHaveTextContent('Trying again in 30 seconds');
  });

  it('does not shake without motion, and still says it', async () => {
    vi.useFakeTimers();
    ui.animations = false;
    const animate = stubAnimate();
    const view = offline();
    await fireEvent.click(tryNow(view));
    await vi.advanceTimersByTimeAsync(NET_CHECK_MS);
    expect(animate).not.toHaveBeenCalled();
    expect(view.getByRole('status')).toHaveTextContent('Trying again in 10 seconds');
    // Without motion the bar steps instead of gliding.
    await vi.advanceTimersByTimeAsync(1000);
    expect(bar(view)).toHaveInlineStyle({ transition: 'none' });
  });

  it('opens the app on the first answer: no more attempts, "Checking" until the app replaces the page', async () => {
    vi.useFakeTimers();
    const answers = [false, true];
    const retry = vi.fn(() => Promise.resolve(answers.shift() ?? true));
    const view = offline(retry);
    await vi.advanceTimersByTimeAsync(5000 + NET_CHECK_MS);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(retry).toHaveBeenCalledTimes(2);
    expect(view.getByRole('button', { name: 'Checking the connection …' })).toHaveAttribute('aria-busy', 'true');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('passes the attempt a signal that ends it when it hangs', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const view = offline((s) => {
      signal = s;
      return new Promise(() => {});
    });
    await fireEvent.click(tryNow(view));
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signal?.aborted).toBe(true);
    expect(status(view)).toBe('Trying again in 10 seconds');
  });

  it('lets an answer that comes after the attempt gave up change nothing', async () => {
    vi.useFakeTimers();
    // The answer comes a second after the attempt gave up (10 s): the countdown and "Try now" stay.
    const retry = vi.fn(() => new Promise((done) => setTimeout(() => done(true), 11_000)));
    const view = offline(retry);
    await fireEvent.click(tryNow(view));
    await vi.advanceTimersByTimeAsync(11_000);
    expect(status(view)).toBe('Trying again in 9 seconds');
    expect(tryNow(view)).toHaveAttribute('aria-busy', 'false');
    await fireEvent.click(tryNow(view));
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('gives way to the error the server answered with, and starts anew when it is offline again', async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve(true));
    const view = offline(retry);
    await view.rerender({ code: '500' });
    expect(view.getByRole('heading', { level: 1, name: 'Something went wrong' })).toHaveFocus();
    expect(view.container.querySelector('.pic')).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(retry).not.toHaveBeenCalled();
    // "Try again" there found no connection: the countdown from the start, the focus on "Try now".
    await view.rerender({ code: 'offline' });
    expect(tryNow(view)).toHaveFocus();
    expect(status(view)).toBe('Trying again in 5 seconds');
    await vi.advanceTimersByTimeAsync(5000);
    expect(retry).toHaveBeenCalledOnce();
  });

  it('stops trying when the page goes', async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve(false));
    const view = offline(retry);
    view.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('online'));
    expect(retry).not.toHaveBeenCalled();
  });

  it('asks for the page’s own address without `retry`, and loads it again once it answers', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const view = render(ErrorView, { code: 'offline', logo: BOARD, appName: 'Roedy Hub' });
    await vi.advanceTimersByTimeAsync(5000 + NET_CHECK_MS);
    expect(fetch).toHaveBeenCalledWith(
      window.location.href,
      expect.objectContaining({ method: 'HEAD', cache: 'no-store' }),
    );
    expect(reload).not.toHaveBeenCalled();
    expect(status(view)).toBe('Trying again in 10 seconds');
    await fireEvent.click(tryNow(view));
    expect(reload).toHaveBeenCalledOnce();
    // "Checking" until the new page is there.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(view.getByRole('button', { name: 'Checking the connection …' })).toHaveAttribute('aria-busy', 'true');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('has nobody load again what the outage cost when the whole page does', async () => {
    const returned = vi.fn();
    onTestFinished(network.onReturn(returned));
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
    );
    const view = render(ErrorView, { code: 'offline', logo: BOARD, appName: 'Roedy Hub' });
    await fireEvent.click(tryNow(view));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    await new Promise((done) => setTimeout(done));
    expect(returned).not.toHaveBeenCalled();
  });

  it('ends the request for its own address when the page goes, and does not load the page again', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    // The answer comes three seconds later, whatever the signal says.
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: string, init: RequestInit = {}) => {
        signal = init.signal;
        return new Promise<Response>((done) => setTimeout(() => done(new Response(null, { status: 204 })), 3000));
      }),
    );
    const view = render(ErrorView, { code: 'offline', logo: BOARD, appName: 'Roedy Hub' });
    await fireEvent.click(tryNow(view));
    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('the offline page for the keyboard and the screen reader', () => {
  it.each([false, true])('has no axe violations, waiting and checking (phone: %s)', async (mobile) => {
    phone(mobile);
    const view = offline(() => new Promise(() => {}));
    expect(await violations(view)).toEqual([]);
    await fireEvent.click(tryNow(view));
    expect(await violations(view)).toEqual([]);
  });

  it('describes "Try now" with the heading and the text, and announces no countdown', () => {
    const view = offline();
    expect(tryNow(view)).toHaveAccessibleDescription(`No connection ${TEXT.en}`);
    // The countdown changes every second: in no live region. The only one is empty until a "Try now" gets no answer.
    const panel = view.container.querySelector('.panel')!;
    expect(panel.closest('[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"]')).toBeNull();
    expect(
      panel.querySelector('[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"]'),
    ).toBeNull();
    expect(view.getAllByRole('status')).toHaveLength(1);
    expect(view.getByRole('status').textContent).toBe('');
  });

  it.each([false, true])(
    'hands the focus and the countdown on across the phone’s width (phone at first: %s)',
    async (mobile) => {
      vi.useFakeTimers();
      phone(mobile);
      const view = offline();
      await vi.advanceTimersByTimeAsync(2000);
      for (const now of [!mobile, mobile]) {
        const before = tryNow(view);
        expect(before).toHaveFocus();
        phone(now);
        flushSync();
        // Built anew in the card or the bottom bar, with the focus; the countdown goes on.
        expect(tryNow(view)).not.toBe(before);
        expect(tryNow(view)).toHaveFocus();
        expect(status(view)).toBe('Trying again in 3 seconds');
      }
    },
  );
});
