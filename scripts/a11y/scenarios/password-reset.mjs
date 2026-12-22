import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };

// The password reset in every state. "Reset password" (`/login/forgot`): the address missing or invalid, the link being
// sent, too many attempts, a server error, without a system mail, signed in. "Check your inbox" after it: "Resend"
// ready, at work, done, locked and failed, signed in, a long address. "Set a new password" behind the emailed link
// (`/login/reset/…`): Caps Lock, two passwords that differ, being saved, too many attempts, a server error. "Password
// changed", "Link expired or invalid", and "No connection" over the first page and over a link that could not be
// checked. Each on the desktop, the narrow desktop and the phone, and in German, whose words are longer, on a phone of
// 360 px.
export default ({ mock, fill, submit, button, fits, pending, NO_MAIL, PASSWORD }) => {
  const FORGOT = 'POST auth/password/forgot';
  const CHECK = 'GET auth/password/reset/x';
  const SAVE = 'POST auth/password/reset/x';
  const SENT = { status: 202 };
  const VALID = { body: { email: 'alex@example.com' } };
  const FAILED = { status: 500, body: { error: 'internal' } };
  const locked = (seconds) => ({ status: 429, body: { error: 'rate_limited', retry_after: seconds } });
  const LONG = `${'averylongmailbox'.repeat(4)}@${'subdomain'.repeat(5)}.example.com`;

  const titled = (page, text) => page.getByRole('heading', { level: 1, name: text, exact: true }).waitFor();
  const busy = (page) => page.locator('button[aria-busy="true"]').filter({ visible: true }).first().waitFor();
  const alert = (page) => page.locator('#si-form-msg').waitFor();
  const send = async (page, address = 'alex@example.com') => {
    await fill(page, '#si-fg', address);
    await submit(page);
  };
  const toSent = async (page, m, address) => {
    await send(page, address);
    await titled(page, m.login_sent_title);
  };
  const ready = async (page, m) => {
    await toSent(page, m);
    await page.clock.fastForward(30_000);
    await page.getByRole('button', { name: m.login_resend, exact: true }).waitFor();
  };
  const resend = async (page, m) => {
    await ready(page, m);
    await button(page, m.login_resend);
  };
  const save = async (page, confirm = PASSWORD) => {
    await fill(page, '#si-np', PASSWORD);
    await fill(page, '#si-np2', confirm);
    await submit(page);
  };
  /** "No connection": the page's time stands still, so that no attempt starts during the checks. */
  const offline = async (page, m) => {
    await page.getByRole('alertdialog', { name: m.net_title }).waitFor();
    await page.clock.setFixedTime(await page.evaluate(() => Date.now()));
  };

  /** The states: the page, what the server answers there and how the page gets to the state. */
  const forgot = (id, routes, then, more = {}) => ({ id: `forgot password ${id}`.trim(), routes, then, ...more });
  const clock = { clock: true };
  const newPassword = (id, routes, then, more = {}) => ({
    id: `new password ${id}`.trim(),
    path: '/login/reset/x',
    routes: { [CHECK]: VALID, ...routes },
    then,
    ...more,
  });
  const STATES = [
    forgot('', {}, (page, m) => titled(page, m.login_forgot_title)),
    ...[
      ['missing', ''],
      ['invalid', 'alex'],
    ].map(([id, address]) =>
      forgot(id, {}, async (page) => {
        await send(page, address);
        await page.locator('#si-fg-err').waitFor();
      }),
    ),
    forgot('sending', { [FORGOT]: pending }, async (page) => {
      await send(page);
      await busy(page);
    }),
    ...[
      ['locked', locked(360)],
      ['error', FAILED],
    ].map(([id, answer]) =>
      forgot(id, { [FORGOT]: answer }, async (page) => {
        await send(page);
        await alert(page);
      }),
    ),
    forgot('without a system mail', NO_MAIL, (page, m) => page.getByText(m.login_forgot_no_mail).first().waitFor()),
    forgot('signed in', {}, (page, m) => titled(page, m.login_forgot_title), { signedIn: true }),
    forgot(
      'no connection',
      {},
      async (page, m) => {
        await titled(page, m.login_forgot_title);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await offline(page, m);
      },
      clock,
    ),
    forgot('sent', { [FORGOT]: SENT }, toSent),
    forgot('can resend', { [FORGOT]: SENT }, ready, clock),
    forgot(
      'sending again',
      { [FORGOT]: [SENT, pending] },
      async (page, m) => {
        await resend(page, m);
        await busy(page);
      },
      clock,
    ),
    ...[
      ['sent again', SENT, 'ok'],
      ['resend locked', locked(360), 'err'],
      ['resend error', FAILED, 'err'],
    ].map(([id, answer, tone]) =>
      forgot(
        id,
        { [FORGOT]: [SENT, answer] },
        async (page, m) => {
          await resend(page, m);
          await page.locator(`#si-sent.${tone}`).waitFor();
        },
        clock,
      ),
    ),
    forgot(
      'sent, signed in',
      { [FORGOT]: SENT },
      async (page, m) => {
        await toSent(page, m);
        await page.getByRole('link', { name: m.login_back_app.replace('{app}', 'Roedy Hub') }).waitFor();
      },
      { signedIn: true },
    ),
    newPassword('', {}, (page, m) => titled(page, m.login_newpw_title)),
    newPassword('mismatch', {}, async (page) => {
      await save(page, `${PASSWORD}x`);
      await page.locator('#si-np2-err').waitFor();
    }),
    newPassword('saving', { [SAVE]: pending }, async (page) => {
      await save(page);
      await busy(page);
    }),
    ...[
      ['locked', locked(900)],
      ['error', FAILED],
    ].map(([id, answer]) =>
      newPassword(id, { [SAVE]: answer }, async (page) => {
        await save(page);
        await alert(page);
      }),
    ),
    // The link's check has no answer.
    newPassword('no connection', {}, offline, {
      ...clock,
      first: (page) => page.route('**/api/v1/auth/password/reset/x', (req) => req.abort('internetdisconnected')),
    }),
    newPassword('saved', { [SAVE]: { body: { status: 'ok', sessions_ended: 2 } } }, async (page, m) => {
      await save(page);
      await titled(page, m.login_done_title);
    }),
    {
      id: 'reset link invalid',
      path: '/login/reset/x',
      routes: { [CHECK]: { status: 422, body: { error: 'invalid_token' } } },
      then: (page, m) => titled(page, m.login_link_bad_title),
    },
  ];
  // Only with a real keyboard: a phone's on-screen one shows its shift key's state itself.
  const capsLock = newPassword('Caps Lock', {}, async (page) => {
    await page.locator('#si-np').focus();
    await page.locator('#si-np').dispatchEvent('keydown', { key: 'A', modifierCapsLock: true });
    await page.locator('.plain.caps').waitFor();
  });
  // An address without a place to break stays inside the card.
  const longAddress = forgot('sent, long address', { [FORGOT]: SENT }, async (page, m) => {
    await toSent(page, m, LONG);
    await page.getByText(LONG).first().waitFor();
  });

  const scenario = (state, views, lang = 'en') => {
    const { id, path = '/login/forgot', routes, then, signedIn = false, first, ...more } = state;
    return {
      id: lang === 'de' ? `${id} (German)` : id,
      path,
      views,
      locale: lang === 'de' ? 'de-DE' : 'en-US',
      opts: mock({
        signedIn,
        // A signed-in account's language is its setting's.
        routes: { 'GET settings': { body: { version: 1, settings: { lang, mode: null } } }, ...routes },
      }),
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
    ...STATES.map((state) => scenario(state, ['desktop', 'narrow', 'mobile'])),
    ...STATES.map((state) => scenario(state, ['small'], 'de')),
    scenario(capsLock, ['desktop', 'narrow']),
    scenario(capsLock, ['desktop'], 'de'),
    scenario(longAddress, ['desktop', 'small']),
  ];
};
