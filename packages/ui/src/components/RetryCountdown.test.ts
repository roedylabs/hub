// The countdown of a lost connection, in "No connection" and on the offline page.
import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { NET_CHECK_MS, Reconnect } from '../no-connection.svelte.ts';
import { connectSettings } from '../settings.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import RetryCountdown from './RetryCountdown.svelte';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  ui.animations = true;
  connectSettings({});
});

/** The countdown of a page whose attempts get no answer; `open` starts it. */
function countdown({ checking = false, open = true } = {}) {
  const net = new Reconnect({ probe: () => Promise.resolve(false) });
  if (open) net.show();
  onTestFinished(() => net.close());
  const view = render(RetryCountdown, { net, checking });
  const status = view.container.querySelector('.panel-status')!;
  const bar = view.container.querySelector<HTMLElement>('.fill')!;
  return {
    view,
    bar,
    text: () => status.textContent.trim(),
    icon: (name: string) => status.querySelector(`.tabler-icon-${name}`),
    /** How full the bar is, in percent. */
    full: () => parseFloat(bar.style.width),
  };
}

/** Lets `seconds` go by, and what they change show. */
async function pass(seconds: number) {
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  flushSync();
}

describe('RetryCountdown', () => {
  it.each([
    ['en', 'Trying again in 5 seconds', 'Trying again in 1 second', 'Checking the connection …'],
    ['de', 'Neuer Versuch in 5 Sekunden', 'Neuer Versuch in 1 Sekunde', 'Verbindung wird geprüft …'],
  ] as const)('says when the next attempt comes, and that one runs (%s)', async (lang, first, last, checking) => {
    connectSettings({ lang: () => lang });
    const { view, text, icon } = countdown();
    expect(text()).toBe(first);
    expect(icon('clock')).not.toBeNull();
    await pass(4);
    expect(text()).toBe(last);
    await view.rerender({ checking: true });
    expect(text()).toBe(checking);
    expect(icon('refresh')).not.toBeNull();
  });

  it('never says 0 seconds', () => {
    const { text } = countdown({ open: false });
    expect(text()).toBe('Trying again in 1 second');
  });

  it('lets the bar glide empty towards the attempt, and jump to full for the next, longer wait', async () => {
    const { bar, text, full } = countdown();
    expect(full()).toBe(100);
    expect(bar).toHaveInlineStyle({ transition: 'none' });
    await pass(1);
    expect(full()).toBe(80);
    expect(bar.style.transition).toContain('1s linear');
    await pass(4 + NET_CHECK_MS / 1000);
    expect(text()).toBe('Trying again in 10 seconds');
    expect(full()).toBe(100);
    expect(bar).toHaveInlineStyle({ transition: 'none' });
    await pass(1);
    expect(full()).toBe(90);
  });

  it('steps instead of gliding without motion', async () => {
    ui.animations = false;
    const { bar, full } = countdown();
    await pass(1);
    expect(full()).toBe(80);
    expect(bar).toHaveInlineStyle({ transition: 'none' });
  });

  it('sweeps the bar while an attempt runs', async () => {
    const { view, bar, full } = countdown();
    await pass(1);
    expect(bar).not.toHaveClass('sweep');
    await view.rerender({ checking: true });
    expect(bar).toHaveClass('sweep');
    expect(full()).toBe(34);
    expect(bar).toHaveInlineStyle({ transition: 'none' });
  });

  it('is announced nowhere: it changes every second', () => {
    const { view, bar } = countdown();
    expect(view.container.querySelector('[aria-live], [role]')).toBeNull();
    expect(bar.parentElement).toHaveAttribute('aria-hidden', 'true');
  });
});
