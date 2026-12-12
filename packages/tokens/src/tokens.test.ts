import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCENTS,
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
  MODES,
  NARROW,
  PALETTE,
  RADII,
  renderTokensCss,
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

describe("the logos of the hub's entries", () => {
  it('draws Account on orchid and Admin on lavender, each mark from its layers', () => {
    expect(Object.keys(APP_ICONS)).toEqual(['account', 'admin']);
    expect(APP_ICONS.account.plate).toBe('orchid');
    expect(APP_ICONS.admin.plate).toBe('lavender');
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

  it('stacks the layers as the frame needs them, with room for a second sheet under the toast', () => {
    const order = ['header', 'pop', 'sync', 'scrim', 'sheet', 'toast', 'dialog', 'splash', 'tip'];
    expect(Object.keys(LAYERS)).toEqual(order.map((name) => `--z-${name}`));
    const z = Object.values(LAYERS).map(Number);
    expect(z).toEqual([...z].sort((a, b) => a - b));
    expect(new Set(z).size).toBe(z.length);
    // A sheet over a sheet takes the two layers above (its scrim and itself).
    expect(Number(LAYERS['--z-toast'])).toBeGreaterThan(Number(LAYERS['--z-sheet']) + 2);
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
});
