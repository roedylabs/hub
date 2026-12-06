/**
 * The sign-in's required setup showed the recovery codes, but Continue has not been chosen yet
 * (`#lib/mfa-setup.svelte.ts`): the session the app's check created must not open the hub. A mark in `localStorage`
 * (`roedy.hub.mfa.pending`) outlives a reload and a closed tab; the next start of the web app ends that session
 * first (`endUnconfirmedSetup`), and the sign-in begins again with the password and the app. Without a storage
 * (blocked by the browser) only leaving the page in the app ends it.
 *
 * Two states: `checking:<time>` while the app's check runs (its session may arrive any moment, even with an answer
 * that breaks off), `shown` once the codes are there. A start in another tab never drops a fresh `checking` mark:
 * finding no session then says nothing about the check still on its way. After `CHECK_MS` such a mark is stale (the
 * check has ended one way or the other) and a start treats it like `shown`.
 *
 * The start's sign-out and the check also take turns (Web Locks API, lock `roedy.hub.mfa.check`): the sign-out's
 * answer clears the origin's storage (`Clear-Site-Data`), the mark too, and must not land while a check runs. A start
 * that finds the check running leaves it and shows the sign-in; a check waits for a sign-out under way. A lock ends
 * with its tab. Without the API (older browsers, a page without a secure context) the start watches the mark while it
 * signs out (`storage` events of the other tabs): a check that began meanwhile gets its mark back once the answer has
 * cleared the storage, and the start shows the sign-in.
 */
import { api, isApiError } from '@roedy/ui';

const KEY = 'roedy.hub.mfa.pending';
const CHECKING = 'checking:';
const LOCK = 'roedy.hub.mfa.check';

function locks(): LockManager | undefined {
  return typeof navigator === 'object' ? navigator.locks : undefined;
}

/**
 * Runs the app's check (its marks and the request) while no start in another tab signs out: it waits for one under
 * way, and starts meanwhile leave it.
 */
export async function whileChecking<T>(check: () => Promise<T>): Promise<T> {
  const manager = locks();
  if (!manager) return check();
  return manager.request(LOCK, () => check());
}

/** Longest wait for the sign-out at the start: a server that does not answer counts as no answer. */
export const END_REQUEST_MS = 10_000;

/** How long a `checking` mark is fresh: longer than the app's check may take (15 s) and its answer's way back. */
export const CHECK_MS = 30_000;

/**
 * `checking`: the app's check is on its way (its session may come with it); `shown`: the recovery codes are shown.
 * Until Continue, a start of the web app signs out.
 */
export function markCodesPending(state: 'checking' | 'shown' = 'shown'): void {
  try {
    localStorage.setItem(KEY, state === 'checking' ? `${CHECKING}${Date.now()}` : 'shown');
  } catch {
    // Without storage only leaving the page in the app signs out.
  }
}

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/**
 * A setup's check runs or its recovery codes are shown and not confirmed (also in another tab of this browser): a
 * session found now is that setup's and does not open the hub.
 */
export function codesPending(): boolean {
  return read() !== null;
}

/** An app's check is on its way in a tab of this browser (a fresh `checking` mark). */
function checking(): boolean {
  const mark = read();
  if (!mark?.startsWith(CHECKING)) return false;
  const since = Number(mark.slice(CHECKING.length));
  return Number.isFinite(since) && Date.now() - since < CHECK_MS;
}

/** Continue opened the hub, or the session ended: nothing left to end. */
export function clearCodesPending(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}

/**
 * At the start of the web app, before the session loads: a setup left with its codes unconfirmed ends its session.
 * `true` if that session may still exist or come: the sign-out got no answer or failed (the mark stays for the next
 * start), or another tab's check is on its way (its mark stays; this start shows the sign-in). Then this start does
 * not open the hub with it. The sign-out holds the check's lock until its answer (and the storage it clears) is in.
 */
export async function endUnconfirmedSetup(): Promise<boolean> {
  if (!codesPending()) return false;
  if (checking()) return true;
  const manager = locks();
  if (!manager) return endSession();
  // A check holding the lock is on its way: leave it, as with its fresh mark.
  return manager.request(LOCK, { ifAvailable: true }, (lock) => (lock ? endSession() : true));
}

async function endSession(): Promise<boolean> {
  if (checking()) return true;
  // Another tab's check beginning during the sign-out, and its mark's last value (`null`: dropped by that tab).
  let began = false;
  let last: string | null = null;
  const watch = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    if (event.newValue?.startsWith(CHECKING)) began = true;
    last = event.newValue;
  };
  addEventListener('storage', watch);
  let ended = true;
  try {
    await api('POST', 'auth/logout', undefined, { signal: AbortSignal.timeout(END_REQUEST_MS) });
  } catch (error) {
    ended = isApiError(error, 401);
  } finally {
    removeEventListener('storage', watch);
  }
  if (began) {
    // The sign-out's answer may have cleared the storage, that check's mark too: it comes back.
    if (last !== null && read() === null) restore(last);
    return true;
  }
  if (!ended) return true;
  // A check that started meanwhile in another tab keeps its mark.
  if (checking()) return true;
  clearCodesPending();
  return false;
}

function restore(mark: string): void {
  try {
    localStorage.setItem(KEY, mark);
  } catch {
    // Without storage only leaving the page in the app signs out.
  }
}
