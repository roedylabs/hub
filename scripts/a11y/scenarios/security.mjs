// Settings › Security: every state of the artboard "Security" – loaded, without an authenticator app, codes running
// low, the password just changed, adding an app with a wrong code and replaced in another window, removing the last
// app, new recovery codes shown once, codes locked, a wrong current password, the question before "Sign out all
// others", and loading failed.
export default ({ mock, button, ENROLL, CODES, PASSWORD }) => {
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  const MFA = {
    devices: [
      { id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: day(34) },
      { id: 't2', name: 'Pixel 10 Pro', created_at: '2026-11-14T09:00:00Z', last_used_at: day(1) },
    ],
    recovery: { total: 10, unused: 9, created_at: day(59) },
  };
  const ONE = { devices: [MFA.devices[0]], recovery: MFA.recovery };
  const LOW = { ...MFA, recovery: { ...MFA.recovery, unused: 2 } };
  const NO_MFA = { devices: [], recovery: null };
  const SESSIONS = [
    {
      id: '01JSESSION',
      current: true,
      device: 'Firefox on Linux',
      device_type: 'desktop',
      place: 'Berlin, Germany',
      ip: '198.51.x.x',
      created_at: day(4),
      last_seen_at: day(0),
    },
    {
      id: 's1',
      current: false,
      device: 'Chrome on Android',
      device_type: 'mobile',
      place: 'Berlin, Germany',
      ip: '203.0.x.x',
      created_at: day(18),
      last_seen_at: day(1),
    },
    {
      id: 's2',
      current: false,
      device: 'Safari on iPhone',
      device_type: 'mobile',
      place: 'Munich, Germany',
      ip: '203.0.x.x',
      created_at: day(62),
      last_seen_at: day(34),
    },
  ];
  const LOG = {
    days: 90,
    more: false,
    entries: [
      {
        id: 3,
        at: day(1),
        action: 'auth.login',
        cat: 'in',
        details: {},
        device: { key: 'c', label: 'Chrome on Android', kind: 'mobile' },
        place: 'Berlin, Germany',
        ip: '203.0.x.x',
        by_admin: false,
        bad: false,
        unknown: false,
      },
      {
        id: 2,
        at: day(3),
        action: 'auth.login_failed',
        cat: 'in',
        details: { reason: 'password' },
        device: { key: 's', label: 'Safari on iPhone', kind: 'mobile' },
        place: 'Warsaw, Poland',
        ip: '203.0.x.x',
        by_admin: false,
        bad: true,
        unknown: true,
      },
      {
        id: 1,
        at: day(18),
        action: 'auth.totp_add',
        cat: 'sec',
        details: { name: 'Pixel 10 Pro' },
        device: { key: 'f', label: 'Firefox on Linux', kind: 'desktop' },
        place: 'Berlin, Germany',
        ip: '198.51.x.x',
        by_admin: false,
        bad: false,
        unknown: false,
      },
    ],
  };
  const me = (mfa, required = false) => ({
    password_changed_at: day(34),
    mfa_enabled: mfa.devices.length > 0,
    mfa_required: required,
    recovery_unused: mfa.recovery?.unused ?? null,
  });
  const api = (mfa, routes = {}, sessions = SESSIONS) =>
    mock({
      signedIn: true,
      routes: {
        'GET auth/totp/devices': { body: mfa },
        'GET auth/sessions': { body: { sessions } },
        'GET auth/me': { body: me(mfa) },
        'GET auth/passkeys': { body: { passkeys: [] } },
        'GET auth/log': { body: LOG },
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Signed-in devices').first().waitFor();
  // A form moves the focus to its first field 40 ms after it opens: filling the fields before that, the late focus
  // would send the next field's text into the first one.
  const focused = (page, id) => page.waitForFunction((want) => document.activeElement?.id === want, id);
  const startApp = async (page) => {
    await loaded(page);
    await button(page, 'Add authenticator app');
    await page.getByRole('img', { name: 'QR code for the authenticator app' }).first().waitFor();
    await focused(page, 'st-f-addname');
    await page.locator('#st-f-addname').fill('iPhone');
    await page.locator('#st-f-addpw').fill(PASSWORD);
    await page.locator('#st-f-addcode').fill('123456');
    await button(page, 'Add');
  };
  const regen = async (page) => {
    await loaded(page);
    await button(page, 'Generate new codes');
    await focused(page, 'st-f-cdpw');
    await page.locator('#st-f-cdpw').fill(PASSWORD);
    await page.locator('#st-f-cdcode').fill('123456');
    await page
      .getByRole('button', { name: 'Generate new codes' })
      .filter({ visible: true })
      .last()
      .dispatchEvent('click');
  };
  const path = '/settings/security';
  const enroll = { 'POST auth/totp/devices/enroll': { body: { id: 't9', ...ENROLL } } };
  return [
    { id: 'security', path, opts: api(MFA), prepare: loaded },
    { id: 'security without app', path, opts: api(NO_MFA), prepare: loaded },
    { id: 'security codes running low', path, opts: api(LOW), prepare: loaded },
    {
      id: 'security multi-factor required',
      path,
      opts: api(NO_MFA, { 'GET auth/me': { body: me(NO_MFA, true) } }),
      prepare: loaded,
    },
    {
      id: 'security password changed',
      path,
      opts: api(MFA, { 'PUT auth/password': { body: { password_changed_at: day(0), sessions_ended: 2 } } }),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Change password');
        await focused(page, 'st-f-pwnew');
        await page.locator('#st-f-pwnew').fill(PASSWORD);
        await page.locator('#st-f-pwnew2').fill(PASSWORD);
        await page.locator('#st-f-pwcur').fill('Old-Password-2025!');
        await page.locator('#st-f-pwcode').fill('123456');
        await page
          .getByRole('button', { name: 'Change password' })
          .filter({ visible: true })
          .last()
          .dispatchEvent('click');
        await page.getByText('Changed just now', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'security password error',
      path,
      opts: api(MFA, { 'PUT auth/password': { status: 422, body: { error: 'invalid_password' } } }),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Change password');
        await focused(page, 'st-f-pwnew');
        await page.locator('#st-f-pwnew').fill(PASSWORD);
        await page.locator('#st-f-pwnew2').fill(PASSWORD);
        await page.locator('#st-f-pwcur').fill('Wrong-Password-1');
        await page.locator('#st-f-pwcode').fill('123456');
        await page
          .getByRole('button', { name: 'Change password' })
          .filter({ visible: true })
          .last()
          .dispatchEvent('click');
        await page.getByText('The password is incorrect.').first().waitFor();
      },
    },
    {
      id: 'security add app wrong code',
      path,
      opts: api(NO_MFA, {
        ...enroll,
        'POST auth/totp/devices/confirm': { status: 422, body: { error: 'invalid_code' } },
      }),
      prepare: async (page) => {
        await startApp(page);
        await page.getByText('That code isn’t right.', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'security add app restarted',
      path,
      opts: api(NO_MFA, { ...enroll, 'POST auth/totp/devices/confirm': { status: 404, body: { error: 'not_found' } } }),
      prepare: async (page) => {
        await startApp(page);
        await page.getByRole('button', { name: 'Start over' }).first().waitFor();
      },
    },
    {
      id: 'security remove last app',
      path,
      opts: api(ONE),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Remove “iPhone”');
        await page.getByText('It’s your only app', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'security new codes',
      path,
      opts: api(MFA, { 'POST auth/recovery-codes': { body: { ...MFA, recovery_codes: CODES } } }),
      prepare: async (page) => {
        await regen(page);
        await page.getByRole('list', { name: 'Recovery codes' }).first().waitFor();
      },
    },
    {
      id: 'security codes locked',
      path,
      opts: api(MFA, {
        'POST auth/recovery-codes': { status: 429, body: { error: 'rate_limited', retry_after: 900 } },
      }),
      prepare: async (page) => {
        await regen(page);
        await page.getByText('Too many failed attempts.', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'security sign out others',
      path,
      opts: api(MFA),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Sign out all others');
        await page.getByRole('alertdialog').first().waitFor();
      },
    },
    {
      id: 'security load failed',
      path,
      opts: api(MFA, { 'GET auth/totp/devices': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).first().waitFor(),
    },
  ];
};
