/**
 * The hub's service worker, at the root of the origin (`/service-worker.js`,
 * scope `/`): it receives web push for the notifications of the hub and of
 * every app (`push`), shows them, opens their link on a click and passes a
 * subscription the browser renewed on to the hub. It has no `fetch` handler:
 * it never sees a request, so an app's pages – with their own worker under
 * their prefix (docs/app-contract.md › Namespaces in the browser) or without
 * one – load as before. It does not claim open pages either. The web app
 * registers it only when push is turned on (`#lib/push.svelte.ts`).
 *
 * Types from the `tsconfig.json` next to it (library `webworker`; the app's
 * project leaves the folder out, `pnpm check` checks it separately).
 *
 * Taken over from Roedy Mail (`apps/web/src/service-worker/index.ts`) without
 * the app shell, JMAP push for new mail and the messages to the app's windows.
 */
import { parsePush, safePath } from '#lib/push-message.ts';

const sw = self as unknown as ServiceWorkerGlobalScope;

// A new version takes over at once: it holds no state an old page could need.
sw.addEventListener('install', (event) => {
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener('push', (event) => {
  let raw: string | null;
  try {
    raw = event.data?.text() ?? null;
  } catch {
    raw = null;
  }
  const message = parsePush(raw, sw.location.host);
  const options: NotificationOptions = { body: message.body, data: { url: message.url } };
  if (message.icon) options.icon = message.icon;
  if (message.tag) options.tag = message.tag;
  event.waitUntil(sw.registration.showNotification(message.title, options));
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data: unknown = event.notification.data;
  const path = safePath(data && typeof data === 'object' ? (data as Record<string, unknown>).url : undefined);
  event.waitUntil(open(path));
});

// The browser renewed the subscription: the hub learns the new one for the session that subscribed (a signed-out
// browser gets 401 and stays without push until it is turned on again).
sw.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(renew(event.oldSubscription, event.newSubscription));
});

/** A window already showing `path` comes to the front, otherwise a new one opens. */
async function open(path: string): Promise<void> {
  const target = new URL(path, sw.location.origin).href;
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const same = windows.find((client) => client.url === target);
  if (same) {
    try {
      await same.focus();
      return;
    } catch {
      // Focus refused (hidden or frozen window): then a new window.
    }
  }
  await sw.clients.openWindow(target);
}

/** Reports the renewed subscription; without a new one, subscribes again with the old one's key. */
async function renew(old: PushSubscription | null, renewed: PushSubscription | null): Promise<void> {
  let subscription = renewed;
  const key = old?.options.applicationServerKey ?? null;
  if (!subscription && key) {
    subscription = await sw.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .catch(() => null);
  }
  if (!subscription) return;
  const body = JSON.stringify(subscription.toJSON());
  // A few attempts while the hub or the network is briefly away; a refused session (4xx) ends them. Beyond that the
  // page registers the browser again on its next start.
  for (const delay of RENEW_DELAYS_MS) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const response = await fetch('/api/v1/push/subscriptions', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body,
    }).catch(() => null);
    if (response && (response.ok || (response.status >= 400 && response.status < 500))) return;
  }
}

/** Waits before each attempt to report a renewed subscription (within the event's lifetime). */
const RENEW_DELAYS_MS = [0, 2_000, 10_000];
