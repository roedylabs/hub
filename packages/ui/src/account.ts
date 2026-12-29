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
  /** The account's ID (`user.id` of `GET /api/v1/session`); `undefined` while the page shows none or it is not known. */
  id: () => string | undefined;
  /**
   * The hub has refused a request of the page, as someone else is signed in by now. Nothing happened, and nobody sends
   * it again: the page asks who that is and goes on with them. Called for every request refused, before its sender gets
   * the answer.
   */
  refused: () => void;
}

let page: PageAccount | null = null;

/** Connects the account of the page; `null` ends that. */
export function connectAccount(account: PageAccount | null): void {
  page = account;
}

/** The ID of the account the page shows, as far as it is known: also for requests that `appFetch` does not send. */
export function pageAccount(): string | undefined {
  return page?.id();
}

/** The headers `fetch` would send: those in `init` replace those of a `Request`. */
function headersOf(input: RequestInfo | URL, init: RequestInit | undefined): Headers {
  return new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
}

/** The account a request names by itself. */
export function accountNamed(input: RequestInfo | URL, init?: RequestInit): string | undefined {
  return headersOf(input, init).get(ACCOUNT_HEADER) ?? undefined;
}

/** `init` for a request in the name of `account`. */
export function inNameOf(account: string, input: RequestInfo | URL, init?: RequestInit): RequestInit {
  const headers = headersOf(input, init);
  headers.set(ACCOUNT_HEADER, account);
  return { ...init, headers };
}

/**
 * Passes on the answer to a request in the name of `account`. If the hub has refused it for that, the page hears of it
 * first – not once it shows someone else, whom that request does not concern.
 */
export async function noticeRefusal(account: string, response: Response): Promise<Response> {
  if (response.status !== 409) return response;
  const copy = response.clone();
  const body = (await copy.json().catch(() => null)) as { error?: unknown } | null;
  if (body?.error === 'account_mismatch') {
    const shown = pageAccount();
    if (shown === undefined || shown === account) page?.refused();
  }
  return response;
}
