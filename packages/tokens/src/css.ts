import {
  ACCENT_SHARES,
  ACCENTS,
  DEFAULT_ACCENT,
  DEFAULT_DENSITY,
  DEFAULT_MODE,
  DENSITY,
  EASINGS,
  FONT_PX,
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
  derivedAccentVars,
  type AccentName,
  type CssVars,
  type ModeName,
} from './tokens.ts';

const HEADER = `/*
 * Roedy design tokens – generated from packages/tokens/src/tokens.ts.
 * Do not edit by hand: pnpm --filter @roedy/tokens build
 *
 * Controlled by attributes on <html>:
 *   data-mode       light | dark | system   (no attribute: ${DEFAULT_MODE})
 *   data-accent     ${Object.keys(ACCENTS).join(' | ')}   (none: ${DEFAULT_ACCENT})
 *   data-density    ${Object.keys(DENSITY).join(' | ')}   (none: ${DEFAULT_DENSITY})
 *   data-font-size  ${Object.keys(FONT_PX).join(' | ')}   (none: browser default)
 *   data-animations off   (also prefers-reduced-motion: reduce)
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

const modeBody = (mode: ModeName) =>
  [declarations(MODES[mode]), declarations(derivedAccentVars(mode)), `  color-scheme: ${mode};`].join('\n');

const OTHER_MODE: ModeName = DEFAULT_MODE === 'dark' ? 'light' : 'dark';

/**
 * The text colours of an accent with shares of its own (`ACCENT_SHARES`), over the modes' rules and built as they
 * are: the default mode's without an attribute, the other one's chosen and by the system.
 */
function ownText(accent: AccentName): string[] {
  const body = (mode: ModeName) => {
    const { '--deep': deep, '--toastacc': toastacc } = derivedAccentVars(mode, accent);
    return declarations({ '--deep': deep!, '--toastacc': toastacc! });
  };
  const selector = `[data-accent='${accent}']`;
  return [
    rule(`:root${selector}`, body(DEFAULT_MODE)),
    rule(`:root[data-mode='${OTHER_MODE}']${selector}`, body(OTHER_MODE)),
    `@media (prefers-color-scheme: ${OTHER_MODE}) {\n${nested(rule(`:root[data-mode='system']${selector}`, body(OTHER_MODE)))}\n}`,
  ];
}

/** Renders the content of `tokens.css`. */
export function renderTokensCss(): string {
  const blocks = [
    HEADER,
    rule(
      ':root',
      declarations({
        '--font-sans': FONT_SANS,
        '--font-serif': FONT_SERIF,
        '--font-mono': FONT_MONO,
        '--rowh': `${DENSITY[DEFAULT_DENSITY]}px`,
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
    ...Object.entries(ACCENTS).map(([name, accent]) =>
      rule(
        name === DEFAULT_ACCENT ? `:root,\n:root[data-accent='${name}']` : `:root[data-accent='${name}']`,
        declarations({ '--acc': accent.base, '--accink': accent.ink }),
      ),
    ),
    ...(Object.keys(ACCENT_SHARES) as AccentName[]).flatMap(ownText),
    ...Object.entries(DENSITY)
      .filter(([name]) => name !== DEFAULT_DENSITY)
      .map(([name, px]) => rule(`:root[data-density='${name}']`, declarations({ '--rowh': `${px}px` }))),
    ...Object.entries(FONT_PX).map(([name, px]) => rule(`:root[data-font-size='${name}']`, `  font-size: ${px};`)),
    rule(`:root[data-animations='off']`, declarations(MOTION.off)),
    // Without animations this applies to all keyframes and transitions, not only those controlled via --dur/--shim/--spin.
    rule(everything(":root[data-animations='off']"), STILL),
    // The system setting "reduce motion" acts like "animations off", even before the settings load.
    `@media (prefers-reduced-motion: reduce) {\n${nested(rule(':root', declarations(MOTION.off)))}\n\n${nested(rule(everything(':root'), STILL))}\n}`,
    ...Object.entries(KEYFRAMES).map(([name, frames]) => `@keyframes ${name} {\n  ${frames}\n}`),
  ];
  return `${blocks.join('\n\n')}\n`;
}
