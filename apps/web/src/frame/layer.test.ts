// The panel of the frame on a page that shows larger or smaller than it is laid out: an app follows "Font size" with
// the tokens, or zooms its page or a part of it itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zoomPage } from '@roedy/ui/testing';
import { ACCOUNT_CSS } from './account-styles.ts';
import { BELL_CSS } from './bell-styles.ts';
import { Layer } from './layer.ts';
import { CSS } from './styles.ts';

let undo: (() => void)[] = [];

/** The callbacks of the `ResizeObserver`s, each with what it watches. */
const watching = new Map<Element, () => void>();

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #run: () => void;
      constructor(run: () => void) {
        this.#run = run;
      }
      observe(el: Element) {
        watching.set(el, this.#run);
      }
      disconnect() {
        for (const [el, run] of watching) if (run === this.#run) watching.delete(el);
      }
    },
  );
  // In pixels of the window, at every zoom.
  vi.stubGlobal('innerHeight', 900);
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
});

afterEach(() => {
  for (const off of undo) off();
  undo = [];
  watching.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A button of the frame with its panel, 300 px wide and 400 px high. */
function frame() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
  const button = root.appendChild(document.createElement('button'));
  const panel = root.appendChild(document.createElement('div'));
  const body = panel.appendChild(document.createElement('div'));
  Object.defineProperty(panel, 'offsetWidth', { value: 300 });
  const layer = new Layer({ host, root, button, panel, body, gap: 14, over: 6, build: () => {}, height: () => 400 });
  layer.connect();
  undo.push(() => layer.disconnect());
  const zoom = (value: number) => undo.push(zoomPage(value));
  /** Opens the panel at the button, 40 px large at this place in the page's own pixels. */
  const open = (x: number, y: number, shown = 1) => {
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(x * shown, y * shown, 40 * shown, 40 * shown),
    );
    layer.close();
    layer.show(undefined, () => {});
    return [panel.style.left, panel.style.top, panel.style.bottom, panel.style.maxHeight];
  };
  return { layer, root, button, panel, zoom, open };
}

describe('the panel of the frame on a zoomed page', () => {
  it('opens at its button and stays in the window', () => {
    const { zoom, open } = frame();
    expect(open(1000, 18)).toEqual(['746px', '72px', 'auto', '816px']);
    // The window is 960 px wide and 720 px high in the page's own pixels.
    zoom(1.25);
    expect(open(800, 18, 1.25)).toEqual(['546px', '72px', 'auto', '636px']);
    // Never closer than 12 px to the window's edge, and above the button where there is more room.
    expect(open(918, 18, 1.25)[0]).toBe('648px');
    expect(open(800, 600, 1.25)).toEqual(['546px', 'auto', '134px', '574px']);
  });

  it('lies on whole pixels, on a zoomed page exactly at its button', () => {
    const { zoom, open } = frame();
    expect(open(800.4, 18.4)).toEqual(['546px', '72px', 'auto', '815px']);
    expect(open(800.4, 600.4)[2]).toBe('314px');
    zoom(1.25);
    const [left, top] = open(800.4, 18.4, 1.25).map(parseFloat);
    expect(left).toBeCloseTo(546.4);
    expect(top).toBeCloseTo(72.4);
    expect(parseFloat(open(800.4, 600.4, 1.25)[2]!)).toBeCloseTo(133.6);
  });

  it('goes with its button when the page is zoomed while it is open, and not once it is closed', () => {
    const { layer, button, panel, zoom, open } = frame();
    expect(open(1000, 18)[0]).toBe('746px');
    zoom(1.25);
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(1000, 22.5, 50, 50));
    watching.get(document.body)!();
    expect([panel.style.left, panel.style.top]).toEqual(['546px', '72px']);
    layer.close();
    expect(watching.size).toBe(0);
  });

  it('is the sheet by the window’s width, whatever the zoom, and gives its styles the zoom for the phone’s inset', () => {
    const { layer, root, zoom, open } = frame();
    const width = vi.spyOn(document.documentElement, 'clientWidth', 'get');
    open(100, 18);
    expect(root.style.getPropertyValue('--_zoom')).toBe('1');
    zoom(1.25);
    for (const [at, sheet] of [
      [640, false],
      [639, true],
      [700, false],
    ] as const) {
      width.mockReturnValue(at);
      window.dispatchEvent(new Event('resize'));
      expect(layer.sheet, `${at} px`).toBe(sheet);
    }
    expect(root.style.getPropertyValue('--_zoom')).toBe('1.25');
  });

  it('lets a message take more lines where the zoom leaves little room, also without its panel', () => {
    const { layer, root, zoom } = frame();
    const width = vi.spyOn(document.documentElement, 'clientWidth', 'get');
    const tight = (at: number) => {
      width.mockReturnValue(at);
      window.dispatchEvent(new Event('resize'));
      layer.still();
      return root.classList.contains('tight');
    };
    expect([350, 395, 640].map(tight)).toEqual([false, false, false]);
    // 360 px of the page are 396 px of the window.
    zoom(1.1);
    expect([350, 395, 396, 640].map(tight)).toEqual([true, true, false, false]);
    expect(root.style.getPropertyValue('--_zoom')).toBe('1.1');
    // An app that zooms more leaves as little in a larger window.
    zoom(2);
    expect([700, 720].map(tight)).toEqual([true, false]);
    zoom(0.92);
    expect(tight(320)).toBe(false);
    expect(ACCOUNT_CSS).toMatch(/\.tight \.toast \.text\{[^}]*white-space:normal/);
  });

  it('has no length of the window in its styles that is not the page’s', () => {
    for (const css of [CSS, BELL_CSS, ACCOUNT_CSS]) {
      expect(css).not.toMatch(/\d(vw|vh|dvh|svh|lvh)\b/);
      expect(css).toContain('env(safe-area-inset-bottom,0px)/var(--_zoom)');
      expect(css.replaceAll('env(safe-area-inset-bottom,0px)/var(--_zoom)', '')).not.toContain('env(');
    }
  });
});
