/**
 * SvelteKit's hook for errors on the way to a page, for one kind of them: a file of the page did not load. Every page
 * has its own, fetched when it opens for the first time. Without them the router shows "Something went wrong" at its
 * address, where nothing would ever load by itself.
 *
 * - The connection is lost: the page that is still open says so ("No connection"), and the one asked for opens as soon
 *   as the hub answers again. Where no page says it, as on "Access denied" or before the first one shows, the offline
 *   page takes its place (`+error.svelte`), which does the same.
 * - The hub is there: only this request had no answer, or the file is gone, as after an update. The router sees most of
 *   those by itself (`/_hub/version.json`), but not while the hub starts anew. The page opens with a full load.
 *
 * Always with a full load: some browsers do not ask again for a module that has failed, and after an outage the hub may
 * be another version, whose files have other names. A page that was opened that way is not loaded again for the same
 * reason: what is missing then stays missing, and the error shows.
 */
import { navigating } from '$app/state';
import type { HandleClientError } from '@sveltejs/kit/hooks';
import { appFetch, NET_PROBE_MS, network, Reconnect } from '@roedy/ui';

/** The errors of files that did not load: Vite reports each (`vite:preloadError`) before the router gets it. */
const missing = new WeakSet<WeakKey>();
addEventListener('vite:preloadError', (event) => {
  missing.add((event as Event & { payload: Error }).payload);
});

export const handleError: HandleClientError = async ({ kind, error, event: { url } }) => {
  if (kind !== 'unknown') return;
  console.error(error);
  if (!missing.has(error as WeakKey)) return;
  const { to } = navigating;
  // The first page of the tab
  if (!to) return (await network.failed(url)) ? undefined : { offline: true };
  /** There was no answer in time, although the hub is there. */
  let late = false;
  // Until somebody goes elsewhere, as with the browser's Back.
  while (navigating.to === to) {
    const { returns } = network;
    const there = await answers(url);
    if (navigating.to !== to) return;
    if (there) return load(url);
    if (network.offline) {
      // Every page shows "No connection" in its own words when the browser reports this, which it has not done.
      dispatchEvent(new Event('offline'));
      if (!Reconnect.anyOpen) return { offline: true };
      await returned();
    } else if (network.returns === returns) {
      // The answer is an error, the hub's or that of a proxy while the hub starts, or only this request had none. One
      // that hung, on a connection that is gone maybe, goes out once more.
      if (there === false || late) return;
      late = true;
    }
  }
};

/**
 * Whether the hub has the page at `url`, `undefined` without an answer in time. Without any `network` knows then if the
 * connection is lost. If that comes back meanwhile, the request may be from before and hang: it ends as well.
 */
async function answers(url: URL): Promise<boolean | undefined> {
  const ctrl = new AbortController();
  const limit = setTimeout(() => ctrl.abort(new DOMException('No answer', 'TimeoutError')), NET_PROBE_MS);
  // Not at once: it may be this one's own answer that brings the connection back.
  const stop = network.onReturn(() => void setTimeout(() => ctrl.abort()));
  try {
    return (await appFetch(url, { method: 'HEAD', cache: 'no-store', signal: ctrl.signal })).ok;
  } catch {
    return ctrl.signal.aborted ? undefined : false;
  } finally {
    clearTimeout(limit);
    stop();
  }
}

/** Settles once the connection is back. */
function returned(): Promise<void> {
  return new Promise((resolve) => {
    const stop = network.onReturn(() => {
      stop();
      resolve();
    });
  });
}

/** Never settles: the page there is now stays until the new one takes its place. */
function load(url: URL): Promise<never> {
  // After a step back or forward the address is already the page's, and with a `#` in it nothing would load.
  if (url.href === location.href) location.reload();
  else location.assign(url);
  return new Promise(() => {});
}
