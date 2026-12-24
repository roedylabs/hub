import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCENTS,
  APP_COLORS,
  APP_ICONS,
  COLS2,
  DEFAULT_ACCENT,
  DEFAULT_MODE,
  derivedAccentVars,
  EASINGS,
  FONT_MONO,
  INK_SHADOWS,
  LAYERS,
  MOBILE_BP,
  MODE_PREV,
  MODES,
  NARROW,
  PALETTE,
  RADII,
  renderTokensCss,
  SHEET_VARS,
  SIZES,
  SMALL_PHONE,
} from './index.ts';

/** The custom properties that the hub's web app and `@roedy/ui` read with `var(…)`, by the pattern of their names. */
function usedVars(names: string): Set<string> {
  const used = new Set<string>();
  for (const dir of ['../../../apps/web/src', '../../ui/src']) {
    const root = fileURLToPath(new URL(dir, import.meta.url));
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(svelte|ts|css)$/.test(file)) continue;
      for (const [, name] of readFileSync(join(root, file), 'utf8').matchAll(
        new RegExp(`var\\((--(?:${names}))\\s*[,)]`, 'g'),
      )) {
        used.add(name!);
      }
    }
  }
  return used;
}

/**
 * The contours of a logo's path (moves, lines along an axis, arcs) by the points they go through: their box, and
 * whether they run clockwise – the area by the shoelace formula, whose sign says it.
 */
function contours(d: string) {
  return d.split(/(?=M)/).map((contour) => {
    const points: { x: number; y: number }[] = [];
    let [x, y] = [0, 0];
    for (const [, command, rest] of contour.matchAll(/([Mhva])([^Mhvaz]*)/g)) {
      const n = rest!.match(/-?[\d.]+/g)!.map(Number);
      if (command === 'M') [x, y] = [n[0]!, n[1]!];
      else if (command === 'h') x += n[0]!;
      else if (command === 'v') y += n[0]!;
      else [x, y] = [x + n[5]!, y + n[6]!];
      points.push({ x, y });
    }
    const area = points.reduce((sum, a, i) => {
      const b = points[(i + 1) % points.length]!;
      return sum + a.x * b.y - b.x * a.y;
    }, 0);
    const [xs, ys] = [points.map((point) => point.x), points.map((point) => point.y)];
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return { clockwise: area > 0, box: box.map((value) => Math.round(value * 100) / 100) };
  });
}

