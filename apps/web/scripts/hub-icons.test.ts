// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_ICONS, PALETTE } from '@roedy/tokens';
import {
  HUB_DIR,
  ICONS,
  MARK,
  SAFE_ZONE,
  coverage,
  decodePng,
  draw,
  encodePng,
  faviconSvg,
  filterRows,
  hubFiles,
  manifest,
  outlines,
  stroke,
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
  /** The middle of the four tiles and of the three points on the mark's 48 × 48 grid. */
  const TILES = [
    [10.9, 24.3],
    [23.7, 24.3],
    [10.9, 37.1],
    [23.7, 37.1],
  ] as const;
  const POINTS = [
    [17.3, 9.8],
    [34.8, 13.2],
    [38.2, 30.7],
  ] as const;

  /** A point of the mark's 48 × 48 grid as the pixel it falls on. */
  const grid = (size: number, mark: number) => (unit: number) =>
    Math.floor((size * (1 - mark)) / 2 + (unit * size * mark) / 48);

  it('draw the four tiles in full ink on 64 % of the plate, behind them three points, each with its line', () => {
    const { size, mark } = ICONS[1];
    expect(size).toBe(512);
    const rgba = draw(ICONS[1]);
    const at = grid(size, mark);
    const shade = (x: number, y: number) => pixel(rgba, size, at(x), at(y));
    for (const [x, y] of TILES) expect(shade(x, y)).toEqual([...INK, 255]);
    for (const [x, y] of [
      ...POINTS,
      // Along the lines, and where they run into the points: no darker there.
      [17.3, 15.5],
      [17.3, 12.5],
      [30.5, 17.5],
      [32, 16],
      [32, 30.7],
      [35.5, 30.7],
    ] as const) {
      expect(shade(x, y)).toEqual([...BACK, 255]);
    }
    // The plate between the tiles, between them and the lines, and around the mark.
    for (const [x, y] of [
      [17.3, 24.3],
      [10.9, 30.7],
      [17.3, 30.7],
      [17.3, 18.6],
      [29.4, 30.7],
      [3, 3],
      [45, 45],
    ] as const) {
      expect(shade(x, y)).toEqual([...PLATE, 255]);
    }
    // A tile's edges, a pixel inside and outside; its round corner leaves the plate.
    const y = at(24.3);
    expect(pixel(rgba, size, at(6) + 1, y)).toEqual([...INK, 255]);
    expect(pixel(rgba, size, at(6) - 2, y)).toEqual([...PLATE, 255]);
    expect(pixel(rgba, size, at(15.8) - 2, y)).toEqual([...INK, 255]);
    expect(pixel(rgba, size, at(15.8) + 1, y)).toEqual([...PLATE, 255]);
    expect(pixel(rgba, size, at(6) + 1, at(19.4) + 1)).toEqual([...PLATE, 255]);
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
    for (const [x, y] of TILES) expect(pixel(rgba, size, at(x), at(y))).toEqual([...INK, 255]);
    for (const [x, y] of POINTS) expect(pixel(rgba, size, at(x), at(y))).toEqual([...BACK, 255]);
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
    for (const [x, y] of TILES) expect(pixel(rgba, logo.size, at(x), at(y))).toEqual([...INK, 255]);
    for (const [x, y] of POINTS) expect(pixel(rgba, logo.size, at(x), at(y))).toEqual([...BACK, 255]);
    expect(pixel(rgba, logo.size, 0, 0)).toEqual([0, 0, 0, 0]);
  });
});

describe('the favicon', () => {
  it('is the logo as SVG: the plate with corners of a third, the mark on 64 % of it', () => {
    const svg = faviconSvg();
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 48 48">/);
    expect(svg).toContain(`<rect width="48" height="48" rx="16" fill="${PALETTE.apricot[0]}"/>`);
    expect(svg).toContain(`<g fill="${PALETTE.apricot[1]}" transform="translate(8.64 8.64) scale(0.64)">`);
    // The front with its rim in the plate's colour, painted under its ink.
    const [back, front] = APP_ICONS.hub.mark;
    expect(svg).toContain(
      `<path d="${back.d}" opacity="0.55"/>` +
        `<path d="${front.d}" stroke="${PALETTE.apricot[0]}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"/></g>`,
    );
  });
});

describe('the manifest', () => {
  it('names the hub, its home page, its colour and the icons of static/_hub, without a theme colour', () => {
    const value = JSON.parse(manifest()) as Record<string, unknown>;
    expect(value).toMatchObject({
      id: '/hub/start',
      name: 'Roedy Hub',
      short_name: 'Roedy Hub',
      start_url: '/hub/start',
      // The whole origin: the sign-in, the setup, the invitation and the apps are not below `/hub`.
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

describe('stroke', () => {
  const SIZE = 20;
  const drawn = (d: string, width: number) => {
    const cover = coverage(stroke(outlines(d), width), SIZE);
    return { at: (x: number, y: number) => cover[y * SIZE + x], area: cover.reduce((sum, share) => sum + share, 0) };
  };

  it('covers half its width on either side of the outline, round at the corners, whichever way that runs', () => {
    for (const square of ['M5 5H15V15H5z', 'M5 5V15H15V5z']) {
      const { at, area } = drawn(square, 4);
      expect([2, 3, 6, 7, 10].map((x) => at(x, 10))).toEqual([0, 1, 1, 0, 0]);
      expect([12, 13, 16, 17].map((y) => at(10, y))).toEqual([0, 1, 1, 0]);
      // 14 wide with corners of 2, without the 6 wide square inside.
      expect(area).toBeCloseTo(14 ** 2 - (4 - Math.PI) * 2 ** 2 - 6 ** 2, 1);
    }
  });

  it('follows arcs, also one that ends where its outline began', () => {
    const { at, area } = drawn('M5 10a5 5 0 0 1 10 0a5 5 0 0 1-10 0z', 2);
    expect([3, 4, 5, 6, 10].map((x) => at(x, 10)! > 0.9)).toEqual([false, true, true, false, false]);
    expect(area).toBeCloseTo((6 ** 2 - 4 ** 2) * Math.PI, 1);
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
