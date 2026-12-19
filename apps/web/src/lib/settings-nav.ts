/**
 * Navigation of the account and administration area: the pages in their
 * groups, which page and area an address belongs to, the page a sub-page
 * belongs to, and which pages still draw their own heading inside the
 * settings' frame (`legacy`). Pages take their heading and subtitle from here
 * (`pageOf(path)`); the frame's sidebar and list are built from it
 * (`#lib/settings-frame.svelte.ts`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/settings-nav.ts`), trimmed to
 * the hub's pages: no mail accounts and servers, General with the settings every app applies, no app settings, no
 * "Advanced settings" and no filter.
 */
import type { IconName } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';

/** Area of the navigation: the account's own settings, or the administration. */
export type PanelSection = 'account' | 'admin';

/** Pages of the navigation. */
export type PanelRoute =
  | '/hub/account/profile'
  | '/hub/account/security'
  | '/hub/account/notifications'
  | '/hub/account/log'
  | '/hub/account/appearance'
  | '/hub/account/language'
  | '/hub/account/general'
  | '/hub/admin/users'
  | '/hub/admin/apps'
  | '/hub/admin/security'
  | '/hub/admin/email'
  | '/hub/admin/maintenance'
  | '/hub/admin/updates'
  | '/hub/admin/banner'
  | '/hub/admin/audit-log';

/** Page of the navigation. */
export interface PanelPage {
  /** Stable key of the page (`profile`, `users` …). */
  id: string;
  route: PanelRoute;
  label: string;
  icon: IconName;
  /** Subtitle of the page, below its heading; on the phone's list of the administration what the page is for. */
  desc: string;
  /**
   * The page is not rebuilt on the settings' cards yet (`SettingsPage`): it draws its own heading, and the frame
   * gives it the old column of 780 px (on the phone its card). The page's own PR drops the flag.
   */
  legacy?: boolean;
  /** The same for the page's sub-pages (`/hub/admin/apps/[slug]`), which are rebuilt on their own. */
  legacySub?: boolean;
}

export interface PanelGroup {
  /** Heading of the group; `null` without one. */
  label: string | null;
  /** The heading close under the top, left out in the rail (the administration's "Directory", canvas "Administration"). */
  tight?: boolean;
  pages: PanelPage[];
}

const page = (
  id: string,
  route: PanelRoute,
  label: string,
  icon: IconName,
  desc: string,
  flags: Pick<PanelPage, 'legacy' | 'legacySub'> = {},
): PanelPage => ({ id, route, label, icon, desc, ...flags });

/** A page that still draws its own heading (`PanelPage.legacy`). */
const OLD = { legacy: true } as const;

/** Account (canvas "Account"): the personal settings, then how the hub looks and speaks. */
function accountGroups(): PanelGroup[] {
  return [
    {
      label: m.nav_group_personal(),
      pages: [
        page('profile', '/hub/account/profile', m.nav_profile(), 'ti-user', m.nav_profile_desc()),
        page('security', '/hub/account/security', m.nav_security(), 'ti-lock', m.nav_security_desc()),
        page(
          'notifications',
          '/hub/account/notifications',
          m.nav_notifications(),
          'ti-bell',
          m.nav_notifications_desc(),
        ),
        page('log', '/hub/account/log', m.nav_log(), 'ti-list-search', m.nav_log_desc()),
      ],
    },
    {
      label: m.nav_group_display(),
      pages: [
        page('appearance', '/hub/account/appearance', m.nav_appearance(), 'ti-palette', m.nav_appearance_desc(), OLD),
        page('language', '/hub/account/language', m.nav_language(), 'ti-language', m.nav_language_desc(), OLD),
        page(
          'general',
          '/hub/account/general',
          m.nav_general(),
          'ti-adjustments-horizontal',
          m.nav_general_desc(),
          OLD,
        ),
      ],
    },
  ];
}

