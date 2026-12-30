// What the tokens alone decide: the paler texts and the borders of what is to be chosen, on every surface and under the
// pointer (`--hov`). What an app's colour takes part in: `accent.ts`.
import { MODES } from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import { MIN_CONTRAST } from '../color.ts';
import { contrast, hex, over, type Rgb } from './contrast.ts';

const SURFACES = ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const;

/** Some distance to 4.5:1: the browser rounds what it blends (`contrast.ts`). */
const MIN = MIN_CONTRAST + 0.05;

/** A token with an opacity (`rgba(…)`) over `ground`. */
function laid(ground: Rgb, value: string): Rgb {
  const [r, g, b, alpha] = value.match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
  return over(ground, [r / 255, g / 255, b / 255], alpha);
}

describe.each(['light', 'dark'] as const)('the surfaces in %s mode', (mode) => {
  const tokens = MODES[mode];
  const hovered = (ground: Rgb) => laid(ground, tokens['--hov']);

  it('keeps every paler text readable on each, on a card, in a row and in a menu under the pointer, too', () => {
    for (const text of ['--mfg', '--okfg', '--errfg', '--danger'] as const) {
      const ink = hex(tokens[text]);
      for (const on of SURFACES)
        expect(contrast(ink, hex(tokens[on])), `${text} on ${on}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
      for (const on of ['--surface', '--surface2', '--pop'] as const)
        expect(contrast(ink, hovered(hex(tokens[on]))), `${text} on ${on}, hovered`).toBeGreaterThanOrEqual(MIN);
    }
  });

  it('shows the border of an empty box or circle with 3:1, under the pointer, too', () => {
    for (const on of SURFACES)
      for (const ground of [hex(tokens[on]), hovered(hex(tokens[on]))])
        expect(contrast(laid(ground, tokens['--bdcheck']), ground), on).toBeGreaterThanOrEqual(3);
  });
});
