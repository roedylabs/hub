/**
 * The sign-in's required setup showed the recovery codes, but Continue has not been chosen yet
 * (`#lib/mfa-setup.svelte.ts`): the session the app's check created must not open the hub. A mark in `localStorage`
 * (`roedy.hub.mfa.pending`) outlives a reload and a closed tab; the next start of the web app ends that session
 * first (`endUnconfirmedSetup`), and the sign-in begins again with the password and the app. Without a storage
 * (blocked by the browser) only leaving the page in the app ends it.
 */
import { api, isApiError } from '@roedy/ui';

const KEY = 'roedy.hub.mfa.pending';

/** Longest wait for the sign-out at the start: a server that does not answer counts as no answer. */
export const END_REQUEST_MS = 10_000;

/** The recovery codes are shown: until Continue, a start of the web app signs out. */
export function markCodesPending(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Without storage only leaving the page in the app signs out.
  }
}

/**
 * A setup's recovery codes are shown and not confirmed (also in another tab of this browser): a session found now is
 * that setup's and does not open the hub.
 */
export function codesPending(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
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
 * `true` if that session may still exist (the sign-out got no answer or failed): the mark stays for the next start,
 * and this start does not open the hub with it.
 */
export async function endUnconfirmedSetup(): Promise<boolean> {
  if (!codesPending()) return false;
  try {
    await api('POST', 'auth/logout', undefined, { signal: AbortSignal.timeout(END_REQUEST_MS) });
  } catch (error) {
    if (!isApiError(error, 401)) return true;
  }
  clearCodesPending();
  return false;
}
