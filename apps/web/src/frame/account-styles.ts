/**
 * Style sheet of the account menu's shadow root, built from the design tokens like the app switcher's (`styles.ts`):
 * the page's tokens where it sets them, the tokens' light or dark values (`.dark`) where it does not. The avatar is
 * that of the hub's header, the menu the hub's own (`Header` and `AccountMenu` of `@roedy/ui`, which the frame does
 * not load); below 640 px it is the frame's sheet, everything in it larger for the finger. The message below is the
 * hub's error toast (`Toast` there).
 */
import { avatarColors, KEYFRAMES, MOBILE_BP, PALETTE } from '@roedy/tokens';
import { AT_BUTTON, BOTTOM_INSET, frameCss, layerCss, owned, SR } from './styles.ts';

const USED = [
  '--cnv',
  '--surface',
  '--sunken',
  '--mfg',
  '--dim',
  '--hov',
  '--errfg',
  '--online',
  '--sh1',
  '--ink',
  '--inkfg',
  '--danger',
] as const;

/** The colours an avatar can have, the page's own where it sets them: `--_sage` and its ink `--_sage-ink`. */
const palette = Object.entries(PALETTE)
  .map(([name, [fill, ink]]) => `--_${name}:var(--${name},${fill});--_${name}-ink:var(--${name}-ink,${ink});`)
  .join('');

/** The soft tones of the avatar in the header, made of the person's colour, `--_av`, which the element sets. */
const softTones = (dark: boolean): string => {
  const { soft, softFg } = avatarColors('av', dark);
  return `--_avsoft:${owned(soft)};--_avsoftfg:${owned(softFg)};`;
};

