/**
 * A push message as the hub's service worker shows it: title, text, icon,
 * `tag` (replaces an earlier message of the same notification) and
 * `data.url`, which a click opens – the notification's link (an app's below
 * its prefix) or the hub's home page. Without a DOM dependency, so that the
 * service worker and the tests use the same rules.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/push-message.ts`) without
 * the messages to the app's windows.
 */

/** Target without a link (like `push::START_PATH` on the server): the home page with the bell. */
export const START_PATH = '/hub/start';

export interface PushPayload {
  title: string;
  body: string;
  icon?: string;
  tag?: string;
  url: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Stand-in origin: `safePath` only checks that a path stays on whichever origin it resolves against. */
const BASE = 'https://hub.invalid';

/** C0 controls and DEL: the URL parser drops tab and newlines, so "/\t/host" would become "//host". */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * A path on the hub's origin from `data.url`: only "/…" (not "//…", with a
 * scheme, a backslash or control characters), otherwise `/hub/start` – a
 * message must not lead off the origin. Beyond the textual rules, the path
 * must also resolve to the same origin (defence in depth for parser quirks).
 */
export function safePath(url: unknown): string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return START_PATH;
  if (CONTROL.test(url)) return START_PATH;
  try {
    return new URL(url, BASE).origin === BASE ? url : START_PATH;
  } catch {
    return START_PATH;
  }
}

/**
 * Reads the hub's JSON message. Without a title or when it is not readable,
 * `fallbackTitle` applies (the browser requires a visible notification for
 * every push).
 */
export function parsePush(raw: string | null | undefined, fallbackTitle: string): PushPayload {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const extra = record.data && typeof record.data === 'object' ? (record.data as Record<string, unknown>) : {};
  const payload: PushPayload = {
    title: text(record.title) || fallbackTitle,
    body: text(record.body),
    url: safePath(extra.url),
  };
  // The same rules as the link: an icon must not be fetched from another host.
  const icon = text(record.icon);
  if (icon && safePath(icon) === icon) payload.icon = icon;
  const tag = text(record.tag);
  if (tag) payload.tag = tag;
  return payload;
}
