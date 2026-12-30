/**
 * Style sheets of the frame, built from the design tokens (`@roedy/tokens`),
 * so that its elements look like the hub in every app: what those with a
 * panel share (`frameCss`, `TOGGLE`, `layerCss`), and the app switcher's own
 * (`CSS`). They are adopted as constructed style sheets, which a strict CSP
 * (no `style-src` at all) does not block.
 *
 * Custom properties reach into the shadow DOM: an app that sets the tokens'
 * properties on its page (`--pop`, `--fg`, `--acc`, `--font-sans` …, from
 * `@roedy/tokens`) gets its colours, accent, mode and fonts in the frame as
 * well. Where a property is not set, the frame falls back to the tokens'
 * values for light or dark (`.dark`). It uses them through private names
 * (`--_pop` …), so that the fallbacks never change the page's own.
 */
import {
  DEFAULT_ACCENT,
  EASINGS,
  FONT_SANS,
  FONT_SERIF,
  KEYFRAMES,
  MODES,
  PALETTE,
  RADII,
  derivedAccentVars,
  type ModeName,
} from '@roedy/tokens';
import { COLORS, type LogoKey } from '#lib/brand.ts';

type Token = keyof (typeof MODES)[ModeName];

/** The tokens the panel uses (`layerCss`). */
const LAYER_USED = [
  '--pop',
  '--fg',
  '--bd',
  '--sh3',
  '--scrim',
  '--sheet-sh',
  '--grab',
] as const satisfies readonly Token[];

/** The tokens the switcher uses besides; the others stay out of the script. */
const USED = ['--surface', '--surface2', '--sunken', '--mfg', '--hov', '--sh1'] as const satisfies readonly Token[];

/** Private name of a token: `--pop` → `--_pop`. */
const own = (name: string) => `--_${name.slice(2)}`;

/** A value with the tokens it refers to under their private names: `var(--fg)` → `var(--_fg)`. */
export const owned = (value: string) => value.replace(/var\(--([\w-]+)\)/g, 'var(--_$1)');

/**
 * The page's token if it sets one, else the tokens' value for `mode`, under
 * private names: the `used` tokens of the mode plus the accent's mixes and
 * the focus ring's colour, which is one of the accent's (`--_ring`).
 */
export function modeVars(mode: ModeName, used: readonly Token[]): string {
  // Tokens made of others (a sheet's shadow from `--fg` and `--pop`) refer to their private names.
  const vars: [string, string][] = used.map((name) => [name, owned(MODES[mode][name])]);
  for (const [name, value] of Object.entries(derivedAccentVars(mode))) {
    // Nothing in the frame stands in these; the notice bar mixes the text of its own tone.
    if (name === '--toastacc' || name === '--softmfg') continue;
    // The mixes refer to the private accent and surface.
    vars.push([name, owned(value)]);
  }
  return vars.map(([name, value]) => `${own(name)}:${name === '--ring' ? value : `var(${name},${value})`};`).join('');
}

/**
 * The focus ring in `colour`, as `@roedy/ui/base.css` draws it: for what the keyboard has reached, nothing else. On a
 * zoomed page `adoptStyles()` gives it another width.
 */
export const ringCss = (colour: string) => `.root{--_ring-w:2px}
:focus{outline:none}
:focus-visible{outline:var(--_ring-w) solid ${colour};outline-offset:2px}`;

/**
 * What an element with a panel starts from: its tokens – the panel's and `used` –, its text, no styles of the
 * browser's on buttons and links, the icons and the focus ring.
 */
export function frameCss(used: readonly Token[]): string {
  const [acc, accink] = PALETTE[DEFAULT_ACCENT];
  const all = [...LAYER_USED, ...used];
  return `:host{display:inline-block;vertical-align:middle;line-height:normal}
:host([hidden]){display:none}
.root{${modeVars('light', all)}--_acc:var(--acc,${acc});--_accink:var(--accink,${accink});--_dur:var(--dur,220ms);--_glide:var(--ease-glide,${EASINGS['--ease-glide']});--_serif:var(--font-serif,${FONT_SERIF});--_sans:var(--font-sans,${FONT_SANS});--_zoom:1;color-scheme:light;color:var(--_fg);font-family:var(--_sans);font-size:16px;-webkit-font-smoothing:antialiased}
.root.dark{${modeVars('dark', all)}color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
button,a{font:inherit;color:inherit;text-decoration:none;background:none;border:0;margin:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.icon{width:1em;height:1em;flex-shrink:0;display:block}
${ringCss('var(--_ring)')}`;
}

