import { render, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PairingCode from '#lib/components/PairingCode.svelte';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { PAIRING } from '#lib/test/apps.ts';
import { resetSignedIn } from '#lib/test/signed-in.ts';

const german = { locale: 'de' } as const;

function show(over: { copied?: boolean; isMobile?: boolean } = {}) {
  const { copied = false, isMobile = false } = over;
  const code = { slug: 'wiki', name: 'wiki', pairing: PAIRING, copied };
  const oncopy = vi.fn();
  return { ...render(PairingCode, { code, oncopy, isMobile }), oncopy };
}

beforeEach(() => prefs.set({ time_zone: 'UTC', time_zone_auto: false }));
afterEach(resetSignedIn);

describe('a pairing code', () => {
  it.each([false, true])('is one text, four groups with hyphens and nothing else (phone: %s)', (isMobile) => {
    const view = show({ isMobile });
    const group = view.getByRole('group', { name: 'Pairing code' });
    const code = within(group).getByRole('code');
    expect(code.textContent).toBe('7K2M-Q9XA-4HT1-VB8N');
    // Selected as a whole and read out as it is: nothing in it is hidden, and only the hyphens are elements of their own.
    expect([...code.children].map((dash) => dash.outerHTML.replace(/ class="[^"]*"/, ''))).toEqual(
      Array.from({ length: 3 }, () => '<span>-</span>'),
    );
  });

  it('is copied with "Copy", which says so afterwards', () => {
    const view = show();
    view.getByRole('button', { name: 'Copy' }).click();
    expect(view.oncopy).toHaveBeenCalledOnce();
    view.unmount();
    expect(show({ copied: true }).getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('says until when it is valid in the account’s time format', () => {
    const until = () => {
      const view = show();
      const line = view.container.querySelector('.until')?.textContent?.trim();
      view.unmount();
      return line;
    };
    prefs.set({ lang: 'en', time_format: '24h' });
    expect(until()).toBe('Valid until 12:15');
    prefs.set({ time_format: '12h' });
    expect(until()).toBe('Valid until 12:15 PM');
    // German adds its word for the time to 24 hours only, never after AM or PM.
    prefs.set({ lang: 'de' });
    expect(until()).toBe(m.apps_code_until({ time: '12:15 PM' }, german));
    expect(until()).toMatch(/ PM$/);
    prefs.set({ time_format: '24h' });
    expect(until()).toBe(m.apps_code_until({ time: m.apps_code_time_24h({ time: '12:15' }, german) }, german));
    expect(until()).not.toMatch(/15$/);
  });
});
