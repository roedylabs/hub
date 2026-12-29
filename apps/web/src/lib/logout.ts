/**
 * Sign-out of the hub's own pages (docs/app-contract.md › Signing out).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/logout.ts`) without the
 * account menu and the search.
 */
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { hideTooltip, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { signOut } from '#lib/state/account.ts';

/**
 * Sends pending settings, ends the session, discards the account's state and opens the sign-in. Where someone else has
 * signed in since, nobody is signed out: the page shows them.
 */
export async function logout(): Promise<void> {
  hideTooltip();
  const result = await signOut();
  // If it fails on the network, the hub stays signed in and shows the error.
  if (result === 'failed') ui.toasts.error(m.error_logout());
  if (result === 'out') await goto(resolve('/login'), { replace: true });
}
