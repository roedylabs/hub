import { invited, toStep } from './invitation.mjs';

// The notice bar over the pages before the sign-in: sign-in, the password reset's five screens, the setup, the
// invitation's six steps and the pages beside them, and "Confirm email address", with the banner in each of its tones.
// A page takes only what the bar leaves of the window, so that its main button stays in view, on the phone at the
// bottom edge.
export default (helpers) => {
  const { mock, fill, submit, underBar, BANNER, INVITE, PASSWORD } = helpers;
  const LINK = { 'GET auth/password/reset/x': { body: { email: 'alex@example.com' } } };
  const EXPIRED = { 'GET invites/x': { body: { ...INVITE, expired: true } } };
  const titled = (page, name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor();

  const PAGES = [
    { id: 'sign-in', path: '/login', then: (page) => page.locator('#si-login').waitFor() },
    { id: 'reset password', path: '/login/forgot', then: (page) => page.locator('#si-fg').waitFor() },
    {
      id: 'check your inbox',
      path: '/login/forgot',
      routes: { 'POST auth/password/forgot': { status: 202 } },
      then: async (page) => {
        await fill(page, '#si-fg', 'alex@example.com');
        await submit(page);
        await titled(page, 'Check your inbox');
      },
    },
    { id: 'new password', path: '/login/reset/x', routes: LINK, then: (page) => page.locator('#si-np').waitFor() },
    {
      id: 'password changed',
      path: '/login/reset/x',
      routes: { ...LINK, 'POST auth/password/reset/x': { body: { status: 'ok', sessions_ended: 2 } } },
      then: async (page) => {
        await fill(page, '#si-np', PASSWORD);
        await fill(page, '#si-np2', PASSWORD);
        await submit(page);
        await titled(page, 'Password changed');
      },
    },
    {
      id: 'reset link invalid',
      path: '/login/reset/x',
      routes: { 'GET auth/password/reset/x': { status: 422, body: { error: 'invalid_token' } } },
      then: (page) => titled(page, 'Link expired or invalid'),
    },
    { id: 'setup', path: '/setup', setup: true, then: (page) => page.locator('#su-token').waitFor() },
    ...['invitation', 'account', 'password', 'authenticator app', 'recovery codes', 'review'].map((name, i) => ({
      id: i ? `invitation ${name}` : name,
      path: '/invite/x',
      routes: invited(helpers),
      then: (page) => toStep(helpers, page, i + 1),
    })),
    {
      id: 'invitation expired',
      path: '/invite/x',
      routes: EXPIRED,
      then: (page) => titled(page, 'Invitation expired'),
    },
    {
      id: 'invitation requested',
      path: '/invite/x',
      routes: { ...EXPIRED, 'POST invites/x/request': { status: 202 } },
      then: async (page) => {
        await titled(page, 'Invitation expired');
        await submit(page);
        await titled(page, 'Request sent');
      },
      // No main button: the way back is all there is.
      main: '.quiet',
    },
    {
      id: 'invitation invalid',
      path: '/invite/x',
      routes: { 'GET invites/x': { status: 404, body: { error: 'not_found' } } },
      then: (page) => titled(page, 'Invitation invalid'),
      main: '.quiet',
    },
    {
      id: 'invitation not loaded',
      path: '/invite/x',
      routes: { 'GET invites/x': { status: 500, body: { error: 'internal' } } },
      then: (page) => titled(page, 'Invitation not loaded'),
    },
    {
      id: 'confirm email',
      path: '/confirm-email?token=x',
      routes: {
        'POST auth/email/check': { body: { state: 'valid', email: 'new@example.com', own_session: false } },
      },
      then: (page) => page.locator('dl dd').first().waitFor(),
    },
  ];

  /** The page's main button (`selector`) lies inside the window. */
  const mainInView = async (page, selector) => {
    const below = await page.evaluate((sel) => {
      const main = [...document.querySelectorAll(sel)].find((el) => el.getClientRects().length);
      return main ? main.getBoundingClientRect().bottom - innerHeight : NaN;
    }, selector);
    if (!(below <= 0)) throw new Error(`the main button ${below} px below the window's edge`);
  };

  const TONES = ['accent', 'soft', 'dark', 'warning'];
  return PAGES.map(({ id, path, setup = false, routes = {}, then, main = '.primary' }, i) => ({
    id: `banner over ${id}`,
    path,
    opts: mock({
      setup,
      routes: {
        ...routes,
        'GET notices': { body: { maintenance: null, banner: { ...BANNER, tone: TONES[i % TONES.length] } } },
      },
    }),
    prepare: async (page) => {
      await then(page);
      await underBar(page);
      await mainInView(page, main);
    },
  }));
};
