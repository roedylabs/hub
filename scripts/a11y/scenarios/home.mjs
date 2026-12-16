// The home page (canvas "Startseite"): tiles with an offline app and the hint for apps waiting for pairing
// (administrator), the placeholders while loading, the empty state of a user and of an administrator, a failed load
// and "Try again" running, "No connection". The header's brand is the hub's logo with "Roedy Hub"; its menus are in
// `header.mjs`, its search is in `search.mjs`.
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

export default ({ mock, SESSION }) => {
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const tiles = (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor();
  const home = {
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
  };
  return [
    {
      id: 'home',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: home }),
      prepare: async (page) => {
        await tiles(page);
        await page.getByRole('note').first().waitFor();
      },
    },
    {
      id: 'home user',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: { ...ICONS, 'GET session': { body: asUser }, 'GET apps': { body: { apps: HOME_APPS.slice(0, 2) } } },
      }),
      prepare: tiles,
    },
    {
      id: 'home loading',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: { 'GET apps': () => new Promise(() => {}), 'GET admin/apps': { body: { apps: [] } } },
      }),
      prepare: (page) => page.getByRole('status', { name: 'Loading data …' }).first().waitFor(),
    },
    {
      id: 'home empty user',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: { 'GET session': { body: asUser }, 'GET apps': { body: { apps: [] } } } }),
      prepare: (page) => page.getByText('No apps yet').first().waitFor(),
    },
    {
      id: 'home empty admin',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: { 'GET apps': { body: { apps: [] } }, 'GET admin/apps': { body: { apps: [] } } },
      }),
      prepare: (page) => page.getByText('Add your first app').first().waitFor(),
    },
    {
      id: 'home load failed',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: { 'GET apps': { status: 500, body: { error: 'internal' } }, 'GET admin/apps': { body: { apps: [] } } },
      }),
      prepare: (page) => page.getByText('Couldn’t load your apps').first().waitFor(),
    },
    {
      id: 'home retrying',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: {
          'GET apps': [{ status: 500, body: { error: 'internal' } }, () => new Promise(() => {})],
          'GET admin/apps': { body: { apps: [] } },
        },
      }),
      prepare: async (page) => {
        await page.getByRole('button', { name: 'Try again' }).click();
        await page.getByRole('button', { name: 'Loading …' }).waitFor();
      },
    },
    {
      id: 'home no connection',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: home }),
      prepare: async (page) => {
        await tiles(page);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog').waitFor();
      },
    },
  ];
};
