// Taken over from Roedy Mail (`apps/web/src/lib/state/fetch-mock.ts`).
import { ACCOUNT_HEADER, network } from '@roedy/ui';
import { vi } from 'vitest';

export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
  /** The account it names; `null` for none. */
  account: string | null;
}

/** `raw` is sent as it is (e.g. a CSV file, or a stream that breaks off), `body` as JSON. */
type Answer = { status?: number; body?: unknown; raw?: string | ReadableStream };
type Reply = Answer | ((call: Call) => Answer | Promise<Answer>);

/**
 * The route of what `network` asks the hub when a request gets no answer. Without replies the hub is silent then too,
 * and a request that fails with a `TypeError` means a lost connection; with one, only that request failed.
 */
export const ASKED = 'the hub is asked';

/**
 * Replaces `fetch` for the API: responses per `METHOD path` (e.g. `GET settings`)
 * as a queue, as a function also delayed (Promise); recorded
 * calls in `calls`, without the question of `network` (`ASKED`). What requests
 * before it showed about the connection no longer counts.
 */
export function mockApi(routes: Record<string, Reply[]>) {
  network.forget();
  const calls: Call[] = [];
  const fetch = vi.fn((input: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const path = input.replace(/^\/api\/v1\//, '');
    const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers;
    const call: Call = {
      method,
      path,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: (headers ?? {}) as Record<string, string>,
      account: new Headers(init.headers).get(ACCOUNT_HEADER),
    };
    const asked = path === 'public/config' && init.cache === 'no-store';
    if (!asked) calls.push(call);
    const queue = routes[asked ? ASKED : `${method} ${path}`];
    const next = queue?.shift();
    if (!next) return Promise.reject(new Error(`no response for ${method} ${path}`));
    return Promise.resolve(typeof next === 'function' ? next(call) : next).then(
      (reply) =>
        new Response(reply.raw ?? (reply.body === undefined ? null : JSON.stringify(reply.body)), {
          status: reply.status ?? 200,
        }),
    );
  });
  vi.stubGlobal('fetch', fetch);
  return { calls };
}