/**
 * What the phone keeps free at the bottom (the home indicator), in the element's own pixels: the browser gives it in the
 * window's, which a zoomed page makes larger. `Layer` sets `--_zoom` with every panel it opens.
 */
export const BOTTOM_INSET = 'env(safe-area-inset-bottom,0px)/var(--_zoom)';

/** Text for screen readers alone. */
export const SR = `.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}`;

/** The round button of the bell and the switcher. */
export const TOGGLE = `.toggle{position:relative;width:40px;height:40px;border-radius:9999px;display:grid;place-items:center;color:var(--_mfg);font-size:20px;transition:background-color var(--_dur),color var(--_dur)}
.toggle:focus-visible{z-index:1}
.toggle[aria-expanded="true"]{background:var(--_accsoft);color:var(--_deep)}
@media (hover:hover){.toggle:hover{background:var(--_hov);color:var(--_fg)}}
.toggle:active{background:var(--_hov)}`;

/**
 * The panel (`layer.ts`): in the top layer with its hairline and shadow, popping in; as the sheet (`.sheet`)
 * Roedy Webmail's: edge to edge over a scrim of its own, square at the bottom, a hairline and its shadow upward and
 * its colour carried on below it (`--sheet-sh`), the grab handle on top and `.body` scrolling below it. An element
 * adds the size of its panel, and where `.body` is only the sheet's, `display:contents` for the desktop. The panel
 * that takes the focus itself has no ring around all of it, like the hub's dialogs; around `.body`, a stop of the
 * keyboard in Firefox because it scrolls, the ring goes inside.
 * `popping`: what else pops in with a panel and rests with it when nothing may move.
 */
export function layerCss(...popping: string[]): string {
  const resting = ['.pop', '.scrim', ...popping];
  return `.pop{position:fixed;inset:auto;margin:0;border:0;background:var(--_pop);color:var(--_fg);box-shadow:0 0 0 1px var(--_bd),var(--_sh3);cursor:default;animation:snPop 260ms cubic-bezier(.2,1.2,.3,1)}
.pop[hidden]{display:none}
.pop:focus{outline:none}
.body:focus-visible{outline-offset:calc(-1*var(--_ring-w))}
.pop.sheet{left:0;right:0;bottom:0;top:auto;width:auto;max-height:calc(100% - 48px);flex-direction:column;overflow:hidden;border-radius:28px 28px 0 0;padding:0;box-shadow:var(--_sheet-sh);touch-action:pan-y;animation:glide 500ms var(--_glide)}
.pop.sheet:popover-open{display:flex}
.pop.sheet:not([popover]):not([hidden]){display:flex}
.pop::backdrop,.scrim::backdrop{background:transparent}
.scrim{display:none;position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;border:0;padding:0;background:var(--_scrim);animation:snFade 400ms ease-out}
.scrim.sheet:popover-open{display:block}
.scrim.sheet:not([popover]):not([hidden]){display:block}
.grip{display:none}
.sheet .grip{display:grid;place-items:center;flex-shrink:0;align-self:stretch;height:24px;margin:0 0 4px;touch-action:none;cursor:grab}
.grip::before{content:'';width:36px;height:5px;border-radius:9999px;background:var(--_grab)}
.sheet .body{display:block;flex:1;min-height:0;max-height:none;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;padding:0 10px calc(28px + ${BOTTOM_INSET})}
@keyframes snPop{${KEYFRAMES.snPop}}
@keyframes snFade{${KEYFRAMES.snFade}}
@keyframes glide{from{transform:translateY(100%)}to{transform:none}}
${resting.map((part) => `.still ${part}`).join(',')}{animation:none}
@media (prefers-reduced-motion:reduce){${['.pop.sheet', ...resting].join(',')}{animation:none}}`;
}

