/**
 * The home page's address ends with a slash, `/hub/`, as every app's own start does (`/‹slug›/`); `/hub` opens the
 * same page, and the address bar then shows `/hub/`. Only this page: account and the administration below it keep
 * SvelteKit's default, no slash at the end.
 */
export const trailingSlash = 'always';
