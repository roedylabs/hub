/**
 * Sizes of the recovery codes card per height level, shared by the setup's step 6 and the invitation's step 4, and
 * how many columns its codes have.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/components/auth/recovery-levels.ts`, the columns from
 * `apps/web/src/lib/auth-layout.ts`).
 */
import type { SetupLook } from '@roedy/ui';

/** Height of a code row, size of the codes, padding and gap of the card (px); `cols3` three columns if there is room. */
export interface CodesLevel {
  rowH: number;
  fs: number;
  cbPad: number;
  cbGap: number;
  cols3: boolean;
}

const x = (rowH: number, fs: number, cbPad: number, cbGap: number, cols3 = false): CodesLevel => ({
  rowH,
  fs,
  cbPad,
  cbGap,
  cols3,
});

/** Desktop levels 0–6: rows 42/40/36/34/32/30/28 px, three columns only at the densest one. */
export const CODES_DESK: readonly CodesLevel[] = [
  x(42, 15, 14, 8),
  x(40, 15, 12, 7),
  x(36, 14.5, 12, 6),
  x(34, 14, 10, 6),
  x(32, 14, 10, 5),
  x(30, 13.5, 8, 5),
  x(28, 13.5, 8, 4, true),
];

/** Mobile levels 0–3: rows 38/36/32/30 px. */
export const CODES_MOB: readonly CodesLevel[] = [
  x(38, 14.5, 12, 6),
  x(36, 14, 10, 6),
  x(32, 13.5, 10, 5),
  x(30, 13.5, 8, 4),
];

/**
 * The recovery codes (step 6) have room for three columns: on desktop in the one-column card from 700 px, or in the
 * full two-column card from 1000 px (the step asks for them at its densest level only).
 */
export function codesRoom(look: SetupLook): boolean {
  if (look.mobile) return false;
  return look.two ? look.full : look.w >= 700;
}

/** Side padding (px) of a CSS padding shorthand: "28px 22px 26px" → 22. */
function sidePad(pad: string): number {
  const parts = pad.trim().split(/\s+/);
  return parseFloat(parts[1] ?? parts[0] ?? '0') || 0;
}

/**
 * Columns of the recovery codes (step 6): three where the level asks for them and there is room (`codesRoom`),
 * otherwise two; one on a phone narrower than the layouts of the design (such as 320 px) where two columns would cut
 * the codes. `row` is the width (px) one row needs to show its code in full, `pad` and `gap` those of the codes card.
 */
export function codesCols(look: SetupLook, cols3: boolean, row: number, pad: number, gap: number): 1 | 2 | 3 {
  if (cols3 && codesRoom(look)) return 3;
  if (!look.mobile) return 2;
  const inner = look.w - 2 * sidePad(look.mainPad) - 2 * sidePad(look.cardPad) - 2 * pad;
  return (inner - gap) / 2 >= row ? 2 : 1;
}
