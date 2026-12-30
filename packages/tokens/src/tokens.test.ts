import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  accentText,
  accentVars,
  COLS2,
  DEFAULT_ACCENT,
  DEFAULT_MODE,
  derivedAccentVars,
  EASINGS,
  FONT_MONO,
  INK_SHADOWS,
  LAYERS,
  MIN_PHONE,
  MOBILE_BP,
  MODE_PREV,
  MODES,
  NARROW,
  PALETTE,
  RADII,
  renderTokensCss,
  ringWidths,
  SHEET_VARS,
  SIZES,
  SMALL_DESKTOP,
  SMALL_PHONE,
  ZOOM,
  type Accent,
} from './index.ts';

/** What the sources of the hub's web app and of `@roedy/ui` match `pattern` with (its first group), by file. */
function inSources(pattern: RegExp): [file: string, found: string][] {
  const found: [string, string][] = [];
  for (const dir of ['../../../apps/web/src', '../../ui/src']) {
    const root = fileURLToPath(new URL(dir, import.meta.url));
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(svelte|ts|css)$/.test(file)) continue;
      for (const [, name] of readFileSync(join(root, file), 'utf8').matchAll(pattern)) found.push([file, name!]);
    }
  }
  return found;
}

/** The custom properties that the hub's web app and `@roedy/ui` read with `var(…)`, by the pattern of their names. */
const usedVars = (names: string) =>
  new Set(inSources(new RegExp(`var\\((--(?:${names}))\\s*[,)]`, 'g')).map(([, name]) => name));

/** A light colour of an app, with shares of its own in two of the tones derived from it. */
const LIGHT: Accent = {
  base: '#f2c46b',
  ink: '#3d2a00',
  shares: { light: { '--deep': 48 }, dark: { '--toastacc': 43 } },
};

describe('the palette', () => {
  it('names the colours a person picks from, and no app’s', () => {
    expect(Object.keys(PALETTE)).toEqual(['apricot', 'sage', 'lavender', 'sky', 'rose', 'honey']);
    expect(PALETTE.honey).toEqual(['#f2c46b', '#3d2a00']);
  });

  it('writes every colour into tokens.css, with the ink on it', () => {
    const css = renderTokensCss();
    for (const [name, [fill, ink]] of Object.entries(PALETTE)) {
      expect(css).toContain(`  --${name}: ${fill};\n  --${name}-ink: ${ink};`);
    }
  });
});

