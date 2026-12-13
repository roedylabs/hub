// Taken over from Roedy Mail (`apps/web/src/lib/theme.test.ts`).
import { describe, expect, it } from 'vitest';
import { BRAND0 } from './branding.ts';
import { applyTheme, isDarkMode, themeOf, type ThemeChoice } from './theme.ts';

const values = (patch: Partial<ThemeChoice> = {}): ThemeChoice => ({ mode: null, ...patch });

describe('Theme', () => {
  it('follows the system and takes the hub’s colour without a choice', () => {
    expect(themeOf(values(), BRAND0, false)).toEqual({
      mode: 'system',
      dark: false,
      accent: 'apricot',
      logo: null,
      logoTilt: true,
    });
    expect(themeOf(values(), BRAND0, true).dark).toBe(true);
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

  it('takes the colour of the app or area it is given, whatever the branding or stored settings say', () => {
    expect(themeOf(values(), { ...BRAND0, color: 'sage', userAccent: false } as typeof BRAND0, false).accent).toBe(
      'apricot',
    );
    expect(themeOf(values(), { ...BRAND0, color: 'sage' } as typeof BRAND0, false, 'orchid').accent).toBe('orchid');
    // A stored accent of an earlier version is not a field of the choice any more.
    expect(themeOf({ mode: 'dark', accent: 'rose' } as ThemeChoice, BRAND0, false, 'lavender')).toMatchObject({
      mode: 'dark',
      accent: 'lavender',
    });
  });

  it('sets the accent as an attribute only, and replaces the one before', () => {
    const root = document.createElement('html');
    for (const accent of ['apricot', 'orchid', 'lavender'] as const) {
      applyTheme(root, themeOf(values(), BRAND0, false, accent));
      expect(root.dataset.accent).toBe(accent);
      for (const name of ['--acc', '--accink', '--accsoft', '--deep', '--toastacc']) {
        expect(root.style.getPropertyValue(name), name).toBe('');
      }
    }
  });

  it('sets attributes and logo plate on <html>', () => {
    const root = document.createElement('html');
    applyTheme(root, themeOf(values({ mode: 'system' }), { ...BRAND0, plate: 'dark', tilt: false }, false));
    expect(root.dataset).toMatchObject({ mode: 'system', accent: 'apricot' });
    expect(root.style.getPropertyValue('--logo-bg')).toBe('#2b221c');
    expect(root.style.getPropertyValue('--logo-ink')).toBe('#fffaf3');
    expect(root.style.getPropertyValue('--logo-tilt')).toBe('0');

    applyTheme(root, themeOf(values({ mode: 'light' }), BRAND0, false));
    expect(root.dataset.mode).toBe('light');
    expect(root.style.getPropertyValue('--logo-bg')).toBe('');
    expect(root.style.getPropertyValue('--logo-tilt')).toBe('1');
  });
});
