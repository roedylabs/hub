// Administration › Apps: the hub and the list with an app in every status (online with entries and a newer version,
// offline with events waiting, waiting for pairing, switched off), "Add app" filled in and with field errors, the
// pairing code after adding and once it is copied, the question before switching off, the empty list and the failed
// load. The page of an app: paired with its entries, roles and who has access, offline with events waiting, also for so
// long that the hub waits for the app, never online so far, not asked yet, switched off, waiting for pairing, a new
// pairing code, the questions before switching off and removing, without a release so far, who has access still loading,
// that and the versions not loaded, not found and the failed load; the hub's own page, also with who has access still
// loading. Each on the desktop, the narrow desktop (one column beside the rail) and the phone; there the list and an
// app's page with the longest slug at 360 px instead, the copied code at 320 px.
import { ADMIN_APPS, ICONS, PAIRING } from '../apps-data.mjs';

export default ({ mock, button }) => {
  const [mail, notes, calendar] = ADMIN_APPS;
  const list = [
    { ...mail, update: { latest: '1.5.0', notes_url: null } },
    notes,
    calendar,
    {
      ...notes,
      id: 'app-files',
      slug: 'files',
      name: { en: 'Files', de: 'Dateien' },
      enabled: false,
      disabled_at: notes.online_at,
      position: 3,
    },
  ];
  const files = list[3];
  const silent = { health: 'offline', online_at: null, contacted_at: null };
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  /** Notes without an answer for a week: the hub no longer tries to deliver its events. */
  const gone = {
    ...notes,
    online_at: week,
    contacted_at: week,
    events: { ...notes.events, failing_since: week, retry_at: null, given_up: true },
  };
  /** Mail under the longest slug (32 characters); its first entry opens the app's start. */
  const LONG = 'customer-relationship-management';
  const longest = {
    ...mail,
    slug: LONG,
    url: `/${LONG}/`,
    entries: mail.entries.map((entry, i) => {
      const home = i === 0 ? '/' : entry.home;
      return { ...entry, home, url: `/${LONG}${home}` };
    }),
  };
  const person = (id, name, role, app_role, over = {}) => ({
    id,
    status: 'active',
    name,
    email: `${name.split(' ')[0].toLowerCase()}@example.com`,
    role,
    avatar: { color: null },
    app_role,
    ...over,
  });
  const invited = { status: 'invited', avatar: undefined, expired: false };
  /** Who has access to Mail: administrators, people in their own colours, one suspended, one without; two invitations. */
  const users = {
    users: [
      person('01JUSER', 'Alex Example', 'admin', 'admin'),
      person('u1', 'Jordan Hale', 'admin', 'admin', { avatar: { color: 'lavender' } }),
      person('u2', 'Sam Rivera', 'user', 'user', { avatar: { color: 'sage' } }),
      person('u3', 'Robin Park', 'user', 'user', { status: 'locked', avatar: { color: 'sky' } }),
      person('u4', 'Quinn Lee', 'user', null),
    ],
    invites: [
      person('i1', 'Casey Lane', 'user', 'user', { ...invited, name: null }),
      person('i2', 'Taylor Brooks', 'user', 'user', { ...invited, expired: true }),
    ],
  };
  const release = (slug, version, latest, over = {}) => ({
    kind: slug ? 'app' : 'hub',
    slug,
    name: { en: slug ?? 'Roedy Hub', de: slug ?? 'Roedy Hub' },
    icon: null,
    enabled: true,
    version,
    source: { github: `example/${slug ?? 'hub'}` },
    source_url: `https://github.com/example/${slug ?? 'hub'}/releases`,
    latest,
    available: latest !== version,
    notes_url: `https://github.com/example/${slug ?? 'hub'}/releases/tag/v${latest}`,
    checked_at: new Date().toISOString(),
    reason: null,
    ...over,
  });
  const unreleased = { latest: null, available: false, notes_url: null };
  /** Newer versions of the hub and of Mail; the check of Notes failed, Files names no source. */
  const updates = {
    enabled: true,
    interval_hours: 24,
    checked_at: new Date().toISOString(),
    next_at: null,
    available: 2,
    items: [
      release(null, '1.0.0', '1.1.0'),
      release('mail', '1.4.0', '1.5.0'),
      release('notes', '1.4.0', '1.4.0', { reason: 'unreachable' }),
      release('files', '1.4.0', null, { ...unreleased, source: null, source_url: null }),
    ],
  };
  const api = (routes = {}) =>
    mock({
      signedIn: true,
      routes: {
        ...ICONS,
        'GET admin/apps': { body: { apps: list } },
        // Who the list and the hub's page count: accounts and open invitations, each with the apps they have access to.
        'GET users': {
          body: {
            users: [
              { ...users.users[0], apps: { mail: 'admin', notes: 'user' } },
              { ...users.users[2], apps: { mail: 'user' } },
              { ...users.invites[0], apps: {} },
            ],
          },
        },
        'GET admin/updates': { body: updates },
        'GET admin/apps/mail': { body: { app: mail } },
        'GET admin/apps/mail/users': { body: users },
        'GET admin/apps/notes': { body: { app: notes } },
        'GET admin/apps/notes/users': { body: { users: users.users.slice(0, 2), invites: [] } },
        'GET admin/apps/files': { body: { app: files } },
        'GET admin/apps/files/users': { body: { users: users.users.slice(0, 2), invites: [] } },
        'GET admin/apps/calendar': { body: { app: calendar } },
        'GET admin/apps/calendar/users': { body: { users: users.users, invites: [] } },
        'POST admin/apps/calendar/pairing-code': { body: { app: calendar, pairing: PAIRING } },
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Waiting for pairing').first().waitFor();
  const views = ['desktop', 'narrow', 'mobile'];
  const at = (routes) => ({ path: '/hub/admin/apps', views, opts: api(routes) });
  /** The page of an app, or of the hub (`hub`). */
  const atApp = (slug, routes) => ({ path: `/hub/admin/apps/${slug}`, views, opts: api(routes) });
  const failed = { status: 500, body: { error: 'internal' } };
  const shows = (text) => (page) => page.getByText(text).first().waitFor();
  /**
   * Who has access is still on its way when the page waits no longer for it (after five seconds). Its row is scrolled
   * into view, for the picture.
   */
  const stillLoading = async (page) => {
    const row = page.getByRole('region', { name: 'Who has access' }).getByText('Loading data …');
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
  };
  const never = () => new Promise(() => {});
  /** The address shows, and neither the page nor its panel is wider than its place. */
  const fits = (address) => async (page) => {
    await page.getByText(address).first().waitFor();
    const wide = await page.evaluate(() =>
      [document.documentElement, document.querySelector('main')]
        .filter((el) => el.scrollWidth > el.clientWidth)
        .map((el) => el.tagName.toLowerCase()),
    );
    if (wide.length) throw new Error(`wider than its place: ${wide}`);
  };
  /** "Add app" with both addresses typed in. */
  const fillAdd = async (page, slug, internal) => {
    await loaded(page);
    await button(page, 'Add app');
    await page.getByRole('dialog', { name: 'Add app' }).waitFor();
    // The dialog puts the focus in its first field once it is open; filled in before, the text would be lost.
    await page.locator('#ap-slug:focus').waitFor();
    await page.getByLabel('Address', { exact: true }).fill(slug);
    await page.getByLabel('Internal address').fill(internal);
  };
  const submitAdd = (page) => page.locator('#st-fm-ok').dispatchEvent('click');
  const added = {
    'POST admin/apps': { status: 201, body: { app: { ...calendar, slug: 'wiki', id: 'app-wiki' }, pairing: PAIRING } },
  };
  const addWiki = async (page) => {
    await fillAdd(page, 'wiki', 'http://wiki.internal:3000');
    await submitAdd(page);
  };
  /** The dialog with an app's new pairing code, which stands in one line and is not cut off. */
  const newCode = async (page, app) => {
    const dialog = page.getByRole('dialog', { name: `Pairing code for ${app}` });
    await dialog.waitFor();
    const fault = await dialog.getByRole('code').evaluate((code) => {
      if (code.scrollWidth > code.clientWidth) return 'is cut off';
      return code.clientHeight > 1.5 * parseFloat(getComputedStyle(code).lineHeight) ? 'takes several lines' : null;
    });
    if (fault) throw new Error(`the pairing code ${fault}`);
    return dialog;
  };

  return [
    { id: 'apps list', ...at(), prepare: loaded },
    {
      id: 'apps list, long address',
      ...at({ 'GET admin/apps': { body: { apps: [longest] } } }),
      views: ['desktop', 'narrow', 'slim', 'small'],
      prepare: fits(`/${LONG} · `),
    },
    { id: 'apps add', ...at(), prepare: (page) => fillAdd(page, 'wiki', 'http://wiki.internal:3000') },
    {
      id: 'apps add with errors',
      ...at(),
      prepare: async (page) => {
        await fillAdd(page, 'Admin', 'mail.internal/x');
        await submitAdd(page);
        await page.getByText('The hub uses this address itself. Choose another one.').waitFor();
        await page.getByText(/^Enter scheme, host, and port only/).waitFor();
      },
    },
    {
      id: 'apps pairing code',
      ...at(added),
      prepare: async (page) => {
        await addWiki(page);
        await newCode(page, 'wiki');
      },
    },
    {
      id: 'apps pairing code copied',
      ...at(added),
      prepare: async (page) => {
        // On the phone at 320 px: nowhere does the code have less room.
        if (page.viewportSize().width < 640) await page.setViewportSize({ width: 320, height: 640 });
        await addWiki(page);
        const dialog = await newCode(page, 'wiki');
        await page.evaluate(() =>
          Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() } }),
        );
        await dialog.getByRole('button', { name: 'Copy' }).dispatchEvent('click');
        await dialog.getByRole('button', { name: 'Copied' }).waitFor();
      },
    },
    {
      id: 'apps switch off',
      ...at(),
      prepare: async (page) => {
        await loaded(page);
        await page.getByRole('switch', { name: 'Mail switched on' }).dispatchEvent('click');
        await page.getByRole('alertdialog', { name: 'Switch off Mail?' }).waitFor();
      },
    },
    {
      id: 'apps empty',
      ...at({ 'GET admin/apps': { body: { apps: [] } } }),
      prepare: (page) => page.getByText('No apps yet').first().waitFor(),
    },
    {
      id: 'apps load failed',
      ...at({ 'GET admin/apps': failed }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
    { id: 'app hub', ...atApp('hub'), prepare: shows(/^Everyone with an account or an open invitation/) },
    { id: 'app hub loading users', ...atApp('hub', { 'GET users': never }), prepare: stillLoading },
    { id: 'app paired', ...atApp('mail'), prepare: shows('6 of 7 with access, including open invitations.') },
    {
      id: 'app long addresses',
      ...atApp(LONG, {
        [`GET admin/apps/${LONG}`]: { body: { app: longest } },
        [`GET admin/apps/${LONG}/users`]: { body: users },
      }),
      views: ['desktop', 'narrow', 'slim', 'small'],
      prepare: fits(`/${LONG}/calendar`),
    },
    { id: 'app offline', ...atApp('notes'), prepare: shows(/Events can’t be delivered/) },
    {
      id: 'app offline for days',
      ...atApp('notes', { 'GET admin/apps/notes': { body: { app: gone } } }),
      prepare: shows(/The hub waits until the app is back/),
    },
    {
      id: 'app never online',
      ...atApp('mail', { 'GET admin/apps/mail': { body: { app: { ...mail, ...silent } } } }),
      prepare: shows('Never online yet'),
    },
    {
      id: 'app not asked yet',
      ...atApp('mail', {
        'GET admin/apps/mail': { body: { app: { ...mail, ...silent, health: null, health_at: null } } },
      }),
      prepare: shows('Not checked yet'),
    },
    { id: 'app switched off', ...atApp('files'), prepare: shows('Hidden for everyone') },
    { id: 'app waiting for pairing', ...atApp('calendar'), prepare: shows(/Lost the code\?/) },
    {
      id: 'app new pairing code',
      ...atApp('calendar'),
      prepare: async (page) => {
        await shows(/Lost the code\?/)(page);
        await button(page, 'New pairing code');
        await newCode(page, 'calendar');
      },
    },
    {
      id: 'app switch off',
      ...atApp('mail'),
      prepare: async (page) => {
        await page.getByRole('switch', { name: 'Switched on' }).dispatchEvent('click');
        await page.getByRole('alertdialog', { name: 'Switch off Mail?' }).waitFor();
      },
    },
    {
      id: 'app remove',
      ...atApp('mail'),
      prepare: async (page) => {
        await page.locator('#st-dlgo-appRemove').dispatchEvent('click');
        await page.getByRole('alertdialog', { name: 'Remove Mail?' }).waitFor();
      },
    },
    {
      id: 'app without a release',
      ...atApp('mail', {
        'GET admin/updates': { body: { ...updates, items: [release('mail', '1.4.0', null, unreleased)] } },
      }),
      prepare: shows('No release yet'),
    },
    {
      id: 'app users failed',
      ...atApp('mail', { 'GET admin/apps/mail/users': failed, 'GET admin/updates': failed }),
      prepare: shows('Couldn’t load who has access.'),
    },
    { id: 'app loading users', ...atApp('mail', { 'GET admin/apps/mail/users': never }), prepare: stillLoading },
    { id: 'app not found', ...atApp('nope'), prepare: shows('It may have been removed in the meantime.') },
    {
      id: 'app load failed',
      ...atApp('mail', { 'GET admin/apps/mail': failed }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
