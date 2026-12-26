// Taken over from Roedy Mail (`apps/web/src/lib/color.test.ts`), without the sweeps over custom accent colours. What an
// app's colour carries: `testing/accent.test.ts`.
import { ACCENT_TEXT, MODES, PALETTE, type ModeName } from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import * as exact from './testing/contrast.ts';
import { MIN_CONTRAST, TERMINAL_BG } from './color.ts';

describe('the palette', () => {
  it('keeps the ink on every colour above 7:1', () => {
    for (const [name, [fill, ink]] of Object.entries(PALETTE)) {
      expect(exact.contrast(exact.hex(fill), exact.hex(ink)), name).toBeGreaterThanOrEqual(7);
    }
  });
});

/** What the setup token step draws its terminal with: apricot, the setup's accent, and sage. */
const TERMINAL = ['apricot', 'sage'] as const;

describe('the dark terminal of the setup token step', () => {
  const bg = exact.hex(TERMINAL_BG);

  it('is the terminal background of the setup token step', () => {
    expect(TERMINAL_BG).toBe('#1b1612');
  });

  it('keeps apricot and sage at 4.5:1 on it, as they are', () => {
    for (const name of TERMINAL) {
      expect(exact.contrast(exact.hex(PALETTE[name][0]), bg), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });
});

describe('--deep on the light terminal card (--surface2)', () => {
  const { share, toward } = ACCENT_TEXT.light['--deep'];
  const deepOf = (name: (typeof TERMINAL)[number]) =>
    exact.mixOklab(exact.hex(PALETTE[name][0]), exact.hex(toward), share / 100);

  it('keeps the light --deep of apricot and sage on it above 5:1 (CSS mix)', () => {
    const card = exact.hex(MODES.light['--surface2']);
    for (const name of TERMINAL) expect(exact.contrast(deepOf(name), card), name).toBeGreaterThanOrEqual(5);
  });

  it('gives Sage’s light --deep #636a46 for "Setup-Token" on the card', () => {
    expect(deepOf('sage').map((c) => Math.round(c * 255))).toEqual([0x63, 0x6a, 0x46]);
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
  }

  it('keeps the amber in dark mode, which misses 3:1 on the light --surface', () => {
    expect(MODES.dark['--star']).toBe('#e3a93a');
    const surface = exact.hex(MODES.light['--surface']);
    expect(exact.contrast(exact.hex(MODES.dark['--star']), surface)).toBeLessThan(ICON_CONTRAST);
  });
});
