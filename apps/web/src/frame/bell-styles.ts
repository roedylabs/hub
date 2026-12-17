/**
 * Style sheet of the notification bell's shadow root, built from the design
 * tokens like the app switcher's (`styles.ts`): the page's tokens where it
 * sets them, the tokens' light or dark values (`.dark`) where it does not.
 * The panel looks like the switcher's menu (design variant A, approved on
 * 2026-11-28); below 640 px it is Roedy Webmail's bottom sheet: edge to edge
 * over a scrim of its own, square at the bottom, a hairline and its shadow
 * upward and its colour carried on below it (`--sheet-sh`), the grab handle
 * on top, the list scrolling between the head and the room at the bottom.
 */
import { ACCENTS, DEFAULT_ACCENT, EASINGS, FONT_SANS, FONT_SERIF, KEYFRAMES } from '@roedy/tokens';
import { modeVars } from './styles.ts';

/** Narrower than this, the panel is a sheet at the bottom (px). */
export const SHEET_BELOW = 640;
/** The panel's list scrolls from this height on (px); the sheet's takes the room there is. */
export const LIST_MAX = 420;
/**
 * Height of what stands in place of the list (px): that of the tallest, the failed load with its title on two lines.
 * Loading, failing and trying again do not move the panel that way.
 */
const STATE_HEIGHT = 200;

const USED = [
  '--surface',
  '--surface2',
  '--sunken',
  '--pop',
  '--fg',
  '--mfg',
  '--hov',
  '--bd',
  '--danger',
  '--sh1',
  '--sh3',
  '--scrim',
  '--sheet-sh',
  '--grab',
] as const;

