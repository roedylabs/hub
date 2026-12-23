// Taken over from Roedy Mail (`apps/web/src/lib/color.test.ts`), without the sweeps over custom accent colours.
import {
  ACCENTS,
  ACCENT_TEXT,
  accentText,
  ACCSOFT_SHARE,
  MODES,
  PALETTE,
  type AccentName,
  type ModeName,
} from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import * as exact from './testing/contrast.ts';
import { MIN_CONTRAST, TERMINAL_BG, type HexColor } from './color.ts';

/** The accents by their names, with fill and ink. */
const NAMED = Object.entries(ACCENTS) as [AccentName, { base: HexColor; ink: HexColor }][];

/** Some distance to the limit: the browser rounds intermediate values, by up to 0.03:1 (`testing/contrast.ts`). */
const SAFE = MIN_CONTRAST + 0.05;

/**
 * Whether a text colour may stand on an accent's `--accsoft`: every one but `--mfg` on Honey's in the dark mode, which
 * has 4.38:1 there. What stands on it is `--deep` or `--fg`.
 */
const allowed = (text: string, accent: AccentName, mode: ModeName) =>
  !(text === '--mfg' && accent === 'honey' && mode === 'dark');

describe('named accents on --accsoft (CSS mixes)', () => {
  /** `color-mix(in oklab, accent share, toward)` as in `tokens.css`. */
  const mix = (base: HexColor, share: number, toward: string) =>
    exact.mixOklab(exact.hex(base), exact.hex(toward), share / 100);

  for (const mode of ['light', 'dark'] as const) {
    it(`keeps --deep, --mfg and --danger at 4.5:1 on --accsoft in ${mode} mode`, () => {
      const tokens = MODES[mode];
      for (const [name, { base }] of NAMED) {
        const deepMix = accentText(name, mode)['--deep']!;
        const soft = mix(base, ACCSOFT_SHARE[mode], tokens['--surface']);
        const deep = mix(base, deepMix.share, deepMix.toward);
        expect(exact.contrast(deep, soft), `${name} --deep`).toBeGreaterThanOrEqual(SAFE);
        expect(
          exact.contrast(deep, exact.hex(tokens['--surface'])),
          `${name} --deep on --surface`,
        ).toBeGreaterThanOrEqual(SAFE);
        for (const text of ['--mfg', '--danger'] as const) {
          if (!allowed(text, name, mode)) continue;
          expect(exact.contrast(exact.hex(tokens[text]), soft), `${name} ${text}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
      }
    });
  }

  it('lifts Sage above 4.5:1 with 52 % accent in the light --deep', () => {
    const { base } = ACCENTS.sage;
    const soft = mix(base, ACCSOFT_SHARE.light, MODES.light['--surface']);
    expect(exact.contrast(mix(base, 55, '#2b1405'), soft)).toBeLessThan(MIN_CONTRAST);
    expect(exact.contrast(mix(base, 52, '#2b1405'), soft)).toBeGreaterThanOrEqual(4.6);
  });

  it('lifts Honey above 4.5:1 on the canvas and on --accsoft with 48 % accent in the light --deep', () => {
    const { base } = ACCENTS.honey;
    expect(accentText('honey', 'light')['--deep']).toEqual({ share: 48, toward: '#2b1405' });
    const soft = mix(base, ACCSOFT_SHARE.light, MODES.light['--surface']);
    for (const ground of [exact.hex(MODES.light['--cnv']), soft]) {
      // With the share of the others it would miss it.
      expect(exact.contrast(mix(base, ACCENT_TEXT.light['--deep'].share, '#2b1405'), ground)).toBeLessThan(
        MIN_CONTRAST,
      );
      expect(exact.contrast(mix(base, 48, '#2b1405'), ground)).toBeGreaterThanOrEqual(4.8);
    }
  });

  it('needs the exception for --mfg on Honey’s dark --accsoft: 4.38:1', () => {
    const soft = mix(ACCENTS.honey.base, ACCSOFT_SHARE.dark, MODES.dark['--surface']);
    expect(exact.contrast(exact.hex(MODES.dark['--mfg']), soft)).toBeLessThan(MIN_CONTRAST);
  });
});

describe('named accents on every surface (CSS mixes)', () => {
  const SURFACES = ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const;
  /** `color-mix(in oklab, accent share, toward)` as in `tokens.css`; without a mix the accent itself. */
  const mixed = (base: HexColor, to: { share: number; toward: string } | null) =>
    to ? exact.mixOklab(exact.hex(base), exact.hex(to.toward), to.share / 100) : exact.hex(base);

  it('covers the whole palette: every colour of it is an accent', () => {
    expect(Object.keys(ACCENTS)).toEqual(Object.keys(PALETTE));
  });

  it('keeps the ink on every accent above 7:1', () => {
    for (const [name, { base, ink }] of NAMED) {
      expect(exact.contrast(exact.hex(base), exact.hex(ink)), name).toBeGreaterThanOrEqual(7);
    }
  });

  for (const mode of ['light', 'dark'] as const) {
    const tokens = MODES[mode];

    it(`keeps --deep at 4.5:1 on ${SURFACES.join(', ')} and --accsoft in ${mode} mode`, () => {
      for (const [name, { base }] of NAMED) {
        const deep = mixed(base, accentText(name, mode)['--deep']);
        const soft = exact.mixOklab(exact.hex(base), exact.hex(tokens['--surface']), ACCSOFT_SHARE[mode] / 100);
        for (const surface of SURFACES) {
          expect(exact.contrast(deep, exact.hex(tokens[surface])), `${name} on ${surface}`).toBeGreaterThanOrEqual(
            SAFE,
          );
        }
        expect(exact.contrast(deep, soft), `${name} on --accsoft`).toBeGreaterThanOrEqual(SAFE);
      }
    });

    it(`keeps --fg, --mfg and --danger at 4.5:1 on --accsoft in ${mode} mode`, () => {
      for (const [name, { base }] of NAMED) {
        const soft = exact.mixOklab(exact.hex(base), exact.hex(tokens['--surface']), ACCSOFT_SHARE[mode] / 100);
        for (const text of ['--fg', '--mfg', '--danger'] as const) {
          if (!allowed(text, name, mode)) continue;
          expect(exact.contrast(exact.hex(tokens[text]), soft), `${name} ${text}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
      }
    });

    it(`keeps --toastacc at 4.5:1 on the --ink pill in ${mode} mode`, () => {
      for (const [name, { base }] of NAMED) {
        const toast = mixed(base, accentText(name, mode)['--toastacc']);
        expect(exact.contrast(toast, exact.hex(tokens['--ink'])), name).toBeGreaterThanOrEqual(SAFE);
      }
    });
  }

  it('gives honey, teal and orchid the tones the formulas yield', () => {
    const tones = (name: AccentName, mode: ModeName) =>
      [
        exact.mixOklab(exact.hex(ACCENTS[name].base), exact.hex(MODES[mode]['--surface']), ACCSOFT_SHARE[mode] / 100),
        mixed(ACCENTS[name].base, accentText(name, mode)['--deep']),
        mixed(ACCENTS[name].base, accentText(name, mode)['--toastacc']),
      ].map(
        (rgb) =>
          `#${rgb
            .map((c) =>
              Math.round(c * 255)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')}`,
      );
    // --accsoft, --deep, --toastacc
    expect(tones('honey', 'light')).toEqual(['#fcefd7', '#846231', '#f2c46b']);
    expect(tones('honey', 'dark')).toEqual(['#4a3d2b', '#f5d08c', '#7a592c']);
    expect(tones('teal', 'light')).toEqual(['#daf0ec', '#526d62', '#64c9c6']);
    expect(tones('teal', 'dark')).toEqual(['#333e3a', '#88d4d1', '#4e6055']);
    expect(tones('orchid', 'light')).toEqual(['#f6e3f2', '#80556c', '#da98d9']);
    expect(tones('orchid', 'dark')).toEqual(['#45363e', '#e2ade1', '#744c5d']);
  });
});

describe('the dark terminal of the setup token step', () => {
  const bg = exact.hex(TERMINAL_BG);

  it('is the terminal background of the setup token step', () => {
    expect(TERMINAL_BG).toBe('#1b1612');
  });

  it('keeps every named accent at 4.5:1 on it, as it is', () => {
    for (const [name, { base }] of NAMED) {
      expect(exact.contrast(exact.hex(base), bg), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });
});

describe('--deep on the light terminal card (--surface2)', () => {
  it('keeps the named accents’ light --deep on --surface2 (CSS mix, 5.06–5.60 : 1)', () => {
    const card = exact.hex(MODES.light['--surface2']);
    for (const [name, { base }] of NAMED) {
      const { share, toward } = accentText(name, 'light')['--deep']!;
      const deep = exact.mixOklab(exact.hex(base), exact.hex(toward), share / 100);
      expect(exact.contrast(deep, card), name).toBeGreaterThanOrEqual(5);
    }
  });

  it('gives Sage’s light --deep #636a46 for "Setup-Token" on the card', () => {
    const { share, toward } = ACCENT_TEXT.light['--deep'];
    const deep = exact.mixOklab(exact.hex(ACCENTS.sage.base), exact.hex(toward), share / 100);
    expect(deep.map((c) => Math.round(c * 255))).toEqual([0x63, 0x6a, 0x46]);
    expect(exact.contrast(exact.hex('#636a46'), exact.hex(MODES.light['--surface2']))).toBeGreaterThanOrEqual(5.1);
  });
});

describe('--dim (chevrons, separators, what is disabled) at 3:1 on every surface', () => {
  /** Non-text contrast (WCAG 1.4.11). No colour for text to be read: `--dim` stays under 4.5:1. */
  const NON_TEXT = 3;
  const SURFACES = ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const;

  for (const mode of ['light', 'dark'] as const) {
    it(`reaches 3:1 on ${SURFACES.join(', ')} in ${mode} mode`, () => {
      const tokens = MODES[mode];
      for (const name of SURFACES) {
        expect(exact.contrast(exact.hex(tokens['--dim']), exact.hex(tokens[name])), name).toBeGreaterThanOrEqual(
          NON_TEXT,
        );
      }
    });
  }

  it('needs these values: the ones an older style sheet of the design system had miss 3:1', () => {
    // Light on --sunken, dark on the --pop that stands out from --surface2.
    expect(exact.contrast(exact.hex('#a29384'), exact.hex(MODES.light['--sunken']))).toBeLessThan(NON_TEXT);
    expect(exact.contrast(exact.hex('#7f7266'), exact.hex(MODES.dark['--pop']))).toBeLessThan(NON_TEXT);
    expect(MODES.dark['--pop']).not.toBe(MODES.dark['--surface2']);
  });
});

describe('flag star (--star) at 3:1 on its surfaces', () => {
  /** Non-text contrast of a state icon (WCAG 1.4.11). */
  const ICON_CONTRAST = 3;
  /**
   * With some distance to the limit: the browser rounds `color-mix()` and the `--hov` overlay to 8 bits
   * (`test/contrast.ts`); with `#aa7300` the model said 3.02:1 on Lavender's hovered `--accsoft`,
   * the browser 2.99:1.
   */
  const MIN_ICON = ICON_CONTRAST + 0.1;

  /** `--hov` (`rgba(…)`) over `base`, blended in sRGB like in the browser. */
  function hovered(base: exact.Rgb, mode: ModeName): exact.Rgb {
    const [r, g, b, alpha] = MODES[mode]['--hov'].match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
    return exact.over(base, [r / 255, g / 255, b / 255], alpha);
  }

  /** Contrast of `--star` on `surface` and on `--hov` over it. */
  function onSurface(surface: exact.Rgb, mode: ModeName) {
    const star = exact.hex(MODES[mode]['--star']);
    return Math.min(exact.contrast(star, surface), exact.contrast(star, hovered(surface, mode)));
  }

  for (const mode of ['light', 'dark'] as const) {
    it(`reaches 3:1 on --surface, --surface2 and --cnv with and without --hov in ${mode} mode`, () => {
      const tokens = MODES[mode];
      for (const name of ['--surface', '--surface2', '--cnv'] as const) {
        expect(onSurface(exact.hex(tokens[name]), mode), name).toBeGreaterThanOrEqual(MIN_ICON);
      }
      // Compact list: the hovered star button (`--hov`) in a hovered row (`--hov` over `--surface`).
      const twice = hovered(exact.hex(tokens['--surface']), mode);
      expect(onSurface(twice, mode), '--hov twice over --surface').toBeGreaterThanOrEqual(MIN_ICON);
    });

    it(`reaches 3:1 on --accsoft of the named accents with and without --hov in ${mode} mode`, () => {
      const surface = exact.hex(MODES[mode]['--surface']);
      for (const [name, { base }] of NAMED) {
        const soft = exact.mixOklab(exact.hex(base), surface, ACCSOFT_SHARE[mode] / 100);
        expect(onSurface(soft, mode), name).toBeGreaterThanOrEqual(MIN_ICON);
      }
    });
  }

  it('keeps the amber in dark mode, which misses 3:1 on the light --surface', () => {
    expect(MODES.dark['--star']).toBe('#e3a93a');
    const surface = exact.hex(MODES.light['--surface']);
    expect(exact.contrast(exact.hex(MODES.dark['--star']), surface)).toBeLessThan(ICON_CONTRAST);
  });
});
