/** The one search across apps of the page (header field, phone's search screen, tab bar), for the signed-in user. */
import { HubSearch } from '#lib/search.svelte.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

export const hubSearch = new HubSearch(
  () => myApps.apps,
  () => session.user?.id ?? null,
  () => session.isAdmin,
);
