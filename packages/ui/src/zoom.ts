/**
 * A page can show larger or smaller than it is laid out: "Font size" of the shared settings is the CSS `zoom` of
 * `<body>` (`--zoom` of `@roedy/tokens`). Two kinds of pixels meet then. The window's: `innerWidth`, a pointer's
 * `clientX` and what `getBoundingClientRect()` gives. The element's own: `offsetWidth`, `scrollTop` and every length
 * written as a style. Whoever reads the one and writes the other converts with the two functions here.
 *
 * Plain DOM without Svelte at runtime, so that the hub's frame (`frame.js`) uses them too (`@roedy/ui/zoom`): an app
 * without the tokens may zoom its page itself, or only a part of it.
 */

/** How many pixels of the window one pixel of `el` takes: its own `zoom` times that of all around it. */
export function zoomOf(el: Element): number {
  if (typeof el.currentCSSZoom === 'number') return el.currentCSSZoom;
  // Safari before 26.4 and WebKitGTK have only the style, for each element its own.
  let zoom = 1;
  for (let at: Element | null | undefined = el; at; at = at.parentElement ?? (at.parentNode as ShadowRoot | null)?.host)
    zoom *= Number(getComputedStyle(at).zoom) || 1;
  return zoom;
}

let own: boolean | undefined;

/**
 * Whether the browser gives rectangles in the element's own pixels already: Safari before 26.4 does. It has no
 * `currentCSSZoom`, but WebKitGTK has none either and gives the window's. So one element tells, once.
 */
function givesOwnPixels(): boolean {
  if (own !== undefined) return own;
  const probe = document.documentElement.appendChild(document.createElement('div'));
  // Whatever the styles of an app's page say.
  probe.style.cssText = 'all: initial; position: fixed; width: 1px; zoom: 10';
  own = probe.getBoundingClientRect().width < 5;
  probe.remove();
  return own;
}

/** Where `el` stands in the window, in its own pixels. */
export function rectOf(el: Element): Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'> {
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
  const zoom = typeof el.currentCSSZoom !== 'number' && givesOwnPixels() ? 1 : zoomOf(el);
  return {
    left: left / zoom,
    top: top / zoom,
    right: right / zoom,
    bottom: bottom / zoom,
    width: width / zoom,
    height: height / zoom,
  };
}
