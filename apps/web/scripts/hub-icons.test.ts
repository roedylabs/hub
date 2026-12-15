// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_ICONS, PALETTE } from '@roedy/tokens';
import {
  HUB_DIR,
  ICONS,
  MARK,
  SAFE_ZONE,
  decodePng,
  draw,
  encodePng,
  faviconSvg,
  filterRows,
  hubFiles,
  manifest,
  outlines,
} from './hub-icons.ts';

const DIR = new URL('../static/_hub/', import.meta.url);
const onDisk = (name: string) => new Uint8Array(readFileSync(new URL(name, DIR)));
const AGAIN = 'otherwise: pnpm --filter @roedy/hub-web icons';

const [PLATE, INK] = PALETTE[APP_ICONS.hub.plate].map((hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]) as [number[], number[]];
/** The back layer: the ink at 55 % over the plate. */
const BACK = PLATE.map((plate, channel) => Math.round(0.55 * INK[channel]! + 0.45 * plate));

/** The pixel at `x`, `y` as RGBA. */
const pixel = (rgba: Uint8Array, size: number, x: number, y: number) => [
  ...rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4),
];

describe('static/_hub', () => {
  it(`holds the hub's icons and manifest, nothing else (${AGAIN})`, () => {
    expect(readdirSync(DIR).sort()).toEqual([...hubFiles().keys()].sort());
  });

  it.each(ICONS)(`$file is the logo drawn from APP_ICONS.hub (${AGAIN})`, (icon) => {
    const png = decodePng(onDisk(icon.file));
    expect([png.width, png.height]).toEqual([icon.size, icon.size]);
    // The pixels, not the bytes: zlib may pack them differently from one Node version to the next.
    const drawn = draw(icon);
    const off = png.rgba.reduce((most, value, index) => Math.max(most, Math.abs(value - drawn[index]!)), 0);
    expect(off).toBeLessThanOrEqual(1);
  });

  it(`has the favicon and the manifest as written (${AGAIN})`, () => {
    expect(new TextDecoder().decode(onDisk('favicon.svg'))).toBe(faviconSvg());
    expect(new TextDecoder().decode(onDisk('manifest.webmanifest'))).toBe(manifest());
  });
});

