/**
 * Live unread count for the notification bell (`bell.ts`): one stream per
 * browser, not per tab (docs/app-contract.md › Notification bell).
 *
 * The bells of all tabs on the hub's origin elect one tab with the Web
 * Locks API (`navigator.locks`, lock `roedy.hub.notifications`); that tab
 * keeps the Server-Sent Events of `GET /api/v1/notifications/stream` open
 * and passes every count on over a `BroadcastChannel` of the same name.
 * When it closes, the browser hands the lock to the next tab. Without Web
 * Locks or `BroadcastChannel` every tab keeps its own stream. Several apps
 * open in tabs would otherwise use up the six connections HTTP/1.1 allows
 * per origin.
 *
 * The stream ends with the session; the browser's own reconnect then gets
 * `401` and gives up, and the stream is tried again after a growing pause
 * ([`BACKOFF_MS`]), so that a new sign-in brings the count back.
 */

export const STREAM_URL = '/api/v1/notifications/stream';
/** Name of the lock and of the channel (contract § 3.6: the hub's namespace). */
export const LIVE_NAME = 'roedy.hub.notifications';
/** Pauses before the stream is tried again after it was refused, in ms. */
export const BACKOFF_MS = [5_000, 15_000, 60_000, 300_000] as const;

export type Listener = (unread: number) => void;

const listeners = new Set<Listener>();
let stop: (() => void) | null = null;

/** The count of an event's or a message's data, else `null`. */
export function parseUnread(data: unknown): number | null {
  const unread = (data as { unread?: unknown } | null)?.unread;
  return typeof unread === 'number' && Number.isInteger(unread) && unread >= 0 ? unread : null;
}

function emit(unread: number) {
  for (const listener of listeners) listener(unread);
}

interface Stream {
  close(): void;
}

/** The stream with its retries; `onUnread` for every count it brings. */
function openStream(onUnread: Listener): Stream {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let failures = 0;
  const connect = () => {
    timer = undefined;
    if (closed) return;
    const es = new EventSource(STREAM_URL);
    source = es;
    es.addEventListener('unread', (event) => {
      failures = 0;
      let data: unknown;
      try {
        data = JSON.parse((event as MessageEvent<string>).data);
      } catch {
        return;
      }
      const unread = parseUnread(data);
      if (unread !== null) onUnread(unread);
    });
    es.addEventListener('error', () => {
      // CONNECTING: the browser tries again by itself. CLOSED: refused.
      if (es.readyState !== EventSource.CLOSED || closed) return;
      es.close();
      source = null;
      const delay = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)];
      failures += 1;
      timer = setTimeout(connect, delay);
    });
  };
  connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      source?.close();
      source = null;
    },
  };
}

/** Starts the stream (or the follower's channel); returns how to stop. */
function start(): () => void {
  if (typeof EventSource !== 'function') return () => {};
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(LIVE_NAME) : null;
  const locks = typeof navigator === 'object' ? navigator.locks : undefined;
  let stream: Stream | null = null;
  const lead = () =>
    openStream((unread) => {
      emit(unread);
      channel?.postMessage({ unread });
    });
  if (!channel || !locks) {
    stream = lead();
    return () => stream?.close();
  }
  channel.addEventListener('message', (event: MessageEvent) => {
    const unread = parseUnread(event.data);
    if (unread !== null) emit(unread);
  });
  const abort = new AbortController();
  let release: (() => void) | null = null;
  locks
    .request(
      LIVE_NAME,
      { signal: abort.signal },
      () =>
        new Promise<void>((resolve) => {
          stream = lead();
          release = resolve;
        }),
    )
    // Aborted while waiting, or the lock was stolen: nothing to do.
    .catch(() => {});
  return () => {
    abort.abort();
    stream?.close();
    stream = null;
    release?.();
    channel.close();
  };
}

/**
 * Calls `listener` with every new count; the first bell on the page starts
 * the stream, the last one to leave stops it. Returns how to unsubscribe.
 */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  stop ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stop) {
      stop();
      stop = null;
    }
  };
}
