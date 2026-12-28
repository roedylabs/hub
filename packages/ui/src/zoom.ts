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
  // Safari before 26.4 has only the style, for each element its own.
  let zoom = 1;
  for (let at: Element | null | undefined = el; at; at = at.parentElement ?? (at.parentNode as ShadowRoot | null)?.host)
    zoom *= Number(getComputedStyle(at).zoom) || 1;
  return zoom;
}

/** Where `el` stands in the window, in its own pixels. */
export function rectOf(el: Element): Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'> {
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
  // Safari before 26.4 gives the rectangle in these pixels already; it has no `currentCSSZoom` either.
  const zoom = typeof el.currentCSSZoom === 'number' ? el.currentCSSZoom : 1;
  return {
    left: left / zoom,
    top: top / zoom,
    right: right / zoom,
    bottom: bottom / zoom,
    width: width / zoom,
    height: height / zoom,
  };
}
