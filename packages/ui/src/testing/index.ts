/**
 * Test helpers for the apps' and the package's tests (`@roedy/ui/testing`):
 * pointer gestures and a zoomed page in jsdom, WCAG contrast, the contrasts of
 * an app's colour and axe-core. Not part of an app's bundle.
 */
export * from './accent.ts';
export * from './axe.ts';
export * from './contrast.ts';
export * from './pointer.ts';

/**
 * A zoomed page ("Font size" of the shared settings) for tests of what measures and places in jsdom, which knows
 * neither `zoom` nor a layout: the tests give rectangles, pointers and the window's size in pixels of the window, as a
 * browser would, and expect what is written in the page's own. From now on every element shows `zoom` times as large as
 * it is laid out; the return value ends it.
 */
export function zoomPage(zoom: number): () => void {
  Object.defineProperty(Element.prototype, 'currentCSSZoom', { configurable: true, get: () => zoom });
  return () => void Reflect.deleteProperty(Element.prototype, 'currentCSSZoom');
}
