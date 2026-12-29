/**
 * Style sheet of the notification bell's shadow root, built from the design
 * tokens like the app switcher's (`styles.ts`): the page's tokens where it
 * sets them, the tokens' light or dark values (`.dark`) where it does not.
 * The panel looks like the switcher's menu (design variant A, approved on
 * 2026-11-28); below 640 px it is the frame's sheet, the list scrolling
 * between the head and the room at the bottom. On an enlarged page the number
 * of the new ones goes under a title that leaves it no room beside the buttons.
 */
import { BOTTOM_INSET, frameCss, layerCss, SR, TOGGLE } from './styles.ts';

/** The panel's list scrolls from this height on (px); the sheet's takes the room there is. */
export const LIST_MAX = 420;
/**
 * Height of what stands in place of the list (px): that of the tallest, the failed load with its title on two lines.
 * Loading, failing and trying again do not move the panel that way.
 */
const STATE_HEIGHT = 200;

const USED = ['--surface', '--surface2', '--mfg', '--hov', '--danger', '--sh1'] as const;

export const BELL_CSS = `
${frameCss(USED)}
button:disabled{cursor:default;opacity:.45}
${SR}

${TOGGLE}
.badge{position:absolute;top:2px;right:1px;min-width:19px;height:19px;padding:0 5px;border-radius:9999px;background:var(--_acc);color:var(--_accink);font-size:11px;font-weight:800;line-height:19px;text-align:center;box-shadow:0 0 0 2.5px var(--_surface);pointer-events:none;animation:snPop 260ms cubic-bezier(.2,1.2,.3,1)}
.badge[hidden]{display:none}

${layerCss('.badge')}
.pop{padding:16px 10px 10px;width:min(392px,calc(100% - 24px));max-height:calc(100% - 24px);flex-direction:column;overflow:hidden;border-radius:28px}
.pop:popover-open{display:flex}
.pop:not([popover]):not([hidden]){display:flex}
.pop.sheet{padding:0 10px calc(28px + ${BOTTOM_INSET})}
.sheet .grip{margin:0 -10px 4px}
.sheet .head{padding-right:6px}
.body{min-height:0;max-height:${LIST_MAX}px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
.sheet .body{padding:0}
.still .all{transition:none}
@media (prefers-reduced-motion:reduce){.toggle,.all{transition:none}}

.head{flex-shrink:0;display:flex;align-items:center;gap:10px;padding:2px 8px 8px 12px}
.title{margin:0;font-family:var(--_serif);font-size:18px;font-weight:400;line-height:1.3}
.pill{background:var(--_accsoft);color:var(--_deep);font-size:12px;font-weight:800;padding:3px 9px;border-radius:9999px;white-space:nowrap}
.pill[hidden]{display:none}
.acts{margin-left:auto;display:flex;gap:2px}
.large .head{position:relative;flex-wrap:wrap;row-gap:4px;min-height:46px;padding-right:92px}
.large .acts{position:absolute;inset:2px 8px 8px auto;align-items:center}
.large .sheet .acts{right:6px}
.ib{width:36px;height:36px;border-radius:9999px;display:grid;place-items:center;color:var(--_mfg);font-size:19px;transition:background-color var(--_dur)}
@media (hover:hover){.ib:not(:disabled):hover{background:var(--_hov);color:var(--_fg)}}
.ib:not(:disabled):active{background:var(--_hov)}

.label{margin:0;font-size:12px;font-weight:800;color:var(--_mfg);padding:10px 12px 6px;letter-spacing:.02em}
.list{margin:0;padding:0;list-style:none}
.row{position:relative;display:flex;border-radius:18px;transition:background-color var(--_dur)}
.row:focus-within{background:var(--_hov)}
.open{flex:1;min-width:0;display:flex;gap:12px;padding:10px 12px;border-radius:18px;text-align:left;outline-offset:calc(-1px - var(--_ring-w))}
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
