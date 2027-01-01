// The sign-in (`/login`), state by state after the canvas page "Sign-in": the states of its six boards that
// `audit.mjs` does not list itself – `Main` (empty, the passkey in the autofill list, waiting for it, not
// recognized, failed, maintenance and a suspended account after it, a browser without passkeys),
// `anmelden-erneut` (server error, Caps Lock, the passkey there), `anmelden-code` (one app, two apps and their
// menu, checking, server error), `anmelden-backup` (checking, locked, server error), `anmelden-pflicht-1` and
// `-2` (the required setup of an authenticator app after the password: every state of its two steps and "No
// connection") – and what the boards' tweaks show: German and a laptop. And the controls under the mouse: the second
// way in and "Forgot password?" pressed, what a running request locks.
export default (helpers) => {
  const { mock, fill, submit, button, givesWay, rests, tints, toPassword, pending, ENROLL, CODES, PASSWORD } = helpers;
  const path = '/login';
  const german = { locale: 'de-DE' };
  const laptop = { views: ['laptop'] };

  /**
   * The browser's passkeys, replaced before the page loads: `none` (no WebAuthn at all), `autofill` (the request of
   * the email field's autofill list stays open), `open` (the dialog stays open) or `answer` (the dialog returns a
   * passkey at once; the server's answer decides what shows).
   */
  const passkeys = (mode) => (page) =>
    page.addInitScript((mode) => {
      if (mode === 'none') {
        Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true });
        return;
      }
      const assertion = {
        id: 'cred-1',
        rawId: 'cred-1',
        type: 'public-key',
        response: { clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA', userHandle: 'dTE' },
        clientExtensionResults: {},
      };
      const open = (signal) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }),
        );
      window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(mode === 'autofill');
      CredentialsContainer.prototype.get = (options) =>
        mode === 'answer' && options?.mediation !== 'conditional'
          ? Promise.resolve({ toJSON: () => assertion })
          : open(options?.signal);
    }, mode);
  const PASSKEY_OPTIONS = { body: { publicKey: { challenge: 'AAEC', userVerification: 'required' } } };

  const UNKNOWN = { status: 422, body: { error: 'passkey_unknown' } };
  const FAILED = { status: 422, body: { error: 'passkey_invalid' } };
  const SUSPENDED = { status: 422, body: { error: 'account_suspended' } };
  const MAINTENANCE = { status: 503, body: { error: 'maintenance' } };
  const SERVER_ERROR = { status: 500, body: { error: 'internal' } };
  const LOCKED = { status: 429, body: { error: 'rate_limited', retry_after: 900 } };
  const INVALID = { status: 422, body: { error: 'invalid_code', remaining: 4 } };

  const PHONE = { id: 'd1', name: 'iPhone', last_used_at: '2026-11-06T08:00:00.000Z' };
  const PIXEL = { id: 'd2', name: 'Pixel 10 Pro', last_used_at: '2026-12-09T08:00:00.000Z' };

  /** The visible element `selector` (desktop and mobile each have their own buttons). */
  const shown = (page, selector) => page.locator(selector).filter({ visible: true }).first().waitFor();
  const busy = (page) => shown(page, 'button[aria-busy="true"]');

  /** The password typed and "Sign in". */
  async function signIn(page) {
    await toPassword(page);
    await fill(page, '#si-pw', PASSWORD);
    await submit(page);
  }

  /** A state of the email or the password step with a passkey: the browser's `mode`, the server's `answer`. */
  const passkey = (id, step, mode, answer, more = {}) => ({
    id,
    path,
    opts: mock({
      routes: { 'POST auth/passkey/options': PASSKEY_OPTIONS, ...(answer ? { 'POST auth/passkey': answer } : {}) },
    }),
    before: passkeys(mode),
    prepare: async (page) => {
      if (step === 'password') await toPassword(page);
      if (mode === 'autofill' || mode === 'none') return;
      await button(page, step === 'email' ? 'Sign in with a passkey' : 'Use a passkey instead');
      if (mode === 'open') await busy(page);
      else await page.locator('#si-pk-msg').waitFor();
    },
    ...more,
  });

  /** A state of a code step: the account's `devices`, the answer to the code (`null`: none typed), then `act`. */
  const code = (id, kind, answer, devices = [PHONE], act = async () => {}, more = {}) => ({
    id,
    path,
    opts: mock({
      routes: {
        'POST auth/login': { body: { status: 'totp_required', devices } },
        ...(answer ? { 'POST auth/totp': answer, 'POST auth/recovery': answer } : {}),
      },
    }),
    prepare: async (page) => {
      await signIn(page);
      await page.locator('#si-otp').waitFor({ state: 'attached' });
      if (kind === 'bc') await button(page, 'Use a recovery code');
      if (answer) {
        await fill(page, '#si-otp', kind === 'bc' ? 'ABCD-EFGH' : '123456');
        await submit(page);
        if (answer === pending) await busy(page);
        else await page.locator('#si-otp-err').waitFor();
      }
      await act(page);
    },
    ...more,
  });

  const KEY = { body: { id: 'k1', ...ENROLL } };
  const ADDED = { body: { status: 'ok', user: { id: '01JUSER', email: 'alex@example.com' }, recovery_codes: CODES } };
  /** The app's name and a code on the required setup's step for the app (the sixth digit sends them). */
  async function typeCode(page, name = 'iPhone') {
    await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
    if (name) await fill(page, '#su-app', name);
    await fill(page, '#su-otp', '123456');
  }
  const alert = (page) => page.getByRole('alert').first().waitFor();
  /**
   * A state of the required setup (the organization requires multi-factor authentication and the account has no
   * authenticator app): the app's step after the password, then `act`, with `routes` over the answers that lead
   * through it.
   */
  const required = (id, act = async () => {}, routes = {}, more = {}) => ({
    id: `login setup ${id}`,
    path,
    opts: mock({
      routes: {
        'POST auth/login': { body: { status: 'totp_setup_required' } },
        'POST auth/totp/setup': KEY,
        'POST auth/totp/setup/verify': ADDED,
        // The step stays: the session after it is not there yet.
        ...routes,
      },
    }),
    prepare: async (page) => {
      await signIn(page);
      await page.locator('#su-app').waitFor({ state: 'attached' });
      await act(page);
    },
    ...more,
  });
  const toCodes = async (page) => {
    await typeCode(page);
    await page.locator('button[role=checkbox]').filter({ visible: true }).first().waitFor();
  };

  return [
    // --- Main: the email step ---
    {
      id: 'login email empty',
      path,
      opts: mock(),
      prepare: async (page) => {
        await submit(page);
        await page.locator('#si-login-err').waitFor();
      },
    },
    { id: 'login (German)', path, opts: mock(), ...german },
    { id: 'login (laptop)', path, opts: mock(), ...laptop },
    {
      id: 'login pressed',
      path,
      opts: mock(),
      views: ['desktop'],
      prepare: async (page) => {
        await givesWay(page, 'Sign in with a passkey');
        // The edge at the bottom of the logo's plate follows the corners of its frame.
        const corners = (at) =>
          page
            .locator(`.logo${at}`)
            .filter({ visible: true })
            .evaluate((el) => getComputedStyle(el).borderRadius);
        const [frame, plate] = await Promise.all(['', ' > .framed'].map(corners));
        if (plate !== frame) throw new Error(`the logo's plate has corners of ${plate} in a frame of ${frame}`);
      },
    },
    passkey('login passkey autofill', 'email', 'autofill'),
    passkey('login passkey waiting', 'email', 'open'),
    passkey('login passkey unknown', 'email', 'answer', UNKNOWN),
    passkey('login passkey unknown (German)', 'email', 'answer', UNKNOWN, {
      ...german,
      prepare: async (page) => {
        await button(page, 'Mit Passkey anmelden');
        await page.locator('#si-pk-msg').waitFor();
      },
    }),
    passkey('login passkey failed', 'email', 'answer', FAILED),
    passkey('login passkey maintenance', 'email', 'answer', MAINTENANCE),
    passkey('login passkey suspended', 'email', 'answer', SUSPENDED),
    passkey('login no passkey support', 'email', 'none'),

    // --- anmelden-erneut: the password step ---
    {
      id: 'login password (German)',
      path,
      opts: mock(),
      prepare: (page) => toPassword(page),
      ...german,
    },
    { id: 'login password (laptop)', path, opts: mock(), prepare: (page) => toPassword(page), ...laptop },
    {
      id: 'login password pressed',
      path,
      opts: mock(),
      views: ['desktop'],
      prepare: async (page) => {
        await toPassword(page);
        await tints(page, 'Forgot password?');
      },
    },
    {
      id: 'login server error',
      path,
      opts: mock({ routes: { 'POST auth/login': SERVER_ERROR } }),
      prepare: async (page) => {
        await signIn(page);
        await page.locator('#si-form-msg').waitFor();
      },
    },
    {
      id: 'login caps lock',
      path,
      opts: mock(),
      prepare: async (page) => {
        await toPassword(page);
        await page.locator('#si-pw').focus();
        // What a key reports while Caps Lock is on.
        await page.evaluate(() =>
          document
            .querySelector('#si-pw')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'A', modifierCapsLock: true, bubbles: true })),
        );
        await page.getByText('Caps Lock is on.').filter({ visible: true }).first().waitFor();
      },
    },
    passkey('login password passkey waiting', 'password', 'open'),
    passkey('login password passkey unknown', 'password', 'answer', UNKNOWN),
    passkey('login password passkey failed', 'password', 'answer', FAILED),
    passkey('login password passkey suspended', 'password', 'answer', SUSPENDED),
    passkey('login password no passkey support', 'password', 'none'),
    {
      id: 'login reauth (German)',
      path: '/login?reauth=1&next=%2Fmail%2F',
      opts: {
        ...mock({ signedIn: true }),
        // A signed-in account's language is its setting's.
        'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } },
      },
      ...german,
    },

    // --- anmelden-code: the code from the app ---
    // The one app is as high as the button to choose from several.
    code('login code one app', 'otp', null, [PHONE], async (page) => {
      const field = page.locator('.one').filter({ visible: true });
      const [height, set] = await field.evaluate((el) => {
        const { height } = el.getBoundingClientRect();
        return [height, parseFloat(getComputedStyle(el).getPropertyValue('--app-h'))];
      });
      // Also when the height is not set at all (`NaN`).
      if (!(Math.abs(height - set) <= 0.5)) throw new Error(`the app is ${height} px high, not ${set}`);
    }),
    code('login code two apps', 'otp', null, [PHONE, PIXEL]),
    code('login code two apps (laptop)', 'otp', null, [PHONE, PIXEL], undefined, laptop),
    code('login code choosing the app', 'otp', null, [PHONE, PIXEL], async (page) => {
      await page.locator('button[aria-haspopup="listbox"]').filter({ visible: true }).first().dispatchEvent('click');
      await page.getByRole('listbox').waitFor();
    }),
    code('login code two apps (German)', 'otp', null, [PHONE, PIXEL], undefined, german),
    code('login code two apps invalid', 'otp', INVALID, [PHONE, PIXEL]),
    // What a running request locks rests under the mouse.
    code('login code checking', 'otp', pending, [PHONE], async (page) => {
      await rests(page, 'Back');
      await rests(page, 'Use a recovery code');
    }),
    code('login code server error', 'otp', SERVER_ERROR),

    // --- anmelden-backup: the recovery code ---
    code('login recovery code checking', 'bc', pending),
    code('login recovery code locked', 'bc', LOCKED),
    code('login recovery code server error', 'bc', SERVER_ERROR),

    // --- anmelden-pflicht-1: the required authenticator app ---
    required('app', (page) => page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' })),
    required(
      'app (laptop)',
      (page) => page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' }),
      {},
      laptop,
    ),
    required(
      'app (German)',
      (page) => page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' }),
      {},
      german,
    ),
    required('key loading', async () => {}, { 'POST auth/totp/setup': pending }),
    required('key not created', (page) => shown(page, 'button:has-text("Try again")'), {
      'POST auth/totp/setup': SERVER_ERROR,
    }),
    required(
      'key locked',
      async (page) => {
        await page.getByRole('alert').getByText('Too many attempts – try again in 6 min.').waitFor();
        await shown(page, 'button[aria-disabled="true"]:has-text("Try again")');
      },
      { 'POST auth/totp/setup': { status: 429, body: { error: 'rate_limited', retry_after: 360 } } },
    ),
    required(
      'code checking',
      async (page) => {
        await typeCode(page);
        await busy(page);
        await rests(page, 'Back');
      },
      { 'POST auth/totp/setup/verify': pending },
    ),
    required(
      'code invalid',
      async (page) => {
        await typeCode(page);
        await alert(page);
      },
      { 'POST auth/totp/setup/verify': INVALID },
    ),
    required(
      'code locked',
      async (page) => {
        await typeCode(page);
        await alert(page);
      },
      { 'POST auth/totp/setup/verify': LOCKED },
    ),
    required(
      'code server error',
      async (page) => {
        await typeCode(page);
        await alert(page);
      },
      { 'POST auth/totp/setup/verify': { status: 502, body: {} } },
    ),
    required('app name missing', async (page) => {
      await typeCode(page, '');
      await alert(page);
    }),
    required('app name invalid', async (page) => {
      await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
      await fill(page, '#su-app', 'iPhone (privat)');
      await alert(page);
    }),
    required('app name at limit', async (page) => {
      await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
      await fill(page, '#su-app', 'x'.repeat(64));
    }),
    required('no connection', async (page) => {
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('alertdialog').waitFor();
    }),

    // --- anmelden-pflicht-2: the new recovery codes ---
    required('codes', toCodes),
    required('codes (laptop)', toCodes, {}, laptop),
    required('codes (German)', toCodes, {}, german),
    required('codes not confirmed', async (page) => {
      await toCodes(page);
      await submit(page);
      await alert(page);
    }),
  ];
};