describe('the icons', () => {
  /** A point of the mark's 48 × 48 grid as the pixel it falls on. */
  const grid = (size: number, mark: number) => (unit: number) =>
    Math.floor((size * (1 - mark)) / 2 + (unit * size * mark) / 48);

  it('draw the four tiles on 64 % of the plate: 16 wide at 6 and 26, corners 4.5, the first in full ink', () => {
    const { size, mark } = ICONS[1];
    expect(size).toBe(512);
    const rgba = draw(ICONS[1]);
    const at = grid(size, mark);
    expect(pixel(rgba, size, at(14), at(14))).toEqual([...INK, 255]);
    for (const [x, y] of [
      [34, 14],
      [14, 34],
      [34, 34],
    ] as const) {
      expect(pixel(rgba, size, at(x), at(y))).toEqual([...BACK, 255]);
    }
    // The plate between the tiles and around them.
    for (const [x, y] of [
      [24, 14],
      [14, 24],
      [24, 24],
      [3, 3],
      [45, 45],
    ] as const) {
      expect(pixel(rgba, size, at(x), at(y))).toEqual([...PLATE, 255]);
    }
    // The tile's edges, a pixel inside and outside; its round corner leaves the plate.
    expect(pixel(rgba, size, at(6) + 1, at(14))).toEqual([...INK, 255]);
    expect(pixel(rgba, size, at(6) - 2, at(14))).toEqual([...PLATE, 255]);
    expect(pixel(rgba, size, at(22) - 2, at(14))).toEqual([...INK, 255]);
    expect(pixel(rgba, size, at(22) + 1, at(14))).toEqual([...PLATE, 255]);
    expect(pixel(rgba, size, at(6) + 1, at(6) + 1)).toEqual([...PLATE, 255]);
  });

  it('round the plate by a third of its edge, transparent outside', () => {
    for (const icon of ICONS.filter((icon) => icon.corners)) {
      const { size } = icon;
      const rgba = draw(icon);
      // On the diagonal the corner's arc lies at 29.3 % of the radius.
      const arc = Math.round((size / 3) * (1 - Math.SQRT1_2));
      expect(pixel(rgba, size, 0, 0)).toEqual([0, 0, 0, 0]);
      expect(pixel(rgba, size, arc - 4, arc - 4)).toEqual([0, 0, 0, 0]);
      expect(pixel(rgba, size, arc + 4, arc + 4)).toEqual([...PLATE, 255]);
      expect(pixel(rgba, size, size - 1, size - 1)).toEqual([0, 0, 0, 0]);
      // The edges' middle: the plate up to the border.
      expect(pixel(rgba, size, size / 2, 0)).toEqual([...PLATE, 255]);
      expect(pixel(rgba, size, 0, size / 2)).toEqual([...PLATE, 255]);
    }
  });

  it('fill the square for the maskable icon and iOS, which crop it themselves', () => {
    for (const icon of ICONS.filter((icon) => !icon.corners)) {
      const rgba = draw(icon);
      for (const [x, y] of [
        [0, 0],
        [icon.size - 1, 0],
        [0, icon.size - 1],
        [icon.size - 1, icon.size - 1],
      ] as const) {
        expect(pixel(rgba, icon.size, x, y)).toEqual([...PLATE, 255]);
      }
    }
  });

  it('keep the maskable mark inside the safe zone, shrunk so that it sits there as on the plate', () => {
    const maskable = ICONS[2];
    expect(maskable.purpose).toBe('maskable');
    expect(maskable.mark).toBeCloseTo(MARK * SAFE_ZONE);
    const { size } = maskable;
    const rgba = draw(maskable);
    const plate = [...PLATE, 255].join();
    let farthest = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (pixel(rgba, size, x, y).join() !== plate) {
          farthest = Math.max(farthest, Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2));
        }
      }
    }
    expect(farthest).toBeLessThan(size * 0.4);
    const at = grid(size, maskable.mark);
    expect(pixel(rgba, size, at(14), at(14))).toEqual([...INK, 255]);
    expect(pixel(rgba, size, at(34), at(34))).toEqual([...BACK, 255]);
  });

  it('come in the sizes the manifest, iOS and the mails ask for', () => {
    expect(ICONS.map(({ file, size }) => `${file} ${size}`)).toEqual([
      'app-icon-192.png 192',
      'app-icon.png 512',
      'app-icon-maskable.png 512',
      'apple-touch-icon.png 180',
      'mail-logo.png 80',
    ]);
  });

  it("draw the mails' logo with the plate's corners at twice the 40 px the mails show it at", () => {
    const logo = ICONS.find((icon) => icon.file === 'mail-logo.png')!;
    expect(logo).toMatchObject({ size: 80, corners: true, mark: MARK });
    expect(logo).not.toHaveProperty('purpose');
    const rgba = draw(logo);
    const at = grid(logo.size, logo.mark);
    expect(pixel(rgba, logo.size, at(14), at(14))).toEqual([...INK, 255]);
    expect(pixel(rgba, logo.size, at(34), at(34))).toEqual([...BACK, 255]);
    expect(pixel(rgba, logo.size, 0, 0)).toEqual([0, 0, 0, 0]);
  });
});

describe('the favicon', () => {
  it('is the logo as SVG: the plate with corners of a third, the mark on 64 % of it', () => {
    const svg = faviconSvg();
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 48 48">/);
    expect(svg).toContain(`<rect width="48" height="48" rx="16" fill="${PALETTE.apricot[0]}"/>`);
    expect(svg).toContain(`<g fill="${PALETTE.apricot[1]}" transform="translate(8.64 8.64) scale(0.64)">`);
    for (const shape of APP_ICONS.hub.mark) {
      expect(svg).toContain(`<path d="${shape.d}"${shape.layer === 'back' ? ' opacity="0.55"' : ''}/>`);
    }
  });
});

