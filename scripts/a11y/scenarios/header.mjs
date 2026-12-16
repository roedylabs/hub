import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';
import maintenance from './maintenance.mjs';

// The header with each of its menus open, in the hub, in Account and in Administration, on the desktop and the narrow
// desktop, in English and in German: the apps menu (Hub, Account and Admin with their logos, the open one tilted; a
// line; the apps, one of them offline), the account menu, the bell with notifications of apps and of the hub itself.
// On the phone the sheets of the hub's header; Account and Administration have neither bell nor avatar there.
// Then the hub's frame in an app's page, which brings no tokens of its own: the app switcher with apps, without, signed
// out and not loaded, and the bell. And the notice bar in its tones, those of the area's colour in each area.
export default (helpers) => {
  const { mock, SESSION } = helpers;
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const own = (id, topic, title, body, hours) => ({
    id,
    app: null,
    topic,
    title,
    body,
    link: '/hub/',
    created_at: at(hours),
    read: hours > 30,
  });
  const NOTIFICATIONS = {
    notifications: [
      {
        id: 'n1',
        app: { slug: 'mail', name: 'Mail', icon: '/api/v1/apps/mail/icon.svg?v=0123456789abcdef' },
        topic: 'new',
        title: 'New email from Sam Example',
        body: 'Quarterly figures',
        link: '/mail/',
        created_at: at(0.2),
        read: false,
      },
      own('n2', 'security', 'New sign-in to your account', 'Firefox on Linux', 1),
      own('n3', 'updates', 'Version 1.1.0 is available', 'Roedy Hub', 26),
      own('n4', 'apps', 'Calendar is offline', null, 50),
      own('n5', 'users', 'Jordan Hale accepted the invitation', null, 120),
    ],
    unread: 3,
    more: false,
  };
  const answers = (lang, more = {}) => ({
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
    'GET notifications': { body: NOTIFICATIONS },
    'GET settings': { body: { version: 1, settings: { lang, mode: null } } },
    ...more,
  });
  const phone = (page) => page.viewportSize().width < 640;
  const text = {
    en: {
      bell: /^Notifications/,
      signOut: 'Sign out',
      sources: ['Account · Security', 'Admin · Updates', 'Admin · Apps', 'Admin · Users'],
    },
    de: {
      bell: /^Benachrichtigungen/,
      signOut: 'Abmelden',
      sources: ['Account · Sicherheit', 'Admin · Updates', 'Admin · Apps', 'Admin · Benutzer'],
    },
  };

  /** What opens from the header: how, and what shows that it is there. */
  const menus = {
    'apps menu': async (page, lang, open) => {
      await page.getByRole('button', { name: 'Apps', exact: true }).click();
      // Names, not translated: Hub, Account and Admin.
      for (const name of ['Hub', 'Account', 'Admin']) await page.getByRole('menuitem', { name, exact: true }).waitFor();
      const current = page.getByRole('menu').locator('[aria-current="page"]');
      if ((await current.textContent()).trim() !== open) throw new Error(`header.mjs: ${open} is not the marked entry`);
    },
    'account menu': async (page, lang) => {
      await page.getByRole('button', { name: SESSION.user.name }).click();
      await page.getByRole('button', { name: text[lang].signOut }).waitFor();
    },
    bell: async (page, lang) => {
      await page.getByRole('button', { name: text[lang].bell }).click();
      for (const source of text[lang].sources)
        await page.locator('roedy-notification-bell').getByText(source, { exact: true }).waitFor();
    },
  };
  const admin = maintenance(helpers).find((s) => s.id === 'maintenance off');
  const areas = [
    { area: 'hub', path: '/hub/', open: 'Hub', accent: 'apricot' },
    { area: 'account', path: '/hub/account/general', open: 'Account', accent: 'orchid' },
    { area: 'administration', path: admin.path, routes: admin.opts, open: 'Admin', accent: 'lavender' },
  ];
  const languages = [
    ['en', ''],
    ['de', ' (German)'],
  ];
  const open = areas.flatMap(({ area, path, routes, open: entry, accent }) =>
    Object.entries(menus).flatMap(([menu, show]) =>
      languages.map(([lang, suffix]) => ({
        id: `header ${area} ${menu}${suffix}`,
        path,
        accent,
        views: area === 'hub' && menu !== 'apps menu' ? ['desktop', 'narrow', 'mobile'] : ['desktop', 'narrow'],
        opts: mock({ signedIn: true, routes: { ...routes, ...answers(lang) } }),
        prepare: async (page) => {
          await page.locator(`html[lang="${lang}"]`).waitFor({ state: 'attached' });
          if (phone(page)) await page.getByRole('navigation').waitFor();
          await show(page, lang, entry);
        },
      })),
    ),
  );

  /** A page of the app Mail with the frame in its header, as the contract shows it. */
  const appPage = (lang) => (page) =>
    page.route(
      (url) => url.pathname === '/mail/',
      (req) =>
        req.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Mail</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<script type="module" src="/src/frame/frame.ts"></script></head><body><roedy-notice-bar></roedy-notice-bar>
<header style="display:flex;justify-content:flex-end"><roedy-notification-bell></roedy-notification-bell>
<roedy-app-switcher></roedy-app-switcher></header><main><h1>Mail</h1></main></body></html>`,
        }),
    );
  const unauthorized = { status: 401, body: { error: 'unauthorized' } };
  const switcher = async (page) => {
    await page.getByRole('button', { name: 'Apps', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Hub', exact: true }).waitFor();
  };
  const frame = [
    ['switcher', {}, (page) => menus['apps menu'](page, 'en', 'Mail')],
    ['switcher without apps', { 'GET apps': { body: { apps: [] } } }, switcher],
    [
      'switcher signed out',
      { 'GET apps': unauthorized, 'GET session': unauthorized, 'GET notifications': unauthorized },
      switcher,
    ],
    ['switcher not loaded', { 'GET apps': { status: 500, body: { error: 'internal' } } }, switcher],
    ['bell', {}, menus.bell],
  ].flatMap(([id, more, show]) =>
    languages.map(([lang, suffix]) => ({
      id: `frame ${id}${suffix}`,
      path: '/mail/',
      before: appPage(lang),
      opts: mock({ signedIn: true, routes: answers(lang, more) }),
      prepare: async (page) => {
        await page.locator('roedy-app-switcher:defined').waitFor();
        await show(page, lang);
      },
    })),
  );

  const banner = (tone) => ({
    revision: 1,
    title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
    text: { en: 'Plan meetings with your team.', de: 'Planen Sie Termine mit Ihrem Team.' },
    link: 'https://example.com/calendar',
    link_label: null,
    tone,
    icon: 'ti-calendar-event',
    closable: true,
    ends_at: null,
  });
  // "Accent" and "soft" take the area's colour, "dark" and "warning" look the same everywhere.
  const bar = areas.flatMap(({ area, path, routes, accent }) =>
    (area === 'hub' ? ['accent', 'soft', 'dark', 'warning'] : ['accent', 'soft']).map((tone) => ({
      id: `notice bar ${area} ${tone}`,
      path,
      accent,
      opts: mock({
        signedIn: true,
        routes: {
          ...routes,
          ...answers('en', { 'GET notices': { body: { maintenance: null, banner: banner(tone) } } }),
        },
      }),
      prepare: (page) => page.locator('roedy-notice-bar').getByRole('link', { name: 'Learn more' }).waitFor(),
    })),
  );
  return [...open, ...frame, ...bar];
};
