// Administration › Users (canvas board `verwaltung-benutzer`): the list, "Invite people" with marked addresses and
// the apps' menus, its result for invitations created without system mail and not sent, the selection with its bar clear
// of the row at the page's lower edge, with its list of roles and with "App access", no system mail, an empty search,
// the status filter scrolled to its last chip (on the phone one line that scrolls sideways), a failed first load and
// "No connection" over the list. A person's page (`/hub/admin/users/<id>`): an account, the own one, a suspended one, a
// user's app access (Admin greyed, "No access"), a password link kept after the browser refused to copy it, invitations
// pending, requested again, expired, not sent and without system mail, the devices loading and failed, an unknown ID and
// the list failed.
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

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
  const path = '/hub/admin/users';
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
  const openInvite = async (page) => {
    await loaded(page);
    await button(page, 'Invite');
    await page.getByRole('dialog', { name: 'Invite people' }).waitFor();
  };
  /** "Invite people" sent for quinn@example.com: the server reports casey's unsent invitation (`i1`) of the list. */
  const invited = async (page, title) => {
    await openInvite(page);
    await page.getByLabel('Email addresses').first().fill('quinn@example.com');
    await page.locator('#st-fm-ok').dispatchEvent('click');
    await page.getByRole('dialog', { name: title }).waitFor();
  };
  const unsent = (mail) => ({
    'POST invites': {
      status: 201,
      body: { invites: [{ id: 'i1', email: 'casey@example.com', sent: false }], system_mail: mail },
    },
  });
  /** Robin Park selected: the selection's bar. */
  const selected = async (page) => {
    await loaded(page);
    await page.getByRole('checkbox', { name: 'Select Robin Park' }).first().dispatchEvent('click');
    await page.getByRole('toolbar').waitFor();
  };

  // A person's page.
  const person = (id) => `/hub/admin/users/${id}`;
  const shown = (text) => (page) => page.getByText(text).first().waitFor();
  const own = {
    body: { user: { ...users[0], sessions: [{ created_at: at(20), last_seen_at: at(0) }], recovery_codes: null } },
  };
  const robin = { body: { user: { ...users[3], sessions: [], recovery_codes: null } } };
  const sam = {
    body: { user: { ...users[2], sessions: [{ created_at: at(60), last_seen_at: at(30) }], recovery_codes: null } },
  };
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
    {
      // The header's plate – Admin's logo with "Roedy Admin" – and the apps menu with Admin as the open entry.
      id: 'users apps menu',
      path,
      opts: api({ 'GET apps': { body: { apps: HOME_APPS } } }),
      prepare: async (page) => {
        await loaded(page);
        // The phone has no apps menu and its own bar in place of the header.
        if ((page.viewportSize()?.width ?? 1440) < 768) return;
        await page.getByRole('banner').getByRole('link', { name: 'Roedy Admin' }).waitFor();
        await page.getByRole('button', { name: 'Apps' }).click();
        await page.getByRole('menuitem', { name: 'Admin', exact: true }).waitFor();
      },
    },
    { id: 'users list', path, opts: api(), prepare: loaded },
    {
      id: 'users invite',
      path,
      opts: api(),
      prepare: async (page) => {
        await openInvite(page);
        await page.getByLabel('Email addresses').first().fill('jordan@example.com new@example.com broken@ ');
        await page.locator('#ad-em-e').waitFor();
        await page.locator('#st-pk-fm-mail-b').waitFor();
      },
    },
    {
      id: 'users invitation created',
      path,
      opts: api(unsent(false), 'none'),
      prepare: (page) => invited(page, 'Invitation created'),
    },
    {
      id: 'users invitation not sent',
      path,
      opts: api(unsent(true)),
      prepare: (page) => invited(page, 'Invitation couldn’t be sent'),
    },
    {
      // The bar comes with the first one selected, here right where it goes: at the page's lower edge.
      id: 'users selection at the lower edge',
      path,
      opts: api(),
      prepare: async (page) => {
        await page.setViewportSize({ width: page.viewportSize().width, height: 560 });
        await loaded(page);
        const box = page.getByRole('checkbox', { name: 'Select Sam Rivera' }).first();
        await box.evaluate((el) => {
          el.dataset.chosen = '';
          const main = el.closest('main');
          main.scrollTop += el.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom;
        });
        const { x, y, width, height } = await box.boundingBox();
        await page.mouse.click(x + width / 2, y + height / 2);
        await page.getByRole('toolbar').waitFor();
        // Its way in ends before the bar is where it stays.
        await page.waitForTimeout(500);
        const covered = await page.locator('[data-chosen]').evaluate((el) => {
          const row = el.closest('li');
          const { left, right, top, bottom } = row.getBoundingClientRect();
          return [top + 2, bottom - 2].some((y) => !row.contains(document.elementFromPoint((left + right) / 2, y)));
        });
        if (covered) throw new Error('users.mjs: the bar covers the row it came with');
      },
    },
    {
      id: 'users selection change role',
      path,
      opts: api(),
      prepare: async (page) => {
        await selected(page);
        await page.locator('#ad-sel-role').dispatchEvent('click');
        await page.getByRole('listbox', { name: 'Role for Robin Park' }).waitFor();
      },
    },
    {
      id: 'users selection app access',
      path,
      opts: api(),
      prepare: async (page) => {
        await selected(page);
        await page.locator('#ad-sel-acc').dispatchEvent('click');
        await page.getByRole('dialog', { name: 'App access for Robin Park' }).waitFor();
      },
    },
    {
      id: 'users without system mail',
      path,
      opts: api({}, 'none'),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('Invitations aren’t sent by email').first().waitFor();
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
      id: 'users status filter',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        // The last chip: on the phone the line scrolls to it.
        await page
          .getByRole('radio', { name: /^Suspended, / })
          .first()
          .click();
        await page
          .getByRole('radio', { name: /^Suspended, /, checked: true })
          .first()
          .waitFor();
        await page.getByText('Jordan Hale').first().waitFor({ state: 'hidden' });
        await page.waitForTimeout(400);
      },
    },
    {
      id: 'users load failed',
      path,
      opts: api({ 'GET users': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByText('Couldn’t load users').first().waitFor(),
    },
    {
      id: 'users no connection',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog').waitFor();
      },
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
      // A user: Start and Account always, Admin greyed with "No access", then the apps' menus.
      id: 'person user access',
      path: person('u2'),
      opts: api({ 'GET users/u2': sam }),
      prepare: async (page) => {
        const admin = page.locator('#st-l-acc-hub-admin');
        await admin.waitFor();
        await admin.evaluate((el) => el.scrollIntoView({ block: 'center' }));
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
