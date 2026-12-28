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

  it.each([
    { browser: 'Safari before 26.4', gives: 'the element’s own pixels', shows: 1, left: 100, bottom: 225 },
    { browser: 'WebKitGTK', gives: 'the window’s pixels', shows: 10, left: 100 / 1.65, bottom: 225 / 1.65 },
  ])('go by the styles in $browser, which has no `currentCSSZoom` and gives $gives', async (one) => {
    // Any other element, one pixel wide and ten times as large.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, one.shows, 0));
    vi.resetModules();
    const { rectOf, zoomOf } = await import('./zoom.ts');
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
    button.getBoundingClientRect = () => new DOMRect(100, 200, 50, 25);
    expect(zoomOf(button)).toBeCloseTo(1.65);
    const { left, bottom } = rectOf(button);
    expect([left, bottom]).toEqual([expect.closeTo(one.left), expect.closeTo(one.bottom)]);
    // Nothing is left in the page.
    expect(document.documentElement.children).toHaveLength(2);
  });
});
