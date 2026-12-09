// Administration › Users: the list, an expanded user with devices, recovery codes and app access, an expired
// invitation the invitee asked to renew, the invitation form with marked addresses and app access, the result
// notice after inviting, the selection with "Change role" open and with "App access", no system mail, an empty
// search and a failed first load. A person's page (`/admin/users/<id>`): an account, the own one, a suspended one,
// a password link kept after the browser refused to copy it, invitations pending, requested again, expired, not sent
// and without system mail, the devices loading and failed, an unknown ID and the list failed.
import { ADMIN_APPS, ICONS } from '../apps-data.mjs';

export default ({ mock, button, USER }) => {
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const base = { mfa: false, created_at: at(500), last_seen_at: at(2) };
  const users = [
    { ...base, id: USER.id, status: 'active', name: USER.name, email: USER.email, role: 'admin' },
    {
      ...base,
      id: 'u1',
      status: 'active',
      name: 'Jordan Hale',
      email: 'jordan@example.com',
      role: 'admin',
      mfa: true,
      apps: { mail: 'admin', notes: 'user' },
    },
    {
      ...base,
      id: 'u2',
      status: 'active',
      name: 'Sam Rivera',
      email: 'sam@example.com',
      role: 'user',
      last_seen_at: at(30),
    },
    {
      ...base,
      id: 'u3',
      status: 'locked',
      name: 'Robin Park',
      email: 'robin@example.com',
      role: 'user',
      last_seen_at: at(120),
    },
    {
      id: 'i1',
      status: 'invited',
      name: null,
      email: 'casey@example.com',
      role: 'user',
      created_at: at(1),
      invited_by: { id: USER.id, name: USER.name },
      mail_sent_at: null,
      expires_at: at(-100),
      expired: false,
      requested_at: null,
    },
    {
      id: 'i2',
      status: 'invited',
      name: 'Taylor Brooks',
      email: 'taylor@example.com',
      role: 'user',
      created_at: at(300),
      invited_by: { id: USER.id, name: USER.name },
      mail_sent_at: at(200),
      expires_at: at(30),
      expired: true,
      requested_at: at(4),
    },
  ];
  const details = {
    body: {
      user: {
        ...users[1],
        sessions: [
          { created_at: at(40), last_seen_at: at(2) },
          { created_at: at(10), last_seen_at: at(9) },
        ],
        recovery_codes: { unused: 8, total: 10 },
      },
    },
  };
  const path = '/admin/users';
  const api = (routes = {}, mail = 'ok') =>
    mock({
      signedIn: true,
      routes: {
        'GET users': { body: { users } },
        'GET admin/system-mail': { body: { status: mail } },
        'GET users/u1': details,
        'GET admin/apps': { body: { apps: ADMIN_APPS } },
        ...ICONS,
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Jordan Hale').first().waitFor();
  const expand = async (page, name) => {
    await loaded(page);
    await page.getByRole('button', { name, expanded: false }).first().dispatchEvent('click');
  };
  const openInvite = async (page) => {
    await loaded(page);
    await button(page, 'Invite');
    await page.getByLabel('Email addresses').first().waitFor();
  };

  // A person's page.
  const person = (id) => `/admin/users/${id}`;
  const shown = (text) => (page) => page.getByText(text).first().waitFor();
  const own = {
    body: { user: { ...users[0], sessions: [{ created_at: at(20), last_seen_at: at(0) }], recovery_codes: null } },
  };
  const robin = { body: { user: { ...users[3], sessions: [], recovery_codes: null } } };
  /** The list with an invitation to morgan@example.com (`i3`), sent three days ago and valid for four more. */
  const withInvite = (over = {}) => ({
    'GET users': {
      body: {
        users: [
          ...users,
          {
            id: 'i3',
            status: 'invited',
            name: null,
            email: 'morgan@example.com',
            role: 'user',
            created_at: at(72),
            invited_by: { id: USER.id, name: USER.name },
            mail_sent_at: at(72),
            expires_at: at(-96),
            expired: false,
            requested_at: null,
            apps: { mail: 'user' },
            ...over,
          },
        ],
      },
    },
  });

  return [
    { id: 'users list', path, opts: api(), prepare: loaded },
    {
      id: 'users expanded with details',
      path,
      opts: api(),
      prepare: async (page) => {
        await expand(page, /Jordan Hale/);
        await page.getByText('8 of 10 recovery codes left').first().waitFor();
        await page.getByRole('radiogroup', { name: 'Access to Mail' }).first().waitFor();
      },
    },
    {
      id: 'users details failed',
      path,
      opts: api({ 'GET users/u1': { status: 500, body: { error: 'internal' } } }),
      prepare: async (page) => {
        await expand(page, /Jordan Hale/);
        await page.getByText('Couldn’t load devices and recovery codes.').first().waitFor();
      },
    },
    {
      id: 'users expired invitation requested',
      path,
      opts: api(),
      prepare: (page) => expand(page, /Taylor Brooks/),
    },
    {
      id: 'users invitation form',
      path,
      opts: api(),
      prepare: async (page) => {
        await openInvite(page);
        await page.getByLabel('Email addresses').first().fill('jordan@example.com new@example.com broken@ ');
        await page.getByRole('radiogroup', { name: 'Access to Mail' }).first().waitFor();
      },
    },
    {
      id: 'users invitation result',
      path,
      opts: api({
        'POST invites': {
          status: 201,
          body: { invites: [{ id: 'i1', email: 'casey@example.com', sent: false }], system_mail: true },
        },
      }),
      prepare: async (page) => {
        await openInvite(page);
        await page.getByLabel('Email addresses').first().fill('quinn@example.com');
        await page.getByRole('button', { name: /^Send/ }).filter({ visible: true }).first().dispatchEvent('click');
        await page.getByText('Invitation couldn’t be sent').first().waitFor();
      },
    },
    {
      id: 'users selection change role',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page.getByRole('checkbox', { name: 'Select Robin Park' }).first().dispatchEvent('click');
        await page
          .getByRole('combobox', { name: 'Change role' })
          .or(page.getByRole('button', { name: 'Change role' }))
          .first()
          .dispatchEvent('click');
        await page.getByText('Role for 1 person').first().waitFor();
      },
    },
    {
      id: 'users selection app access',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page.getByRole('checkbox', { name: 'Select Robin Park' }).first().dispatchEvent('click');
        await page.getByRole('button', { name: 'App access' }).first().dispatchEvent('click');
        await page.getByText('App access for 1 person').first().waitFor();
      },
    },
    {
      id: 'users without system mail',
      path,
      opts: api({}, 'none'),
      prepare: async (page) => {
        await loaded(page);
        await page.getByRole('note').first().waitFor();
      },
    },
    {
      id: 'users empty search',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page.getByLabel('Search users').first().fill('nobody');
        await page.getByText('No results for “nobody”').first().waitFor();
      },
    },
    {
      id: 'users load failed',
      path,
      opts: api({ 'GET users': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByText('Couldn’t load users').first().waitFor(),
    },
    { id: 'person account', path: person('u1'), opts: api(), prepare: shown(/^Signed in on 2 devices/) },
    {
      id: 'person own account',
      path: person(USER.id),
      opts: api({ [`GET users/${USER.id}`]: own }),
      prepare: async (page) => {
        await page.getByRole('link', { name: 'Edit your account' }).first().waitFor();
        await shown(/^Signed in on 1 device/)(page);
      },
    },
    {
      id: 'person password link kept',
      path: person('u1'),
      opts: api(
        { 'POST users/u1/password-link': { body: { sent: false, url: 'https://hub.example.com/login/reset/abc' } } },
        'none',
      ),
      prepare: async (page) => {
        await shown(/^Signed in on 2 devices/)(page);
        // A browser that refuses the clipboard: the link stays in its row.
        await page.evaluate(() => {
          const refuse = () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
          Object.defineProperty(navigator, 'clipboard', { value: { write: refuse, writeText: refuse } });
          document.execCommand = () => false;
        });
        await button(page, 'Password link');
        // "Send link" while the system mail's state is still on its way: the server's answer decides either way.
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: /^(Create and copy link|Send link)$/ })
          .first()
          .dispatchEvent('click');
        await shown(/^Copying didn’t work/)(page);
        await page.locator('#st-l-upw').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      },
    },
    {
      id: 'person suspended',
      path: person('u3'),
      opts: api({ 'GET users/u3': robin }),
      prepare: shown('Not signed in on any device'),
    },
    { id: 'person invitation pending', path: person('i3'), opts: api(withInvite()), prepare: shown('Invitation link') },
    { id: 'person invitation requested', path: person('i2'), opts: api(), prepare: shown('New invitation requested') },
    {
      id: 'person invitation expired',
      path: person('i3'),
      opts: api(withInvite({ expires_at: at(24), expired: true })),
      prepare: shown(/^This invitation has expired/),
    },
    {
      id: 'person invitation not sent',
      path: person('i1'),
      opts: api(),
      prepare: shown('Invitation couldn’t be sent'),
    },
    {
      id: 'person invitation without system mail',
      path: person('i1'),
      opts: api({}, 'none'),
      prepare: shown('Invitations aren’t sent by email'),
    },
    {
      id: 'person details loading',
      path: person('u1'),
      opts: api({ 'GET users/u1': () => new Promise(() => {}) }),
      prepare: shown('Loading devices…'),
    },
    {
      id: 'person details failed',
      path: person('u1'),
      opts: api({ 'GET users/u1': { status: 500, body: { error: 'internal' } } }),
      prepare: shown('Couldn’t load devices and recovery codes.'),
    },
    {
      id: 'person not found',
      path: person('u9'),
      opts: api(),
      prepare: shown('The account or invitation may have been removed in the meantime.'),
    },
    {
      id: 'person load failed',
      path: person('u1'),
      opts: api({ 'GET users': { status: 500, body: { error: 'internal' } } }),
      prepare: shown('Couldn’t load users'),
    },
  ];
};
