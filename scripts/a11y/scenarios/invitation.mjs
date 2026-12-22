import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };

const LOAD = 'GET invites/x';
const KEY = 'POST invites/x/totp';
const VERIFY = 'POST invites/x/totp/verify';
const ACCEPT = 'POST invites/x/accept';
const REQUEST = 'POST invites/x/request';

/** What the server answers on the way through the six steps; `more` replaces details of the invitation. */
export const invited = ({ INVITE, ENROLL, CODES, USER }, more = {}) => ({
  [LOAD]: { body: { ...INVITE, ...more } },
  [KEY]: { body: ENROLL },
  [VERIFY]: { body: { recovery_codes: CODES, key: 'K1' } },
  [ACCEPT]: { status: 201, body: { user: { ...USER, role: 'user' } } },
});

/** From the loaded invitation on to step `n`, in either language. */
export const toStep = async ({ fill, submit, PASSWORD }, page, n) => {
  await page.locator('.inv:not(.loading)').waitFor();
  if (n < 2) return;
  await submit(page);
  await page.locator('#su-name').waitFor();
  if (n < 3) return;
  await submit(page);
  await page.locator('#su-pw').waitFor();
  if (n < 4) return;
  await fill(page, '#su-pw', PASSWORD);
  await fill(page, '#su-pw2', PASSWORD);
  await submit(page);
  await page.locator('#su-app').waitFor();
  if (n < 5) return;
  await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
  await fill(page, '#su-app', 'iPhone');
  await fill(page, '#su-otp', '123456');
  await page.locator('button[role="checkbox"]').waitFor();
  if (n < 6) return;
  await page.locator('button[role="checkbox"]').dispatchEvent('click');
  await submit(page);
  await page.locator('ul.summary').waitFor();
};

