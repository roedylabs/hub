/**
 * Routes of the hub's web app: which pages need a sign-in, where the entry
 * redirects to (setup, sign-in, home page) and the document title per route
 * (WCAG 2.4.2).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/routes.ts` and
 * `apps/web/src/lib/page-title.ts`), trimmed to the hub's routes.
 */
import { type ErrorCode, ERRS } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { pageOf, sectionOf } from '#lib/settings-nav.ts';

/**
 * The hub's home page. The only address of the hub that ends with a slash, as every app's own start does (`/‹slug›/`);
 * `/` leads here (`routes/+page.ts`). Links write it `resolve('hub/')`: SvelteKit knows the address with its slash as a
 * path without the leading one, `/hub` is the route's ID.
 */
export const HOME_PATH = '/hub/';
/** The hub's page with all notifications of the signed-in user. */
export const NOTIFICATIONS_PATH = '/hub/notifications';
export const LOGIN_PATH = '/login';
export const SETUP_PATH = '/setup';

/** Guest pages: setup, sign-in and the links from mails. They stay reachable when signed in. */
const GUEST_PREFIXES = ['/setup', '/login', '/invite/', '/confirm-email'];

/** Pages that need a signed-in user (the sign-in comes first, with `next`). */
const USER_PREFIXES = ['/hub/account', '/hub/admin'];

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

export function isGuestPath(path: string): boolean {
  return GUEST_PREFIXES.some((prefix) => matches(path, prefix) || (prefix.endsWith('/') && path.startsWith(prefix)));
}

/** The home page, also without the slash at its end (`/hub`, which opens it too). */
export function isHome(path: string): boolean {
  return path === HOME_PATH || `${path}/` === HOME_PATH;
}

/** A page of the hub itself, beside Account and the administration: its dashboard (the home page) or Notifications. */
export type HubPage = 'dashboard' | 'notifications';

/** The hub's own page at `path`, also with a slash at its end; `null` on every other one. */
export function hubPageOf(path: string): HubPage | null {
  if (isHome(path)) return 'dashboard';
  return path === NOTIFICATIONS_PATH || path === `${NOTIFICATIONS_PATH}/` ? 'notifications' : null;
}

/** The page's name: in the sidebar, on the phone's tab and in the title. */
export function hubPageName(page: HubPage): string {
  return page === 'dashboard' ? m.nav_dashboard() : m.nav_notifications();
}

/** A page of the hub that needs a signed-in user. */
export function needsUser(path: string): boolean {
  if (isGuestPath(path)) return false;
  return hubPageOf(path) !== null || USER_PREFIXES.some((prefix) => matches(path, prefix));
}

export type Redirect = { to: 'setup' } | { to: 'login'; next: string } | { to: 'home' } | { to: 'next' };

/**
 * Redirect after loading the session, otherwise `null`: without an administrator only the setup
 * (`setup_required`); without sign-in the pages that need a user go to the sign-in (with `next`, the current
 * address); when signed in the sign-in leads on to `next` – except for a fresh sign-in (`reauth`) – and the setup
 * home. The setup that has just signed the administrator in (`leavingSetup`) stays until it has opened the home page
 * itself.
 */
export function redirectFor(
  path: string,
  state: {
    setupRequired: boolean;
    authed: boolean;
    reauth?: boolean;
    leavingSetup?: boolean;
    /** Path, query and fragment of the open page. */
    here?: string;
  },
): Redirect | null {
  if (state.setupRequired) return path === SETUP_PATH ? null : { to: 'setup' };
  if (!state.authed) {
    if (path === SETUP_PATH) return { to: 'login', next: HOME_PATH };
    return needsUser(path) ? { to: 'login', next: state.here ?? path } : null;
  }
  if (path === SETUP_PATH) return state.leavingSetup ? null : { to: 'home' };
  if (path === LOGIN_PATH) return state.reauth ? null : { to: 'next' };
  return null;
}

/** Separator between the parts of the title. */
const SEP = ' – ';

/**
 * Document title: the guest page's own (`auth`, set by its shell on `/setup`, `/login…` and `/invite/…`), on the
 * hub's own pages "‹Page› · ‹Hub name›", in the settings and the administration "‹Page› · ‹Area› · ‹Hub name›"
 * (their start: "‹Area› · ‹Hub name›"), otherwise "‹Page› – ‹Hub name›" (the error page's title instead of the page:
 * "Access denied – Roedy Hub") or only the hub's name.
 */
export function pageTitle(input: {
  path: string;
  appName: string;
  auth?: string | null;
  /** Error page in place of the page (e.g. 403 on `/hub/admin/…` for a user). */
  error?: ErrorCode | null;
}): string {
  if (input.error) return [ERRS[input.error].title(), input.appName].join(SEP);
  if (input.auth) return input.auth;
  // Account and the administration as in their design: "Profile · Account · Roedy Hub", the list
  // "Account · Roedy Hub"; a sub-page takes the page it belongs to ("Apps · Administration · Roedy Hub").
  const section = sectionOf(input.path);
  if (section) {
    const page = pageOf(input.path);
    const app = input.appName;
    if (section === 'admin') return page ? m.admin_doc_title({ page: page.label, app }) : m.admin_doc_index({ app });
    return page ? m.settings_doc_title({ page: page.label, app }) : m.settings_doc_index({ app });
  }
  const own = hubPageOf(input.path);
  if (own) return m.hub_doc_title({ page: hubPageName(own), app: input.appName });
  return input.path === '/confirm-email' ? [m.ce_confirm(), input.appName].join(SEP) : input.appName;
}
