/**
 * Colour constants the named accents are checked against (`color.test.ts`):
 * the contrast text needs, the hover surface of "Undo" in the toast and the
 * dark terminal of the hub's setup.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/color.ts`), without the
 * custom accent colours and what was derived from them: every app has one
 * fixed colour (`APP_COLORS` of `@roedy/tokens`).
 */

/** A colour as `#rrggbb` in lowercase. */
export type HexColor = `#${string}`;

/** WCAG AA for normal text. */
export const MIN_CONTRAST = 4.5;

/** Share of `--inkfg` in the hover surface of "Undo" in the toast (`Toast.svelte`, `.undo:hover`). */
export const TOAST_HOVER = 0.08;

/**
 * Background of the dark terminal in the setup token step in the dark theme (`StepToken.svelte`, `--t-bg`). Every
 * named accent reaches `MIN_CONTRAST` on it as it is.
 */
export const TERMINAL_BG: HexColor = '#1b1612';
