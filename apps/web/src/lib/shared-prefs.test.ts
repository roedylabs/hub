import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS } from '@roedy/ui';
import { readSharedPrefs, sharedPrefsOf, trimSharedPrefs, writeSharedPrefs } from '#lib/shared-prefs.ts';
import { RESET0 } from '#lib/state/prefs.svelte.ts';
import { onTimeFormat, timeFormat } from '../frame/time.ts';

/** The key the apps read (docs/app-contract.md), written out so that a rename of the constant fails here. */
const KEY = 'roedy.hub.prefs';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('shared preferences (docs/app-contract.md › Namespaces in the browser)', () => {
  it('hands the apps the settings with resolved formats, and no accent', () => {
    expect(sharedPrefsOf(RESET0, 'en')).toEqual(DEFAULT_PREFS);
    const values = {
      ...RESET0,
      mode: 'dark',
      lang: 'system',
      region: 'AT',
      time_format: '12h',
    } as const;
    expect(sharedPrefsOf(values, 'de')).toMatchObject({
      theme: 'dark',
      language: 'system',
      region: 'AT',
      date_format: 'de',
      time_format: '12h',
      week_start: 'monday',
      number_format: '1.234,56',
    });
    // Every app has its own fixed colour: nothing about an accent, also not one an earlier version stored.
    expect(Object.keys(sharedPrefsOf(values, 'de'))).not.toContain('accent');
    expect(Object.keys(sharedPrefsOf({ ...values, accent: 'rose' } as typeof values, 'de'))).not.toContain('accent');
  });

  it('stores the whole object under `roedy.hub.prefs`; sign-out keeps what the guest pages use', () => {
    const prefs = { ...DEFAULT_PREFS, theme: 'dark', font_size: 'large', developer: true } as const;
    writeSharedPrefs(prefs);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual(prefs);
    expect(readSharedPrefs()).toEqual(prefs);
    trimSharedPrefs();
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual({
      theme: 'dark',
      language: 'en',
      font_size: 'large',
      animations: true,
    });
    // Nothing stored: nothing to trim.
    localStorage.clear();
    trimSharedPrefs();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('tells the frame in this tab the time format: it gets no `storage` event of its own change', () => {
    const heard: string[] = [];
    const leave = onTimeFormat(() => heard.push(timeFormat()));
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    trimSharedPrefs();
    expect(heard).toEqual(['12h', '24h']);
    // Signed out also with nothing stored any more.
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    localStorage.clear();
    trimSharedPrefs();
    expect(heard.slice(2)).toEqual(['12h', '24h']);
    // Refused, the older one stays stored.
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '24h' });
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    trimSharedPrefs();
    refuse.mockRestore();
    expect(readSharedPrefs().time_format).toBe('12h');
    expect(heard.slice(4)).toEqual(['12h', '24h', '12h', '24h']);
    leave();
  });

  it('ignores broken and unknown values', () => {
    localStorage.setItem(KEY, '{');
    expect(readSharedPrefs()).toEqual({});
    localStorage.setItem(KEY, JSON.stringify({ theme: 'sepia', language: 'fr', locale: 'de', other: 1 }));
    expect(readSharedPrefs()).toEqual({});
    localStorage.setItem(KEY, 'null');
    expect(readSharedPrefs()).toEqual({});
  });

  it('neither throws nor stores when the browser blocks the storage', () => {
    vi.stubGlobal('localStorage', undefined);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
    expect(readSharedPrefs()).toEqual({});
    expect(() => writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' })).not.toThrow();
    // The frame has the time format all the same, until the sign-out.
    expect(timeFormat()).toBe('12h');
    expect(() => trimSharedPrefs()).not.toThrow();
    expect(timeFormat()).toBe('24h');
  });
});
