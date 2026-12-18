// Administration › Apps: the hub and the list with an app in every status (online with entries and a newer version,
// offline with events waiting, waiting for pairing, switched off), "Add app" filled in and with field errors, the
// pairing code after adding, the question before switching off, the empty list and the failed load – each on the
// desktop, the narrow desktop (one column beside the rail) and the phone. The page of a paired app with its entries,
// roles and who has access, of a pending app with a new pairing code, of an offline one, and of an unknown one.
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
  const users = {
    users: [
      {
        id: '01JUSER',
        status: 'active',
        name: 'Alex Example',
        email: 'alex@example.com',
        role: 'admin',
        app_role: 'admin',
      },
      {
        id: 'u1',
        status: 'active',
        name: 'Jordan Hale',
        email: 'jordan@example.com',
        role: 'admin',
        app_role: 'admin',
      },
      { id: 'u2', status: 'active', name: 'Sam Rivera', email: 'sam@example.com', role: 'user', app_role: 'user' },
      { id: 'u3', status: 'locked', name: 'Robin Park', email: 'robin@example.com', role: 'user', app_role: 'user' },
      { id: 'u4', status: 'active', name: 'Quinn Lee', email: 'quinn@example.com', role: 'user', app_role: null },
    ],
    invites: [{ id: 'i1', status: 'invited', name: null, email: 'casey@example.com', role: 'user', app_role: 'user' }],
  };
  const api = (routes = {}) =>
    mock({
      signedIn: true,
      routes: {
        ...ICONS,
        'GET admin/apps': { body: { apps: list } },
        // Who the list counts: accounts and open invitations, each with the apps they have access to.
        'GET users': {
          body: { users: [{ apps: { mail: 'admin', notes: 'user' } }, { apps: { mail: 'user' } }, { apps: {} }] },
        },
        // Newer versions of the hub and of Mail.
        'GET admin/updates': { body: { available: 2, items: [{ kind: 'hub', available: true, latest: '1.1.0' }] } },
        'GET admin/apps/mail': { body: { app: mail } },
        'GET admin/apps/mail/users': { body: users },
        'GET admin/apps/notes': { body: { app: notes } },
        'GET admin/apps/notes/users': { body: { users: users.users.slice(0, 2), invites: [] } },
        'GET admin/apps/calendar': { body: { app: calendar } },
        'POST admin/apps/calendar/pairing-code': { body: { app: calendar, pairing: PAIRING } },
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Waiting for pairing').first().waitFor();
  const at = (routes) => ({ path: '/hub/admin/apps', views: ['desktop', 'narrow', 'mobile'], opts: api(routes) });
  /** "Add app" with both addresses typed in. */
  const fillAdd = async (page, slug, internal) => {
    await loaded(page);
    await button(page, 'Add app');
    await page.getByRole('dialog', { name: 'Add app' }).waitFor();
    await page.getByLabel('Address', { exact: true }).fill(slug);
    await page.getByLabel('Internal address').fill(internal);
  };
  const submitAdd = (page) => page.locator('#st-fm-ok').dispatchEvent('click');

  return [
    { id: 'apps list', ...at(), prepare: loaded },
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
      ...at({
        'POST admin/apps': {
          status: 201,
          body: { app: { ...calendar, slug: 'wiki', id: 'app-wiki' }, pairing: PAIRING },
        },
      }),
      prepare: async (page) => {
        await fillAdd(page, 'wiki', 'http://wiki.internal:3000');
        await submitAdd(page);
        await page.getByRole('dialog', { name: 'Pairing code for wiki' }).waitFor();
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
      ...at({ 'GET admin/apps': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
    {
      id: 'app paired',
      path: '/hub/admin/apps/mail',
      opts: api(),
      prepare: (page) => page.getByText('5 of 6 with access, including open invitations.').first().waitFor(),
    },
    {
      id: 'app offline',
      path: '/hub/admin/apps/notes',
      opts: api(),
      prepare: (page) =>
        page
          .getByText(/Events can’t be delivered/)
          .first()
          .waitFor(),
    },
    {
      id: 'app pending with code',
      path: '/hub/admin/apps/calendar',
      opts: api(),
      prepare: async (page) => {
        await button(page, 'New pairing code');
        await page.getByText('Pairing code for calendar').first().waitFor();
      },
    },
    {
      id: 'app not found',
      path: '/hub/admin/apps/nope',
      opts: api(),
      prepare: (page) => page.getByText('It may have been removed in the meantime.').first().waitFor(),
    },
  ];
};
