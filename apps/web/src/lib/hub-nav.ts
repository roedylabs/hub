/**
 * The hub's own pages – the dashboard and Notifications – as the frame around them lists them: the sidebar's rows on
 * the desktop (the same sidebar as in Account and the administration) and the tabs of the phone's bottom bar, there
 * with the search and the apps after them. Notifications counts the unread ones in both.
 */
import { plainClick, type IconName, type SettingsNavBadge, type SettingsNavGroup, type Tab } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { hubPageName, type HubPage } from '#lib/routes.ts';

const PAGES: readonly { id: HubPage; icon: IconName }[] = [
  { id: 'dashboard', icon: 'ti-layout-dashboard' },
  { id: 'notifications', icon: 'ti-bell' },
];

/** The number of unread notifications beside their page, and what it counts; none without any. */
function unreadBadge(page: HubPage, unread: number): SettingsNavBadge | undefined {
  if (page !== 'notifications' || unread === 0) return undefined;
  return { count: unread, label: m.inbox_count_unread({ n: unread }) };
}

/** The sidebar's rows: one group without a label. */
export function hubGroups(input: {
  current: HubPage | null;
  /** How many notifications are unread. */
  unread: number;
  href: (page: HubPage) => string;
  open: (page: HubPage) => void;
}): SettingsNavGroup[] {
  return [
    {
      rows: PAGES.map(({ id, icon }) => {
        const badge = unreadBadge(id, input.unread);
        return {
          id,
          label: hubPageName(id),
          icon,
          href: input.href(id),
          current: id === input.current,
          // The rail has the number alone on the tile: its tooltip says what it is.
          ...(badge ? { badge, tip: badge.label } : {}),
          onclick: plainClick(() => input.open(id)),
        };
      }),
    },
  ];
}

/** The phone's tabs: the pages, the search and the apps; while the apps' sheet is open theirs is the current one. */
export function hubTabs(input: {
  current: HubPage | null;
  unread: number;
  open: (page: HubPage) => void;
  openSearch: () => void;
  appsOpen: boolean;
  toggleApps: () => void;
}): Tab[] {
  return [
    ...PAGES.map(({ id, icon }) => {
      const badge = unreadBadge(id, input.unread);
      return {
        id,
        label: hubPageName(id),
        icon,
        current: id === input.current && !input.appsOpen,
        onClick: () => input.open(id),
        ...(badge ? { badge } : {}),
      };
    }),
    { id: 'search', label: m.tab_search(), icon: 'ti-search', current: false, onClick: input.openSearch },
    { id: 'apps', label: m.tab_apps(), icon: 'ti-grid-dots', current: input.appsOpen, onClick: input.toggleApps },
  ];
}