export const ACCOUNT_CSS = `
${frameCss(USED)}
.root{${palette}${softTones(false)}}
.root.dark{${softTones(true)}}
${SR}

.me{position:relative;width:46px;height:46px;border-radius:9999px;display:grid;place-items:center;background:var(--_avsoft);color:var(--_avsoftfg);font-size:14px;font-weight:800;transition:box-shadow var(--_dur),transform var(--_dur)}
.me[aria-expanded="true"]{box-shadow:0 0 0 4px var(--_cnv),0 0 0 6px var(--_acc)}
@media (hover:hover){.me:hover{transform:scale(1.05)}}
.me .face{width:100%;height:100%;border-radius:inherit;display:grid;place-items:center}
.me.none{background:var(--_sunken);color:var(--_mfg);font-size:20px}
.face img{display:block;width:100%;height:100%;border-radius:inherit;object-fit:cover}
.online{position:absolute;right:1px;bottom:1px;width:12px;height:12px;border-radius:9999px;background:var(--_online);border:2.5px solid var(--_cnv)}
.none .online{display:none}
@media (max-width:${MOBILE_BP - 0.02}px){.me{width:44px;height:44px}.me[aria-expanded="true"]{box-shadow:none}.me:hover{transform:none}.online{right:0;bottom:0}}

.toast{display:none;position:fixed;inset:auto;left:50%;bottom:calc(32px + ${BOTTOM_INSET});width:max-content;max-width:calc(100% - 32px);margin:0;border:0;padding:10px 20px 10px 10px;align-items:center;gap:12px;overflow:visible;border-radius:9999px;background:var(--_ink);color:var(--_inkfg);box-shadow:0 20px 40px -12px rgba(43,34,28,.5);transform:translateX(-50%);animation:snToast 420ms cubic-bezier(.2,1.4,.3,1) both}
.toast:popover-open{display:flex}
.toast:not([popover]):not([hidden]){display:flex}
.toast .tile{width:32px;height:32px;flex-shrink:0;border-radius:11px;transform:rotate(-6deg);background:var(--_danger);color:var(--_inkfg);display:grid;place-items:center;font-size:17px}
.toast .text{min-width:0;font-size:14.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:${MOBILE_BP - 0.02}px){.toast{bottom:calc(24px + ${BOTTOM_INSET});max-width:calc(100% - 24px)}}
.large .toast .text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;line-clamp:4;line-height:1.3;white-space:normal;text-wrap:balance}
@keyframes snToast{${KEYFRAMES.snToast}}

${layerCss('.toast')}
.pop{padding:10px;width:340px;max-width:calc(100% - 24px);max-height:calc(100% - 24px);overflow:auto;overscroll-behavior:contain;border-radius:30px}
.pop.sheet{max-width:none}
.body{display:contents}

.card{border-radius:22px;background:var(--_accsoft);padding:22px 18px 18px;display:flex;flex-direction:column;align-items:center;text-align:center}
.card .face{overflow:hidden;width:72px;height:72px;border-radius:24px;background:var(--_av);color:var(--_av-ink);display:grid;place-items:center;font-size:24px;font-weight:800;box-shadow:inset 0 -3px 0 rgba(0,0,0,.08),var(--_sh1);transform:rotate(-6deg)}
.card .face img{border-radius:0}
.name,.email{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.name{margin-top:14px;font-family:var(--_serif);font-size:20px;line-height:1.25}
.email{margin-top:2px;font-size:14px;color:var(--_deep)}
.manage{margin-top:14px;height:40px;display:inline-flex;align-items:center;padding:0 18px;border-radius:9999px;background:var(--_surface);font-size:14px;font-weight:800;box-shadow:var(--_sh1);transition:transform var(--_dur)}
@media (hover:hover){${AT_BUTTON} .manage:hover{transform:translateY(-2px)}}

.rows{padding-top:8px;display:flex;flex-direction:column;gap:2px}
.row{min-height:52px;display:flex;align-items:center;gap:12px;padding:0 6px 0 14px;border-radius:18px;font-size:14.5px;font-weight:600;text-align:left}
.row[hidden]{display:none}
.row .icon{font-size:19px;color:var(--_mfg)}
.label{flex:1}
.go{padding:0 14px;font-weight:700;outline-offset:calc(-1*var(--_ring-w));transition:background-color var(--_dur)}
.go .icon + .label + .icon{font-size:18px;color:var(--_dim)}
.out,.out .icon{color:var(--_errfg)}
@media (hover:hover){${AT_BUTTON} .go:hover{background:var(--_hov)}}
.go:active{background:var(--_hov)}

.seg{display:flex;gap:2px;padding:3px;border-radius:9999px;background:var(--_sunken);box-shadow:inset 0 0 0 1px var(--_bd);flex-shrink:0}
.seg button{height:34px;min-width:40px;padding:0 10px;border-radius:9999px;color:var(--_mfg);display:grid;place-items:center;font-size:17px;transition:background-color var(--_dur),color var(--_dur)}
.seg button:focus-visible{z-index:1}
.seg .icon{font-size:inherit;color:inherit}
.seg [aria-checked="true"]{background:var(--_accsoft);color:var(--_deep);box-shadow:inset 0 0 0 1.5px color-mix(in oklab,var(--_acc) 70%,transparent),var(--_sh1)}
.seg .code{font-size:12.5px;font-weight:800;letter-spacing:.04em}

.msg{margin:0;padding:14px 14px 0;font-size:14px;line-height:1.45;color:var(--_mfg)}

.sheet .card{border-radius:30px;padding:24px 18px 20px}
.sheet .name{font-size:21px}
.sheet .email{font-size:14.5px}
.sheet .manage{height:44px;padding:0 20px;font-size:14.5px}
.sheet .row{min-height:56px;gap:14px;font-size:15.5px;font-weight:700}
.sheet .go{min-height:54px}
.sheet .row .icon{font-size:20px}
.sheet .go .icon + .label + .icon{font-size:19px}
.sheet .seg button{height:38px;min-width:44px;font-size:18px}
.sheet .seg .icon{font-size:inherit}
.sheet .seg .code{font-size:13px}

@media (prefers-reduced-motion:reduce){.me,.manage,.go,.seg button{transition:none}}
`;
