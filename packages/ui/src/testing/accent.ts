/**
 * Whether an app's colour carries what the shared components and the hub's frame put on it and mix from it, in light
 * and dark and under the pointer. An app keeps its colour in its own code (`Accent` of `@roedy/tokens`) and checks it
 * in its tests: `expect(accentProblems(COLOR)).toEqual([])`.
 */
import { accentText, ACCSOFT_SHARE, MODES, RING, SOFTMFG_SHARE, type Accent } from '@roedy/tokens';
import { MIN_CONTRAST, TOAST_HOVER } from '../color.ts';
import { contrast, hex, mixOklab, over, type Rgb } from './contrast.ts';

/** Some distance to the limits, 4.5:1 for text and 3:1 for a mark: the browser rounds what it mixes (`contrast.ts`). */
const MIN_TEXT = MIN_CONTRAST + 0.05;
const MIN_MARK = 3.1;

/**
 * The notice bar of the hub's frame in its tone `accent`, in percent of `--accink` over `--acc`: the description's
 * text, the ground of the link and the same under the pointer.
 */
export const NOTICE_SHARES = { text: 78, link: 14, over: 22 } as const;

/** The same in its tone `soft`, in percent of `--fg` over `--accsoft`: its text is `--softmfg`. */
export const NOTICE_SOFT_SHARES = { text: SOFTMFG_SHARE, link: 14, over: 22 } as const;

/** A colour on another, and the contrast it has and needs there. */
export interface AccentPair {
  /** `null`: the same in light and dark. */
  mode: 'light' | 'dark' | null;
  /** What stands there: a token, or a text of the notice bar. */
  text: string;
  /** What it stands on. */
  on: string;
  /** With the ground that the pointer gives it. */
  pointer: boolean;
  ratio: number;
  min: number;
}

/** A colour of the app as `#rrggbb`: with anything else no contrast can be told. */
function colour(accent: Accent, part: 'base' | 'ink'): Rgb {
  if (!/^#[\da-f]{6}$/i.test(accent[part])) throw new Error(`The accent's ${part} ${accent[part]} is not #rrggbb`);
  return hex(accent[part]);
}

/** `--hov` (`rgba(…)`) over `ground`: what lies under the pointer. */
function hovered(ground: Rgb, mode: 'light' | 'dark'): Rgb {
  const [r, g, b, alpha] = MODES[mode]['--hov'].match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
  return over(ground, [r / 255, g / 255, b / 255], alpha);
}

/** Every pair an app's colour takes part in, with the contrast it has there. */
export function accentPairs(accent: Accent): AccentPair[] {
  const [acc, accink] = [colour(accent, 'base'), colour(accent, 'ink')];
  const pairs: AccentPair[] = [];
  const add = (mode: AccentPair['mode'], text: string, fg: Rgb, on: string, bg: Rgb, pointer = false, min = MIN_TEXT) =>
    pairs.push({ mode, text, on, pointer, ratio: contrast(fg, bg), min });
  // The notice bar in a tone of `bg` with `fg` on it: the paler text of its description, and its link.
  const notice = (
    mode: AccentPair['mode'],
    shares: typeof NOTICE_SHARES | typeof NOTICE_SOFT_SHARES,
    fg: Rgb,
    on: string,
    bg: Rgb,
  ) => {
    add(mode, 'the notice bar\u2019s text', mixOklab(fg, bg, shares.text / 100), on, bg);
    add(mode, 'the notice bar\u2019s link', fg, on, over(bg, fg, shares.link / 100));
    add(mode, 'the notice bar\u2019s link', fg, on, over(bg, fg, shares.over / 100), true);
  };

  add(null, '--accink', accink, '--acc', acc);
  notice(null, NOTICE_SHARES, accink, '--acc', acc);

  for (const mode of ['light', 'dark'] as const) {
    const token = (name: '--cnv' | '--surface' | '--surface2' | '--sunken' | '--pop' | '--fg' | '--danger') =>
      hex(MODES[mode][name]);
    const tones = accentText(mode, accent.shares);
    const tone = (name: '--deep' | '--toastacc') => {
      const mix = tones[name];
      return mix ? mixOklab(acc, hex(mix.toward), mix.share / 100) : acc;
    };
    const soft = mixOklab(acc, token('--surface'), (accent.shares?.[mode]?.['--accsoft'] ?? ACCSOFT_SHARE[mode]) / 100);

    // Accent text: on the surfaces and on the accent-tinted one, on a card, a row and in a menu under the pointer too.
    const deep = tone('--deep');
    for (const on of ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const)
      add(mode, '--deep', deep, on, token(on));
    add(mode, '--deep', deep, '--accsoft', soft);
    for (const on of ['--surface', '--surface2', '--pop'] as const)
      add(mode, '--deep', deep, on, hovered(token(on), mode), true);
    // Other text on the accent-tinted surface: what describes the chosen option or row there is paler, --softmfg.
    for (const text of ['--fg', '--danger'] as const) add(mode, text, token(text), '--accsoft', soft);
    const pale = mixOklab(token('--fg'), soft, SOFTMFG_SHARE / 100);
    add(mode, '--softmfg', pale, '--accsoft', soft);
    add(mode, '--softmfg', pale, '--accsoft', hovered(soft, mode), true);
    notice(mode, NOTICE_SOFT_SHARES, token('--fg'), '--accsoft', soft);
    // "Undo" on the toast's pill, and a flag's star in a selected row.
    const ink = hex(MODES[mode]['--ink']);
    const undo = tone('--toastacc');
    add(mode, '--toastacc', undo, '--ink', ink);
    add(mode, '--toastacc', undo, '--ink', over(ink, hex(MODES[mode]['--inkfg']), TOAST_HOVER), true);
    const star = hex(MODES[mode]['--star']);
    add(mode, '--star', star, '--accsoft', soft, false, MIN_MARK);
    add(mode, '--star', star, '--accsoft', hovered(soft, mode), true, MIN_MARK);
    // The focus ring, around what stands on a surface, on the accent-tinted one and on a bar in --ink.
    const ring = RING[mode] === '--deep' ? deep : acc;
    for (const on of ['--cnv', '--surface', '--surface2', '--sunken', '--pop'] as const)
      add(mode, '--ring', ring, on, token(on), false, MIN_MARK);
    add(mode, '--ring', ring, '--accsoft', soft, false, MIN_MARK);
    add(mode, '--ring', undo, '--ink', ink, false, MIN_MARK);
  }
  return pairs;
}

/** What is too pale with an app's colour, each pair in words; empty if the colour passes. */
export function accentProblems(accent: Accent): string[] {
  // Cut off, not rounded: a ratio just under the limit must not read like the limit.
  const cut = (ratio: number) => (Math.floor(ratio * 100) / 100).toFixed(2);
  return accentPairs(accent)
    .filter(({ ratio, min }) => ratio < min)
    .map(
      ({ mode, text, on, pointer, ratio, min }) =>
        `${mode ? `${mode}: ` : ''}${text} on ${on}${pointer ? ' under the pointer' : ''} has ${cut(ratio)}:1, needs ${min.toFixed(2)}:1`,
    );
}