describe('tokens.css', () => {
  it('matches the TypeScript constants (otherwise: pnpm --filter @roedy/tokens build)', () => {
    const onDisk = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');
    expect(onDisk).toBe(renderTokensCss());
  });

  it('contains every mode token with its value', () => {
    const css = renderTokensCss();
    for (const mode of Object.values(MODES)) {
      for (const [name, value] of Object.entries(mode)) {
        expect(css).toContain(`${name}: ${value};`);
      }
    }
  });

  it('defines the font tokens once, independent of the theme', () => {
    const css = renderTokensCss();
    expect(css).toContain(`:root {\n  --font-sans:`);
    expect(css.split(`--font-mono: ${FONT_MONO};`)).toHaveLength(2);
  });

  it('applies the defaults without an attribute on <html>', () => {
    const css = renderTokensCss();
    expect(css).toContain(`:root,\n:root[data-mode='${DEFAULT_MODE}'] {\n  --cnv: ${MODES[DEFAULT_MODE]['--cnv']};`);
  });

  it('zooms the whole page by the font size, `<body>` alone, and gives the window’s size in its pixels', () => {
    expect(ZOOM).toEqual({ small: 0.92, medium: 1, large: 1.1 });
    const css = renderTokensCss();
    expect(css.match(/--zoom: .*;/g)).toEqual(['--zoom: 1;', '--zoom: 0.92;', '--zoom: 1.1;']);
    for (const [size, zoom] of [['small', 0.92] as const, ['large', 1.1] as const])
      expect(css).toContain(`:root[data-font-size='${size}'] {\n  --zoom: ${zoom};\n`);
    expect(css).toContain('\nbody {\n  zoom: var(--zoom);\n}\n');
    expect(css).toContain('--window-w: calc(100vw / var(--zoom));\n  --window-h: calc(100dvh / var(--zoom));');
    // The text keeps the sizes it is drawn in: nothing else grows with the choice.
    expect(css).not.toContain('font-size: 1');
  });

  it('sets apricot as the accent once, in a rule without weight: every `:root` of an app wins', () => {
    const [fill, ink] = PALETTE[DEFAULT_ACCENT];
    expect([DEFAULT_ACCENT, fill, ink]).toEqual(['apricot', '#f5a06e', '#3a1b06']);
    const css = renderTokensCss();
    expect(css).toContain(`\n:where(:root) {\n  --acc: ${fill};\n  --accink: ${ink};\n}\n`);
    for (const name of ['--acc', '--accink']) expect(css.split(`${name}: `), name).toHaveLength(2);
  });

  it('switches via prefers-color-scheme in system mode', () => {
    expect(renderTokensCss()).toMatch(
      /@media \(prefers-color-scheme: light\) \{\n {2}:root\[data-mode='system'\] \{\n {4}--cnv: #f3eee7;/,
    );
  });
});

describe('derived accent colours', () => {
  it('mixes 52 % accent into the light --deep and keeps the dark one', () => {
    expect(derivedAccentVars('light')['--deep']).toBe('color-mix(in oklab, var(--acc) 52%, #2b1405)');
    expect(derivedAccentVars('dark')['--deep']).toBe('color-mix(in oklab, var(--acc) 80%, #ffffff)');
  });

  it('takes the shares an app has of its own, the others stay', () => {
    const deep = 'color-mix(in oklab, var(--acc) 48%, #2b1405)';
    const toastacc = 'color-mix(in oklab, var(--acc) 43%, #2b1405)';
    expect(derivedAccentVars('light', LIGHT.shares)).toEqual({ ...derivedAccentVars('light'), '--deep': deep });
    expect(derivedAccentVars('dark', LIGHT.shares)).toEqual({ ...derivedAccentVars('dark'), '--toastacc': toastacc });
    expect(accentText('light', LIGHT.shares)['--deep']).toEqual({ share: 48, toward: '#2b1405' });
    expect(derivedAccentVars('light', { light: { '--accsoft': 24 } })['--accsoft']).toBe(
      'color-mix(in oklab, var(--acc) 24%, var(--surface))',
    );
  });

  it('keeps the light --toastacc the accent itself, whatever its share', () => {
    const shares = { light: { '--toastacc': 43 } };
    expect(accentText('light', shares)['--toastacc']).toBeNull();
    expect(derivedAccentVars('light', shares)).toEqual(derivedAccentVars('light'));
    expect(accentVars({ ...LIGHT, shares })).toEqual(accentVars({ base: LIGHT.base, ink: LIGHT.ink }));
  });

  it('mixes the paler text on --accsoft from --fg and that surface, whatever shares an app has', () => {
    for (const mode of ['light', 'dark'] as const)
      for (const shares of [undefined, LIGHT.shares])
        expect(derivedAccentVars(mode, shares)['--softmfg']).toBe('color-mix(in oklab, var(--fg) 76%, var(--accsoft))');
  });

  it('tints --accsoft with 26 % accent in light and 22 % in dark', () => {
    expect(derivedAccentVars('light')['--accsoft']).toBe('color-mix(in oklab, var(--acc) 26%, var(--surface))');
    expect(derivedAccentVars('dark')['--accsoft']).toBe('color-mix(in oklab, var(--acc) 22%, var(--surface))');
  });
});

describe('an app’s colour on <html>', () => {
  it('is --acc and --accink, and a variable for every share of its own', () => {
    expect(accentVars(LIGHT)).toEqual({
      '--acc': '#f2c46b',
      '--accink': '#3d2a00',
      '--accsoft-light': null,
      '--accsoft-dark': null,
      '--deep-light': '48%',
      '--deep-dark': null,
      '--toastacc-dark': '43%',
    });
  });

  it('takes all of them away without a colour, and names the same ones for every colour: none is left behind', () => {
    const none = accentVars(null);
    expect(new Set(Object.values(none))).toEqual(new Set([null]));
    expect(Object.keys(none)).toEqual(Object.keys(accentVars(LIGHT)));
    expect(Object.keys(none)).toEqual(Object.keys(accentVars({ base: '#64c9c6', ink: '#032e2e' })));
  });

  it('gives the tones of tokens.css the shares that `derivedAccentVars()` has as numbers', () => {
    const css = renderTokensCss();
    const [light, dark] = [/\n:root\[data-mode='light'\] \{([^}]*)\}/, /\n:root\[data-mode='dark'\] \{([^}]*)\}/].map(
      (rule) => rule.exec(css)![1]!,
    );
    const read = new Set<string>();
    for (const [mode, body] of [
      ['light', light!],
      ['dark', dark!],
    ] as const) {
      for (const accent of [null, LIGHT]) {
        const vars = accentVars(accent);
        for (const [tone, value] of Object.entries(derivedAccentVars(mode, accent?.shares))) {
          const written = new RegExp(`\\n {2}${tone}: ([^;]*);`).exec(body)![1]!;
          const computed = written.replace(
            /var\((--\w+-(?:light|dark)), (\d+%)\)/,
            (_, name: string, usual: string) => {
              read.add(name);
              return vars[name] ?? usual;
            },
          );
          expect(computed, `${mode} ${tone}`).toBe(value);
        }
      }
    }
    // Each variable that a colour sets is one the style sheet reads, and the other way round.
    expect([...read].sort()).toEqual(Object.keys(accentVars(null)).slice(2).sort());
    expect(new Set(css.match(/var\(--\w+-(?:light|dark),/g))).toHaveLength(read.size);
  });
});

describe('animations off', () => {
  it('turns off all animations and transitions', () => {
    expect(renderTokensCss()).toContain(
      ":root[data-animations='off'] *::after {\n  animation: none !important;\n  transition: none !important;\n}",
    );
  });

  it('also applies with the system setting "reduce motion"', () => {
    const css = renderTokensCss();
    expect(css).toContain('@media (prefers-reduced-motion: reduce) {\n  :root {\n    --dur: 0ms;');
    expect(css).toContain(
      '  :root *::after {\n    animation: none !important;\n    transition: none !important;\n  }\n}',
    );
  });
});

describe('shadow tokens', () => {
  it('defines the --sh-edge inset edge in both modes and in the generated CSS', () => {
    const edge = 'inset 0 -3px 0 rgba(0,0,0,0.08)';
    expect(MODES.light['--sh-edge']).toBe(edge);
    expect(MODES.dark['--sh-edge']).toBe(edge);
    // default mode, explicit other mode and the system-mode media query
    expect(renderTokensCss().split(`--sh-edge: ${edge};`)).toHaveLength(4);
  });

  it('defines every --sh* token that the hub and @roedy/ui use (an undefined one invalidates the whole box-shadow)', () => {
    const used = usedVars('sh(?:\\d|-[\\w-]+)');
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) {
      expect(MODES.light, name).toHaveProperty([name]);
      expect(MODES.dark, name).toHaveProperty([name]);
    }
  });

  it("defines the phone sheet's shadow and grab handle the same in both modes, from the mode's --fg and --pop", () => {
    const css = renderTokensCss();
    for (const [name, value] of Object.entries(SHEET_VARS)) {
      expect(MODES.light, name).toHaveProperty([name], value);
      expect(MODES.dark, name).toHaveProperty([name], value);
      // default mode, explicit other mode and the system-mode media query
      expect(css.split(`${name}: ${value};`), name).toHaveLength(4);
    }
    // The sheet's colour carried on below it, and nowhere else: spread, it would fill the corners.
    expect(SHEET_VARS['--sheet-sh']).toMatch(/, 0 60px 0 0 var\(--pop\)$/);
  });

  it('defines the shadows under what sits on --ink the same in both modes', () => {
    const css = renderTokensCss();
    for (const [name, value] of Object.entries(INK_SHADOWS)) {
      expect(MODES.light, name).toHaveProperty([name], value);
      expect(MODES.dark, name).toHaveProperty([name], value);
      // default mode, explicit other mode and the system-mode media query
      expect(css.split(`${name}: ${value};`), name).toHaveLength(4);
    }
  });
});

