// "All licenses" over the hub's page in Administration › Apps, opened from its row: the list with all packages, those
// of the web app, a package opened with two texts, a search and one without a match, a list without the server's
// packages, while it loads, and failed: with an error of the hub's and without a connection. Over the page of an app:
// its own list, a section without packages, and an app that does not answer. On the desktop, the narrow desktop and the
// phone, the list and the app that does not answer also in German and at the least width. In windows too low for the
// head and the search above the list (a phone on its side, with its keyboard) everything scrolls: the search field is
// in sight when the keyboard opens and while one types, the list stays where it is when the keyboard closes, and the
// last package can be reached. A toast (the new order of the apps, which could not be saved) lies over the dialog and
// clear of the field, there too.
import { ADMIN_APPS, ICONS } from '../apps-data.mjs';

export default ({ mock, USER }) => {
  const MIT = (n) =>
    `MIT License\n\nCopyright (c) 2020-2026 The authors of package ${n}\n\n` +
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n'.repeat(12);
  const pkg = (origin, n, name, license = 'MIT') => ({
    name,
    version: `${n % 7}.${n % 11}.${n % 5}`,
    license,
    url: `https://example.com/${n}`,
    origin,
    texts: [n % 40],
  });
  const WEB = [
    'svelte',
    '@example-typefaces/a-variable-font-with-a-long-name',
    'clsx',
    'qrcode',
    'devalue',
    'paraglide',
    'icons',
  ].map((name, n) => pkg('web', n, name, n === 1 ? 'OFL-1.1' : 'MIT'));
  const SERVER = [
    { ...pkg('server', 0, 'C library'), version: '' },
    {
      ...pkg('server', 1, 'tls'),
      license: 'Apache-2.0 AND BSD-3-Clause AND ISC AND MIT AND Unicode-3.0',
      texts: [1, 2],
    },
    ...Array.from({ length: 160 }, (_, n) => pkg('server', n, `crate-${n}`, 'MIT OR Apache-2.0')),
    { ...pkg('server', 3, 'without-a-text'), url: undefined, texts: [] },
  ];
  const LIST = {
    version: 1,
    packages: [...WEB, ...SERVER].sort((a, b) => a.name.localeCompare(b.name, 'en')),
    texts: Array.from({ length: 40 }, (_, n) => MIT(n)),
  };
  const ONLY_WEB = { ...LIST, packages: WEB };
  const [MAIL, NOTES] = ADMIN_APPS;

  /** What the hub's page and the list of the apps ask for. */
  const PAGE = {
    ...ICONS,
    'GET users': { body: { users: [USER] } },
    'GET admin/updates': { body: { enabled: true, items: [] } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
  };
  const GERMAN = { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } };
  const never = () => new Promise(() => {});
  /** What the hub says for an app that does not answer it. */
  const SILENT = { status: 503, body: { error: 'app_unavailable' } };

  const row = (page) => page.getByRole('link', { name: /^(Licenses of all packages|Lizenzen aller Pakete)$/ });
  /**
   * The page with the dialog open; `answer` is what the list's address says: a list, a status, `null` for silence.
   * `from`: the page before it, and the way to it. `app`: the page is this app's, and `answer` the hub's for it.
   */
  const over = (id, answer, prepare, { views = ['desktop', 'narrow', 'mobile'], routes = {}, from, app } = {}) => ({
    id: `licenses ${id}`,
    path: from?.path ?? `/hub/admin/apps/${app?.slug ?? 'hub'}`,
    views,
    opts: mock({
      signedIn: true,
      routes: {
        ...PAGE,
        ...(app && {
          [`GET admin/apps/${app.slug}`]: { body: { app } },
          [`GET admin/apps/${app.slug}/users`]: { body: { users: [], invites: [] } },
          [`GET admin/apps/${app.slug}/licenses`]: answer,
        }),
        ...routes,
      },
    }),
    before: (page) =>
      page.route('**/_hub/licenses.json', (route) => {
        if (answer === never) return never();
        if (answer === null) return route.abort('internetdisconnected');
        if (typeof answer === 'number') return route.fulfill({ status: answer, body: '' });
        return route.fulfill({ json: answer });
      }),
    prepare: async (page) => {
      await from?.go(page);
      await row(page).click({ timeout: 10_000 });
      await page.getByRole('dialog').waitFor();
      await prepare(page);
    },
  });
  const field = (page) => page.getByRole('dialog').getByRole('textbox');
  const rows = (page) => page.getByRole('dialog').locator('.toggle');
  const listed = (page) => rows(page).first().waitFor();
  const section = (page, n) => page.getByRole('dialog').getByRole('radio').nth(n).click();
  const noText = (page) => page.getByText('This package has no license text of its own.').waitFor();
  const card = (title) => (page) => page.getByRole('dialog').getByText(title).waitFor();

  /**
   * Windows too low for the dialog: the phone's with its keyboard open, down to a small phone held sideways; the
   * desktop's, which a larger phone has when it is held sideways, down to the least its keyboard leaves.
   */
  const low = ({ width }) =>
    width < 640
      ? [500, 430, 150].map((height) => ({ width, height }))
      : [390, 200, 110].map((height) => ({ width: 844, height }));
  /** The window at `size`, and the page as it is then. */
  const resize = async (page, size) => {
    await page.setViewportSize(size);
    await page.waitForFunction((height) => innerHeight === height, size.height);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  /** All of the field lies in the window and in the dialog, and nothing covers it. */
  const inSight = (page) =>
    field(page).evaluate((el) => {
      const { left, width, top, bottom } = el.getBoundingClientRect();
      return [top + 2, bottom - 2].every((y) => document.elementFromPoint(left + width / 2, y) === el);
    });

  return [
    over('all', LIST, listed),
    over('of the web app', LIST, async (page) => {
      await listed(page);
      await section(page, 1);
      await page.waitForFunction((n) => document.querySelectorAll('[role=dialog] .toggle').length === n, WEB.length);
    }),
    over('of a package', LIST, async (page) => {
      await listed(page);
      await field(page).fill('tls');
      await rows(page).first().click();
      await page.getByRole('region', { name: 'License text of tls (2 of 2)' }).waitFor();
    }),
    over('of a package without a text', LIST, async (page) => {
      await listed(page);
      await field(page).fill('without-a-text');
      await rows(page).first().click();
      await noText(page);
    }),
    over('without a match', LIST, async (page) => {
      await listed(page);
      await field(page).fill('nowhere');
      await card('No packages found')(page);
    }),
    over(
      'without the server’s packages',
      { ...ONLY_WEB, incomplete: true },
      card('The list of server packages is missing'),
    ),
    over('loading', never, async (page) => {
      await page.locator('[role=dialog] .skel').first().waitFor();
      // The placeholders show only once it takes longer.
      await page.waitForTimeout(400);
    }),
    over('failed', 500, card('That didn’t work. Please try again.')),
    over('without a connection', null, card('No connection. Please try again.')),
    over('german', LIST, listed, { views: ['desktop', 'mobile', 'tiny'], routes: GERMAN }),
    over('of an app', { body: LIST }, card(`${LIST.packages.length} packages that Mail ships`), { app: MAIL }),
    over(
      'of an app without a server of its own',
      { body: ONLY_WEB },
      async (page) => {
        await listed(page);
        await section(page, 2);
        await card('No packages found')(page);
      },
      { app: MAIL },
    ),
    over('of a silent app', SILENT, card('The app isn’t answering. Please try again.'), { app: NOTES }),
    over('of a silent app, german', SILENT, card('Die App antwortet nicht. Bitte versuchen Sie es erneut.'), {
      app: NOTES,
      views: ['desktop', 'mobile', 'tiny'],
      routes: GERMAN,
    }),
    over(
      'under a toast',
      LIST,
      async (page) => {
        await listed(page);
        const toast = page.locator('.toast');
        await toast.waitFor();
        await field(page).focus();
        const size = page.viewportSize();
        for (const at of [size, low(size)[1]]) {
          await resize(page, at);
          const problem = await toast.evaluate((el) => {
            const t = el.getBoundingClientRect();
            const f = document.querySelector('[role=dialog] input').getBoundingClientRect();
            if (!el.contains(document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)))
              return 'is covered';
            const covers = t.left < f.right && f.left < t.right && t.top < f.bottom && f.top < t.bottom;
            return covers ? 'covers the search field' : '';
          });
          if (problem) throw new Error(`the toast ${problem} at ${at.width} × ${at.height}`);
        }
        await page.setViewportSize(size);
      },
      {
        from: {
          path: '/hub/admin/apps',
          go: async (page) => {
            await page.getByRole('button', { name: 'Move Mail down' }).click();
            await page.getByRole('link', { name: /^Roedy Hub/ }).click();
          },
        },
        routes: {
          // Answered only once the dialog is open.
          'PATCH admin/apps': async (request) => {
            await request.frame().getByRole('dialog').waitFor();
            return { status: 500, body: { error: 'internal' } };
          },
        },
      },
    ),
    over(
      'in a low window',
      LIST,
      async (page) => {
        await listed(page);
        const size = page.viewportSize();
        // Far down in the list, which leaves the field above it as long as the window is high enough.
        await rows(page).nth(80).scrollIntoViewIfNeeded();
        await field(page).focus();
        for (const at of low(size)) {
          await resize(page, at);
          if (!(await inSight(page))) throw new Error(`the search field is out of sight at ${at.width} × ${at.height}`);
        }
        // Scrolled on with the keyboard open, and that closed: the list does not go back to the field.
        await rows(page).nth(80).scrollIntoViewIfNeeded();
        const { width, height } = page.viewportSize();
        await resize(page, { width, height: height + 150 });
        if (
          !(await rows(page)
            .first()
            .evaluate((el) => el.getBoundingClientRect().bottom < 0))
        )
          throw new Error('the list is back at its start in a higher window');
        await page.keyboard.type('c');
        if (!(await inSight(page))) throw new Error('the search field is out of sight while typing');
        await field(page).fill('');
        // The last package is the one without a text.
        await rows(page).last().click({ timeout: 3000 });
        await noText(page);
        await page.setViewportSize(size);
      },
      { views: ['desktop', 'mobile'] },
    ),
  ];
};