/** The logos the menu shows: the hub's entries. The apps bring their icons. */
const ENTRIES = ['start', 'account', 'admin'] as const satisfies readonly LogoKey[];

/**
 * The plates of the entries' logos, the same in light and dark and on every page: the hub's colours (`COLORS`), the
 * plate's as `--_plate` and the ink on it as `--_plateink` – `.logo.account{--_plate:#da98d9;--_plateink:#3d103e}`.
 */
const logoPlates = (): string =>
  ENTRIES.map((key) => {
    const { base, ink } = COLORS[key];
    return `.logo.${key}{--_plate:${base};--_plateink:${ink}}`;
  }).join('\n');

/** The panel at the button, not the sheet; `:where` adds nothing to the weight of a selector. */
export const AT_BUTTON = ':where(.pop:not(.sheet))';

/** The app switcher: its menu at the button; as a sheet with larger entries for the finger, none of them tilted. */
export const CSS = `
${frameCss(USED)}

${TOGGLE}

${layerCss()}
.pop{padding:18px;width:min(300px,calc(100% - 24px));max-height:calc(100% - 24px);overflow:auto;overscroll-behavior:contain;border-radius:28px}
.body{display:contents}

.title{font-family:var(--_serif);font-size:18px;padding:0 4px 14px}
.msg{margin:0;padding:6px 4px 16px;font-size:14px;line-height:1.45;color:var(--_mfg)}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.sep{height:1.5px;margin:10px 6px;border-radius:2px;background:var(--_bd)}

.app,.row{outline-offset:calc(-1*var(--_ring-w))}
.app{position:relative;min-width:0;display:flex;flex-direction:column;align-items:center;gap:8px;border-radius:20px;padding:14px 4px 12px;transition:background-color var(--_dur),transform var(--_dur) cubic-bezier(.3,1.5,.5,1)}
.app[aria-current="page"]{background:var(--_surface2)}
@media (hover:hover){${AT_BUTTON} .app:hover{background:var(--_hov);transform:translateY(-2px)}${AT_BUTTON} .app[aria-current="page"]:hover{background:var(--_sunken)}}
.app:active{transform:scale(.985)}
.tile{width:44px;height:44px;flex-shrink:0;border-radius:15px;overflow:hidden;display:grid;place-items:center;background:var(--_surface2);box-shadow:var(--_sh1)}
.tile img{display:block;width:100%;height:100%}
.offline .tile{filter:saturate(.15);opacity:.6}
.hub-entries [aria-current="page"] .tile{transform:rotate(-4deg)}
.tile.logo{background:var(--_plate);color:var(--_plateink)}
.logo svg{display:block;width:64%;height:64%;overflow:visible}
.logo .back{fill:currentColor;opacity:.55}
.logo .fill{fill:currentColor}
.logo .front{fill:currentColor;stroke:var(--_plate);stroke-width:3;stroke-linejoin:round;paint-order:stroke}
.logo .outline{fill:none;stroke:var(--_plate);stroke-width:3;stroke-linejoin:round}
.logo .line{fill:none;stroke:var(--_plate);stroke-linecap:round;stroke-linejoin:round}
${logoPlates()}
.name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:700}

.sheet .title{padding:4px 10px 14px;font-size:20px;line-height:1.3}
.sheet .msg{padding:0 10px 14px}
.sheet .app{border-radius:22px;padding:16px 4px 14px}
.sheet .app:active{transform:scale(.98)}
.sheet .tile{width:48px;height:48px;border-radius:${RADII['--radius-plate']}}
.sheet .hub-entries [aria-current="page"] .tile{transform:none}
.sheet .name{font-size:13px}

.row{width:100%;height:44px;display:flex;align-items:center;gap:14px;padding:0 14px;border-radius:16px;font-size:14.5px;font-weight:600;text-align:left;transition:background-color var(--_dur)}
@media (hover:hover){.row:hover{background:var(--_hov)}}
.row:active{background:var(--_hov)}
.row .icon{font-size:20px;color:var(--_mfg)}

@media (prefers-reduced-motion:reduce){.toggle,.app,.row{transition:none}}
`;