describe('the hub\u2019s own logos', () => {
  it('are Roedy Hub, Start, Account and Admin, each on its colour', () => {
    expect(Object.fromEntries(Object.entries(APP_ICONS).map(([app, { plate }]) => [app, plate]))).toEqual({
      hub: 'apricot',
      start: 'honey',
      account: 'orchid',
      admin: 'lavender',
    });
    // One source: the plate is the colour of `APP_COLORS`.
    for (const [app, { plate }] of Object.entries(APP_ICONS)) {
      expect(plate, app).toBe(APP_COLORS[app as keyof typeof APP_ICONS]);
    }
    // No plate twice, and none of an app that has no logo here (Mail, Calendar, Contacts).
    const plates = Object.values(APP_ICONS).map(({ plate }) => plate);
    expect(new Set(plates).size).toBe(plates.length);
    for (const app of ['mail', 'calendar', 'contacts'] as const) expect(plates).not.toContain(APP_COLORS[app]);
  });

  it('draws each mark from its layers, as paths of the 48 × 48 grid', () => {
    for (const { plate, mark } of Object.values(APP_ICONS)) {
      // The plate is a colour of the palette, which tokens.css carries with its ink.
      const [fill, ink] = PALETTE[plate];
      expect(renderTokensCss()).toContain(`--${plate}: ${fill};`);
      expect(renderTokensCss()).toContain(`--${plate}-ink: ${ink};`);
      expect(mark.length).toBeGreaterThan(0);
      for (const shape of mark) {
        expect(['back', 'fill', 'front', 'outline', 'line']).toContain(shape.layer);
        // A path of the 48 × 48 view box: starts with a move, nothing but path data.
        expect(shape.d).toMatch(/^M[\dMmLlHhVvCcSsAaZz .-]+$/);
        // Only a line brings its own width.
        expect('width' in shape).toBe(shape.layer === 'line');
      }
    }
  });

  it('draws the hub as four tiles of 9.8 with corners of 3.5, 3 apart, in front of three connections', () => {
    const tile = (x: number, y: number) =>
      `M${x + 3.5} ${y}h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5z`;
    const [behind, tiles, ...rest] = APP_ICONS.hub.mark;
    expect(rest).toEqual([]);
    expect(tiles).toEqual({
      layer: 'front',
      d: tile(6, 19.4) + tile(18.8, 19.4) + tile(6, 32.2) + tile(18.8, 32.2),
    });
    // Three lines and the three points they end in, all of one path: no darker where a line meets its point.
    expect(behind.layer).toBe('back');
    expect(behind.d.match(/M/g)).toHaveLength(6);
    expect(behind.d.match(/a(?:4\.2 4\.2|5\.2 5\.2) 0 1 1/g)).toHaveLength(3);
  });

  it('draws Start as a dashboard in front of three tiles, its panels cut out of the card', () => {
    const [card, ...panels] = contours(APP_ICONS.start.mark.at(-1)!.d);
    expect(APP_ICONS.start.mark.at(-1)!.layer).toBe('front');
    expect(card).toEqual({ clockwise: true, box: [6, 17, 32, 42] });
    // The other way round, a contour inside another is a hole without a `fill-rule`: the plate shows through.
    expect(panels).toEqual([
      { clockwise: false, box: [10.2, 21.2, 17.65, 37.8] },
      { clockwise: false, box: [20.35, 21.2, 27.8, 28.15] },
      { clockwise: false, box: [20.35, 30.85, 27.8, 37.8] },
    ]);
    // Behind it the tiles that stand behind Admin's shield too.
    const tiles = APP_ICONS.start.mark.slice(0, -1);
    expect(tiles.map((shape) => shape.layer)).toEqual(['back', 'back', 'back']);
    expect(APP_ICONS.admin.mark.slice(0, 3)).toEqual(tiles);
  });
});

