import { ACCSOFT_SHARE, DEFAULT_ACCENT, MODES, PALETTE } from '@roedy/tokens';
import { accentProblems, contrast, hex, mixOklab, NOTICE_SHARES, NOTICE_SOFT_SHARES } from '@roedy/ui/testing';
import { describe, expect, it } from 'vitest';
import { COLORS, LOGOS, type LogoKey } from '#lib/brand.ts';
import { TONES } from '../frame/notice-styles.ts';

const KEYS = Object.keys(LOGOS) as LogoKey[];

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

describe('the hub\u2019s colours', () => {
  it('are those of Roedy Hub, Start, Account and Admin, none twice', () => {
    expect(Object.keys(COLORS)).toEqual(['hub', 'start', 'account', 'admin']);
    expect(new Set(Object.values(COLORS).map(({ base }) => base)).size).toBe(4);
  });

  it.each(KEYS)('carry their texts in light and dark: %s', (key) => {
    expect(accentProblems(COLORS[key])).toEqual([]);
  });

  it.each([
    ['accent', NOTICE_SHARES, '--_acc', '--_accink'],
    ['soft', NOTICE_SOFT_SHARES, '--_accsoft', '--_fg'],
  ] as const)('are checked as the notice bar draws with them in its tone "%s"', (tone, shares, ground, ink) => {
    expect(TONES[tone]).toEqual([
      `var(${ground})`,
      `var(${ink})`,
      `color-mix(in oklab, var(${ink}) ${shares.text}%, var(${ground}))`,
      `${shares.link}%`,
      `${shares.over}%`,
    ]);
  });

  it('are in no other tone of the notice bar: the check would have to look at it too', () => {
    const drawn = Object.entries(TONES).filter(([, values]) => values.some((value) => value.includes('--_acc')));
    expect(drawn.map(([tone]) => tone)).toEqual(['accent', 'soft']);
  });

  it('leave --mfg readable on --accsoft, but for Start\u2019s in the dark: there stands --deep or --fg', () => {
    for (const key of KEYS)
      for (const mode of ['light', 'dark'] as const) {
        const soft = mixOklab(hex(COLORS[key].base), hex(MODES[mode]['--surface']), ACCSOFT_SHARE[mode] / 100);
        const ratio = contrast(hex(MODES[mode]['--mfg']), soft);
        if (key === 'start' && mode === 'dark') expect(ratio).toBeLessThan(4.5);
        else expect(ratio, `${key} ${mode}`).toBeGreaterThanOrEqual(4.5);
      }
  });

  it('are for Roedy Hub the colour of a page that sets none: the frame looks the same in both', () => {
    expect([COLORS.hub.base, COLORS.hub.ink]).toEqual(PALETTE[DEFAULT_ACCENT]);
  });
});

describe('the hub\u2019s own logos', () => {
  it('are Roedy Hub, Start, Account and Admin, each on its colour and named by its key', () => {
    expect(KEYS).toEqual(['hub', 'start', 'account', 'admin']);
    for (const key of KEYS) {
      expect(LOGOS[key].key).toBe(key);
      expect(LOGOS[key].plate, key).toBe(COLORS[key]);
    }
  });

  it('draws each mark from its layers, as paths of the 48 × 48 grid', () => {
    for (const { mark } of Object.values(LOGOS)) {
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

  it('has a mark in two layers for every logo, readable on its plate', () => {
    for (const { key, plate, mark } of Object.values(LOGOS)) {
      const layers = new Set<string>(mark.map((shape) => shape.layer));
      expect(layers.has('back'), key).toBe(true);
      expect(layers.has('fill') || layers.has('front'), key).toBe(true);
      // The ink on the plate: far above what a graphic needs (WCAG 1.4.11, 3:1).
      expect(contrast(hex(plate.ink), hex(plate.base)), key).toBeGreaterThan(7);
    }
  });

  it('draws nothing of the hub\u2019s mark in the plate\u2019s colour: it stands without its plate too', () => {
    // Before the eyebrow of a settings page (`SettingsHero`, `eyebrowLogo`).
    for (const { layer } of LOGOS.hub.mark) expect(['back', 'fill', 'front']).toContain(layer);
  });

  it('draws the hub as four tiles of 9.8 with corners of 3.5, 3 apart, in front of three connections', () => {
    const tile = (x: number, y: number) =>
      `M${x + 3.5} ${y}h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5z`;
    const [behind, tiles, ...rest] = LOGOS.hub.mark;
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
    const [card, ...panels] = contours(LOGOS.start.mark.at(-1)!.d);
    expect(LOGOS.start.mark.at(-1)!.layer).toBe('front');
    expect(card).toEqual({ clockwise: true, box: [6, 17, 32, 42] });
    // The other way round, a contour inside another is a hole without a `fill-rule`: the plate shows through.
    expect(panels).toEqual([
      { clockwise: false, box: [10.2, 21.2, 17.65, 37.8] },
      { clockwise: false, box: [20.35, 21.2, 27.8, 28.15] },
      { clockwise: false, box: [20.35, 30.85, 27.8, 37.8] },
    ]);
    // Behind it the tiles that stand behind Admin's shield too.
    const tiles = LOGOS.start.mark.slice(0, -1);
    expect(tiles.map((shape) => shape.layer)).toEqual(['back', 'back', 'back']);
    expect(LOGOS.admin.mark.slice(0, 3)).toEqual(tiles);
  });
});
