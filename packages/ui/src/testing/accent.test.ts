// The palette's colours stand for apps' here, and two more: what the package mixes from an accent and puts on it has to
// work with each of them.
import { ACCENT_TEXT, accentText, ACCSOFT_SHARE, MODES, PALETTE, type Accent, type ModeName } from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import { MIN_CONTRAST } from '../color.ts';
import { accentPairs, accentProblems } from './accent.ts';
import { contrast, hex, mixOklab, type Rgb } from './contrast.ts';

const palette = (name: keyof typeof PALETTE): Accent => ({ base: PALETTE[name][0], ink: PALETTE[name][1] });

/** The lightest of the palette takes less of itself in two of its tones. */
const HONEY: Accent = { ...palette('honey'), shares: { light: { '--deep': 48 }, dark: { '--toastacc': 43 } } };
const COLOURS: [string, Accent][] = [
  ...(['apricot', 'sage', 'lavender', 'sky', 'rose'] as const).map((name): [string, Accent] => [name, palette(name)]),
  ['honey', HONEY],
  ['teal', { base: '#64c9c6', ink: '#032e2e' }],
  ['orchid', { base: '#da98d9', ink: '#3d103e' }],
];

describe('accentProblems', () => {
  it.each(COLOURS)('finds none with %s', (_, accent) => {
    expect(accentProblems(accent)).toEqual([]);
  });

  it('covers the whole palette', () => {
    expect(COLOURS.map(([name]) => name)).toEqual(expect.arrayContaining(Object.keys(PALETTE)));
  });

  it('names each text that is too pale, where it stands and what it has: honey with the usual shares', () => {
    expect(accentProblems(palette('honey'))).toEqual([
      'light: --deep on --cnv has 4.35:1, needs 4.55:1',
      'light: --deep on --sunken has 4.10:1, needs 4.55:1',
      'light: --deep on --accsoft has 4.41:1, needs 4.55:1',
      'light: --deep on --surface under the pointer has 4.49:1, needs 4.55:1',
      'light: --deep on --surface2 under the pointer has 4.13:1, needs 4.55:1',
      'light: --deep on --pop under the pointer has 4.49:1, needs 4.55:1',
      'dark: --toastacc on --ink under the pointer has 4.43:1, needs 4.55:1',
    ]);
  });

  it('names what fails first with more of the colour in --accsoft: two texts there under the pointer', () => {
    expect(accentProblems({ ...palette('apricot'), shares: { dark: { '--accsoft': 31.4 } } })).toEqual([
      'dark: --softmfg on --accsoft under the pointer has 4.44:1, needs 4.55:1',
      'dark: the notice bar’s link on --accsoft under the pointer has 4.47:1, needs 4.55:1',
    ]);
  });

  it('refuses a dark colour and one too light for the usual shares', () => {
    // Dark: light, it stands on the toast's pill as it is.
    expect(accentProblems({ base: '#1f4fa8', ink: '#ffffff' })).toHaveLength(22);
    expect(accentProblems({ base: '#fff3a0', ink: '#3d3000' })).toHaveLength(11);
  });

  it('names what stands on the colour itself as well, once for both modes: a pale ink', () => {
    const problems = accentProblems({ ...palette('sky'), ink: '#44617c' });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/^--accink on --acc has \d\.\d\d:1, needs 4\.55:1$/);
    expect(problems[1]).toMatch(/^the notice bar’s text on --acc has /);
    expect(problems[2]).toMatch(/^the notice bar’s link on --acc has /);
    expect(problems[3]).toMatch(/^the notice bar’s link on --acc under the pointer has /);
  });

  it.each(['#fff', '#64c9c6ff', 'teal'])('does not pass %s, whose contrast it cannot tell', (value) => {
    const wrong = value as Accent['base'];
    expect(() => accentProblems({ base: wrong, ink: '#032e2e' })).toThrow(`The accent's base ${value} is not #rrggbb`);
    expect(() => accentProblems({ base: '#64c9c6', ink: wrong })).toThrow(`The accent's ink ${value} is not #rrggbb`);
  });
});