const px = (value: string) => Number(value.replace(/px$/, ''));

describe('layout tokens', () => {
  const LAYOUT = { ...SIZES, ...RADII, ...EASINGS, ...LAYERS };

  it('defines sizes, radii, easings and layers once, whatever the mode, the density and the animations', () => {
    const css = renderTokensCss();
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    for (const [name, value] of Object.entries(LAYOUT)) {
      expect(root, name).toContain(`  ${name}: ${value};`);
      expect(css.split(`${name}:`), name).toHaveLength(2);
    }
  });

  it('stacks the layers as the frame needs them: the toast above every dialog, sheets over sheets below', () => {
    const order = ['header', 'pop', 'sync', 'scrim', 'sheet', 'dialog', 'toast', 'splash', 'tip'];
    expect(Object.keys(LAYERS)).toEqual(order.map((name) => `--z-${name}`));
    const z = Object.values(LAYERS).map(Number);
    expect(z).toEqual([...z].sort((a, b) => a - b));
    expect(new Set(z).size).toBe(z.length);
    // Each sheet over a sheet takes the two layers above (its scrim and itself); there are up to three.
    expect(Number(LAYERS['--z-dialog'])).toBeGreaterThan(Number(LAYERS['--z-sheet']) + 4);
  });

  it('orders the radii from the main card down to the checkbox', () => {
    const { '--radius-pill': pill, '--radius-plate': plate, ...sized } = RADII;
    const radii = Object.values(sized).map(px);
    expect(radii).toEqual([...radii].sort((a, b) => b - a));
    // A pill stays round at every height of a control.
    expect(px(pill)).toBeGreaterThan(px(SIZES['--control-h-l']));
    // A third of the plate's edge: 48 px gives 16, 96 px gives 32.
    expect(plate).toBe('33.333%');
  });

  it('gives a page two columns up to --panel-max and one up to --panel-col, which fits beside the sidebar', () => {
    expect(SIZES['--panel-max']).toBe('1520px');
    expect(SIZES['--panel-col']).toBe('780px');
    // Two columns are never narrower than one: half the widest page is about a column.
    expect(px(SIZES['--panel-col'])).toBeGreaterThanOrEqual(px(SIZES['--panel-max']) / 2);
    // Where the two columns start, the one column still fits beside the full sidebar.
    expect(px(SIZES['--panel-col'])).toBeLessThan(COLS2 - px(SIZES['--sidebar-w']) - px(SIZES['--shell-gap']));
  });

  it('keeps the phone’s bars lower than the desktop header and the rail narrower than the sidebar', () => {
    expect(px(SIZES['--header-h-mobile'])).toBeLessThan(px(SIZES['--header-h']));
    expect(px(SIZES['--rail-w'])).toBeLessThan(px(SIZES['--sidebar-w']));
    expect(px(SIZES['--control-h'])).toBeLessThan(px(SIZES['--control-h-l']));
    // Touch targets: at least 44 px (WCAG 2.5.5).
    expect(px(SIZES['--control-h'])).toBeGreaterThanOrEqual(44);
  });

  it('defines every layout token that the hub and @roedy/ui use (an undefined one invalidates its declaration)', () => {
    const sizes = Object.keys(SIZES).map((name) => name.slice(2));
    for (const name of usedVars(['radius-[\\w-]+', 'ease-[\\w-]+', 'z-[\\w-]+', ...sizes].join('|'))) {
      expect(LAYOUT, name).toHaveProperty([name]);
    }
  });
});

