// The panel of the frame on a page that shows larger or smaller than it is laid out: an app follows "Font size" with
// the tokens, or zooms its page or a part of it itself. And as the sheet, in which the keyboard goes round.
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

/** A button of the frame with its panel, 300 px wide and 400 px high, and what is in it. */
function frame(content = '', joined = false) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
  const button = root.appendChild(document.createElement('button'));
  const panel = root.appendChild(document.createElement('div'));
  const body = panel.appendChild(document.createElement('div'));
  body.innerHTML = content;
  Object.defineProperty(panel, 'offsetWidth', { value: 300 });
  const place = { gap: 14, over: 6, joined, height: () => 400 };
  const layer = new Layer({ host, root, button, panel, body, ...place, build: () => {} });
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

  it('knows how far the page is enlarged also without its panel', () => {
    const { layer, root, zoom } = frame();
    for (const by of [1.1, 0.92, 1]) {
      zoom(by);
      layer.still();
      expect(root.style.getPropertyValue('--_zoom')).toBe(String(by));
    }
  });

  it('gives what does not fit one line more of them: a message up to four, the bell’s head a second', () => {
    const rule = (css: string, selector: string) => css.split(`\n${selector}{`)[1]?.split('}')[0];
    expect(rule(ACCOUNT_CSS, '.toast .text')).toMatch(/line-clamp:4/);
    // Also in an app whose header, around the frame, keeps its own texts to one line; the name and address too.
    for (const text of ['.toast .text', '.name,.email'])
      expect(rule(ACCOUNT_CSS, text)).toContain('white-space:normal');
    expect(rule(BELL_CSS, '.head')).toContain('flex-wrap:wrap');
  });

  it('has no length of the window in its styles that is not the page’s', () => {
    for (const css of [CSS, BELL_CSS, ACCOUNT_CSS]) {
      expect(css).not.toMatch(/\d(vw|vh|dvh|svh|lvh)\b/);
      expect(css).toContain('env(safe-area-inset-bottom,0px)/var(--_zoom)');
      expect(css.replaceAll('env(safe-area-inset-bottom,0px)/var(--_zoom)', '')).not.toContain('env(');
    }
  });
});

describe('the keyboard in the sheet', () => {
  const STOPS = `<button>One</button><button disabled>Off</button><a href="#two">Two</a><a>No link</a>
    <button hidden>Gone</button><p hidden><a href="#gone">Gone with this</a></p>
    <button tabindex="-1">Between</button><button>Three</button>`;
  const width = (value: number) => vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(value);
  beforeEach(() => void width(390));

  /** The sheet, open with the focus on it, and what the keyboard does in it. */
  function sheet(content = STOPS) {
    const { layer, root, panel } = frame(content);
    layer.show(undefined, () => panel.focus());
    const { activeElement } = root.getRootNode() as ShadowRoot;
    expect(activeElement).toBe(panel);
    const focused = () => (root.getRootNode() as ShadowRoot).activeElement as HTMLElement | null;
    /** Presses Tab where the focus is; returns whether the browser is left to move it. */
    const press = (init: KeyboardEventInit = {}) =>
      (focused() ?? document.activeElement!).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true, ...init }),
      );
    /** What gets the focus with this many of them. */
    const walk = (steps: number, shiftKey = false) =>
      Array.from({ length: steps }, () => {
        expect(press({ shiftKey })).toBe(false);
        return focused()?.textContent;
      });
    const between = [...panel.querySelectorAll('button')].find((button) => button.textContent === 'Between')!;
    return { layer, panel, focused, press, walk, between };
  }

  it('goes round with Tab and Shift+Tab, past what cannot have the focus', () => {
    const { panel, walk, between } = sheet();
    expect(walk(4)).toEqual(['One', 'Two', 'Three', 'One']);
    expect(walk(4, true)).toEqual(['Three', 'Two', 'One', 'Three']);
    // From the sheet itself, which is no stop, back to the last one.
    panel.focus();
    expect(walk(1, true)).toEqual(['Three']);
    // Where only the arrow keys lead, as in a radio group, it goes on from there.
    between.focus();
    expect(walk(1)).toEqual(['Three']);
    between.focus();
    expect(walk(1, true)).toEqual(['Two']);
  });

  it('keeps the focus also with nothing in the sheet that could have it', () => {
    const { panel, press, focused } = sheet('<p>Loading …</p>');
    expect(press()).toBe(false);
    expect(focused()).toBe(panel);
  });

  it('leaves the browser’s own shortcuts alone, and what someone else has taken', () => {
    const { panel, press, focused } = sheet();
    expect(press({ ctrlKey: true })).toBe(true);
    expect(press({ metaKey: true })).toBe(true);
    panel.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    press();
    expect(focused()).toBe(panel);
  });

  it('gets the focus back from nowhere, but not from under a dialog over the sheet', () => {
    const { layer, press, focused } = sheet();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    focused()!.blur();
    expect(document.activeElement).toBe(document.body);
    expect(press()).toBe(true);
    expect(focused()).toBeNull();
    dialog.remove();
    expect(press()).toBe(false);
    expect(focused()).toHaveTextContent('One');
    focused()!.blur();
    layer.close();
    // Closed, it hears of no key any more.
    expect(press()).toBe(true);
  });

  it('is modal only as the sheet: at its button Tab goes on into the page', () => {
    const { layer, panel, press } = sheet();
    expect(panel).toHaveAttribute('aria-modal', 'true');
    width(1024);
    dispatchEvent(new Event('resize'));
    expect(layer.open).toBe(true);
    expect(panel).not.toHaveAttribute('aria-modal');
    expect(press()).toBe(true);
    width(390);
    dispatchEvent(new Event('resize'));
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(press()).toBe(false);
  });

  it('takes the focus from its button when the window becomes narrow, and from nothing else', () => {
    const { layer, root, button, panel } = frame(STOPS, true);
    const shadow = root.getRootNode() as ShadowRoot;
    const turn = (to: number) => {
      width(to);
      dispatchEvent(new Event('resize'));
    };
    turn(1024);
    layer.show(undefined, () => button.focus());
    expect(shadow.activeElement).toBe(button);
    turn(390);
    expect(layer.open).toBe(true);
    expect(shadow.activeElement).toBe(panel);
    // Back at its button it keeps it.
    turn(1024);
    expect(layer.open).toBe(true);
    expect(shadow.activeElement).toBe(panel);

    const one = panel.querySelector('button')!;
    one.focus();
    turn(390);
    expect(shadow.activeElement).toBe(one);
    turn(1024);

    // A dialog over the panel has it.
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    const answer = dialog.appendChild(document.createElement('button'));
    answer.focus();
    turn(390);
    expect(layer.open).toBe(true);
    expect(document.activeElement).toBe(answer);
    dialog.remove();
    turn(1024);

    layer.close();
    button.focus();
    turn(390);
    expect(shadow.activeElement).toBe(button);
  });
});
