import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

// The home page in every state, each on the desktop, the narrow desktop and the phone: the tiles – the hub's entries
// Account and, for administrators, Admin first, one app offline – with the hint for the app that waits for pairing,
// without a name in the greeting, of a user, on the narrowest phone; the placeholders while the apps load; the empty
// card of a user, of an administrator without a paired app, also while one waits, and of one without access; the load
// that failed, after too many requests, with "Try again" running; "No connection", on the phone also over the open
// account sheet. The tiles, the empty card and the failed load in German too. The header's menus are in `header.mjs`,
// its search in `search.mjs`, the sidebar and the phone's tabs in `inbox.mjs`.
export default ({ mock, SESSION }) => {
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const unnamed = { ...SESSION, user: { ...SESSION.user, name: '' } };
  const PAIRED = ADMIN_APPS.filter((app) => app.state === 'paired');
  const PENDING = ADMIN_APPS.filter((app) => app.state === 'pending');
  const user = { 'GET session': { body: asUser } };
  const apps = (mine, all = []) => ({
    ...ICONS,
    'GET apps': { body: { apps: mine } },
    'GET admin/apps': { body: { apps: all } },
  });
  const german = { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } };
  const failed = { status: 500, body: { error: 'internal' } };
  const never = () => new Promise(() => {});
  const later = (answer) => new Promise((resolve) => setTimeout(resolve, 500, answer));

  const state = (id, routes, prepare, extra = {}) => ({
    id: `home${id && ` ${id}`}`,
    path: '/hub/start',
    accent: 'honey',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({ signedIn: true, routes }),
    prepare,
    ...extra,
  });
  const inGerman = (id, routes, prepare) =>
    state(`${id} (German)`.trim(), { ...german, ...routes }, async (page) => {
      await page.locator('html[lang="de"]').waitFor({ state: 'attached' });
      await prepare(page);
    });

  /** The tiles are there, in their order, and "Offline" lies beside the icon of its tile, not over it. */
  const tiles = (names) => async (page) => {
    await page.getByRole('link', { name: names.at(-1), exact: true }).waitFor();
    const shown = await page.locator('li.tile a').allTextContents();
    if (shown.join() !== names.join()) throw new Error(`home.mjs: the tiles are ${shown}, not ${names}`);
    // Their last animation has ended before anything is measured.
    await page.waitForTimeout(800);
    for (const tile of await page.locator('li.tile.offline').all()) {
      const [icon, pill] = [await tile.locator('.icon').boundingBox(), await tile.locator('.off').boundingBox()];
      const apart = pill.x >= icon.x + icon.width || pill.y >= icon.y + icon.height;
      if (!apart) throw new Error('home.mjs: "Offline" lies over the icon of its tile');
    }
  };
  const hint = (m, name) => (page) =>
    page.getByRole('note').getByText(m.home_pending_one.replace('{name}', name)).waitFor();
  const card = (title, text) => async (page) => {
    await page.getByText(title, { exact: true }).waitFor();
    await page.getByText(text, { exact: true }).waitFor();
  };
  const both =
    (...steps) =>
    async (page) => {
      for (const step of steps) await step(page);
    };
  const ADMIN_TILES = tiles(['Account', 'Admin', ...HOME_APPS.map((app) => app.name)]);
  /** "No connection" lies over everything – the header's two ends and, on the phone, the tabs – and can be used. */
  const disconnect = async (page) => {
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    const message = page.getByRole('alertdialog', { name: 'No connection' });
    await message.getByRole('button', { name: 'Try now' }).click({ trial: true });
    const covers = await message.evaluate((box) => {
      const points = [
        [40, 30],
        [innerWidth - 40, 30],
        [40, innerHeight - 30],
      ];
      return points.every(([x, y]) => box.parentElement.contains(document.elementFromPoint(x, y)));
    });
    if (!covers) throw new Error('home.mjs: "No connection" does not cover the whole window');
  };

  return [
    state('', apps(HOME_APPS, ADMIN_APPS), both(ADMIN_TILES, hint(en, 'calendar'))),
    inGerman('', apps(HOME_APPS, ADMIN_APPS), both(ADMIN_TILES, hint(de, 'calendar'))),
    state(
      'narrowest phone',
      apps(HOME_APPS, ADMIN_APPS),
      async (page) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await ADMIN_TILES(page);
      },
      { views: ['mobile'] },
    ),
    state(
      'without a name',
      { ...apps(HOME_APPS, PAIRED), 'GET session': { body: unnamed } },
      both(ADMIN_TILES, (page) =>
        page.getByRole('heading', { level: 1, name: en.home_hello_anon, exact: true }).waitFor(),
      ),
    ),
    state('user', { ...apps(HOME_APPS.slice(0, 2)), ...user }, tiles(['Account', 'Mail', 'Calendar'])),
    state('loading', { ...apps([]), 'GET apps': never }, (page) =>
      page.getByRole('status').filter({ hasText: en.loading_data }).waitFor({ state: 'attached' }),
    ),
    state('empty user', { ...apps([]), ...user }, card(en.home_empty_title, en.home_empty_text)),
    state('empty admin', apps([]), card(en.home_empty_admin_title, en.home_empty_admin_text)),
    inGerman('empty admin', apps([]), card(de.home_empty_admin_title, de.home_empty_admin_text)),
    state(
      'empty but for a waiting app',
      apps([], PENDING),
      both(card(en.home_empty_admin_title, en.home_empty_admin_text), hint(en, 'calendar')),
    ),
    state('empty without access', apps([], PAIRED), card(en.home_empty_title, en.home_empty_access_text)),
    state(
      'load failed',
      { ...apps([]), 'GET apps': failed },
      card(en.home_load_failed, 'That didn’t work. Please try again.'),
    ),
    // The language comes with the settings, often after the failure: why it failed follows it as well.
    inGerman(
      'load failed',
      { ...apps([]), 'GET apps': failed, 'GET settings': () => later(german['GET settings']) },
      card(de.home_load_failed, de.prof_load_failed_text),
    ),
    state(
      'too many requests',
      { ...apps([]), 'GET apps': { status: 429, body: { error: 'rate_limited', retry_after: 60 } } },
      card(en.home_load_failed, 'Too many requests. Try again in 1 minute.'),
    ),
    state('retrying', { ...apps([]), 'GET apps': [failed, never] }, async (page) => {
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByRole('button', { name: 'Loading …' }).waitFor();
    }),
    state('no connection', apps(HOME_APPS, ADMIN_APPS), both(ADMIN_TILES, disconnect)),
    state(
      'no connection over a sheet',
      apps(HOME_APPS, ADMIN_APPS),
      async (page) => {
        await ADMIN_TILES(page);
        await page.getByRole('button', { name: SESSION.user.name }).click();
        await page.getByRole('button', { name: 'Sign out' }).waitFor();
        await disconnect(page);
      },
      { views: ['mobile'] },
    ),
  ];
};
