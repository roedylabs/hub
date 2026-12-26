/**
 * The hub's icons, the logo of its mails and its web manifest, drawn from its logo as `AppIcon` of `@roedy/ui` draws
 * it: the plate in the hub's colour with a third of its edge as corners, and on 64 % of it the mark of `LOGOS.hub`
 * (`#lib/brand.ts`), the back layer at 55 %, the front one set off from it by a rim in the plate's colour. They are
 * the files in `static/_hub/`, which the web app serves at `/_hub/…`: written once and checked in
 * (`pnpm --filter @roedy/hub-web icons`, `write-hub-icons.ts`); `hub-icons.test.ts` fails when they no longer match
 * the logo.
 *
 * The shapes are filled with smooth edges (sixteen samples down a pixel, the exact share across it) and written as
 * PNG with Node's zlib: five small pictures need no image library.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { RADII } from '@roedy/tokens';
import type { LogoShape } from '@roedy/ui';
import { COLORS, LOGOS } from '#lib/brand.ts';
import en from '../messages/en.json' with { type: 'json' };

/** Where the web app serves them (`static/_hub/`). */
export const HUB_DIR = '/_hub/';

const HUB = LOGOS.hub;
const { base: PLATE, ink: INK } = COLORS.hub;
/** The plate's corners: a third of its edge (`--radius-plate`). */
const CORNER = parseFloat(RADII['--radius-plate']) / 100;
/** The mark's share of the plate's edge: its 48 × 48 grid on 64 % (`AppIcon`). */
export const MARK = 0.64;
/**
 * What a maskable icon keeps under every system's mask: the circle of 80 % in its middle. The mark shrinks by as
 * much, so that the smallest mask shows it on the plate as the logo has it.
 */
export const SAFE_ZONE = 0.8;
/** Opacity of the mark's back layer (`AppIcon`). */
const BACK = 0.55;
/** Width of the stroke in the plate's colour under the mark's front layer, of which its outer half shows (`AppIcon`). */
const RIM = 3;
/** Samples down each pixel row. */
const SAMPLES = 16;

/** A PNG of the logo. */
export interface Icon {
  file: string;
  /** Edge in px. */
  size: number;
  /** With the plate's round corners; otherwise the plate fills the square. */
  corners: boolean;
  /** The mark's share of the edge. */
  mark: number;
  /** Its purpose in the web manifest; the iOS home screen's icon and the mails' logo are not in it. */
  purpose?: 'any' | 'maskable';
}

/**
 * The icons: the web manifest's – with the plate's corners for any purpose, and a maskable one filling the square,
 * which the system crops to its own shape –, the iOS home screen's, which iOS rounds itself (and would fill with
 * black where it is transparent), and the logo at the head of the server's mails, which show it at 40 px with the
 * plate's corners (`layout.html` of the mail templates), drawn with twice the pixels for sharp screens.
 */
export const ICONS = [
  { file: 'app-icon-192.png', size: 192, corners: true, mark: MARK, purpose: 'any' },
  { file: 'app-icon.png', size: 512, corners: true, mark: MARK, purpose: 'any' },
  { file: 'app-icon-maskable.png', size: 512, corners: false, mark: MARK * SAFE_ZONE, purpose: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, corners: false, mark: MARK },
  { file: 'mail-logo.png', size: 80, corners: true, mark: MARK },
] as const satisfies readonly Icon[];

type Point = [number, number];

/** A number with at most three decimals, without trailing zeros: `8.64`, `16`. */
const num = (value: number) => String(Math.round(value * 1000) / 1000);

/**
 * The outlines of an SVG path – `M`, `L`, `H`, `V`, `A` and `Z`, absolute or relative, which is all the logos'
 * filled shapes use – as closed polygons, arcs in steps of at most 1.4°.
 */
