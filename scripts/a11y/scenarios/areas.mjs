// The fixed colour of each area, the same for everyone: Start in honey, Account in orchid, Administration in
// lavender, the guest pages and the error pages in the hub's apricot – also where the account stored an accent
// earlier. Every state runs in the light and the dark theme; `accent` is what `<html>` must carry.
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

export default ({ mock, SESSION }) => {
  const stored = { 'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null, accent: 'sage' } } } };
  const home = {
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
  };
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const signedIn = (routes = {}) => mock({ signedIn: true, routes: { ...stored, ...routes } });
  return [
    {
      id: 'area start',
      path: '/hub/start',
      accent: 'honey',
      opts: signedIn(home),
      prepare: (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor(),
    },
    { id: 'area guest', path: '/login', accent: 'apricot', opts: mock() },
    {
      id: 'area account',
      path: '/hub/account/general',
      accent: 'orchid',
      opts: signedIn(),
      prepare: (page) => page.getByRole('switch').first().waitFor(),
    },
    {
      id: 'area administration',
      path: '/hub/admin/banner',
      accent: 'lavender',
      opts: signedIn({
        'GET admin/banner': {
          body: {
            on: true,
            title: { en: 'Calendar is here', de: 'Calendar is here' },
            text: { en: 'Plan meetings with your team.', de: 'Plan meetings with your team.' },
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
    { id: 'area error not found', path: '/hub/account/does-not-exist', accent: 'apricot', opts: signedIn() },
    {
      id: 'area error access denied',
      path: '/hub/admin/users',
      accent: 'apricot',
      opts: signedIn({ 'GET session': { body: asUser } }),
      prepare: (page) => page.getByRole('heading', { name: 'Access denied' }).waitFor(),
    },
  ];
};