export const BELL_CSS = `
:host{display:inline-block;vertical-align:middle;line-height:normal}
:host([hidden]){display:none}
.root{${modeVars('light', USED)}--_acc:var(--acc,${ACCENTS[DEFAULT_ACCENT].base});--_accink:var(--accink,${ACCENTS[DEFAULT_ACCENT].ink});--_dur:var(--dur,220ms);--_glide:var(--ease-glide,${EASINGS['--ease-glide']});--_serif:var(--font-serif,${FONT_SERIF});--_sans:var(--font-sans,${FONT_SANS});color-scheme:light;color:var(--_fg);font-family:var(--_sans);font-size:16px;-webkit-font-smoothing:antialiased}
.root.dark{${modeVars('dark', USED)}color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
button,a{font:inherit;color:inherit;text-decoration:none;background:none;border:0;margin:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:disabled{cursor:default;opacity:.45}
.icon{width:1em;height:1em;flex-shrink:0;display:block}
:focus{outline:none}
:focus-visible{outline:2px solid var(--_acc);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}

.toggle{position:relative;width:40px;height:40px;border-radius:9999px;display:grid;place-items:center;color:var(--_mfg);font-size:20px;transition:background-color var(--_dur),color var(--_dur)}
.toggle[aria-expanded="true"]{background:var(--_accsoft);color:var(--_deep)}
@media (hover:hover){.toggle:hover{background:var(--_hov);color:var(--_fg)}}
.toggle:active{background:var(--_hov)}
.badge{position:absolute;top:2px;right:1px;min-width:19px;height:19px;padding:0 5px;border-radius:9999px;background:var(--_acc);color:var(--_accink);font-size:11px;font-weight:800;line-height:19px;text-align:center;box-shadow:0 0 0 2.5px var(--_surface);pointer-events:none;animation:snPop 260ms cubic-bezier(.2,1.2,.3,1)}
.badge[hidden]{display:none}

.pop{position:fixed;inset:auto;margin:0;border:0;padding:16px 10px 10px;width:min(392px,calc(100vw - 24px));max-height:calc(100vh - 24px);flex-direction:column;overflow:hidden;border-radius:28px;background:var(--_pop);color:var(--_fg);box-shadow:0 0 0 1px var(--_bd),var(--_sh3);cursor:default;animation:snPop 260ms cubic-bezier(.2,1.2,.3,1)}
.pop[hidden]{display:none}
.pop:popover-open{display:flex}
.pop:not([popover]):not([hidden]){display:flex}
.pop.sheet{left:0;right:0;bottom:0;top:auto;width:auto;max-height:calc(100% - 48px);border-radius:28px 28px 0 0;padding:8px 10px calc(28px + env(safe-area-inset-bottom,0px));box-shadow:var(--_sheet-sh);touch-action:pan-y;animation:glide 500ms var(--_glide)}
.pop::backdrop,.scrim::backdrop{background:transparent}
.scrim{display:none;position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;border:0;padding:0;background:var(--_scrim);animation:snFade 400ms ease-out}
.scrim.sheet:popover-open{display:block}
.scrim.sheet:not([popover]):not([hidden]){display:block}
.grip{display:none}
.sheet .grip{display:grid;place-items:center;flex-shrink:0;align-self:stretch;height:24px;margin:-8px -10px 4px;touch-action:none;cursor:grab}
.grip::before{content:'';width:36px;height:5px;border-radius:9999px;background:var(--_grab)}
.sheet .head{padding-right:6px}
.body{min-height:0;max-height:${LIST_MAX}px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
.sheet .body{flex:1;max-height:none}
@keyframes snPop{${KEYFRAMES.snPop}}
@keyframes snFade{${KEYFRAMES.snFade}}
@keyframes glide{from{transform:translateY(100%)}to{transform:none}}
.still .pop,.still .scrim,.still .badge{animation:none}
.still .all{transition:none}
@media (prefers-reduced-motion:reduce){.pop,.pop.sheet,.scrim,.badge{animation:none}.toggle,.all{transition:none}}

.head{flex-shrink:0;display:flex;align-items:center;gap:10px;padding:2px 8px 8px 12px}
.title{margin:0;font-family:var(--_serif);font-size:18px;font-weight:400;line-height:1.3}
.pill{background:var(--_accsoft);color:var(--_deep);font-size:12px;font-weight:800;padding:3px 9px;border-radius:9999px;white-space:nowrap}
.pill[hidden]{display:none}
.acts{margin-left:auto;display:flex;gap:2px}
.ib{width:36px;height:36px;border-radius:9999px;display:grid;place-items:center;color:var(--_mfg);font-size:19px;transition:background-color var(--_dur)}
@media (hover:hover){.ib:not(:disabled):hover{background:var(--_hov);color:var(--_fg)}}
.ib:not(:disabled):active{background:var(--_hov)}

.label{margin:0;font-size:12px;font-weight:800;color:var(--_mfg);padding:10px 12px 6px;letter-spacing:.02em}
.list{margin:0;padding:0;list-style:none}
.row{position:relative;display:flex;border-radius:18px;transition:background-color var(--_dur)}
.row:focus-within{background:var(--_hov)}
.open{flex:1;min-width:0;display:flex;gap:12px;padding:10px 12px;border-radius:18px;text-align:left;outline-offset:-2px}
.tile{position:relative;width:40px;height:40px;flex-shrink:0;border-radius:13px;display:grid;place-items:center;background:var(--_surface);box-shadow:var(--_sh1);font-size:20px;color:var(--_mfg)}
.tile img{display:block;width:66%;height:66%}
.tile.security{color:var(--_danger)}
.dot{position:absolute;top:-2px;right:-2px;width:10px;height:10px;border-radius:50%;background:var(--_acc);box-shadow:0 0 0 2px var(--_pop)}
.text{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.line{display:flex;align-items:baseline;gap:8px}
.t{flex:1;min-width:0;font-size:14.5px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.unread .t{font-weight:800}
.time{flex-shrink:0;font-size:12px;font-weight:600;color:var(--_mfg);white-space:nowrap}
.b{font-size:13.5px;line-height:1.4;color:var(--_mfg);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.src{font-size:11.5px;font-weight:700;color:var(--_mfg)}
.remove{position:absolute;right:8px;top:6px;width:30px;height:30px;border-radius:9999px;display:grid;place-items:center;background:var(--_pop);box-shadow:var(--_sh1);color:var(--_mfg);font-size:16px;opacity:0;transition:opacity var(--_dur)}
.row:focus-within .remove{opacity:1}
.row:focus-within .time{visibility:hidden}
@media (hover:hover){.row:hover{background:var(--_hov)}.row:hover .remove{opacity:1}.row:hover .time{visibility:hidden}}
@media (hover:none){.remove{opacity:1}.time{margin-right:34px}.row .time{visibility:visible!important}}

.state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:${STATE_HEIGHT}px;padding:20px 16px 24px;text-align:center}
.art{width:52px;height:52px;border-radius:18px;display:grid;place-items:center;background:var(--_surface2);color:var(--_mfg);font-size:24px;margin-bottom:6px}
.s-title{margin:0;font-weight:800;font-size:15px}
.s-text{margin:0;font-size:13.5px;line-height:1.45;color:var(--_mfg)}
.btn{margin-top:10px;display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 16px;border-radius:9999px;background:var(--_accsoft);color:var(--_deep);font-size:14px;font-weight:800}
@media (hover:hover){.btn:hover{background:var(--_hov)}}

.all{flex-shrink:0;display:flex;align-items:center;justify-content:center;gap:8px;height:44px;margin:8px 6px 2px;border-radius:9999px;background:var(--_surface);box-shadow:var(--_sh1);font-size:14px;font-weight:800;white-space:nowrap;transition:transform 260ms cubic-bezier(.3,1.5,.5,1)}
.all[hidden]{display:none}
.all:active{transform:scale(.98)}
.all .icon{font-size:16px}
.sheet .all{height:48px;margin:10px 6px 0;background:var(--_surface2);box-shadow:none;font-size:14.5px}
.sheet .all .icon{font-size:17px}
`;