export function outlines(d: string): Point[][] {
  const tokens = d.match(/[a-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? [];
  if (d.replace(/[a-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[\s,]/gi, '') !== '') throw new Error(`path: ${d}`);
  const polygons: Point[][] = [];
  let polygon: Point[] = [];
  let at: Point = [0, 0];
  let start: Point = [0, 0];
  let command = '';
  let i = 0;
  const next = () => {
    const token = tokens[i++];
    if (token === undefined || /[a-z]/i.test(token)) throw new Error(`path: number expected in ${d}`);
    return Number(token);
  };
  const close = () => {
    if (polygon.length > 2) polygons.push(polygon);
    polygon = [];
  };
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (/[a-z]/i.test(token)) {
      command = token;
      i++;
    } else if (command === '' || command.toUpperCase() === 'Z') {
      throw new Error(`path: command expected in ${d}`);
    }
    const relative = command === command.toLowerCase();
    const [x, y] = relative ? at : [0, 0];
    switch (command.toUpperCase()) {
      case 'M':
        close();
        at = [x + next(), y + next()];
        start = at;
        polygon = [at];
        // Further pairs are lines.
        command = relative ? 'l' : 'L';
        break;
      case 'L':
        at = [x + next(), y + next()];
        polygon.push(at);
        break;
      case 'H':
        at = [x + next(), at[1]];
        polygon.push(at);
        break;
      case 'V':
        at = [at[0], y + next()];
        polygon.push(at);
        break;
      case 'A': {
        const [rx, ry, rotation, large, sweep] = [next(), next(), next(), next(), next()];
        if ((large !== 0 && large !== 1) || (sweep !== 0 && sweep !== 1)) throw new Error(`path: flags in ${d}`);
        const end: Point = [x + next(), y + next()];
        polygon.push(...arc(at, rx, ry, rotation, large === 1, sweep === 1, end));
        at = end;
        break;
      }
      case 'Z':
        close();
        at = start;
        break;
      default:
        throw new Error(`path: command ${command} in ${d}`);
    }
  }
  close();
  return polygons;
}

/** An elliptical arc as points after `from`, up to `to` (SVG 1.1, implementation notes F.6.5). */
function arc(from: Point, rx: number, ry: number, rotation: number, large: boolean, sweep: boolean, to: Point) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return [to];
  const phi = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const [dx, dy] = [(x1 - x2) / 2, (y1 - y2) / 2];
  const [xp, yp] = [cos * dx + sin * dy, -sin * dx + cos * dy];
  // Radii too small for the two points grow until they reach.
  const grow = Math.sqrt(Math.max(1, (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry)));
  rx *= grow;
  ry *= grow;
  const square = (rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp) / (rx * rx * yp * yp + ry * ry * xp * xp);
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, square));
  const [cxp, cyp] = [(factor * rx * yp) / ry, (-factor * ry * xp) / rx];
  const [cx, cy] = [cos * cxp - sin * cyp + (x1 + x2) / 2, sin * cxp + cos * cyp + (y1 + y2) / 2];
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const [ux, uy] = [(xp - cxp) / rx, (yp - cyp) / ry];
  const first = angle(1, 0, ux, uy);
  let delta = angle(ux, uy, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 128)));
  const points: Point[] = [];
  for (let step = 1; step < steps; step++) {
    const t = first + (delta * step) / steps;
    const [ex, ey] = [rx * Math.cos(t), ry * Math.sin(t)];
    points.push([cx + cos * ex - sin * ey, cy + sin * ex + cos * ey]);
  }
  points.push(to);
  return points;
}

/**
 * What a stroke of `width` with round joins covers along closed polygons: a strip along each edge and a sector around
 * each corner, all wound the same way round, so that `coverage` fills them as one.
 */
export function stroke(polygons: readonly Point[][], width: number): Point[][] {
  const reach = width / 2;
  const pieces: Point[][] = [];
  for (const outline of polygons) {
    // An arc that closes its outline ends where that began: an edge without a direction.
    const polygon = outline.filter(([x, y], index) => {
      const [toX, toY] = outline[(index + 1) % outline.length]!;
      return Math.hypot(toX - x, toY - y) > 1e-6;
    });
    polygon.forEach(([x, y], index) => {
      const [fromX, fromY] = polygon.at(index - 1)!;
      const [toX, toY] = polygon[(index + 1) % polygon.length]!;
      const heading = Math.atan2(toY - y, toX - x);
      const [nx, ny] = [-Math.sin(heading) * reach, Math.cos(heading) * reach];
      pieces.push([
        [x - nx, y - ny],
        [toX - nx, toY - ny],
        [toX + nx, toY + ny],
        [x + nx, y + ny],
      ]);
      const before = Math.atan2(y - fromY, x - fromX);
      const turn = Math.atan2(Math.sin(heading - before), Math.cos(heading - before));
      // On the outer side of the turn, from one edge's normal to the other's.
      const first = turn > 0 ? before - Math.PI / 2 : heading + Math.PI / 2;
      const steps = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 128)));
      const sector: Point[] = [[x, y]];
      for (let step = 0; step <= steps; step++) {
        const t = first + (Math.abs(turn) * step) / steps;
        sector.push([x + reach * Math.cos(t), y + reach * Math.sin(t)]);
      }
      pieces.push(sector);
    });
  }
  return pieces;
}

/**
 * How much of each pixel of a `size` × `size` picture the polygons cover (non-zero winding), 0 … 1: per row
 * `SAMPLES` lines through it, and on each the exact share of the pixels a span crosses.
 */
