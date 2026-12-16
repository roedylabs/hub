// The home page (canvas "Startseite"): tiles with an offline app and the hint for apps waiting for pairing
// (administrator), the placeholders while loading, the empty state of a user and of an administrator, a failed load
// and "Try again" running, "No connection"; the header's search (recent searches, hits with an app that does not
// answer, no hits), the apps menu (desktop: Hub, Account and Admin with their logos, Hub tilted as the open entry;
// in German too, where the entries keep their names) and the account menu (desktop: popover, phone: sheet from
// "More"). The header's brand is the hub's logo with "Roedy Hub".
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

const hit = (title, detail, path, icon, initials) => ({ title, detail, url: path, icon, initials: initials ?? null });

export default ({ mock, SESSION }) => {
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const tiles = (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor();
  const phone = (page) => (page.viewportSize()?.width ?? 1440) < 768;
  const home = {
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
  };
  /** Opens the search: the field on the desktop, the tab "Search" on the phone. */
  const openSearch = async (page) => {
    await tiles(page);
    if (phone(page))
      await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'Search' }).click();
    else await page.getByRole('combobox', { name: 'Search' }).click();
    await page.getByRole('radiogroup', { name: 'Search in' }).first().waitFor();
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
    {
      id: 'home search recent',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: home }),
      prepare: async (page) => {
        await tiles(page);
        await page.evaluate(
          (user) =>
            localStorage.setItem(
              'roedy.hub.recent-searches',
              JSON.stringify({ user, items: ['Invoice', 'Sam Rivera', 'Design review'] }),
            ),
          SESSION.user.id,
        );
        await openSearch(page);
        await page.getByText('Recent searches').first().waitFor();
      },
    },
    {
      id: 'home search results',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: {
          ...home,
          'GET search/mail': {
            body: {
              results: [
                hit('Quarterly figures from Sam', 'Sam Rivera · 10:42', '/mail/m/1', 'mail'),
                hit('Re: Holiday planning', 'Sam Rivera · Nov 9', '/mail/m/2', 'mail'),
                hit('Sam Rivera', 'sam@example.com', '/mail/c/3', null, 'SR'),
              ],
              total: 7,
            },
          },
          'GET search/calendar': { status: 503, body: { error: 'app_unavailable' } },
        },
      }),
      prepare: async (page) => {
        await openSearch(page);
        await page.getByRole('combobox', { name: 'Search' }).fill('sam');
        await page.getByText('4 more in the app').first().waitFor();
        await page.getByText('Calendar didn’t answer in time.').first().waitFor();
        await page.keyboard.press('ArrowDown');
      },
    },
    {
      id: 'home search none',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: {
          ...home,
          'GET search/mail': { body: { results: [], total: 0 } },
          'GET search/calendar': { body: { results: [], total: 0 } },
        },
      }),
      prepare: async (page) => {
        await openSearch(page);
        await page.getByRole('combobox', { name: 'Search' }).fill('xyzzy');
        await page.getByText('No results for “xyzzy”').first().waitFor();
      },
    },
    {
      id: 'home apps menu',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: home }),
      prepare: async (page) => {
        await tiles(page);
        // The phone has no apps menu: the page lists the apps.
        if (phone(page)) return;
        await page.getByRole('button', { name: 'Apps' }).click();
        await page.getByRole('menuitem', { name: 'Calendar' }).waitFor();
      },
    },
    {
      id: 'home apps menu german',
      path: '/hub/',
      opts: mock({
        signedIn: true,
        routes: {
          ...home,
          'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } },
        },
      }),
      prepare: async (page) => {
        await page.getByRole('banner').getByRole('button', { name: 'Roedy Hub' }).waitFor();
        await tiles(page);
        if (phone(page)) return;
        await page.getByRole('button', { name: 'Apps' }).click();
        // Names, not translated: Hub, Account and Admin; the apps in German.
        for (const name of ['Hub', 'Account', 'Admin'])
          await page.getByRole('menuitem', { name, exact: true }).waitFor();
      },
    },
    {
      id: 'home account menu',
      path: '/hub/',
      opts: mock({ signedIn: true, routes: home }),
      prepare: async (page) => {
        await tiles(page);
        if (phone(page))
          await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'More' }).click();
        else await page.getByRole('button', { name: SESSION.user.name }).click();
        await page.getByRole('button', { name: 'Sign out' }).waitFor();
      },
    },
  ];
};
