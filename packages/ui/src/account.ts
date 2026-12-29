/**
 * The account the page shows. All tabs of a browser share one session: once another tab has signed in someone else, a
 * page that still shows the account before would change theirs, and show what is theirs. So `appFetch` names the
 * page's account in every request to its own origin – the hub's API and the app's own –, and the hub refuses a request
 * that names another one than the session's, before anything happens (409 `account_mismatch`; docs/app-contract.md ›
 * The account of a page).
 *
 * Whose the page is, is known in one place, connected once: in an app by `connectHub()`, in the hub's own web app by
 * its state.
 */

/** Names the account of the page in a request. */
export const ACCOUNT_HEADER = 'X-Roedy-Account';

/** How the package learns whose the page is, and the page that this is out of date. */
export interface PageAccount {
  /**
   * The account's ID (`user.id` of `GET /api/v1/session`); `undefined` while the page shows none. `''`, which the hub
   * refuses like any other that is not signed in, while the page is somebody's and it is not known whose.
   */
  id: () => string | undefined;
  /**
   * While it is being asked whose the page is: settles, and never rejects, once that is over, with an answer or without.
   * Requests wait for it. One that went out before could be answered for someone else than the page then takes for its
   * account, and what it shows and what it changes would be two people's.
   */
  asked?: () => Promise<unknown> | undefined;
  /**
   * The hub has refused a request of the page, as someone else is signed in by now. Nothing happened, and nobody sends
   * it again: the page asks who that is and goes on with them. Called for every request refused, before its sender gets
   * the answer, with the account it named.
   */
  refused: (account: string) => void;
}

let page: PageAccount | null = null;

/** Connects the account of the page; `null` ends that. */
export function connectAccount(account: PageAccount | null): void {
  page = account;
}

/**
 * The ID of the account the page shows, also for requests that `appFetch` does not send; `''` while it is not known
 * whose the page is (`PageAccount.id`).
 */
export function pageAccount(): string | undefined {
  return page?.id();
}

/** The page that sends a request now. What follows later, after a wait and with the answer, is for that one alone. */
export function sendingPage(): PageAccount | null {
  return page;
}

/** Waits until `asked` settles, but no longer than until `signal` aborts. */
export async function waitFor(asked: Promise<unknown>, signal: AbortSignal): Promise<void> {
  const ended = Promise.withResolvers<void>();
  const end = () => ended.resolve();
  signal.addEventListener('abort', end);
  try {
    await Promise.race([asked, ended.promise]);
  } finally {
    signal.removeEventListener('abort', end);
  }
}

/**
 * The account a request of the page is for: at once, or as soon as it is known whose the page is (`asked`). `signal`,
 * the request's own, ends the wait. It stays this page's, also if that has disconnected by then.
 */
export function accountFor(signal?: AbortSignal | null): string | undefined | Promise<string | undefined> {
  const sender = page;
  const asked = signal?.aborted ? undefined : sender?.asked?.();
  if (!asked) return sender?.id();
  return (signal ? waitFor(asked, signal) : asked).then(() => sender?.id());
}

/** The headers `fetch` would send: those in `init` replace those of a `Request`. */
function headersOf(input: RequestInfo | URL, init: RequestInit | undefined): Headers {
  return new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
}

/** The account a request names by itself. */
export function accountNamed(input: RequestInfo | URL, init?: RequestInit): string | undefined {
  return headersOf(input, init).get(ACCOUNT_HEADER) ?? undefined;
}

/** Whether a request only reads (`GET`, `HEAD`). */
export function reads(input: RequestInfo | URL, init?: RequestInit): boolean {
  return /^(get|head)$/i.test(init?.method ?? (input instanceof Request ? input.method : 'GET'));
}

/**
 * `init` for a request in the name of `account`. One that only reads does not follow a redirect to another origin, which
 * would get the header too. Of others that cannot be told: on a page with `Referrer-Policy: no-referrer`, Firefox and
 * Safari would send `Origin: null` with them, and an app may check that.
 */
export function inNameOf(account: string, input: RequestInfo | URL, init?: RequestInit): RequestInit {
  const headers = headersOf(input, init);
  headers.set(ACCOUNT_HEADER, account);
  return { ...init, headers, ...(reads(input, init) ? { mode: 'same-origin' as const } : {}) };
}

/**
 * Passes on the answer to a request that `sender` has sent in the name of `account`. If the hub has refused it for that,
 * the page hears of it first. Not if it has gone by then, or shows someone else, whom the request does not concern. But
 * if it was not known yet whose the page is (`''`), whoever it turned out to be: they have not got what was asked for.
 */
export async function noticeRefusal(
  account: string,
  response: Response,
  sender: PageAccount | null,
): Promise<Response> {
  if (response.status !== 409) return response;
  const copy = response.clone();
  const body = (await copy.json().catch(() => null)) as { error?: unknown } | null;
  if (body?.error === 'account_mismatch' && sender && sender === page) {
    const shown = sender.id();
    if (account === '' || shown === undefined || shown === account) sender.refused(account);
  }
  return response;
}
