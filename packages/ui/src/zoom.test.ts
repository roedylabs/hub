import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomPage } from './testing/index.ts';
import { rectOf, zoomOf } from './zoom.ts';

let unzoom = () => {};

afterEach(() => {
  unzoom();
  unzoom = () => {};
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** An element with the rectangle the browser gives for it. */
function shown(x: number, y: number, width: number, height: number): HTMLElement {
  const el = document.body.appendChild(document.createElement('div'));
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(x, y, width, height));
  return el;
}

describe('zoomOf and rectOf', () => {
  it('leave everything as it is on a page that is not zoomed', () => {
    const el = shown(110, 220, 44, 22);
    expect(zoomOf(el)).toBe(1);
    expect(rectOf(el)).toEqual({ left: 110, top: 220, right: 154, bottom: 242, width: 44, height: 22 });
  });

  it('give the place in the window in the pixels of the zoomed element', () => {
    unzoom = zoomPage(1.25);
    const el = shown(100, 200, 50, 25);
    expect(zoomOf(el)).toBe(1.25);
    expect(rectOf(el)).toEqual({ left: 80, top: 160, right: 120, bottom: 180, width: 40, height: 20 });
  });

  it('go by the styles where the browser has no `currentCSSZoom`: its rectangles are in those pixels already', () => {
    // A zoomed page with a zoomed part, which holds an element of the frame with its button in the shadow root.
    const host = document.body
      .appendChild(document.createElement('main'))
      .appendChild(document.createElement('roedy-zoom-test'));
    const button = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('button'));
    const zooms = new Map<Element, string>([
      [document.body, '1.1'],
      [host, '1.5'],
    ]);
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (el) => ({ zoom: zooms.get(el) ?? '1' }) as unknown as CSSStyleDeclaration,
    );
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 200, 50, 25));
    expect(zoomOf(button)).toBeCloseTo(1.65);
    expect(rectOf(button)).toMatchObject({ left: 100, bottom: 225 });
  });
});
