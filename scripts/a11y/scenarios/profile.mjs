import { HOME_APPS, ICONS } from '../apps-data.mjs';

// Settings › Profile: every state of the artboard "Profile" – loaded, with a photo, a refused photo, the name being
// edited, the email form with a wrong password, confirmation pending, without a system mail (the form, the new address
// kept without a link, a link sent before), the kept address whose first link can go out, without multi-factor, the
// question before "Delete account", the only administrator, and loading failed.
export default ({ mock, button, USER, NO_MAIL }) => {
  const ME = {
    id: '0193a5e2-7c41-7b2e-9f3d-5a8c1e4b6d20',
    email: USER.email,
    display_name: USER.name,
    role: USER.role,
    mfa_enabled: true,
    password_changed_at: new Date(Date.now() - 34 * 86_400_000).toISOString(),
    email_change: null,
    sole_admin: false,
    avatar: { photo: null, color: null },
    created_at: '2026-11-12T10:00:00Z',
    system_mail_configured: true,
  };
  /** The new address with its link sent, and kept without one (no system mail to send it with). */
  const SENT = { email: 'new@example.com', expires_at: '2026-12-03T10:00:00Z' };
  const KEPT = { email: 'new@example.com', expires_at: null };
  const APPS = {
    devices: [
      {
        id: 't1',
        name: 'iPhone',
        created_at: '2026-10-01T09:00:00Z',
        last_used_at: new Date(Date.now() - 34 * 86_400_000).toISOString(),
      },
      {
        id: 't2',
        name: 'Pixel 10 Pro',
        created_at: '2026-11-14T09:00:00Z',
        last_used_at: new Date(Date.now() - 86_400_000).toISOString(),
      },
    ],
    recovery: { total: 10, unused: 9, created_at: '2026-10-01T09:00:00Z' },
  };
  const SESSIONS = { sessions: [{ current: true }, { current: false }, { current: false }] };
  // A 1 × 1 PNG: the photo the page shows.
  const PHOTO = '/api/v1/users/u1/avatar?v=1';
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const path = '/hub/account/profile';
  const api = (me = ME, routes = {}) =>
    mock({
      signedIn: true,
      routes: {
        'GET auth/me': { body: me },
        'GET auth/totp/devices': { body: me.mfa_enabled ? APPS : { devices: [], recovery: null } },
        'GET auth/sessions': { body: SESSIONS },
        'GET users/u1/avatar': { raw: PNG, contentType: 'image/png' },
        'GET apps': { body: { apps: HOME_APPS } },
        ...ICONS,
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Personal details').first().waitFor();
  return [
    { id: 'profile', path, opts: api(), prepare: loaded },
    {
      // The header's plate – Account's logo with "Roedy Account" – and the apps menu with Account as the open entry.
      id: 'profile apps menu',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        // The phone has no apps menu and its own bar in place of the header.
        if ((page.viewportSize()?.width ?? 1440) < 768) return;
        await page.getByRole('banner').getByRole('link', { name: 'Roedy Account' }).waitFor();
        await page.getByRole('button', { name: 'Apps' }).click();
        await page.getByRole('menuitem', { name: 'Account', exact: true }).waitFor();
      },
    },
    { id: 'profile with photo', path, opts: api({ ...ME, avatar: { photo: PHOTO, color: null } }), prepare: loaded },
    {
      id: 'profile photo error',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page
          .locator('input[type=file]')
          .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
        await page.getByText('Choose a JPG, PNG or WebP image.').first().waitFor();
      },
    },
    {
      id: 'profile name being edited',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Edit display name');
        await page.locator('#st-f-name').fill('Alex Rivera');
      },
    },
    {
      id: 'profile change email',
      path,
      opts: api(ME, { 'PATCH auth/me': { status: 422, body: { error: 'invalid_password' } } }),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Change email address');
        await page.locator('#st-f-em').fill('new@example.com');
        await page.locator('#st-f-em2').fill('new@example.com');
        await page.locator('#st-f-empw').fill('wrong');
        await page.locator('#st-f-emcode').fill('123456');
        await button(page, 'Send confirmation link');
        await page.getByText('The password is incorrect.').first().waitFor();
      },
    },
    { id: 'profile email pending', path, opts: api({ ...ME, email_change: SENT }), prepare: loaded },
    {
      id: 'profile change email without a system mail',
      path,
      opts: api({ ...ME, system_mail_configured: false }, NO_MAIL),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Change email address');
        await page.getByText('System email isn’t set up', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'profile email kept without a system mail',
      path,
      opts: api({ ...ME, email_change: KEPT, system_mail_configured: false }, NO_MAIL),
      prepare: (page) => page.getByText('Not confirmed', { exact: true }).first().waitFor(),
    },
    {
      id: 'profile email kept with a system mail',
      path,
      opts: api({ ...ME, email_change: KEPT }),
      prepare: (page) => page.getByRole('button', { name: 'Send confirmation link' }).first().waitFor(),
    },
    {
      id: 'profile email pending without a system mail',
      path,
      opts: api({ ...ME, email_change: SENT, system_mail_configured: false }, NO_MAIL),
      prepare: (page) => page.getByText('no new link can be sent', { exact: false }).first().waitFor(),
    },
    { id: 'profile without multi-factor', path, opts: api({ ...ME, mfa_enabled: false }), prepare: loaded },
    {
      id: 'profile delete account',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Delete account');
        await page.getByRole('alertdialog').first().waitFor();
      },
    },
    { id: 'profile only administrator', path, opts: api({ ...ME, sole_admin: true }), prepare: loaded },
    {
      id: 'profile load error',
      path,
      opts: api(ME, { 'GET auth/me': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByText('Couldn’t load your profile').first().waitFor(),
    },
  ];
};
