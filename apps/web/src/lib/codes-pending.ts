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
 */
import { api, isApiError } from '@roedy/ui';

const KEY = 'roedy.hub.mfa.pending';
const CHECKING = 'checking:';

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
 * not open the hub with it.
 */
export async function endUnconfirmedSetup(): Promise<boolean> {
  if (!codesPending()) return false;
  if (checking()) return true;
  try {
    await api('POST', 'auth/logout', undefined, { signal: AbortSignal.timeout(END_REQUEST_MS) });
  } catch (error) {
    if (!isApiError(error, 401)) return true;
  }
  // A check that started meanwhile in another tab keeps its mark.
  if (checking()) return true;
  clearCodesPending();
  return false;
}
