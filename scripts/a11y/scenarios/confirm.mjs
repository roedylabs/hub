// Confirm email address (`/confirm-email?token=…`): every state of the artboard "Confirm email" – a guest and the
// signed-in owner (with the current address), confirmed, already confirmed, the address taken meanwhile, the link
// invalid, the link being checked, the check failed, too many links tried, and a failed confirmation.
export default ({ mock, button }) => {
  const path = '/confirm-email?token=x';
  const check = (body, signedIn = false, routes = {}) =>
    mock({ signedIn, routes: { 'POST auth/email/check': { body }, ...routes } });
  const valid = { state: 'valid', email: 'new@example.com', own_session: false };
  const own = { ...valid, own_session: true, current_email: 'alex@example.com' };
  const h1 = (text) => (page) => page.getByRole('heading', { name: text }).first().waitFor();
  return [
    { id: 'confirm email', path, opts: check(valid), prepare: h1('Confirm your new email address') },
    {
      id: 'confirm email signed in',
      path,
      opts: check(own, true),
      prepare: (page) => page.getByText('alex@example.com').first().waitFor(),
    },
    {
      id: 'confirm email confirmed',
      path,
      opts: check(valid, false, {
        'POST auth/email/confirm': { body: { state: 'confirmed', email: 'new@example.com', own_session: false } },
      }),
      prepare: async (page) => {
        await button(page, 'Confirm email address');
        await h1('Email address confirmed')(page);
      },
    },
    {
      id: 'confirm email already confirmed',
      path,
      opts: check({ ...valid, state: 'already_confirmed' }),
      prepare: h1('Already confirmed'),
    },
    {
      id: 'confirm email taken',
      path,
      opts: check({ ...valid, state: 'taken' }),
      prepare: h1('Address already in use'),
    },
    {
      id: 'confirm email invalid',
      path,
      opts: check({ state: 'invalid', own_session: false }),
      prepare: h1('Link invalid or expired'),
    },
    {
      id: 'confirm email checking',
      path,
      // The check never answers.
      opts: mock({ routes: { 'POST auth/email/check': () => new Promise(() => {}) } }),
      prepare: h1('Confirm your new email address'),
    },
    {
      id: 'confirm email check failed',
      path,
      opts: mock({ routes: { 'POST auth/email/check': { status: 500, body: { error: 'internal' } } } }),
      prepare: (page) => page.getByText('Couldn’t check the link.', { exact: false }).first().waitFor(),
    },
    {
      id: 'confirm email locked',
      path,
      opts: mock({
        routes: { 'POST auth/email/check': { status: 429, body: { error: 'rate_limited', retry_after: 299 } } },
      }),
      prepare: (page) => page.getByText('Too many attempts', { exact: false }).first().waitFor(),
    },
    {
      id: 'confirm email failed',
      path,
      opts: check(valid, false, { 'POST auth/email/confirm': { status: 500, body: { error: 'internal' } } }),
      prepare: async (page) => {
        await button(page, 'Confirm email address');
        await page.getByText('Something went wrong.', { exact: false }).first().waitFor();
      },
    },
  ];
};