describe('the manifest', () => {
  it('names the hub, its home page, its colour and the icons of static/_hub, without a theme colour', () => {
    const value = JSON.parse(manifest()) as Record<string, unknown>;
    expect(value).toMatchObject({
      id: '/hub/',
      name: 'Roedy Hub',
      short_name: 'Roedy Hub',
      start_url: '/hub/',
      // The whole origin: the sign-in, the setup, the invitation and the apps are not below `/hub/`.
      scope: '/',
      display: 'standalone',
      background_color: '#f5a06e',
    });
    expect(value).not.toHaveProperty('theme_color');
    expect(value.icons).toEqual([
      { src: `${HUB_DIR}app-icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${HUB_DIR}app-icon.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${HUB_DIR}app-icon-maskable.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
  });
});

describe('outlines', () => {
  it('reads absolute and relative lines and closes each outline', () => {
    expect(outlines('M0 0H10V10H0z')).toEqual([
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
    ]);
    expect(outlines('m1 1h2v2l-2 0zM5 5L6 5 6 6z')).toEqual([
      [
        [1, 1],
        [3, 1],
        [3, 3],
        [1, 3],
      ],
      [
        [5, 5],
        [6, 5],
        [6, 6],
      ],
    ]);
  });

  it('follows an arc and ends on its end point', () => {
    const [quarter] = outlines('M0 10a10 10 0 0 1 10-10V10z');
    expect(quarter![0]).toEqual([0, 10]);
    expect(quarter).toContainEqual([10, 0]);
    // Every point of the arc on the circle around 10, 10.
    for (const [x, y] of quarter!.slice(1, -2)) expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(10, 9);
    expect(quarter!.length).toBeGreaterThan(60);
  });

  it('refuses what it does not know', () => {
    expect(() => outlines('M0 0C1 1 2 2 3 3z')).toThrow(/command C/);
    expect(() => outlines('M0 0a1 1 0 2 1 1 1z')).toThrow(/flags/);
    expect(() => outlines('M0 0h')).toThrow(/number expected/);
    expect(() => outlines('M0 0#')).toThrow(/path/);
  });
});

describe('PNG', () => {
  it('filters each row as suits it best and reads every filter back', () => {
    // Rows that one filter each predicts exactly, Average's and Paeth's guesses worked out here from the PNG
    // specification: the row above (Up), a ramp (Sub), nothing (None), the mean of left and above (Average), and
    // whichever of left, above and upper left lies nearest to left + above − upper left (Paeth; after a first pixel
    // of its own, as otherwise it would copy the row above).
    const size = 8;
    const stride = size * 4;
    const rgba = new Uint8Array(size * stride).map((_, index) => (index * 7919 + 13) & 255);
    const row = (y: number) => rgba.subarray(y * stride, (y + 1) * stride);
    row(1).set(row(0));
    for (let x = 0; x < stride; x++) row(2)[x] = x * 5;
    row(3).fill(0);
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? row(5)[x - 4]! : 0;
      row(5)[x] = (left + row(4)[x]!) >> 1;
    }
    for (let x = 4; x < stride; x++) {
      const [left, up, corner] = [row(6)[x - 4]!, row(5)[x]!, row(5)[x - 4]!];
      const [toLeft, toUp, toCorner] = [
        Math.abs(up - corner),
        Math.abs(left - corner),
        Math.abs(left + up - 2 * corner),
      ];
      row(6)[x] = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
    }
    const raw = filterRows(size, rgba);
    expect([1, 2, 3, 5, 6].map((y) => raw[y * (stride + 1)])).toEqual([2, 1, 0, 3, 4]);
    expect(decodePng(encodePng(size, rgba))).toEqual({ width: size, height: size, rgba });
  });

  it('refuses what is no PNG of its kind', () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/not a PNG/);
  });
});
