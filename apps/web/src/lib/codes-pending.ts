/**
 * The sign-in's required setup showed the recovery codes, but Continue has not been chosen yet
 * (`#lib/mfa-setup.svelte.ts`): the session the app's check created must not open the hub. A mark in `localStorage`
 * (`roedy.hub.mfa.pending`) outlives a reload and a closed tab; the next start of the web app ends that session
 * first (`endUnconfirmedSetup`), and the sign-in begins again with the password and the app. Without a storage
 * (blocked by the browser) only leaving the page in the app ends it.
 */
import { api, isApiError } from '@roedy/ui';

const KEY = 'roedy.hub.mfa.pending';

/** The recovery codes are shown: until Continue, a start of the web app signs out. */
export function markCodesPending(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Without storage only leaving the page in the app signs out.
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
  try {
    if (localStorage.getItem(KEY) === null) return false;
  } catch {
    return false;
  }
  try {
    await api('POST', 'auth/logout');
  } catch (error) {
    if (!isApiError(error, 401)) return true;
  }
  clearCodesPending();
  return false;
}