export function coverage(polygons: readonly Point[][], size: number): Float64Array {
  const cover = new Float64Array(size * size);
  // The edges by the rows they pass through: a rim has thousands, a row crosses few.
  const rows: [Point, Point][][] = Array.from({ length: size }, () => []);
  for (const polygon of polygons) {
    polygon.forEach((point, index) => {
      const to = polygon[(index + 1) % polygon.length]!;
      const last = Math.min(size - 1, Math.floor(Math.max(point[1], to[1])));
      for (let row = Math.max(0, Math.floor(Math.min(point[1], to[1]))); row <= last; row++)
        rows[row]!.push([point, to]);
    });
  }
  for (const [row, edges] of rows.entries()) {
    for (let sample = 0; sample < SAMPLES; sample++) {
      const y = row + (sample + 0.5) / SAMPLES;
      const crossings: [number, number][] = [];
      for (const [[x0, y0], [x1, y1]] of edges) {
        if ((y0 <= y && y < y1) || (y1 <= y && y < y0)) {
          crossings.push([x0 + ((y - y0) * (x1 - x0)) / (y1 - y0), y1 > y0 ? 1 : -1]);
        }
      }
      crossings.sort((a, b) => a[0] - b[0]);
      let winding = 0;
      let from = 0;
      for (const [x, direction] of crossings) {
        if (winding === 0) from = x;
        winding += direction;
        if (winding === 0) span(cover, row * size, size, from, x);
      }
    }
  }
  return cover.map((share) => Math.min(1, share));
}

/** Adds a span of one sample line, `from` to `to`, to the row starting at `offset`. */
function span(cover: Float64Array, offset: number, size: number, from: number, to: number) {
  const [a, b] = [Math.max(0, from), Math.min(size, to)];
  for (let column = Math.floor(a); column < b; column++) {
    const share = Math.min(b, column + 1) - Math.max(a, column);
    cover[offset + column] = cover[offset + column]! + share / SAMPLES;
  }
}

/** A colour `#rrggbb` as 0 … 1 per channel. */
function rgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** A rectangle with round corners as a path. */
function roundedRect(size: number, radius: number): string {
  const [r, far] = [num(radius), num(size - radius)];
  const end = num(size);
  if (radius === 0) return `M0 0H${end}V${end}H0z`;
  return (
    `M${r} 0H${far}A${r} ${r} 0 0 1 ${end} ${r}V${far}A${r} ${r} 0 0 1 ${far} ${end}` +
    `H${r}A${r} ${r} 0 0 1 0 ${far}V${r}A${r} ${r} 0 0 1 ${r} 0z`
  );
}

/**
 * The logo as RGBA, 8 bits a channel and not premultiplied: the plate, then the mark's shapes in their order, each
 * over what lies below, mixed in sRGB as browsers do.
 */
export function draw(icon: Icon): Uint8Array {
  const { size } = icon;
  const scale = (size * icon.mark) / 48;
  const offset = (size * (1 - icon.mark)) / 2;
  const layers = [
    { polygons: outlines(roundedRect(size, icon.corners ? size * CORNER : 0)), color: rgb(PLATE), opacity: 1 },
    ...HUB.mark.flatMap((shape) => {
      const layer: string = shape.layer;
      if (layer !== 'fill' && layer !== 'back' && layer !== 'front') throw new Error(`hub icon: no ${layer} layer`);
      const polygons = outlines(shape.d).map((polygon) =>
        polygon.map(([x, y]): Point => [offset + x * scale, offset + y * scale]),
      );
      const mark = { polygons, color: rgb(INK), opacity: layer === 'back' ? BACK : 1 };
      return layer === 'front'
        ? [{ polygons: stroke(polygons, RIM * scale), color: rgb(PLATE), opacity: 1 }, mark]
        : [mark];
    }),
  ];
  // Premultiplied while the layers are mixed.
  const mixed = new Float64Array(size * size * 4);
  for (const { polygons, color, opacity } of layers) {
    const cover = coverage(polygons, size);
    for (let pixel = 0; pixel < size * size; pixel++) {
      const alpha = cover[pixel]! * opacity;
      if (alpha === 0) continue;
      const at = pixel * 4;
      for (let channel = 0; channel < 3; channel++) {
        mixed[at + channel] = color[channel]! * alpha + mixed[at + channel]! * (1 - alpha);
      }
      mixed[at + 3] = alpha + mixed[at + 3]! * (1 - alpha);
    }
  }
  const rgba = new Uint8Array(size * size * 4);
  for (let at = 0; at < rgba.length; at += 4) {
    const alpha = mixed[at + 3]!;
    if (alpha === 0) continue;
    for (let channel = 0; channel < 3; channel++) rgba[at + channel] = Math.round((mixed[at + channel]! / alpha) * 255);
    rgba[at + 3] = Math.round(alpha * 255);
  }
  return rgba;
}

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

/** One chunk: length, type, data and the CRC of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  body.set(new TextEncoder().encode(type));
  body.set(data, 4);
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/** The PNG filters' predictor: Paeth's, from left, above and upper left. */
function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - corner)];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

