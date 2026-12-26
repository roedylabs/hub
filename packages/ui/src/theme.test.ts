// Taken over from Roedy Mail (`apps/web/src/lib/theme.test.ts`).
import { accentVars, type Accent } from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import { applyAccent, applyTheme, isDarkMode, themeOf, type ThemeChoice } from './theme.ts';

const values = (patch: Partial<ThemeChoice> = {}): ThemeChoice => ({ mode: null, ...patch });

const TEAL: Accent = { base: '#64c9c6', ink: '#032e2e' };
/** Light, with shares of its own in two of the tones derived from it. */
const LIGHT: Accent = {
  base: '#f2c46b',
  ink: '#3d2a00',
  shares: { light: { '--deep': 48 }, dark: { '--toastacc': 43 } },
};

/** The custom properties in the `style` of `root`. */
const set = (root: HTMLElement) =>
  Object.fromEntries([...root.style].map((name) => [name, root.style.getPropertyValue(name)]));

describe('Theme', () => {
  it('follows the system without a choice, and leaves the colour to the app’s style sheet', () => {
    expect(themeOf(values(), false)).toEqual({ mode: 'system', dark: false, accent: null });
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
    expect(themeOf(values(), false, TEAL).accent).toBe(TEAL);
    // A stored accent of an earlier version is not a field of the choice any more.
    expect(themeOf({ mode: 'dark', accent: 'rose' } as ThemeChoice, false, LIGHT)).toEqual({
      mode: 'dark',
      dark: true,
      accent: LIGHT,
    });
  });

  it('sets the mode as an attribute on <html>, and without a colour no custom property', () => {
    const root = document.createElement('html');
    applyTheme(root, themeOf(values({ mode: 'system' }), false));
    expect({ ...root.dataset }).toEqual({ mode: 'system' });
    applyTheme(root, themeOf(values({ mode: 'light' }), false));
    expect({ ...root.dataset }).toEqual({ mode: 'light' });
    expect(set(root)).toEqual({});
  });

  it('sets the colour with its shares in place of the one before, of which nothing is left', () => {
    const root = document.createElement('html');
    const light = { '--acc': '#f2c46b', '--accink': '#3d2a00', '--deep-light': '48%', '--toastacc-dark': '43%' };
    applyTheme(root, themeOf(values({ mode: 'dark' }), false, LIGHT));
    expect({ ...root.dataset }).toEqual({ mode: 'dark' });
    expect(set(root)).toEqual(light);
    applyTheme(root, themeOf(values({ mode: 'dark' }), false, TEAL));
    expect(set(root)).toEqual({ '--acc': '#64c9c6', '--accink': '#032e2e' });
    applyTheme(root, themeOf(values({ mode: 'dark' }), false, LIGHT));
    expect(set(root)).toEqual(light);
    applyTheme(root, themeOf(values({ mode: 'dark' }), false));
    expect(set(root)).toEqual({});
  });
});

describe('applyAccent', () => {
  it('sets the colour alone: the mode is not its business', () => {
    const root = document.createElement('html');
    applyAccent(root, TEAL);
    expect(set(root)).toEqual({ '--acc': '#64c9c6', '--accink': '#032e2e' });
    expect({ ...root.dataset }).toEqual({});
  });

  it('takes away what somebody else set of a colour too, and nothing besides', () => {
    const root = document.createElement('html');
    for (const name of Object.keys(accentVars(null))) root.style.setProperty(name, name === '--acc' ? '#123456' : '1%');
    root.style.setProperty('--sab', '34px');
    root.style.userSelect = 'none';
    applyAccent(root, null);
    expect(set(root)).toEqual({ '--sab': '34px', 'user-select': 'none' });
  });
});
