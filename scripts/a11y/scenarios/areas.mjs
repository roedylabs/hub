// The fixed colour of each area, the same for everyone: the hub's home, the guest pages and the error pages in
// apricot, Account in orchid, Administration in lavender – also where the account stored an accent earlier or the
// branding names another colour. Every state runs in the light and the dark theme; `accent` is what `<html>` must carry.
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

export default ({ mock, SESSION, CONFIG, BRANDING }) => {
  const stored = { 'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null, accent: 'sage' } } } };
  const branded = { 'GET public/config': { body: { ...CONFIG, branding: { ...BRANDING, color: 'rose' } } } };
  const home = {
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
  };
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const signedIn = (routes = {}) => mock({ signedIn: true, routes: { ...stored, ...branded, ...routes } });
  return [
    {
      id: 'area hub',
      path: '/',
      accent: 'apricot',
      opts: signedIn(home),
      prepare: (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor(),
    },
    { id: 'area guest', path: '/login', accent: 'apricot', opts: mock({ routes: branded }) },
    {
      id: 'area account',
      path: '/settings/general',
      accent: 'orchid',
      opts: signedIn(),
      prepare: (page) => page.getByRole('switch').first().waitFor(),
    },
    {
      id: 'area administration',
      path: '/admin/banner',
      accent: 'lavender',
      opts: signedIn({
        'GET admin/banner': {
          body: {
            on: true,
            title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
            text: { en: 'Plan meetings with your team.', de: 'Termine mit dem Team planen.' },
            link: 'https://example.com/calendar',
            link_label: { en: '', de: '' },
            tone: 'accent',
            icon: 'ti-calendar-event',
            closable: true,
            ends_at: null,
            revision: 2,
          },
        },
      }),
      prepare: (page) => page.getByRole('switch', { name: 'Show banner' }).waitFor(),
    },
    // In place of an area's page: the hub's apricot.
    { id: 'area error not found', path: '/settings/does-not-exist', accent: 'apricot', opts: signedIn() },
    {
      id: 'area error access denied',
      path: '/admin/users',
      accent: 'apricot',
      opts: signedIn({ 'GET session': { body: asUser } }),
      prepare: (page) => page.getByRole('heading', { name: 'Access denied' }).waitFor(),
    },
  ];
};