/** The byte a filter predicts at `x` of a row (4 bytes a pixel), from the row and the one above it. */
function predict(filter: number, row: Uint8Array, above: Uint8Array, x: number): number {
  const left = x >= 4 ? row[x - 4]! : 0;
  const up = above[x]!;
  const corner = x >= 4 ? above[x - 4]! : 0;
  return [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter]!;
}

/**
 * The rows of an RGBA picture as a PNG stores them before compressing: each after a byte naming its filter, the one
 * whose bytes add up to the least (as libpng chooses).
 */
export function filterRows(size: number, rgba: Uint8Array): Uint8Array {
  const stride = size * 4;
  const raw = new Uint8Array(size * (stride + 1));
  let above: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < size; y++) {
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    let best = { filter: 0, bytes: row, cost: Infinity };
    for (let filter = 0; filter < 5; filter++) {
      const bytes = row.map((value, x) => (value - predict(filter, row, above, x)) & 255);
      const cost = bytes.reduce((sum, value) => sum + (value < 128 ? value : 256 - value), 0);
      if (cost < best.cost) best = { filter, bytes, cost };
    }
    raw[y * (stride + 1)] = best.filter;
    raw.set(best.bytes, y * (stride + 1) + 1);
    above = row;
  }
  return raw;
}

/** A PNG of an RGBA picture (8 bits a channel, colour type 6): its rows filtered, compressed at zlib's level 9. */
export function encodePng(size: number, rgba: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(filterRows(size, rgba), { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

/** A PNG as `encodePng` writes it (RGBA, 8 bits, not interlaced) back to its size and pixels. */
export function decodePng(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  if (!SIGNATURE.every((byte, index) => png[index] === byte)) throw new Error('not a PNG');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const data: Uint8Array[] = [];
  let header: Uint8Array | undefined;
  for (let at = 8; at < png.length;) {
    const length = view.getUint32(at);
    const type = new TextDecoder().decode(png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') header = body;
    if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  if (!header || header.length !== 13) throw new Error('PNG without header');
  const head = new DataView(header.buffer, header.byteOffset, 13);
  const [width, height] = [head.getUint32(0), head.getUint32(4)];
  if ([...header.subarray(8)].join() !== '8,6,0,0,0') throw new Error('PNG: only RGBA with 8 bits a channel');
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const rgba = new Uint8Array(height * stride);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      row[x] = (raw[y * (stride + 1) + 1 + x]! + predict(filter, row, above, x)) & 255;
    }
    above = row;
  }
  return { width, height, rgba };
}

/** The favicon: the logo as SVG, sharp at every size the browser draws it at. */
export function faviconSvg(): string {
  const edge = 48;
  const offset = num((edge * (1 - MARK)) / 2);
  const looks: Partial<Record<LogoShape['layer'], string>> = {
    back: ` opacity="${BACK}"`,
    front: ` stroke="${PLATE}" stroke-width="${RIM}" stroke-linejoin="round" paint-order="stroke"`,
  };
  const paths = HUB.mark.map((shape) => `<path d="${shape.d}"${looks[shape.layer] ?? ''}/>`).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${edge} ${edge}">` +
    `<rect width="${edge}" height="${edge}" rx="${num(edge * CORNER)}" fill="${PLATE}"/>` +
    `<g fill="${INK}" transform="translate(${offset} ${offset}) scale(${MARK})">${paths}</g></svg>\n`
  );
}

/**
 * The web manifest: the hub's name and the plate's colour behind the icon of the start screen. The installed app starts
 * on the home page, `/hub/start`, but its `scope` is the whole origin: the sign-in, the setup, the invitation and the
 * apps lie outside `/hub` and would open with the browser's bar otherwise. No `theme_color`: Chrome on Android would
 * colour the navigation bar with it, one value for light and dark; without one it draws the bar in the system's own
 * colours, which follow the phone's light or dark mode.
 */
export function manifest(): string {
  const value = {
    id: '/hub/start',
    name: en.app_name,
    short_name: en.app_name,
    dir: 'ltr',
    start_url: '/hub/start',
    scope: '/',
    display: 'standalone',
    background_color: PLATE,
    icons: ICONS.flatMap((icon: Icon) =>
      icon.purpose
        ? [
            {
              src: `${HUB_DIR}${icon.file}`,
              sizes: `${icon.size}x${icon.size}`,
              type: 'image/png',
              purpose: icon.purpose,
            },
          ]
        : [],
    ),
  };
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Every file of `static/_hub/` by its name. */
export function hubFiles(): Map<string, Uint8Array | string> {
  return new Map<string, Uint8Array | string>([
    ['favicon.svg', faviconSvg()],
    ...ICONS.map((icon): [string, Uint8Array] => [icon.file, encodePng(icon.size, draw(icon))]),
    ['manifest.webmanifest', manifest()],
  ]);
}