/** Administration (canvas "Administration"): "Directory" with people and apps, then "System". */
function adminGroups(): PanelGroup[] {
  return [
    {
      label: m.nav_group_directory(),
      tight: true,
      pages: [
        page('users', '/hub/admin/users', m.nav_users(), 'ti-users', m.nav_users_desc()),
        page('apps', '/hub/admin/apps', m.nav_apps(), 'ti-grid-dots', m.nav_apps_desc(), { legacySub: true }),
      ],
    },
    {
      label: m.nav_group_system(),
      pages: [
        page('security', '/hub/admin/security', m.nav_security(), 'ti-shield-lock', m.nav_admin_security_desc()),
        page('email', '/hub/admin/email', m.nav_email(), 'ti-mail', m.nav_email_desc()),
        page('maintenance', '/hub/admin/maintenance', m.nav_maintenance(), 'ti-tool', m.nav_maintenance_desc()),
        page('updates', '/hub/admin/updates', m.nav_updates(), 'ti-cloud-download', m.nav_updates_desc(), OLD),
        page('banner', '/hub/admin/banner', m.nav_banner(), 'ti-speakerphone', m.nav_banner_desc()),
        page('audit-log', '/hub/admin/audit-log', m.nav_audit(), 'ti-list-details', m.nav_audit_desc(), OLD),
      ],
    },
  ];
}

/** Groups of an area. */
export function panelGroups(section: PanelSection): PanelGroup[] {
  return section === 'admin' ? adminGroups() : accountGroups();
}

/** Start of each area (`/hub/account`, `/hub/admin`): its list on mobile, on the desktop the first page. */
export const SECTION_HOME: Readonly<Record<PanelSection, '/hub/account' | '/hub/admin'>> = {
  account: '/hub/account',
  admin: '/hub/admin',
};

/** First page of each area, where its start leads on the desktop. */
export const FIRST_PAGE: Readonly<Record<PanelSection, PanelRoute>> = {
  account: '/hub/account/profile',
  admin: '/hub/admin/users',
};

/** Where an area opens from the home page, the header and the apps menu: its first page, on the phone its list. */
export function sectionEntry(section: PanelSection, isMobile: boolean): PanelRoute | '/hub/account' | '/hub/admin' {
  return (isMobile ? SECTION_HOME : FIRST_PAGE)[section];
}

function within(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Area of an address with the shell: `/hub/admin` and below, `/hub/account` and below; otherwise `null`. */
export function sectionOf(path: string): PanelSection | null {
  if (within(path, '/hub/admin')) return 'admin';
  if (within(path, '/hub/account')) return 'account';
  return null;
}

/** The start of an area itself (`/hub/account`, `/hub/admin`, also with a trailing slash). */
export function isSectionHome(path: string): boolean {
  const p = path.length > 1 ? path.replace(/\/$/, '') : path;
  return p === SECTION_HOME.account || p === SECTION_HOME.admin;
}

/** Name of an area – Account or Administration, entries of the hub: heading of its list on mobile and of its navigation. */
export function sectionName(section: PanelSection): string {
  return section === 'admin' ? m.shell_admin() : m.shell_account();
}

/** Page for the address, also for subpages (`/hub/admin/users/…`); `null` outside the pages. */
export function pageOf(path: string): PanelPage | null {
  const section = sectionOf(path);
  if (!section) return null;
  return (
    panelGroups(section)
      .flatMap((g) => g.pages)
      .find((p) => within(path, p.route)) ?? null
  );
}

/**
 * The page a sub-page belongs to (`/hub/admin/apps/mail` → Apps): the sidebar marks it, the desktop shows it as the
 * crumb, the phone's Back leads to it. `null` on a page itself and outside the pages.
 */
export function parentOf(path: string): PanelPage | null {
  const page = pageOf(path);
  const p = path.length > 1 ? path.replace(/\/$/, '') : path;
  return page && p !== page.route ? page : null;
}

/** The page at the address still draws its own heading (`PanelPage.legacy`, for a sub-page `legacySub`). */
export function isLegacy(path: string): boolean {
  const page = pageOf(path);
  if (!page) return false;
  return !!(parentOf(path) ? page.legacySub : page.legacy);
}