// The invitation in every state. Its six steps: the invitation (loading, an administrator's, without an inviter), the
// account (no name yet, the invitation's name, an invalid one, one at the limit, an administrator's), the password
// (Caps Lock, two that differ), the authenticator app (not required, its code being checked, invalid, locked or failed,
// its key being created, failed or locked, its name missing, invalid or at the limit), the recovery codes (not
// confirmed) and the review (without the app, an administrator's, activating, failed, under maintenance). The pages
// beside them: expired (its request at work, locked and failed), requested (without a system mail too), invalid and not
// loaded (checking). An invitation withdrawn or expired on the way, "No connection" over each kind of request that got
// no answer, names and addresses without a place to break. Each on the desktop, the narrow desktop and the phone, and
// in German, whose words are longer, on a phone of 360 px.
export default (helpers) => {
  const { mock, fill, submit, button, fits, pending, NO_MAIL, PASSWORD } = helpers;
  const FAILED = { status: 500, body: { error: 'internal' } };
  const GONE = { status: 404, body: { error: 'not_found' } };
  const EXPIRED = { status: 422, body: { error: 'invite_expired' } };
  const locked = (seconds) => ({ status: 429, body: { error: 'rate_limited', retry_after: seconds } });

  const titled = (page, text) => page.getByRole('heading', { level: 1, name: text, exact: true }).waitFor();
  const shown = (selector) => (page) => page.locator(selector).filter({ visible: true }).first().waitFor();
  const busy = shown('.primary[aria-busy="true"]');
  const type = (selector, value, sign) => async (page) => {
    await fill(page, selector, value);
    await shown(sign)(page);
  };
  /** The main button, until its answer (`sign`) is there. */
  const press = (sign) => async (page) => {
    await submit(page);
    await shown(sign)(page);
  };
  const code = (sign) => async (page) => {
    await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
    await fill(page, '#su-app', 'iPhone');
    await fill(page, '#su-otp', '123456');
    await shown(sign)(page);
  };
  /** "No connection": the page's time stands still, so that no attempt starts during the checks. */
  const offline = async (page, m) => {
    await page.getByRole('alertdialog', { name: m.net_title }).waitFor();
    await page.clock.setFixedTime(await page.evaluate(() => Date.now()));
  };
  /** The request `path` gets no answer, which "No connection" says over the page it came from. */
  const lost = (path) => ({
    clock: true,
    first: (page) => page.route(`**/api/v1/invites/x${path}`, (req) => req.abort('internetdisconnected')),
  });
  /** The placeholders pulse, all of them, and stand still with animations off, as during the checks. */
  const pulses = async (page) => {
    await shown('.inv.loading')(page);
    const pulsing = () =>
      page.evaluate(() => document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity).length);
    const off = await pulsing();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const on = await pulsing();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const placeholders = await page.locator('.ph, .loading :is(.avatar, .tile)').filter({ visible: true }).count();
    if (off || on !== placeholders)
      throw new Error(`invitation.mjs: ${on} of ${placeholders} placeholders pulse, ${off} with animations off`);
  };
  /** Pressed with the mouse, a button gives way, although it lifts under the pointer; let go beside it. */
  const givesWay = async (page, name) => {
    const el = page.getByRole('button', { name, exact: true });
    await el.hover();
    await page.mouse.down();
    await page.waitForFunction(
      (node) => Math.abs(new DOMMatrix(getComputedStyle(node).transform).a - 0.98) < 0.001,
      await el.elementHandle(),
      { timeout: 2000 },
    );
    await page.mouse.move(1, 1);
    await page.mouse.up();
  };

  /** A state of step `n`: `details` of the invitation, other `routes`, and how the page gets on from the step. */
  const step = (n, id, then = async () => {}, { details, routes, ...more } = {}) => ({
    id: `step ${n} ${id}`,
    routes: { ...invited(helpers, details), ...routes },
    then: async (page, m) => {
      await toStep(helpers, page, n);
      await then(page, m);
    },
    ...more,
  });
  /** A page beside the steps, from the invitation's answer `load`. */
  const beside = (id, load, title, then = async () => {}, { routes, ...more } = {}) => ({
    id,
    routes: { [LOAD]: load, ...routes },
    then: async (page, m) => {
      await titled(page, m[title]);
      await then(page, m);
    },
    ...more,
  });
  const optional = { mfa_required: false };
  const admin = { role: 'admin' };
  const old = invited(helpers, { expired: true })[LOAD];
  const expired = (id, then, answer, more = {}) =>
    beside(id, old, 'invite_expired_title', then, { ...more, routes: { [REQUEST]: answer, ...more.routes } });
  const requested = async (page, m) => {
    await submit(page);
    await titled(page, m.invite_requested_title);
  };

  const STATES = [
    { id: 'loading', routes: { [LOAD]: pending }, then: pulses },
    step(1, 'invitation'),
    step(1, 'administrator', undefined, { details: admin }),
    step(1, 'without inviter', undefined, { details: { inviter: null } }),

    step(2, 'account', undefined, { details: { name: null } }),
    step(2, 'name from the invitation'),
    step(2, 'invalid name', type('#su-name', 'Jordan (2)', '#su-name-err')),
    step(2, 'name at limit', type('#su-name', 'a'.repeat(100), '#su-name-count.full')),
    step(2, 'administrator', undefined, { details: { ...admin, name: null } }),

    step(3, 'password'),
    step(3, 'mismatch', async (page) => {
      await fill(page, '#su-pw', PASSWORD);
      await fill(page, '#su-pw2', `${PASSWORD}x`);
      await press('#su-pw2-err')(page);
    }),

    step(4, 'authenticator app', shown('.ready:not(.off)')),
    step(4, 'optional', shown('.later'), { details: optional }),
    step(4, 'checking', code('.primary[aria-busy="true"]'), { details: optional, routes: { [VERIFY]: pending } }),
    step(4, 'invalid code', code('#su-code-alert'), {
      routes: { [VERIFY]: { status: 422, body: { error: 'invalid_code', remaining: 4 } } },
    }),
    step(4, 'code locked', code('#su-code-alert'), { routes: { [VERIFY]: locked(900) } }),
    step(4, 'server error', code('#su-code-alert'), { routes: { [VERIFY]: FAILED } }),
    step(4, 'key loading', shown('.wait'), { routes: { [KEY]: pending } }),
    step(4, 'key failed', shown('#su-key-alert'), { routes: { [KEY]: FAILED } }),
    step(4, 'key locked', shown('#su-key-alert'), { routes: { [KEY]: locked(360) } }),
    step(4, 'name missing', async (page) => {
      await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
      await press('#su-app-err')(page);
    }),
    step(4, 'invalid name', type('#su-app', 'iPhone (work)', '#su-app-err')),
    step(4, 'name at limit', type('#su-app', 'a'.repeat(64), '#su-app-count.full')),

    step(5, 'recovery codes'),
    step(5, 'not confirmed', press('#su-saved-err')),

    step(6, 'review'),
    step(6, 'administrator', undefined, { details: admin }),
    {
      ...step(
        4,
        '',
        async (page, m) => {
          await button(page, m.invite_mfa_later);
          await titled(page, m.setup_review_title);
        },
        { details: optional },
      ),
      id: 'step 6 set up later',
    },
    step(6, 'activating', press('.primary[aria-busy="true"]'), { routes: { [ACCEPT]: pending } }),
    step(6, 'server error', press('#su-finish-err'), { routes: { [ACCEPT]: FAILED } }),
    step(6, 'maintenance', press('#su-finish-err'), {
      routes: { [ACCEPT]: { status: 503, body: { error: 'maintenance' } } },
    }),

    expired('expired'),
    expired(
      'expired sending',
      async (page) => {
        await submit(page);
        await busy(page);
      },
      pending,
    ),
    expired('expired locked', press('#in-req-msg'), locked(360)),
    expired('expired server error', press('#in-req-msg'), FAILED),
    expired('requested', requested, { status: 202 }),
    expired(
      'requested without a system mail',
      async (page, m) => {
        await requested(page, m);
        await page.getByText(m.invite_requested_no_mail).first().waitFor();
      },
      { status: 202 },
      { routes: NO_MAIL },
    ),
    beside('invalid', GONE, 'invite_invalid_title'),
    beside('not loaded', FAILED, 'invite_load_title'),
    beside('not loaded checking', [FAILED, pending], 'invite_load_title', press('.primary[aria-busy="true"]')),
  ];

  /** Between two steps the invitation is withdrawn, or expires; the step's request says so. */
  const MEANWHILE = [
    step(
      6,
      'withdrawn meanwhile',
      async (page, m) => {
        await submit(page);
        await titled(page, m.invite_invalid_title);
      },
      { routes: { [ACCEPT]: GONE } },
    ),
    step(
      3,
      'expired meanwhile',
      async (page, m) => {
        await fill(page, '#su-pw', PASSWORD);
        await fill(page, '#su-pw2', PASSWORD);
        await submit(page);
        await titled(page, m.invite_expired_title);
      },
      { routes: { [KEY]: EXPIRED } },
    ),
  ];

  // Over the placeholders, over a step, over the last one and over a page beside them; and the browser's own word.
  const NO_CONNECTION = [
    { id: 'loading no connection', routes: {}, then: offline, ...lost('') },
    step(
      1,
      'no connection',
      async (page, m) => {
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await offline(page, m);
      },
      { clock: true },
    ),
    step(4, 'no connection', offline, lost('/totp')),
    step(
      6,
      'no connection',
      async (page, m) => {
        await submit(page);
        await offline(page, m);
      },
      lost('/accept'),
    ),
    expired(
      'expired no connection',
      async (page, m) => {
        await submit(page);
        await offline(page, m);
      },
      undefined,
      lost('/request'),
    ),
  ];

  // Only with a real keyboard: a phone's on-screen one shows its shift key's state itself.
  const capsLock = step(3, 'Caps Lock', async (page) => {
    await page.locator('#su-pw').focus();
    await page.locator('#su-pw').dispatchEvent('keydown', { key: 'A', modifierCapsLock: true });
    await shown('.plain.caps')(page);
  });

  // A name and an address without a place to break stay where they belong.
  const LONG = {
    inviter: 'Averylongname'.repeat(7),
    name: 'Averylongname'.repeat(7),
    email: `${'averylongmailbox'.repeat(4)}@${'subdomain'.repeat(5)}.example.com`,
  };
  const oldLong = invited(helpers, { ...LONG, expired: true })[LOAD];
  const LONG_NAMES = [
    step(1, 'long names', undefined, { details: LONG }),
    step(2, 'long names', undefined, { details: { ...LONG, ...admin } }),
    step(6, 'long names', undefined, { details: LONG }),
    beside('expired long names', oldLong, 'invite_expired_title'),
    beside('requested long names', oldLong, 'invite_expired_title', requested, {
      routes: { [REQUEST]: { status: 202 } },
    }),
  ];

  const PRESSED = [
    step(1, 'pressed', (page, m) => givesWay(page, m.invite_accept)),
    step(5, 'pressed', async (page, m) => {
      await givesWay(page, m.invite_codes_download);
      await givesWay(page, m.setup_back);
    }),
    step(
      4,
      'pressed',
      async (page, m) => {
        await shown('#su-key-alert')(page);
        await givesWay(page, m.error_retry);
      },
      { routes: { [KEY]: FAILED } },
    ),
  ];

  const scenario = (state, views, lang = 'en') => {
    const { id, routes, then, first, ...more } = state;
    return {
      id: `invitation ${id}${lang === 'de' ? ' (German)' : ''}`,
      path: '/invite/x',
      views,
      locale: lang === 'de' ? 'de-DE' : 'en-US',
      opts: mock({ routes }),
      before: first,
      prepare: async (page) => {
        await page.locator(`html[lang="${lang}"]`).waitFor({ state: 'attached' });
        await then(page, lang === 'de' ? de : en);
        await fits(page);
      },
      ...more,
    };
  };

  return [
    ...[...STATES, ...NO_CONNECTION].flatMap((state) => [
      scenario(state, ['desktop', 'narrow', 'mobile']),
      scenario(state, ['small'], 'de'),
    ]),
    ...MEANWHILE.map((state) => scenario(state, ['desktop', 'mobile'])),
    scenario(capsLock, ['desktop', 'narrow']),
    scenario(capsLock, ['desktop'], 'de'),
    ...LONG_NAMES.map((state) => scenario(state, ['desktop', 'narrow', 'small'])),
    ...PRESSED.map((state) => scenario(state, ['desktop'])),
  ];
};
