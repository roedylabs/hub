import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

// The header with each of its menus open, in Start, in Account and in Administration, on the desktop and the narrow
// desktop, in English and in German: the apps menu (Start, Account and Admin with their logos, the open one tilted; a
// line; the apps, one of them offline), the account menu, the bell with notifications of apps and of the hub itself. The
// apps menu and the account menu also in a window too low for them, below both rows of the notice bar: they scroll, as
// does the app switcher of the frame.
// On the phone the account sheet of the hub's header, whose bell is a link there (`inbox.mjs`); Account and
// Administration have neither bell nor avatar there. Then the hub's frame in an app's page, which brings no tokens of
// its own: the app switcher with apps, without, signed out and not loaded, the bell with notifications, without, while
// it loads, not loaded, trying again, as high as before, and signed out, the account menu, while it loads, not loaded,
// signed out and after a choice that was not saved – each on the phone as its sheet. And the notice bar in its tones,
// those of the area's colour in each area, in "warning" also with the pointer on its link, and while maintenance mode is
// on, over the banner.
export default ({ mock, SESSION }) => {
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const own = (id, topic, title, body, hours) => ({
    id,
    app: null,
    topic,
    title,
    body,
    link: '/hub/start',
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
  /** The bell in the web app's own texts: its button's name, and where the hub's own notifications come from. */
  const bellText = (m) => ({
    texts: m,
    button: m.bell_toggle_unread.replace('{count}', String(NOTIFICATIONS.unread)),
    sources: [
      [m.switcher_account, m.bell_topic_security],
      [m.switcher_admin, m.bell_topic_updates],
      [m.switcher_admin, m.bell_topic_apps],
      [m.switcher_admin, m.bell_topic_users],
    ].map((parts) => parts.join(' · ')),
  });
  const bell = { en: bellText(en), de: bellText(de) };

  /** The apps menu, on the phone a sheet with links, and an entry of it. */
  const apps = (page) => {
    const menu = page.getByRole(phone(page) ? 'dialog' : 'menu', { name: 'Apps' });
    return { menu, entry: (name) => menu.getByRole(phone(page) ? 'link' : 'menuitem', { name, exact: true }) };
  };
  /** What opens from the header: how, and what shows that it is there. */
  const menus = {
    'apps menu': async (page, lang, open) => {
      await page.getByRole('button', { name: 'Apps', exact: true }).click();
      const { menu, entry } = apps(page);
      // Names, not translated: Start, Account and Admin.
      for (const name of ['Start', 'Account', 'Admin']) await entry(name).waitFor();
      const current = menu.locator('[aria-current="page"]');
      if ((await current.textContent()).trim() !== open) throw new Error(`header.mjs: ${open} is not the marked entry`);
    },
    'account menu': async (page) => {
      await page.getByRole('button', { name: SESSION.user.name }).click();
      // Its last row, "Sign out", in either language.
      await page.locator('button.logout').waitFor();
    },
    bell: async (page, lang) => {
      await page.getByRole('button', { name: bell[lang].button, exact: true }).click();
      for (const source of bell[lang].sources)
        await page.locator('roedy-notification-bell').getByText(source, { exact: true }).waitFor();
      await page.getByRole('link', { name: bell[lang].texts.bell_all, exact: true }).waitFor();
    },
  };
  const areas = [
    { area: 'start', path: '/hub/start', open: 'Start', accent: 'honey' },
    { area: 'account', path: '/hub/account/general', open: 'Account', accent: 'orchid' },
    { area: 'administration', path: '/hub/admin/apps', open: 'Admin', accent: 'lavender' },
  ];
  const languages = [
    ['en', ''],
    ['de', ' (German)'],
  ];
  const open = areas.flatMap(({ area, path, open: entry, accent }) =>
    Object.entries(menus).flatMap(([menu, show]) =>
      languages.map(([lang, suffix]) => ({
        id: `header ${area} ${menu}${suffix}`,
        path,
        accent,
        views: area === 'start' && menu === 'account menu' ? ['desktop', 'narrow', 'mobile'] : ['desktop', 'narrow'],
        opts: mock({ signedIn: true, routes: answers(lang) }),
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
<roedy-app-switcher></roedy-app-switcher><roedy-account-menu></roedy-account-menu></header>
<main><h1>Mail</h1></main></body></html>`,
        }),
    );
  const unauthorized = { status: 401, body: { error: 'unauthorized' } };
  const refused = { status: 500, body: { error: 'internal' } };
  const pending = () => new Promise(() => {});
  const switcher = async (page) => {
    await page.getByRole('button', { name: 'Apps', exact: true }).click();
    await apps(page).entry('Start').waitFor();
  };
  /** Opens the account menu from the avatar, which bears the user's name or, without one, "Account". */
  const account =
    (text, name = null) =>
    async (page, lang) => {
      const { texts } = bell[lang];
      const menu = page.locator('roedy-account-menu');
      await menu.getByRole('button', { name: name ?? texts.shell_account, exact: true }).click();
      await menu.getByText(texts[text], { exact: true }).waitFor();
    };
  /** A choice that the hub does not take: a message below says so. */
  const notSaved = async (page, lang) => {
    const { texts } = bell[lang];
    await account('shell_admin', SESSION.user.name)(page, lang);
    await page.locator('roedy-account-menu').getByRole('radio', { name: texts.account_dark, exact: true }).click();
    await page.getByRole('alert').getByText(texts.error_pref, { exact: true }).waitFor();
  };
  /** Opens the bell without a list: `text` stands in its place, and below it the link, except signed out. */
  const without = (text) => async (page, lang) => {
    const { texts } = bell[lang];
    const inBell = page.locator('roedy-notification-bell');
    await inBell.getByRole('button', { name: texts.bell_toggle, exact: true }).click();
    await inBell.getByText(texts[text], { exact: true }).waitFor();
    const links = await inBell.getByRole('link', { name: texts.bell_all, exact: true }).count();
    if (links !== (text === 'bell_signed_out' ? 0 : 1)) throw new Error(`header.mjs: ${links} links below ${text}`);
  };
  /** "Try again" after a failed load: the panel keeps its height. */
  const again = async (page, lang) => {
    const { texts } = bell[lang];
    await without('bell_failed')(page, lang);
    const height = async () => (await page.locator('roedy-notification-bell [part~="panel"]').boundingBox()).height;
    const before = await height();
    await page.getByRole('button', { name: texts.bell_retry, exact: true }).click();
    await page.getByText(texts.bell_loading, { exact: true }).waitFor();
    if ((await height()) !== before) throw new Error(`header.mjs: the bell's panel changed its height (${before} px)`);
  };
  const frame = [
    ['switcher', {}, (page) => menus['apps menu'](page, 'en', 'Mail')],
    ['switcher without apps', { 'GET apps': { body: { apps: [] } } }, switcher],
    [
      'switcher signed out',
      { 'GET apps': unauthorized, 'GET session': unauthorized, 'GET notifications': unauthorized },
      switcher,
    ],
    ['switcher not loaded', { 'GET apps': refused }, switcher],
    ['bell', {}, menus.bell],
    [
      'bell without notifications',
      { 'GET notifications': { body: { notifications: [], unread: 0, more: false } } },
      without('bell_empty_title'),
    ],
    ['bell loading', { 'GET notifications': pending }, without('bell_loading')],
    ['bell not loaded', { 'GET notifications': refused }, without('bell_failed')],
    ['bell trying again', { 'GET notifications': [refused, pending] }, again],
    [
      'bell signed out',
      { 'GET apps': unauthorized, 'GET session': unauthorized, 'GET notifications': unauthorized },
      without('bell_signed_out'),
    ],
    ['account menu', {}, account('shell_admin', SESSION.user.name)],
    ['account menu loading', { 'GET session': pending }, account('loading_data')],
    ['account menu not loaded', { 'GET session': refused }, account('switcher_retry')],
    [
      'account menu signed out',
      { 'GET apps': unauthorized, 'GET session': unauthorized, 'GET notifications': unauthorized },
      account('switcher_sign_in'),
    ],
    ['account menu not saved', { 'PUT settings': refused }, notSaved],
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
    title: { en: 'Calendar is here', de: 'Calendar is here' },
    text: { en: 'Plan meetings with your team.', de: 'Plan meetings with your team.' },
    link: 'https://example.com/calendar',
    link_label: null,
    tone,
    icon: 'ti-calendar-event',
    closable: true,
    ends_at: null,
  });
  // "Accent" and "soft" take the area's colour, "dark" and "warning" look the same everywhere.
  const bar = areas.flatMap(({ area, path, accent }) =>
    (area === 'start' ? ['accent', 'soft', 'dark', 'warning'] : ['accent', 'soft']).map((tone) => ({
      id: `notice bar ${area} ${tone}`,
      path,
      accent,
      opts: mock({
        signedIn: true,
        routes: answers('en', { 'GET notices': { body: { maintenance: null, banner: banner(tone) } } }),
      }),
      prepare: (page) => page.locator('roedy-notice-bar').getByRole('link', { name: 'Learn more' }).waitFor(),
    })),
  );
  const [warning] = bar.filter(({ id }) => id === 'notice bar start warning');
  const pointed = {
    ...warning,
    id: 'notice bar pointed at',
    views: ['desktop'],
    prepare: async (page) => {
      await warning.prepare(page);
      await page.locator('roedy-notice-bar').getByRole('link', { name: 'Learn more' }).hover();
    },
  };
  // Maintenance mode warns, with the way to its page for administrators.
  const both = {
    maintenance: { message: null, until: '2099-01-01T12:00:00Z', manage: '/hub/admin/maintenance' },
    banner: banner('accent'),
  };
  const maintenance = languages.map(([lang, suffix]) => ({
    id: `notice bar maintenance${suffix}`,
    path: '/hub/start',
    accent: 'honey',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({
      signedIn: true,
      routes: answers(lang, { 'GET notices': { body: both } }),
    }),
    prepare: async (page) => {
      const texts = lang === 'de' ? de : en;
      const row = page.locator('roedy-notice-bar [data-notice="maintenance"]');
      await row.getByText(texts.notice_maint_admin_title).waitFor();
      await row.getByRole('link', { name: texts.notice_manage }).waitFor();
    },
  }));
  /** A menu in a window too low for it: it ends above the window's edge and scrolls down to its last row or app. */
  const low = (menu, last, more) => ({
    id: `header ${menu} in a low window`,
    path: '/hub/start',
    accent: 'honey',
    views: ['desktop'],
    opts: mock({ signedIn: true, routes: answers('en', { 'GET notices': { body: both }, ...more }) }),
    prepare: async (page) => {
      await page.setViewportSize({ width: 1024, height: 480 });
      await page.locator('roedy-notice-bar').getByRole('link', { name: 'Learn more' }).waitFor();
      await menus[menu](page, 'en', 'Start');
      const problems = await page.locator(last).evaluate((last) => {
        const inside = ({ top, bottom }) => top >= 0 && bottom <= innerHeight;
        const pop = last.closest('[data-pop]');
        const problems = inside(pop.getBoundingClientRect()) ? [] : ['it leaves the window'];
        last.focus();
        const at = last.getBoundingClientRect();
        if (!inside(at) || !last.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)))
          problems.push(`"${last.textContent.trim()}" is out of reach`);
        for (let el = pop.parentElement; el; el = el.parentElement)
          if (el.scrollTop > 0) problems.push('the page scrolled');
        return problems;
      });
      if (problems.length) throw new Error(`header.mjs: the ${menu} in a low window: ${problems.join('; ')}`);
    },
  });
  /** Nine apps: with the hub's entries four rows. */
  const many = [1, 2, 3].flatMap((n) =>
    HOME_APPS.map((app) => {
      const [slug, name] = [`${app.slug}-${n}`, `${app.name} ${n}`];
      return { ...app, slug, name, entries: [{ ...app.entries[0], name }] };
    }),
  );
  const lows = [
    low('account menu', 'button.logout'),
    low('apps menu', '[role="menuitem"] >> nth=-1', { 'GET apps': { body: { apps: many } } }),
    {
      id: 'frame switcher in a low window',
      path: '/mail/',
      before: appPage('en'),
      views: ['desktop'],
      opts: mock({ signedIn: true, routes: answers('en', { 'GET apps': { body: { apps: many } } }) }),
      prepare: async (page) => {
        await page.setViewportSize({ width: 1024, height: 320 });
        await page.locator('roedy-app-switcher:defined').waitFor();
        await switcher(page);
        const scrolls = (menu) => menu.scrollHeight > menu.clientHeight;
        if (!(await page.locator('roedy-app-switcher [part~="menu"]').evaluate(scrolls)))
          throw new Error('header.mjs: the app switcher has room enough in a low window');
      },
    },
  ];

  return [...open, ...lows, ...frame, ...bar, pointed, ...maintenance];
};
