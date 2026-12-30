/**
 * Access to the hub's API (`/api/v1`). All requests carry the cookie and
 * `X-Requested-With` (CSRF protection of the server); errors arrive as
 * `ApiError` with status and error code of the response (`error`,
 * docs/app-contract.md › Browser API of the hub).
 *
 * The requests go through `appFetch`: they report the connection to
 * `network`, fail in its offline simulation as without a network and name the
 * account the page shows (`connectAccount`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/api.ts`) without the
 * installed-app header and maintenance mode.
 */
import { accountFor, sendingPage } from './account.ts';
import { fetchFor, goesOutAgain, noTries, recordUnanswered } from './state/network.svelte.ts';

export const API_BASE = '/api/v1';

/** Error response of the backend: `{ "error": "<code>", … }` with further fields per code. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: Readonly<Record<string, unknown>>;

  constructor(status: number, body: Record<string, unknown>) {
    const code = typeof body.error === 'string' ? body.error : 'unknown';
    super(`${status} ${code}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/**
 * No response from the server to this request (offline, network, aborted): `fetch` rejected. Whether the connection is
 * lost is for `network` to say, which knows it by then (`network.offline`).
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('No connection', { cause });
    this.name = 'NetworkError';
  }
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * `fetch` with `keepalive` only accepts bodies up to 64 KiB (Fetch Standard,
 * together with other pending ones), otherwise it fails at once. Larger ones
 * go without `keepalive`: when the page is hidden they arrive, when the tab
 * is closed they may get lost.
 */
export const KEEPALIVE_MAX = 60_000;

export interface ApiOptions {
  /** Request survives closing the page (deferred actions); only up to `KEEPALIVE_MAX`. */
  keepalive?: boolean;
  /** Further headers, e.g. `X-Setup-Token` of the setup. */
  headers?: Readonly<Record<string, string>>;
  /** Aborts the request, for example after a timeout. */
  signal?: AbortSignal;
  /**
   * The account it is for, by ID: with someone else signed in the hub refuses it, and nothing happens (409
   * `account_mismatch`). Without it the one the page shows; `null` for whoever is signed in.
   */
  account?: string | null | undefined;
}

/** What the hub tells everyone, and who is signed in: that is for whoever asks. */
const ANYONES = /^(public\/|session$)/;

/** The account a request for `path` names, if any: at once, or as soon as it is known whose the page is. */
function accountOf(path: string, { account, signal }: ApiOptions): ReturnType<typeof accountFor> {
  if (account === undefined && !ANYONES.test(path)) return accountFor(signal);
  return account ?? undefined;
}

/** Sends a request to `/api/v1/<path>` and returns the JSON response. */
export async function api<T>(method: Method, path: string, body?: unknown, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...options.headers,
    Accept: 'application/json',
    'X-Requested-With': 'fetch',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const payload = body === undefined ? undefined : JSON.stringify(body);
  // The limit is in bytes: count the encoded body (non-ASCII text takes more than one byte per character).
  const keepalive = options.keepalive === true && new TextEncoder().encode(payload ?? '').byteLength <= KEEPALIVE_MAX;
  const url = `${API_BASE}/${path}`;
  const init: RequestInit = {
    method,
    headers,
    credentials: 'same-origin',
    ...(payload === undefined ? {} : { body: payload }),
    ...(keepalive ? { keepalive: true } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const { res, body: text } = await answerTo(accountOf(path, options), url, init, (res) => res.text());
  const data = parsed(text);
  if (!res.ok) {
    throw new ApiError(res.status, isRecord(data) ? data : {});
  }
  return data as T;
}

/**
 * Sends a request in the name of `account` and reads the whole answer; without one `NetworkError`. One whose body breaks
 * off is none either: a `GET` goes out again then as `appFetch` does it without any headers.
 */
async function answerTo<T>(
  account: ReturnType<typeof accountFor>,
  url: string,
  init: RequestInit,
  read: (res: Response) => Promise<T>,
): Promise<{ res: Response; body: T }> {
  const sender = sendingPage();
  const named = account instanceof Promise ? await account : account;
  const tries = noTries();
  for (;;) {
    let res: Response | undefined;
    try {
      res = await fetchFor(named, sender, url, init, tries);
      return { res, body: await read(res) };
    } catch (error) {
      // Without headers `fetchFor` has seen to everything.
      if (!res) throw new NetworkError(error);
      // The body broke off after them (connection lost, `signal` expired): also for the connection no answer, although
      // `fetchFor` had already recorded one.
      const there = await recordUnanswered(url, init, error, tries.epoch);
      if (!goesOutAgain(url, init, error, tries, there)) throw new NetworkError(error);
    }
  }
}

function parsed(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Like `api`, but returns the body as a file (export of the audit log). */
export async function apiBlob(method: Method, path: string, options: Pick<ApiOptions, 'account'> = {}): Promise<Blob> {
  const init: RequestInit = { method, headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' };
  const url = `${API_BASE}/${path}`;
  const { res, body } = await answerTo<Blob | string>(accountOf(path, options), url, init, (res) =>
    res.ok ? res.blob() : res.text(),
  );
  if (typeof body !== 'string') return body;
  const data = parsed(body);
  throw new ApiError(res.status, isRecord(data) ? data : {});
}

/** Error response with this status and, if given, this error code. */
export function isApiError(error: unknown, status: number, code?: string): error is ApiError {
  return error instanceof ApiError && error.status === status && (code === undefined || error.code === code);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Wait time of a lock (429 `rate_limited`, `retry_after` in seconds). */
export function retryAfter(error: ApiError, fallback = 30): number {
  const seconds = error.body.retry_after;
  return typeof seconds === 'number' && seconds > 0 ? seconds : fallback;
}

/** Details of a field from 422 `invalid` (`fields`): `code` and more depending on the error. */
export type FieldDetail = Readonly<Record<string, unknown>> & { readonly code: string };

/** Field errors from 422 `invalid` (`fields`): path → details with `code`. */
export function fieldsOf(error: ApiError): Record<string, FieldDetail> {
  const fields = error.body.fields;
  if (!isRecord(fields)) return {};
  const out: Record<string, FieldDetail> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (isRecord(value) && typeof value.code === 'string') out[key] = { ...value, code: value.code };
  }
  return out;
}
