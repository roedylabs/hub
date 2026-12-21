import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };

// Confirm email address (`/confirm-email?token=…`) in every state: the link being checked, too many links tried, the
// check failed, also while it runs again; the question to the signed-in owner (with the current address) and to a
// guest, while it is confirmed and after that failed; confirmed, already confirmed, the address taken meanwhile and the
// link invalid; "No connection". Each on the desktop, the narrow desktop and the phone, and in German, whose words are
// longer, on a phone of 360 px. Addresses without a place to break stay inside the card, there and on the desktop.
export default ({ mock, button }) => {
  const never = () => new Promise(() => {});
  const failed = { status: 500, body: { error: 'internal' } };
  const link = (state, more = {}) => ({ body: { state, email: 'new@example.com', own_session: false, ...more } });
  const owner = { own_session: true, current_email: 'alex@example.com' };

  const sees = (page, text) => page.getByText(text).filter({ visible: true }).first().waitFor();
  const titled = (page, text) => page.getByRole('heading', { level: 1, name: text, exact: true }).waitFor();
  /** The link is checked: before that the button takes no click. */
  const asked = (page) => page.locator('dl dd').first().waitFor();
  const confirm = async (page, m) => {
    await asked(page);
    await button(page, m.ce_confirm);
  };

  /** Nothing is wider than the window or the card, and no label is cut off. */
  const fits = async (page) => {
    const wide = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('.card, .primary .ell, .quiet')]
        .filter((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0)
        .map((el) => `${el.tagName.toLowerCase()}.${el.classList[0] ?? ''}`),
    );
    if (wide.length) throw new Error(`confirm.mjs: cut off or wider than its place: ${wide}`);
  };

  /** The states: what the server says to the link and to its confirmation, and how the page gets there. */
  const states = (m) => [
    { id: '', check: link('valid', owner), then: (page) => sees(page, 'alex@example.com') },
    { id: 'not signed in', check: link('valid'), then: asked },
    {
      id: 'confirming',
      check: link('valid', owner),
      confirm: never,
      then: async (page) => {
        await confirm(page, m);
        await sees(page, m.ce_confirming);
      },
    },
    {
      id: 'failed',
      check: link('valid', owner),
      confirm: failed,
      then: async (page) => {
        await confirm(page, m);
        await sees(page, m.ce_error);
      },
    },
    {
      id: 'confirmed',
      check: link('valid'),
      confirm: link('confirmed'),
      then: async (page) => {
        await confirm(page, m);
        await titled(page, m.ce_ok_title);
      },
    },
    { id: 'already confirmed', check: link('already_confirmed'), then: (page) => titled(page, m.ce_already_title) },
    { id: 'taken', check: link('taken'), then: (page) => titled(page, m.ce_taken_title) },
    {
      id: 'invalid',
      check: { body: { state: 'invalid', own_session: false } },
      then: (page) => titled(page, m.ce_bad_title),
    },
    { id: 'checking', check: never, then: (page) => titled(page, m.ce_title) },
    { id: 'check failed', check: failed, then: (page) => sees(page, m.ce_check_failed) },
    {
      id: 'check failed, trying again',
      check: [failed, never],
      then: async (page) => {
        await sees(page, m.ce_check_failed);
        await button(page, m.ce_retry);
        await page.getByRole('button', { name: m.ce_checking }).waitFor();
      },
    },
    {
      id: 'locked',
      check: { status: 429, body: { error: 'rate_limited', retry_after: 299 } },
      then: (page) => sees(page, m.ce_locked.split('{t}')[0]),
    },
    {
      id: 'no connection',
      check: link('valid', owner),
      then: async (page) => {
        await asked(page);
        // The page's time stands still, so that no attempt starts during the checks.
        await page.clock.setFixedTime(await page.evaluate(() => Date.now()));
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog', { name: m.net_title }).waitFor();
      },
      extra: { clock: true },
    },
  ];

  const scenario = (state, { id = state.id, lang = 'en', ...more } = {}) => ({
    id: `confirm email ${id}`.trim(),
    path: '/confirm-email?token=x',
    views: ['desktop', 'narrow', 'mobile'],
    locale: lang === 'de' ? 'de-DE' : 'en-US',
    opts: mock({
      signedIn: !!state.check.body?.current_email,
      routes: {
        'GET settings': { body: { version: 1, settings: { lang, mode: null } } },
        'POST auth/email/check': state.check,
        ...(state.confirm ? { 'POST auth/email/confirm': state.confirm } : {}),
      },
    }),
    prepare: async (page) => {
      await page.locator(`html[lang="${lang}"]`).waitFor({ state: 'attached' });
      await state.then(page);
      await fits(page);
    },
    ...state.extra,
    ...more,
  });
  /** A phone of 360 px. */
  const small = { views: ['mobile'], before: (page) => page.setViewportSize({ width: 360, height: 780 }) };

  const long = {
    email: `${'averylongmailbox'.repeat(4)}@${'subdomain'.repeat(5)}.example.com`,
    current_email: `${'anotherlongmailbox'.repeat(3)}@${'host'.repeat(12)}.example.org`,
  };
  const longStates = [
    { id: 'long addresses', check: link('valid', { ...owner, ...long }), then: asked },
    {
      id: 'long address confirmed',
      check: link('valid', long),
      confirm: link('confirmed', long),
      then: async (page) => {
        await confirm(page, en);
        await titled(page, en.ce_ok_title);
      },
    },
  ];

  return [
    ...states(en).map((state) => scenario(state)),
    ...states(de).map((state) => scenario(state, { id: `${state.id} (German, 360 px)`.trim(), lang: 'de', ...small })),
    ...longStates.flatMap((state) => [
      scenario(state, { views: ['desktop'] }),
      scenario(state, { id: `${state.id} (360 px)`, ...small }),
    ]),
  ];
};