describe('focus ring', () => {
  it('has the tone of the accent that stands out: --deep in light, the accent itself in dark', () => {
    expect(derivedAccentVars('light')['--ring']).toBe('var(--deep)');
    expect(derivedAccentVars('dark')['--ring']).toBe('var(--acc)');
    const css = renderTokensCss();
    // default mode (dark), explicit light mode and the system-mode media query
    expect(css.split('--ring: var(--acc);')).toHaveLength(2);
    expect(css.split('--ring: var(--deep);')).toHaveLength(3);
  });

  it('takes 2 px of the screen at every font size, 3 px around a tile or a row', () => {
    const css = renderTokensCss();
    for (const [size, zoom] of Object.entries(ZOOM)) {
      const widths = ringWidths(zoom);
      for (const [name, least] of [['--ring-w', 2] as const, ['--ring-w-l', 3] as const]) {
        const width = px(widths[name]);
        // What is left of it once the browser has dropped the fractions, before it zooms and after.
        expect(Math.floor(Math.floor(width) * zoom), `${name} at ${size}`).toBeGreaterThanOrEqual(least);
        // No thicker than it has to be.
        expect((width - 1) * zoom, `${name} at ${size}`).toBeLessThan(least);
      }
      expect(css).toContain(
        `--zoom: ${zoom};\n  --ring-w: ${widths['--ring-w']};\n  --ring-w-l: ${widths['--ring-w-l']};\n`,
      );
    }
    expect(ringWidths(1)).toEqual({ '--ring-w': '2px', '--ring-w-l': '3px' });
  });

  it('is drawn in one place: no component has a ring of its own, only its width, its offset and none', () => {
    const outlines = inSources(/\boutline:\s*([^;}`]+)/g).filter(([file]) => !/\.test\.ts$/.test(file));
    expect(outlines.length).toBeGreaterThan(0);
    // The dashed one is a border: of a row that adds something, and of an app that waits.
    const other = outlines.filter(
      ([, value]) => !/^(none|1\.5px dashed .*|var\(--_?ring-w(-l)?\) solid .*)$/.test(value),
    );
    expect(other).toEqual([]);
    for (const name of usedVars('ring(?:-[\\w-]+)?')) expect(['--ring', '--ring-w', '--ring-w-l']).toContain(name);
  });

  it('changes its colour only on --ink: a variable of that name for anything else would take it from all inside', () => {
    const set = inSources(/(?<![\w-])--ring:\s*([^;}]+)/g);
    expect(set.map(([file]) => file.split('/').at(-1)).sort()).toEqual([
      'DirtyBar.svelte',
      'SettingsSelectionBar.svelte',
      'Toast.svelte',
    ]);
    expect(new Set(set.map(([, value]) => value))).toEqual(new Set(['var(--toastacc)']));
  });

  it('is in the text’s colour on what is off or busy, which fades: `base.css` says so, and the bar on --ink', () => {
    const set = inSources(/:focus-visible[^{}]*\{\s*outline-color:\s*([^;}]+)/g);
    expect(set.map(([file, value]) => [file.split('/').at(-1), value])).toEqual([['DirtyBar.svelte', 'var(--inkfg)']]);
  });
});

describe('flag star', () => {
  it('defines --star per mode: a darker amber in light, the amber itself in dark', () => {
    expect(MODES.light['--star']).toBe('#a77000');
    expect(MODES.dark['--star']).toBe('#e3a93a');
    const css = renderTokensCss();
    // default mode (dark), explicit light mode and the system-mode media query
    expect(css.split('--star: #e3a93a;')).toHaveLength(2);
    expect(css.split('--star: #a77000;')).toHaveLength(3);
  });
});

describe('success text', () => {
  it('defines the online dot the same in both modes', () => {
    expect(MODES.light['--online']).toBe('#5fbf73');
    expect(MODES.dark['--online']).toBe('#5fbf73');
  });

  it('defines what darkens a colour the same in both modes', () => {
    expect(MODES.light['--shade']).toBe('#000000');
    expect(MODES.dark['--shade']).toBe('#000000');
  });

  it('defines the error text per mode, as the guest pages have it', () => {
    expect(MODES.light['--errfg']).toBe('#a3344a');
    expect(MODES.dark['--errfg']).toBe('#f5abb9');
  });

  it('defines the border of a field in error per mode', () => {
    expect(MODES.light['--err']).toBe('#d9677e');
    expect(MODES.dark['--err']).toBe('#e08a9c');
  });

  it('defines --okfg per mode: a dark green in light, sage in dark (4.5:1 on the surfaces, under the pointer, too)', () => {
    expect(MODES.light['--okfg']).toBe('#36733d');
    expect(MODES.dark['--okfg']).toBe(PALETTE.sage[0]);
  });
});

describe('constants', () => {
  it('have the same token names in both modes', () => {
    expect(Object.keys(MODES.dark)).toEqual(Object.keys(MODES.light));
  });

  it('order the window’s widths: a small phone is a phone, the two columns start above the narrow desktop', () => {
    expect(MIN_PHONE).toBeLessThan(SMALL_PHONE);
    expect(SMALL_PHONE).toBeLessThan(MOBILE_BP);
    expect(MOBILE_BP).toBeLessThan(SMALL_DESKTOP);
    // A tablet in portrait is no smallest desktop: its lists keep their columns.
    expect(SMALL_DESKTOP).toBeLessThan(768);
    expect(SMALL_DESKTOP).toBeLessThan(NARROW);
    expect(NARROW).toBeLessThan(COLS2);
  });

  it('draw the previews of the colour schemes on each mode’s own canvas and card, System half light, half dark', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(MODE_PREV[mode].bg).toBe(MODES[mode]['--cnv']);
      expect(MODE_PREV[mode].card).toBe(MODES[mode]['--surface']);
    }
    for (const part of ['bg', 'card', 'line', 'line2'] as const) {
      const [light, dark] = [MODE_PREV.light[part], MODE_PREV.dark[part]];
      expect(MODE_PREV.system[part]).toBe(`linear-gradient(90deg,${light} 50%,${dark} 50%)`);
    }
  });
});
