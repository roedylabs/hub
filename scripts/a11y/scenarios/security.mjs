// Settings › Security: every state of the artboard "Security" – loaded, without an authenticator app, codes running
// low, multi-factor required, the password just changed, adding an app with a wrong code and replaced in another
// window, removing the last app, new recovery codes shown once, codes locked, a wrong current password, the question
// before "Sign out all others", and loading failed; the passkeys: adding one, one the authenticator already holds,
// and a browser without passkeys; the access tokens (one of them expired): creating one with a name in use or with
// 20 tokens, the new token shown once, and the confirmations of revoking one and removing the expired one.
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
  const PASSKEYS = [
    {
      id: 'k1',
      name: 'Pixel 10 Pro',
      provider: 'Google Password Manager',
      synced: true,
      created_at: day(24),
      last_used_at: day(2),
    },
  ];
  const PASSKEY_OPTIONS = {
    body: {
      publicKey: {
        rp: { id: 'localhost', name: 'Roedy Hub' },
        user: { id: 'dTE', name: 'alex@example.com', displayName: 'Alex Example' },
        challenge: 'AAEC',
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      },
    },
  };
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
  const hoursAgo = (n) => new Date(Date.now() - n * 3_600_000).toISOString();
  const TOKENS = [
    {
      id: 'a0',
      name: 'Backup script',
      created_at: day(105),
      expires_at: day(15),
      last_used_at: day(19),
      expired: true,
    },
    {
      id: 'a1',
      name: 'Home Assistant',
      created_at: day(41),
      expires_at: day(-49),
      last_used_at: hoursAgo(2),
      expired: false,
    },
    { id: 'a2', name: 'Grafana', created_at: day(12), expires_at: day(-78), last_used_at: null, expired: false },
  ];
  const me = (mfa, required = false) => ({
    password_changed_at: day(34),
    mfa_enabled: mfa.devices.length > 0,
    mfa_required: required,
    recovery_unused: mfa.recovery?.unused ?? null,
  });
  const api = (mfa, routes = {}, sessions = SESSIONS, tokens = TOKENS) =>
    mock({
      signedIn: true,
      routes: {
        'GET auth/totp/devices': { body: mfa },
        'GET auth/sessions': { body: { sessions } },
        'GET auth/me': { body: me(mfa) },
        'GET auth/passkeys': { body: { passkeys: PASSKEYS } },
        'GET auth/tokens': { body: { tokens } },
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
  // Created with the mouse: with the keyboard the focus would show the tooltip of "Copy token", which the layout
  // draws outside the landmarks (as for any icon button with the focus).
  const createToken = async (page, name = 'Grafana') => {
    await loaded(page);
    await page.getByRole('link', { name: 'Create token', exact: true }).first().dispatchEvent('click');
    await focused(page, 'st-f-tkname');
    await page.locator('#st-f-tkname').fill(name);
    await page.locator('#st-f-tkpw').fill(PASSWORD);
    await page.locator('#st-f-tkcode').fill('123456');
    await page.getByRole('button', { name: 'Create token', exact: true }).first().click();
  };
  /**
   * The browser's passkeys, replaced before the page loads: `none` (no WebAuthn at all) or `exists` (the
   * authenticator already holds the passkey being created).
   */
  const passkeys = (mode) => (page) =>
    page.addInitScript((mode) => {
      if (mode === 'none') {
        Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true });
        return;
      }
      CredentialsContainer.prototype.create = () => Promise.reject(new DOMException('stand-in', 'InvalidStateError'));
    }, mode);
  const addPasskey = async (page) => {
    await loaded(page);
    await page.getByRole('link', { name: 'Add passkey', exact: true }).first().dispatchEvent('click');
    await focused(page, 'st-f-pkname');
    await page.locator('#st-f-pkname').fill('Firefox · Linux');
  };
  const path = '/hub/account/security';
  const enroll = { 'POST auth/totp/devices/enroll': { body: { id: 't9', ...ENROLL } } };
  return [
    { id: 'security', path, opts: api(MFA), prepare: loaded },
    { id: 'security without app', path, opts: api(NO_MFA), prepare: loaded },
    { id: 'security codes running low', path, opts: api(LOW), prepare: loaded },
    {
      id: 'security multi-factor required',
      path,
      opts: api(ONE, { 'GET auth/me': { body: me(ONE, true) } }),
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
    { id: 'security add passkey', path, opts: api(MFA), prepare: addPasskey },
    {
      id: 'security passkey already added',
      path,
      opts: api(MFA, { 'POST auth/passkeys/options': PASSKEY_OPTIONS }),
      before: passkeys('exists'),
      prepare: async (page) => {
        await addPasskey(page);
        await page.locator('#st-f-pkpw').fill(PASSWORD);
        await page.locator('#st-f-pkcode').fill('123456');
        await button(page, 'Create passkey');
        await page.getByText('This passkey has already been added.').first().waitFor();
      },
    },
    {
      id: 'security no passkey support',
      path,
      opts: api(MFA),
      before: passkeys('none'),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('This browser can’t create passkeys.').first().waitFor();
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
      id: 'security token name taken',
      path,
      opts: api(MFA, {
        'POST auth/tokens': { status: 422, body: { error: 'invalid', fields: { name: { code: 'taken' } } } },
      }),
      prepare: async (page) => {
        await createToken(page);
        await page.getByText('You already have a token with this name.').first().waitFor();
      },
    },
    {
      id: 'security too many tokens',
      path,
      opts: api(MFA, { 'POST auth/tokens': { status: 409, body: { error: 'too_many_tokens' } } }),
      prepare: async (page) => {
        await createToken(page);
        await page.getByText('You have 20 tokens', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'security new token',
      path,
      opts: api(MFA, {
        'POST auth/tokens': {
          status: 201,
          body: {
            tokens: [...TOKENS, { ...TOKENS[2], id: 'a3', name: 'Node-RED', created_at: day(0), expires_at: day(-90) }],
            id: 'a3',
            token: 'rh_pat_8fK2xQ7mVb4LwN9tR3cYh6PdZs1Ja5UeTg0nWq4HkXr',
          },
        },
      }),
      prepare: async (page) => {
        await createToken(page, 'Node-RED');
        await page.getByRole('button', { name: 'Copy token' }).first().waitFor();
      },
    },
    {
      id: 'security revoke token',
      path,
      opts: api(MFA),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Revoke token “Home Assistant”');
        await page.getByText('Programs using this token lose access right away.').first().waitFor();
      },
    },
    {
      id: 'security remove expired token',
      path,
      opts: api(MFA),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Remove token “Backup script”');
        await page.getByText('This token has expired', { exact: false }).first().waitFor();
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
