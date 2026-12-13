// Taken over from Roedy Mail (`apps/web/src/lib/theme.test.ts`).
import { describe, expect, it } from 'vitest';
import { applyTheme, isDarkMode, themeOf, type ThemeChoice } from './theme.ts';

const values = (patch: Partial<ThemeChoice> = {}): ThemeChoice => ({ mode: null, ...patch });

describe('Theme', () => {
  it('follows the system and takes the hub’s colour without a choice', () => {
    expect(themeOf(values(), false)).toEqual({ mode: 'system', dark: false, accent: 'apricot' });
    expect(themeOf(values(), true).dark).toBe(true);
  });

  it('is dark for "Dark", and for "System" or no choice when the system is', () => {
    for (const [mode, system, dark] of [
      ['dark', false, true],
      ['light', true, false],
      ['system', true, true],
      ['system', false, false],
      [null, true, true],
      [null, false, false],
    ] as const) {
      expect(isDarkMode(mode, system), `${mode} ${system}`).toBe(dark);
    }
  });

  it('takes the colour of the app or area it is given, whatever the stored settings say', () => {
    expect(themeOf(values(), false, 'orchid').accent).toBe('orchid');
    // A stored accent of an earlier version is not a field of the choice any more.
    expect(themeOf({ mode: 'dark', accent: 'rose' } as ThemeChoice, false, 'lavender')).toMatchObject({
      mode: 'dark',
      accent: 'lavender',
    });
  });

  it('sets the accent as an attribute only, and replaces the one before', () => {
    const root = document.createElement('html');
    for (const accent of ['apricot', 'orchid', 'lavender'] as const) {
      applyTheme(root, themeOf(values(), false, accent));
      expect(root.dataset.accent).toBe(accent);
      for (const name of ['--acc', '--accink', '--accsoft', '--deep', '--toastacc']) {
        expect(root.style.getPropertyValue(name), name).toBe('');
      }
    }
  });

  it('sets mode and accent as attributes on <html>, no custom properties', () => {
    const root = document.createElement('html');
    applyTheme(root, themeOf(values({ mode: 'system' }), false));
    expect(root.dataset).toMatchObject({ mode: 'system', accent: 'apricot' });
    applyTheme(root, themeOf(values({ mode: 'light' }), false));
    expect(root.dataset.mode).toBe('light');
    expect(root.getAttribute('style')).toBeNull();
  });
});