describe('accentPairs', () => {
  it('looks at every text and mark on the colour and on the tones mixed from it, in both modes and with the pointer', () => {
    const pairs = accentPairs(HONEY).map(({ mode, text, on, pointer }) =>
      [mode ?? 'both', text, on, ...(pointer ? ['pointer'] : [])].join(' '),
    );
    const perMode = (mode: string) =>
      [
        ...['--cnv', '--surface', '--surface2', '--sunken', '--pop', '--accsoft'].map((on) => `--deep ${on}`),
        ...['--surface', '--surface2', '--pop'].map((on) => `--deep ${on} pointer`),
        '--fg --accsoft',
        '--danger --accsoft',
        '--softmfg --accsoft',
        '--softmfg --accsoft pointer',
        'the notice bar’s text --accsoft',
        'the notice bar’s link --accsoft',
        'the notice bar’s link --accsoft pointer',
        '--toastacc --ink',
        '--toastacc --ink pointer',
        '--star --accsoft',
        '--star --accsoft pointer',
        ...['--cnv', '--surface', '--surface2', '--sunken', '--pop', '--accsoft', '--ink'].map((on) => `--ring ${on}`),
      ].map((pair) => `${mode} ${pair}`);
    expect(pairs).toEqual([
      'both --accink --acc',
      'both the notice bar’s text --acc',
      'both the notice bar’s link --acc',
      'both the notice bar’s link --acc pointer',
      ...perMode('light'),
      ...perMode('dark'),
    ]);
  });

  it('asks 4.5:1 of a text, 3:1 of the star and the focus ring, with some distance: the browser rounds its mixes', () => {
    for (const { text, min } of accentPairs(HONEY))
      expect(min, text).toBe(text === '--star' || text === '--ring' ? 3.1 : 4.55);
  });

  it('gives the focus ring the tone it has in the mode, on a bar in --ink that of the toast’s "Undo"', () => {
    const ratio = (accent: Accent, mode: ModeName, text: string, on: string) =>
      accentPairs(accent).find((pair) => pair.mode === mode && pair.text === text && pair.on === on)!.ratio;
    for (const [name, accent] of COLOURS) {
      for (const on of ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const) {
        expect(ratio(accent, 'light', '--ring', on), name).toBe(ratio(accent, 'light', '--deep', on));
        expect(ratio(accent, 'dark', '--ring', on), name).toBeCloseTo(
          contrast(hex(accent.base), hex(MODES.dark[on])),
          6,
        );
      }
      for (const mode of ['light', 'dark'] as const)
        expect(ratio(accent, mode, '--ring', '--ink'), name).toBe(ratio(accent, mode, '--toastacc', '--ink'));
    }
  });

  it('names a colour whose ring does not stand out: a dark one in the dark mode', () => {
    const rings = accentProblems({ base: '#1f4fa8', ink: '#ffffff' }).filter((problem) => problem.includes('--ring'));
    expect(rings.map((problem) => problem.replace(/ has .*/, ''))).toEqual([
      'light: --ring on --ink',
      ...['--cnv', '--surface', '--surface2', '--sunken', '--pop', '--accsoft'].map((on) => `dark: --ring on ${on}`),
    ]);
  });

  it('takes the shares an app has of its own, for --accsoft too', () => {
    const on = (accent: Accent) =>
      accentPairs(accent).find((pair) => pair.mode === 'light' && pair.text === '--danger' && pair.on === '--accsoft')!;
    // Less of the colour in the surface: closer to --surface, on which --danger has more.
    expect(on({ ...palette('sky'), shares: { light: { '--accsoft': 10 } } }).ratio).toBeGreaterThan(
      on(palette('sky')).ratio + 0.5,
    );
  });

  it('keeps what describes a chosen option well above --mfg there, which misses 4.5:1 on the dark one of honey', () => {
    const on = (accent: Accent, mode: ModeName) =>
      accentPairs(accent).find((pair) => pair.mode === mode && pair.text === '--softmfg' && !pair.pointer)!.ratio;
    const mfg = (base: string, mode: ModeName) =>
      contrast(
        hex(MODES[mode]['--mfg']),
        mixOklab(hex(base), hex(MODES[mode]['--surface']), ACCSOFT_SHARE[mode] / 100),
      );
    expect(mfg(HONEY.base, 'dark')).toBeLessThan(MIN_CONTRAST);
    for (const [name, accent] of COLOURS)
      for (const mode of ['light', 'dark'] as const)
        expect(on(accent, mode), `${name} ${mode}`).toBeGreaterThan(mfg(accent.base, mode) + 1);
  });
});

describe('the usual shares', () => {
  const deep = (base: string, share: number) =>
    mixOklab(hex(base), hex(ACCENT_TEXT.light['--deep'].toward), share / 100);
  const soft = (base: string) => mixOklab(hex(base), hex(MODES.light['--surface']), ACCSOFT_SHARE.light / 100);

  it('lift sage above 4.5:1 with 52 % of it in the light --deep, which 55 % would miss', () => {
    const [base] = PALETTE.sage;
    expect(ACCENT_TEXT.light['--deep'].share).toBe(52);
    expect(contrast(deep(base, 55), soft(base))).toBeLessThan(MIN_CONTRAST);
    expect(contrast(deep(base, 52), soft(base))).toBeGreaterThanOrEqual(4.6);
  });

  it('are too large for honey: on the canvas and on --accsoft it takes 48 % of it in the light --deep', () => {
    const [base] = PALETTE.honey;
    for (const ground of [hex(MODES.light['--cnv']), soft(base)]) {
      expect(contrast(deep(base, 52), ground)).toBeLessThan(MIN_CONTRAST);
      expect(contrast(deep(base, 48), ground)).toBeGreaterThanOrEqual(4.8);
    }
  });

  it('give honey, teal and orchid the tones the formulas yield', () => {
    const code = (rgb: Rgb) =>
      `#${rgb
        .map((c) =>
          Math.round(c * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`;
    const tones = (name: string, mode: ModeName) => {
      const { base, shares } = COLOURS.find(([colour]) => colour === name)![1];
      const text = accentText(mode, shares);
      const tone = (mix: (typeof text)['--deep']) =>
        mix ? mixOklab(hex(base), hex(mix.toward), mix.share / 100) : hex(base);
      return [
        mixOklab(hex(base), hex(MODES[mode]['--surface']), ACCSOFT_SHARE[mode] / 100),
        tone(text['--deep']),
        tone(text['--toastacc']),
      ].map(code);
    };
    // --accsoft, --deep, --toastacc
    expect(tones('honey', 'light')).toEqual(['#fcefd7', '#846231', '#f2c46b']);
    expect(tones('honey', 'dark')).toEqual(['#4a3d2b', '#f5d08c', '#7a592c']);
    expect(tones('teal', 'light')).toEqual(['#daf0ec', '#526d62', '#64c9c6']);
    expect(tones('teal', 'dark')).toEqual(['#333e3a', '#88d4d1', '#4e6055']);
    expect(tones('orchid', 'light')).toEqual(['#f6e3f2', '#80556c', '#da98d9']);
    expect(tones('orchid', 'dark')).toEqual(['#45363e', '#e2ade1', '#744c5d']);
  });
});
