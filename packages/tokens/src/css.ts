import {
  DEFAULT_ACCENT,
  DEFAULT_DENSITY,
  DEFAULT_FONT_SIZE,
  DEFAULT_MODE,
  DENSITY,
  EASINGS,
  FONT_SANS,
  FONT_MONO,
  FONT_SERIF,
  KEYFRAMES,
  LAYERS,
  MODES,
  PALETTE,
  MOTION,
  RADII,
  SIZES,
  WINDOW,
  ZOOM,
  derivedAccentVars,
  ringWidths,
  type CssVars,
  type ModeName,
} from './tokens.ts';

const HEADER = `/*
 * Roedy design tokens – generated from packages/tokens/src/tokens.ts.
 * Do not edit by hand: pnpm --filter @roedy/tokens build
 *
 * Controlled by attributes on <html>:
 *   data-mode       light | dark | system   (no attribute: ${DEFAULT_MODE})
 *   data-density    ${Object.keys(DENSITY).join(' | ')}   (none: ${DEFAULT_DENSITY})
 *   data-font-size  ${Object.keys(ZOOM).join(' | ')}   (none: ${DEFAULT_FONT_SIZE})
 *   data-animations off   (also prefers-reduced-motion: reduce)
 *
 * The app sets its own colour on :root, in its style sheet or by script:
 *   --acc, --accink   the fill and what stands on it   (none: ${DEFAULT_ACCENT})
 *   --accsoft-light, --accsoft-dark, --deep-light, --deep-dark, --toastacc-dark
 *                     its shares in the tones below, where it needs others
 */`;

/** Root and all elements including pseudo-elements (animations off). */
const everything = (root: string) => [root, `${root} *`, `${root} *::before`, `${root} *::after`].join(',\n');
const STILL = '  animation: none !important;\n  transition: none !important;';
/** Rule one level deeper, e.g. inside a media query. */
const nested = (css: string) => css.replace(/^/gm, '  ');

const declarations = (vars: CssVars, indent = '  ') =>
  Object.entries(vars)
    .map(([name, value]) => `${indent}${name}: ${value};`)
    .join('\n');

const rule = (selector: string, body: string) => `${selector} {\n${body}\n}`;

/**
 * The tones derived from the accent, each share of it read from a variable that an app may set for its colour
 * (`accentVars()`): the 52 % of the light `--deep` as `var(--deep-light, 52%)`.
 */
const accentTones = (mode: ModeName): CssVars =>
  Object.fromEntries(
    Object.entries(derivedAccentVars(mode)).map(([name, value]) => [
      name,
      value.replace(/(?<=var\(--acc\) )\d+%/, (share) => `var(${name}-${mode}, ${share})`),
    ]),
  );

const modeBody = (mode: ModeName) =>
  [declarations(MODES[mode]), declarations(accentTones(mode)), `  color-scheme: ${mode};`].join('\n');

const OTHER_MODE: ModeName = DEFAULT_MODE === 'dark' ? 'light' : 'dark';

/** Renders the content of `tokens.css`. */
export function renderTokensCss(): string {
  const [acc, accink] = PALETTE[DEFAULT_ACCENT];
  const blocks = [
    HEADER,
    rule(
      ':root',
      declarations({
        '--font-sans': FONT_SANS,
        '--font-serif': FONT_SERIF,
        '--font-mono': FONT_MONO,
        '--rowh': `${DENSITY[DEFAULT_DENSITY]}px`,
        '--zoom': `${ZOOM[DEFAULT_FONT_SIZE]}`,
        ...ringWidths(ZOOM[DEFAULT_FONT_SIZE]),
        ...WINDOW,
        ...SIZES,
        ...RADII,
        ...MOTION.on,
        ...EASINGS,
        ...LAYERS,
        ...Object.fromEntries(
          Object.entries(PALETTE).flatMap(([name, [fill, ink]]) => [
            [`--${name}`, fill],
            [`--${name}-ink`, ink],
          ]),
        ),
      }),
    ),
    rule(`:root,\n:root[data-mode='${DEFAULT_MODE}']`, modeBody(DEFAULT_MODE)),
    rule(`:root[data-mode='${OTHER_MODE}']`, modeBody(OTHER_MODE)),
    `@media (prefers-color-scheme: ${OTHER_MODE}) {\n${nested(rule(`:root[data-mode='system']`, modeBody(OTHER_MODE)))}\n}`,
    // Weighs nothing, so that an app's `:root` wins wherever its style sheet stands.
    rule(':where(:root)', declarations({ '--acc': acc, '--accink': accink })),
    ...Object.entries(DENSITY)
      .filter(([name]) => name !== DEFAULT_DENSITY)
      .map(([name, px]) => rule(`:root[data-density='${name}']`, declarations({ '--rowh': `${px}px` }))),
    ...Object.entries(ZOOM)
      .filter(([name]) => name !== DEFAULT_FONT_SIZE)
      .map(([name, zoom]) =>
        rule(`:root[data-font-size='${name}']`, declarations({ '--zoom': `${zoom}`, ...ringWidths(zoom) })),
      ),
    rule('body', '  zoom: var(--zoom);'),
    rule(`:root[data-animations='off']`, declarations(MOTION.off)),
    // Without animations this applies to all keyframes and transitions, not only those controlled via --dur/--shim/--spin.
    rule(everything(":root[data-animations='off']"), STILL),
    // The system setting "reduce motion" acts like "animations off", even before the settings load.
    `@media (prefers-reduced-motion: reduce) {\n${nested(rule(':root', declarations(MOTION.off)))}\n\n${nested(rule(everything(':root'), STILL))}\n}`,
    ...Object.entries(KEYFRAMES).map(([name, frames]) => `@keyframes ${name} {\n  ${frames}\n}`),
  ];
  return `${blocks.join('\n\n')}\n`;
}
