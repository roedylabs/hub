import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';
import notifications from './notifications.mjs';
import security from './security.mjs';
import users from './users.mjs';

// Bottom sheets on the phone (the shell boards' "Bottom sheets (2026-12-14)"): the app switcher from "Apps" in the
// bottom bar, the account menu from the avatar, the notification bell – opened in Account, the hub's own pages have a
// link there – with a list longer than the sheet, the pick list "Country or region" of Language & region, the
// confirmation "Sign out all others" of Security and the form "Invite people" of Users – each open, and held 120 px
// down by the finger, the backdrop fading along. Only in the phone's view (`views`). The app switcher without
// administrator rights: `inbox.mjs`.
export default (helpers) => {
  const { mock } = helpers;
  const views = ['mobile'];
  const pick = (list, id) => {
    const found = list.find((s) => s.id === id);
    if (!found) throw new Error(`sheets.mjs: no scenario "${id}"`);
    return found;
  };
  /** Presses the sheet at its grab handle and drags it `by` px down without letting go. */
  const hold = async (page, sheet, by = 120) => {
    const box = await sheet.boundingBox();
    if (!box) throw new Error('sheets.mjs: no sheet to drag');
    const x = box.x + box.width / 2;
    const y = box.y + 12;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + by, { steps: 8 });
  };
  /** The scenario `id` of a module, open and held down: `sheet` finds the sheet once it is open. */
  const both = (scenario, id, sheet) => [
    { ...scenario, id, views },
    {
      ...scenario,
      id: `${id} dragged`,
      views,
      prepare: async (page) => {
        await scenario.prepare(page);
        await hold(page, sheet(page));
      },
    },
  ];

  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const apps = [
    ['mail', 'Mail', 'New email from Sam Example', 'Quarterly figures'],
    ['calendar', 'Calendar', 'Invitation: Design review', 'Tomorrow, 10:00–11:00'],
    ['notes', 'Notes', 'Robin Example shared a note', 'Packing list'],
  ];
  const NOTICES = {
    notifications: Array.from({ length: 10 }, (_, i) => {
      const [slug, name, title, body] = apps[i % apps.length];
      return {
        id: `n${i + 1}`,
        app: { slug, name, icon: `/api/v1/apps/${slug}/icon.svg?v=0123456789abcdef` },
        topic: 'new',
        title,
        body,
        link: `/${slug}/`,
        created_at: at(i * 5 + 0.2),
        read: i > 2,
      };
    }),
    unread: 3,
    more: false,
  };
  const home = mock({
    signedIn: true,
    routes: {
      ...ICONS,
      'GET apps': { body: { apps: HOME_APPS } },
      'GET admin/apps': { body: { apps: ADMIN_APPS } },
      'GET notifications': { body: NOTICES },
    },
  });
  const tiles = (page) => page.getByRole('link', { name: 'Mail' }).first().waitFor();
  const bell = (page) => page.locator('roedy-notification-bell');
  const settings = pick(notifications(helpers), 'notifications');

  return [
    ...both(
      {
        path: '/hub/start',
        opts: home,
        prepare: async (page) => {
          await tiles(page);
          await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'Apps' }).click();
          await page.getByRole('dialog', { name: 'Apps' }).getByRole('link', { name: 'Mail' }).waitFor();
        },
      },
      'sheet apps',
      (page) => page.getByRole('dialog', { name: 'Apps' }),
    ),
    ...both(
      {
        path: '/hub/start',
        opts: home,
        prepare: async (page) => {
          await tiles(page);
          await page.getByRole('button', { name: helpers.SESSION.user.name }).click();
          await page.getByRole('button', { name: 'Sign out' }).waitFor();
        },
      },
      'sheet account',
      (page) => page.getByRole('dialog', { name: helpers.SESSION.user.name }),
    ),
    ...both(
      {
        ...settings,
        opts: { ...settings.opts, 'GET notifications': { body: NOTICES } },
        prepare: async (page) => {
          await settings.prepare(page);
          await page.getByRole('button', { name: 'Open the bell' }).click();
          await bell(page).getByText('Robin Example shared a note').first().waitFor();
          // Below the list, which scrolls: in sight from the start.
          const link = await bell(page).getByRole('link', { name: 'All notifications' }).boundingBox();
          if (!link || link.y + link.height > page.viewportSize().height)
            throw new Error('sheets.mjs: "All notifications" is not in sight');
        },
      },
      'sheet bell',
      (page) => bell(page).locator('[part~="panel"]'),
    ),
    ...both(
      {
        path: '/hub/account/language',
        opts: mock({ signedIn: true }),
        prepare: async (page) => {
          await page
            .getByRole('button', { name: /^Country or region/ })
            .first()
            .click();
          await page.getByRole('dialog', { name: 'Country or region' }).waitFor();
        },
      },
      'sheet pick list',
      (page) => page.getByRole('dialog', { name: 'Country or region' }),
    ),
    ...both(pick(security(helpers), 'security sign out others'), 'sheet sign out others', (page) =>
      page.getByRole('alertdialog').first(),
    ),
    ...both(pick(users(helpers), 'users invite'), 'sheet invite', (page) =>
      page.getByRole('dialog', { name: 'Invite people' }),
    ),
  ];
};
