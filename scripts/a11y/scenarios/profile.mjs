import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { HOME_APPS, ICONS } from '../apps-data.mjs';

// Settings › Profile: every state of the artboard "Profile" – loaded, with a photo, a refused photo (another type, too
// large), the name being edited, the email form with a wrong password, confirmation pending, without a system mail (the
// form, the new address kept without a link, a link sent before), the kept address whose first link can go out, without
// multi-factor, the question before "Delete account", the only administrator, and loading failed (also trying again).
// Besides them the page of a user, the recovery codes running low, and what of the security did not load. The copy of the
// data: being prepared (also without a system mail), ready (also where the notice about it leads), being deleted, its
// state still loading, not loaded, and trying again.
export default ({ mock, button, pending, SESSION, USER, NO_MAIL }) => {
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
  const AS_USER = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  /** The copy of the data that is ready; the card names its last day. */
  const COPY = {
    state: 'ready',
    requested_at: '2026-12-02T09:00:00.000Z',
    ready_at: '2026-12-02T09:00:02.000Z',
    expires_at: '2026-12-09T09:00:02.000Z',
    file: 'roedy-hub-alex-example.zip',
    size: 2_400_000,
  };
  const PREPARING = { state: 'preparing', requested_at: COPY.requested_at };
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
        'GET auth/me/export': { body: { export: null } },
        'GET users/u1/avatar': { raw: PNG, contentType: 'image/png' },
        'GET apps': { body: { apps: HOME_APPS } },
        ...ICONS,
        ...routes,
      },
    });
  /** The page is there, "Your data" with the state of the copy as well. */
  const loaded = async (page) => {
    await page.getByText('Personal details').first().waitFor();
    await page.locator('#st-l-exp').waitFor();
  };

  /**
   * "Your data" once it says `text`: in view, as axe judges only the colours that show, and nothing of it cut off – the
   * buttons under each other where a small phone has no room for both.
   */
  const says = async (page, text) => {
    const card = page.locator('section:has(> .head #st-g-data)');
    await card.getByText(text, { exact: true }).waitFor();
    await card.scrollIntoViewIfNeeded();
    const cut = await card.evaluate((el) =>
      [el, ...el.querySelectorAll('*')]
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
        .map((e) => `${e.localName}.${e.classList[0] ?? ''}`),
    );
    if (cut.length) throw new Error(`profile.mjs: cut off: ${cut.join(', ')}`);
    return card;
  };
  /** A state of the copy: the server's answer about it, and what the card says then; `act` goes on from there. */
  const copy = (id, answer, text, { act, me = ME, routes = {}, ...more } = {}) => ({
    id: `profile export ${id}`,
    path,
    opts: api(me, { 'GET auth/me/export': answer, ...routes }),
    prepare: async (page) => {
      const card = await says(page, text);
      await act?.(page, card);
    },
    ...more,
  });
  const GERMAN = { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } };
  const READY = { body: { export: COPY } };
  const FAILED = { status: 500, body: { error: 'internal' } };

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
      id: 'profile photo too large',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await page
          .locator('input[type=file]')
          .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
        await page.getByText(en.prof_photo_err_size).first().waitFor();
      },
    },
    // The hub's entries without Admin, and no way to the users.
    {
      id: 'profile of a user',
      path,
      opts: api({ ...ME, role: 'user' }, { 'GET session': { body: AS_USER } }),
      views: ['desktop', 'narrow', 'mobile', 'small'],
      prepare: async (page) => {
        await loaded(page);
        await page.getByText(en.prof_apps_user, { exact: true }).waitFor();
      },
    },
    {
      id: 'profile of a user (German)',
      path,
      opts: api({ ...ME, role: 'user' }, { ...GERMAN, 'GET session': { body: AS_USER } }),
      locale: 'de-DE',
      views: ['desktop', 'mobile', 'small'],
      prepare: async (page) => {
        await page.getByText(de.prof_apps_user, { exact: true }).waitFor();
      },
    },
    {
      id: 'profile recovery codes running low',
      path,
      opts: api(
        { ...ME, recovery_unused: 2 },
        { 'GET auth/totp/devices': { body: { ...APPS, recovery: { ...APPS.recovery, unused: 2 } } } },
      ),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText(en.prof_sec_low, { exact: true }).waitFor();
      },
    },
    {
      id: 'profile security not available',
      path,
      opts: api(ME, { 'GET auth/totp/devices': FAILED, 'GET auth/sessions': FAILED }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText(en.prof_st_unknown, { exact: true }).nth(2).waitFor();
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
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('Not confirmed', { exact: true }).first().waitFor();
      },
    },
    {
      id: 'profile email kept with a system mail',
      path,
      opts: api({ ...ME, email_change: KEPT }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByRole('button', { name: 'Send confirmation link' }).first().waitFor();
      },
    },
    {
      id: 'profile email pending without a system mail',
      path,
      opts: api({ ...ME, email_change: SENT, system_mail_configured: false }, NO_MAIL),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('no new link can be sent', { exact: false }).first().waitFor();
      },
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
    {
      id: 'profile load error, trying again',
      path,
      // The frame reads the account first, for the sidebar.
      opts: api(ME, { 'GET auth/me': [FAILED, FAILED, pending] }),
      prepare: async (page) => {
        await button(page, en.prof_retry);
        await page.getByRole('button', { name: en.prof_retrying }).first().waitFor();
        await page.getByText('Couldn’t load your profile').first().waitFor();
      },
    },
    copy('being prepared', { body: { export: PREPARING } }, en.prof_export_prep),
    copy('being prepared without a system mail', { body: { export: PREPARING } }, en.prof_export_prep_no_mail, {
      me: { ...ME, system_mail_configured: false },
      routes: NO_MAIL,
    }),
    copy('ready', READY, en.prof_export_ready, { views: ['desktop', 'narrow', 'mobile', 'small'] }),
    {
      // Where the notice and the mail lead: the card in view, its title in focus, and the address says so no more.
      id: 'profile export ready, from the notice',
      path: `${path}?show=data`,
      opts: api(ME, { 'GET auth/me/export': READY }),
      views: ['desktop', 'narrow', 'mobile', 'small'],
      prepare: async (page) => {
        await page.waitForFunction(() => {
          const title = document.activeElement;
          if (title?.id !== 'st-g-data' || location.search) return false;
          const { top, bottom } = title.getBoundingClientRect();
          return top >= 0 && bottom <= innerHeight;
        });
        await says(page, en.prof_export_ready);
      },
    },
    copy('ready (German)', READY, de.prof_export_ready, {
      locale: 'de-DE',
      routes: GERMAN,
      views: ['mobile', 'small'],
    }),
    // The wheel makes the pressed button wider, the other one is locked meanwhile.
    copy('being deleted (German)', READY, de.prof_export_ready, {
      locale: 'de-DE',
      routes: { ...GERMAN, 'DELETE auth/me/export': pending },
      views: ['desktop', 'mobile', 'small'],
      act: async (page, card) => {
        await button(page, de.prof_export_delete);
        await card.locator('button[aria-busy="true"]').waitFor();
        await says(page, de.prof_export_delete);
      },
    }),
    copy('loading', pending, en.loading_data),
    copy('load error', FAILED, en.prof_export_load_failed),
    // By keyboard, and a key before the focus, too: without one the browser shows no ring. It is the browser's own, which
    // counts as 1 px: `focus` would ask for one of the app's.
    copy('load error, trying again', [FAILED, pending], en.prof_export_load_failed, {
      act: async (page, card) => {
        await page.keyboard.press('Tab');
        await card.getByRole('button', { name: en.prof_retry }).focus();
        await page.keyboard.press('Enter');
        const busy = card.getByRole('button', { name: en.prof_retrying });
        await busy.waitFor();
        const ring = (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none';
        if (!(await busy.evaluate(ring))) throw new Error('profile.mjs: no focus on the button that tries again');
      },
    }),
  ];
};
