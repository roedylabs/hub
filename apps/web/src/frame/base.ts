/**
 * What the elements of the hub's frame (`frame.ts`) have in common besides their panel (`layer.ts`): the style sheet
 * in their shadow root, requests to the hub, the paths it answers with and the clicks on them. Plain DOM without
 * dependencies at runtime.
 */

import { ringWidths } from '@roedy/tokens';
import { zoomOf } from '@roedy/ui/zoom';

/** Who is signed in, their settings and the hub's links (contract § 6). */
export const SESSION_URL = '/api/v1/session';

/** Data older than this is fetched again when a panel opens. */
export const STALE_MS = 30_000;

/** The constructed style sheets, each shared by all elements with the same rules. */
const sheets = new Map<string, CSSStyleSheet>();

/**
 * Gives a shadow root its rules: as a constructed style sheet, which a strict CSP (no `style-src` at all) does not
 * block; as a `<style>` only where the browser cannot adopt one. The focus ring's width goes by how much the page is
 * zoomed when something gets the focus (`ringWidths()`): an app without the tokens zooms its page itself.
 */
export function adoptStyles(root: ShadowRoot, css: string): void {
  root.addEventListener('focusin', () => {
    const { '--ring-w': width } = ringWidths(zoomOf(root.host));
    root.querySelector<HTMLElement>('.root')?.style.setProperty('--_ring-w', width);
  });
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
    let sheet = sheets.get(css);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      sheets.set(css, sheet);
    }
    root.adoptedStyleSheets = [sheet];
  } else {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
}

/** A request to the hub with the session cookie, never from the browser's cache. */
export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.method && init.method !== 'GET') headers['X-Requested-With'] = 'fetch';
  if (init.body) headers['Content-Type'] = 'application/json';
  return fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers });
}

/**
 * A path on this origin, else `null`: one leading `/`, no `\` and no control characters – the URL parser drops tabs
 * and line breaks, so `/\n/host` would become `//host`, another origin.
 */
export function localPath(value: unknown): string | null {
  return typeof value === 'string' &&
    /^\/(?![/\\])/.test(value) &&
    !value.includes('\\') &&
    // eslint-disable-next-line no-control-regex -- control characters are what it looks for
    !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : null;
}

/** The hub's sign-in, which leads back to the page at `here`. */
export function signInPath(here: Location): string {
  return `/login?next=${encodeURIComponent(here.pathname + here.search + here.hash)}`;
}

/** A click that follows a link in this page; with a modifier key the browser opens a tab or window of its own. */
export function plainClick(event: MouseEvent): boolean {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
}
