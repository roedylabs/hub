import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

// The hub's own pages in their frame: the sidebar with the dashboard and Notifications and the number of unread ones
// (the rail on the narrow desktop, also laid over the page, and folded), on the phone the panel over the tabs, the bell
// that leads to Notifications, with the number on it, and the app switcher of a user without administrator rights (an
// administrator's: `sheets.mjs`). The page Notifications with everything in it, only the unread ones, none, all of them
// read, the placeholders, a failed load and "Try again" running, "No connection" – in English, the list in German too.
// The dashboard's own states are in `home.mjs`.
export default ({ mock, SESSION }) => {
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const everywhere = ['desktop', 'narrow', 'mobile'];
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const sent = (id, hours, title, body, more = {}) => ({
    id,
    app: null,
    topic: 'security',
    title,
    body,
    link: '/hub/account/security',
    created_at: at(hours),
    read: false,
    ...more,
  });
  const from = (slug, name) => ({
    app: { slug, name, icon: `/api/v1/apps/${slug}/icon.svg?v=0123456789abcdef` },
    topic: 'new',
    link: `/${slug}/`,
  });
  const ITEMS = [
    sent('n1', 0.2, 'New email from Sam Example', 'Quarterly figures', from('mail', 'Mail')),
    sent('n2', 0.4, 'New sign-in to your account', 'Firefox on Linux'),
    sent('n3', 0.6, 'Jordan Hale accepted the invitation', null, { topic: 'users', link: null }),
    sent('n4', 30, 'Version 1.1.0 is available', 'Roedy Hub', { topic: 'updates', read: true }),
    sent('n5', 54, 'Calendar is offline', 'It has not answered for five minutes. Its tile says so until it is back.', {
      topic: 'apps',
      read: true,
    }),
  ];
  const READ = ITEMS.map((n) => ({ ...n, read: true }));
  const list = (items) => ({
    'GET notifications': {
      body: { notifications: items, unread: items.filter((n) => !n.read).length, more: false },
    },
  });
  const routes = (items = ITEMS, more = {}) => ({
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
    ...list(items),
    ...more,
  });
  const state = (id, more, prepare, extra = {}) => ({
    id: `inbox ${id}`,
    path: '/hub/start/notifications',
    accent: 'honey',
    opts: mock({ signedIn: true, routes: more }),
    prepare,
    ...extra,
  });
  const rows = (page) => page.locator('[data-row]').first().waitFor();
  const unread = async (page) => {
    await page.getByRole('radio', { name: /^Unread/ }).click();
  };
  const refused = { status: 500, body: { error: 'internal' } };
  const tiles = (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor();

  /** The dashboard in the frame, with the number of unread notifications. */
  const dashboard = (id, prepare, extra = {}) => ({
    id: `hub ${id}`,
    path: '/hub/start',
    accent: 'honey',
    opts: mock({ signedIn: true, routes: routes() }),
    prepare: async (page) => {
      await tiles(page);
      await prepare(page);
    },
    ...extra,
  });
  /** The phone's bell: a link with the number, on the page itself the current one. */
  const bell = async (page, m, current = null) => {
    const name = m.bell_toggle_unread.replace('{count}', '3');
    const link = page.getByRole('banner').getByRole('link', { name, exact: true });
    await link.waitFor();
    const marked = await link.getAttribute('aria-current');
    if (marked !== current) throw new Error(`inbox.mjs: aria-current of the phone's bell is ${marked}, not ${current}`);
  };
  const expand = async (page) => {
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await page.getByRole('button', { name: 'Collapse sidebar' }).waitFor();
  };

  return [
    dashboard('dashboard', (page) => page.getByText('3 unread').first().waitFor({ state: 'attached' }), {
      views: ['narrow'],
    }),
    dashboard('sidebar over the page', expand, { views: ['narrow'] }),
    dashboard(
      'sidebar folded',
      async (page) => {
        await page.getByRole('button', { name: 'Collapse sidebar' }).click();
        await page.waitForTimeout(400);
      },
      { views: ['desktop'] },
    ),
    dashboard('bell of the phone', (page) => bell(page, en), { views: ['mobile'] }),
    dashboard(
      'bell of the phone (German)',
      async (page) => {
        await page.locator('html[lang="de"]').waitFor({ state: 'attached' });
        await bell(page, de);
      },
      {
        views: ['mobile'],
        opts: mock({
          signedIn: true,
          routes: routes(ITEMS, { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } }),
        }),
      },
    ),
    dashboard(
      'apps sheet of a user',
      async (page) => {
        await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'Apps' }).click();
        await page.getByRole('dialog', { name: 'Apps' }).getByRole('link', { name: 'Mail' }).waitFor();
      },
      {
        views: ['mobile'],
        opts: mock({ signedIn: true, routes: routes(ITEMS, { 'GET session': { body: asUser } }) }),
      },
    ),
    state(
      'list',
      routes(),
      async (page) => {
        await rows(page);
        if (page.viewportSize().width < 640) await bell(page, en, 'page');
      },
      { views: everywhere },
    ),
    state(
      'list (German)',
      routes(ITEMS, { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } }),
      async (page) => {
        await page.locator('html[lang="de"]').waitFor({ state: 'attached' });
        await rows(page);
      },
      { views: everywhere },
    ),
    state(
      'unread',
      routes(),
      async (page) => {
        await rows(page);
        await unread(page);
      },
      { views: everywhere },
    ),
    state('none', routes([]), (page) => page.getByText('No notifications').first().waitFor(), { views: everywhere }),
    state(
      'all read',
      routes(READ),
      async (page) => {
        await rows(page);
        await unread(page);
        await page.getByRole('button', { name: 'Show all' }).waitFor();
      },
      { views: everywhere },
    ),
    state(
      'loading',
      { ...routes(), 'GET notifications': () => new Promise(() => {}) },
      (page) => page.getByRole('status', { name: 'Loading data from the server' }).first().waitFor(),
      { views: everywhere },
    ),
    state(
      'load failed',
      { ...routes(), 'GET notifications': refused },
      (page) => page.getByText('Couldn’t load your notifications').first().waitFor(),
      { views: everywhere },
    ),
    state('retrying', { ...routes(), 'GET notifications': [refused, () => new Promise(() => {})] }, async (page) => {
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByRole('button', { name: 'Loading …' }).waitFor();
    }),
    state('no connection', routes(), async (page) => {
      await rows(page);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('alertdialog', { name: 'No connection' }).waitFor();
    }),
  ];
};
