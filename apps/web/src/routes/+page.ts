/**
 * The origin's root has no page of its own: `/` leads on to the hub's home page, `/hub/start`, and so does `/hub`
 * (`hub/+page.ts`). The redirect holds for an address typed in, for `goto` and links inside the app (`next=/` of the
 * sign-in too) and for the dev server alike; the server answers `/` with the app as every address of the hub.
 * SvelteKit puts `/hub/start` in place of `/` in the history, so Back never stops here. It runs before the session is
 * known: what comes next – the home page, the sign-in or the setup – is decided at `/hub/start` (`redirectFor`,
 * `#lib/routes.ts`).
 */
import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';

export function load(): never {
  redirect(307, resolve('/hub/start'));
}
