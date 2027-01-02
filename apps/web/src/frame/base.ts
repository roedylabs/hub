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

/** The hub has refused a request in the name of an account, as someone else is signed in by now. */
export class AccountMismatch extends Error {}

const replacedListeners = new Set<(account: string) => void>();

/**
 * Calls `listener` with the ID of an account in whose place someone else is signed in, as soon as one part of the frame
 * finds out: each that shows it starts over then, so that all of them show the same person. Returns how to stop.
 */
export function onReplaced(listener: (account: string) => void): () => void {
  replacedListeners.add(listener);
  return () => void replacedListeners.delete(listener);
}

/** Tells everyone who may show `account` that someone else is signed in in its place. */
export function replaced(account: string): void {
  for (const listener of [...replacedListeners]) listener(account);
}

const languageListeners = new Set<() => void>();

/**
 * Calls `listener` whenever the hub starts to write in another language for the one who is signed in: names,
 * notifications and the like that came from it are in the one before. Who shows some asks for them once more, also in
 * place of a request on its way, and leaves them as they are until the answer, or if none comes. Returns how to stop.
 */
export function onNewLanguage(listener: () => void): () => void {
  languageListeners.add(listener);
  return () => void languageListeners.delete(listener);
}

/** Tells everyone that the hub writes in another language from now on: once for each time it does, not earlier. */
export function newLanguage(): void {
  for (const listener of [...languageListeners]) listener();
}

/**
 * A request to the hub with the session cookie, never from the browser's cache. With `account`, the one that is shown,
 * it is for that one alone (contract § 4.6): if someone else is signed in by now, the hub refuses it, everyone who shows
 * the account hears of it, and this throws `AccountMismatch`.
 */
export async function request(url: string, init: RequestInit = {}, account: string | null = null): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.method && init.method !== 'GET') headers['X-Requested-With'] = 'fetch';
  if (init.body) headers['Content-Type'] = 'application/json';
  if (account !== null) headers['X-Roedy-Account'] = account;
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers });
  if (account !== null && response.status === 409) {
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as { error?: unknown } | null;
    if (body?.error === 'account_mismatch') {
      replaced(account);
      throw new AccountMismatch();
    }
  }
  return response;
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
