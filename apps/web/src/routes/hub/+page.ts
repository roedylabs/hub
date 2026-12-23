/**
 * `/hub` has no page of its own: it leads on to the home page as the root does (`../+page.ts`). Start, Account and the
 * administration are below it.
 */
import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';

export function load(): never {
  redirect(307, resolve('/hub/start'));
}