describe('the colours of the apps', () => {
  it('names the palette and the accents', () => {
    expect(Object.keys(PALETTE)).toEqual(['apricot', 'sage', 'lavender', 'sky', 'rose', 'honey', 'teal', 'orchid']);
    // Every colour of the palette is an accent, in its order.
    expect(Object.keys(ACCENTS)).toEqual(Object.keys(PALETTE));
    expect(PALETTE.honey).toEqual(['#f2c46b', '#3d2a00']);
    expect(PALETTE.teal).toEqual(['#64c9c6', '#032e2e']);
    expect(PALETTE.orchid).toEqual(['#da98d9', '#3d103e']);
  });

  it('takes every accent from the palette: its fill and the ink on it', () => {
    for (const [name, { base, ink }] of Object.entries(ACCENTS)) {
      expect([base, ink], name).toEqual(PALETTE[name as keyof typeof ACCENTS]);
    }
  });

  it('gives every app its own colour, an accent', () => {
    expect(APP_COLORS).toEqual({
      hub: 'apricot',
      start: 'honey',
      account: 'orchid',
      admin: 'lavender',
      mail: 'teal',
      calendar: 'sage',
      contacts: 'sky',
    });
    expect(new Set(Object.values(APP_COLORS)).size).toBe(Object.keys(APP_COLORS).length);
    for (const [app, colour] of Object.entries(APP_COLORS)) expect(ACCENTS, app).toHaveProperty([colour]);
    // The hub's colour is the one without an attribute on <html>.
    expect(APP_COLORS.hub).toBe(DEFAULT_ACCENT);
  });

  it('writes every colour of the palette and a selector per accent into tokens.css', () => {
    const css = renderTokensCss();
    for (const [name, [fill, ink]] of Object.entries(PALETTE)) {
      expect(css).toContain(`  --${name}: ${fill};\n  --${name}-ink: ${ink};`);
    }
    for (const [name, { base, ink }] of Object.entries(ACCENTS)) {
      expect(css).toContain(`:root[data-accent='${name}'] {\n  --acc: ${base};\n  --accink: ${ink};\n}`);
    }
    expect(css).toContain(
      ' *   data-accent     apricot | sage | lavender | sky | rose | honey | teal | orchid   (none: apricot)',
    );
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
    expect(css).toContain(
      `:root,\n:root[data-accent='${DEFAULT_ACCENT}'] {\n  --acc: ${ACCENTS[DEFAULT_ACCENT].base};`,
    );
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

  it('mixes less of Honey, the lightest accent: 48 % into its light --deep, 43 % into its dark --toastacc', () => {
    const deep = 'color-mix(in oklab, var(--acc) 48%, #2b1405)';
    const toastacc = 'color-mix(in oklab, var(--acc) 43%, #2b1405)';
    expect(derivedAccentVars('light', 'honey')).toEqual({ ...derivedAccentVars('light'), '--deep': deep });
    expect(derivedAccentVars('dark', 'honey')).toEqual({ ...derivedAccentVars('dark'), '--toastacc': toastacc });
    // No other accent has shares of its own.
    for (const mode of ['light', 'dark'] as const) {
      for (const accent of Object.keys(ACCENTS) as (keyof typeof ACCENTS)[]) {
        if (accent !== 'honey') expect(derivedAccentVars(mode, accent), accent).toEqual(derivedAccentVars(mode));
      }
    }
  });

  it('sets Honey’s own tones over the modes’: dark without an attribute, light chosen and by the system', () => {
    const text = (mode: 'light' | 'dark', indent: string) =>
      (['--deep', '--toastacc'] as const)
        .map((name) => `\n${indent}${name}: ${derivedAccentVars(mode, 'honey')[name]};`)
        .join('');
    const css = renderTokensCss();
    const at = [
      `\n:root[data-mode='light'] {\n`,
      `\n:root[data-accent='honey'] {${text('dark', '  ')}\n}`,
      `\n:root[data-mode='light'][data-accent='honey'] {${text('light', '  ')}\n}`,
      `\n@media (prefers-color-scheme: light) {\n  :root[data-mode='system'][data-accent='honey'] {${text('light', '    ')}\n  }\n}`,
    ].map((rule) => css.indexOf(rule));
    expect(at).not.toContain(-1);
    // After the modes' rules, which weigh as much as the first of them, and the light ones after that one.
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('tints --accsoft with 26 % accent in light and 22 % in dark', () => {
    expect(derivedAccentVars('light')['--accsoft']).toBe('color-mix(in oklab, var(--acc) 26%, var(--surface))');
    expect(derivedAccentVars('dark')['--accsoft']).toBe('color-mix(in oklab, var(--acc) 22%, var(--surface))');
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
    // The sheet's colour carried on below it.
    expect(SHEET_VARS['--sheet-sh']).toMatch(/, 0 60px 0 60px var\(--pop\)$/);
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

describe('layout tokens', () => {
  const LAYOUT = { ...SIZES, ...RADII, ...EASINGS, ...LAYERS };
  const px = (value: string) => Number(value.replace(/px$/, ''));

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

  it('defines the error text per mode, as the guest pages have it', () => {
    expect(MODES.light['--errfg']).toBe('#a3344a');
    expect(MODES.dark['--errfg']).toBe('#f5abb9');
  });

  it('defines the border of a field in error per mode', () => {
    expect(MODES.light['--err']).toBe('#d9677e');
    expect(MODES.dark['--err']).toBe('#e08a9c');
  });

  it('defines --okfg per mode: a dark green in light, sage in dark (4.5:1 on the surfaces)', () => {
    expect(MODES.light['--okfg']).toBe('#3a7a41');
    expect(MODES.dark['--okfg']).toBe(ACCENTS.sage.base);
  });
});

describe('constants', () => {
  it('have the same token names in both modes', () => {
    expect(Object.keys(MODES.dark)).toEqual(Object.keys(MODES.light));
  });

  it('order the window’s widths: a small phone is a phone, the two columns start above the narrow desktop', () => {
    expect(SMALL_PHONE).toBeLessThan(MOBILE_BP);
    expect(MOBILE_BP).toBeLessThan(NARROW);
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
