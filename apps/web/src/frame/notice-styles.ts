/**
 * Style sheet of the notice bar's shadow root, built from the design tokens
 * like the app switcher's (`styles.ts`): the page's tokens where it sets
 * them, the tokens' light or dark values (`.dark`) where it does not.
 *
 * The tones of Roedy Mail's notice bar (`apps/web/src/lib/shell.ts` ›
 * `ANN_TONES`): accent, soft, dark and warning, each with its text, the
 * fainter text of the description and the link's background.
 */
import { DEFAULT_ACCENT, FONT_SANS, KEYFRAMES, MOBILE_BP, PALETTE, SOFTMFG_SHARE } from '@roedy/tokens';
import { modeVars, ringCss } from './styles.ts';

const USED = ['--surface', '--fg', '--ink', '--inkfg', '--danger', '--shade'] as const;

/**
 * Background, text and description per tone (Mail's `ANN_TONES`), and how much of the text's colour the link's
 * background takes, at rest and under the pointer: in the warning tone less, and the dark `--shade` under the pointer,
 * its description closer to the text, so that all of it keeps WCAG AA contrast. The preview on Administration › Banner
 * draws with them too (`toneColors`).
 */
export const TONES = {
  accent: ['var(--_acc)', 'var(--_accink)', 'color-mix(in oklab, var(--_accink) 78%, var(--_acc))', '14%', '22%'],
  soft: [
    'var(--_accsoft)',
    'var(--_fg)',
    `color-mix(in oklab, var(--_fg) ${SOFTMFG_SHARE}%, var(--_accsoft))`,
    '14%',
    '22%',
  ],
  dark: ['var(--_ink)', 'var(--_inkfg)', 'color-mix(in oklab, var(--_inkfg) 72%, var(--_ink))', '14%', '22%'],
  warning: [
    'var(--_danger)',
    'var(--_surface)',
    'color-mix(in oklab, var(--_surface) 92%, var(--_danger))',
    '10%',
    '14%',
  ],
} as const;

export type Tone = keyof typeof TONES;
export const TONE_NAMES = Object.keys(TONES) as Tone[];

const tones = Object.entries(TONES)
  .map(
    ([name, [bg, ink, sub, link, over]]) =>
      `.n.${name}{--n-bg:${bg};--n-ink:${ink};--n-sub:${sub};--n-link:${link};--n-over:${over}}`,
  )
  .join('');

/** The text's colour, or `other`, at `share` over the tone's background: the link and the close button. */
const tint = (share: string, other = 'var(--n-ink)') => `color-mix(in oklab,${other} ${share},transparent)`;

export const NOTICE_CSS = `
:host{display:block;line-height:normal}
:host([hidden]){display:none}
.root{${modeVars('light', USED)}--_acc:var(--acc,${PALETTE[DEFAULT_ACCENT][0]});--_accink:var(--accink,${PALETTE[DEFAULT_ACCENT][1]});--_dur:var(--dur,220ms);--_sans:var(--font-sans,${FONT_SANS});color-scheme:light;font-family:var(--_sans);font-size:16px;-webkit-font-smoothing:antialiased}
.root.dark{${modeVars('dark', USED)}color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
button,a{font:inherit;color:inherit;text-decoration:none;background:none;border:0;margin:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.icon{width:1em;height:1em;flex-shrink:0;display:block}
${ringCss('currentColor')}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}

.list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
${tones}
.n{position:relative;display:flex;align-items:center;min-height:36px;padding:4px 44px;background:var(--n-bg);color:var(--n-ink);font-size:14px;line-height:1.4;animation:snFade 240ms ease-out}
@keyframes snFade{${KEYFRAMES.snFade}}
.body{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:3px 10px;text-align:center;overflow-wrap:anywhere}
.head{min-width:0;display:inline-flex;align-items:center;gap:8px}
.head .icon{font-size:17px}
.title{min-width:0;font-weight:800}
.text{min-width:0;font-weight:600;color:var(--n-sub)}
.act{max-width:100%;display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:4px 12px;border-radius:9999px;background:${tint('var(--n-link)')};font-weight:800;transition:background-color var(--_dur)}
.act .icon{font-size:14px}
.close{position:absolute;right:5px;top:calc(50% - 14px);width:28px;height:28px;border-radius:9999px;display:grid;place-items:center;font-size:16px;transition:background-color var(--_dur)}
@media (hover:hover){.act:hover{background:${tint('var(--n-over)')}}.close:hover{background:${tint('14%')}}.warning :is(.act,.close):hover{background:${tint('var(--n-over)', 'var(--_shade)')}}}
@media (prefers-reduced-motion:reduce){.n{animation:none}.act,.close{transition:none}}

/* The phone: title, text and link one below the other, the close button in the corner. */
@media (max-width:${MOBILE_BP - 0.02}px){
.n{padding:6px 42px 7px 14px}
.body{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;text-align:left}
.close{top:4px}
}
`;
