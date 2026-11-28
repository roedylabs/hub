/**
 * Style sheet of the notice bar's shadow root, built from the design tokens
 * like the app switcher's (`styles.ts`): the page's tokens where it sets
 * them, the tokens' light or dark values (`.dark`) where it does not.
 *
 * The tones of Roedy Mail's notice bar (`apps/web/src/lib/shell.ts` ›
 * `ANN_TONES`): accent, soft, dark and warning, each with its text, the
 * fainter text of the description and the button's background.
 */
import { ACCENTS, DEFAULT_ACCENT, FONT_SANS, KEYFRAMES } from '@roedy/tokens';
import { modeVars } from './styles.ts';

const USED = ['--surface', '--fg', '--ink', '--inkfg', '--danger'] as const;

/**
 * Background, text, description and button per tone (Mail's `ANN_TONES`); the warning tone's description and the
 * buttons' backgrounds lighter than Mail's, so that the texts keep WCAG AA contrast on narrow screens too.
 */
const TONES = {
  accent: ['var(--_acc)', 'var(--_accink)', 'color-mix(in oklab, var(--_accink) 78%, var(--_acc))', 'var(--_accink)'],
  soft: ['var(--_accsoft)', 'var(--_fg)', 'color-mix(in oklab, var(--_fg) 76%, var(--_accsoft))', 'var(--_fg)'],
  dark: ['var(--_ink)', 'var(--_inkfg)', 'color-mix(in oklab, var(--_inkfg) 72%, var(--_ink))', 'var(--_inkfg)'],
  warning: [
    'var(--_danger)',
    'var(--_surface)',
    'color-mix(in oklab, var(--_surface) 92%, var(--_danger))',
    'var(--_surface)',
  ],
} as const;

export type Tone = keyof typeof TONES;
export const TONE_NAMES = Object.keys(TONES) as Tone[];

const tones = Object.entries(TONES)
  .map(([name, [bg, ink, sub, act]]) => `.n.${name}{--n-bg:${bg};--n-ink:${ink};--n-sub:${sub};--n-act:${act}}`)
  .join('');

export const NOTICE_CSS = `
:host{display:block;line-height:normal}
:host([hidden]){display:none}
.root{${modeVars('light', USED)}--_acc:var(--acc,${ACCENTS[DEFAULT_ACCENT].base});--_accink:var(--accink,${ACCENTS[DEFAULT_ACCENT].ink});--_dur:var(--dur,220ms);--_sans:var(--font-sans,${FONT_SANS});color-scheme:light;font-family:var(--_sans);font-size:16px;-webkit-font-smoothing:antialiased}
.root.dark{${modeVars('dark', USED)}color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
button,a{font:inherit;color:inherit;text-decoration:none;background:none;border:0;margin:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.icon{width:1em;height:1em;flex-shrink:0;display:block}
:focus{outline:none}
:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}

.list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
${tones}
.n{position:relative;display:flex;align-items:center;gap:10px;background:var(--n-bg);color:var(--n-ink);font-size:13.5px;line-height:1.35;animation:snFade 240ms ease-out}
@keyframes snFade{${KEYFRAMES.snFade}}
.n .glyph{display:grid;flex-shrink:0;font-size:16px}
.body{min-width:0;margin:0;overflow-wrap:anywhere}
.title{font-weight:800}
.text{font-weight:600;color:var(--n-sub)}
.act{flex-shrink:0;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:9999px;background:color-mix(in oklab,var(--n-act) 10%,transparent);font-size:12.5px;font-weight:800;white-space:nowrap;transition:background-color var(--_dur)}
.act .icon{font-size:13px}
.act:hover{background:color-mix(in oklab,var(--n-act) 18%,transparent)}
.close{flex-shrink:0;width:28px;height:28px;border-radius:9999px;display:grid;place-items:center;font-size:15px;transition:background-color var(--_dur)}
.close:hover{background:color-mix(in oklab,var(--n-act) 14%,transparent)}
@media (prefers-reduced-motion:reduce){.n{animation:none}.act,.close{transition:none}}

/* Full width, centred (Roedy Mail's notice bar); narrow: the content wraps, the buttons stay at the end. */
.n{justify-content:center;min-height:36px;padding:4px 16px}
.n.closable{padding-right:44px}
.close{position:absolute;right:5px;top:50%;margin-top:-14px}
.body{text-align:center}
@media (max-width:600px){
.n{justify-content:flex-start;padding:6px 6px 6px 14px}
.n.closable{padding-right:6px}
.close{position:static;margin:0}
.body{flex:1;text-align:left}
.body .text{display:block}
.act{flex-shrink:1;max-width:40%;height:auto;min-height:28px;padding:4px 12px;white-space:normal;overflow-wrap:anywhere;text-align:center}
}
`;
