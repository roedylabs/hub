// Administration › Security: who must use multi-factor authentication – administrators (one of them without an
// authenticator app), everyone (several without one), nobody, everybody already set, the question before requiring
// it of everyone, and a failed load.
export default ({ mock, USER }) => {
  const account = (id, name, role, mfa, status = 'active') => ({
    id,
    status,
    name,
    email: `${id}@example.com`,
    role,
    mfa,
    created_at: '2026-10-01T09:00:00Z',
    last_seen_at: '2026-11-30T09:00:00Z',
  });
  const me = { ...account(USER.id, USER.name, 'admin', true), email: USER.email };
  const users = [
    me,
    account('jordan', 'Jordan Hale', 'admin', false),
    account('sam', 'Sam Rivera', 'user', false),
    account('robin', 'Robin Park', 'user', false, 'locked'),
    account('kim', 'Kim Novak', 'user', true),
    {
      id: 'i1',
      status: 'invited',
      name: null,
      email: 'casey@example.com',
      role: 'user',
      created_at: '2026-11-30T09:00:00Z',
    },
  ];
  const routes = (required, list = users, extra = {}) =>
    mock({
      signedIn: true,
      routes: {
        'GET admin/security': { body: { mfa_required: required } },
        'GET users': { body: { users: list } },
        ...extra,
      },
    });
  const path = '/hub/admin/security';
  const ready = (page) => page.getByRole('radiogroup', { name: 'Security' }).waitFor();
  return [
    { id: 'admin security administrators', path, opts: routes('admins'), prepare: ready },
    { id: 'admin security everyone', path, opts: routes('all'), prepare: ready },
    { id: 'admin security nobody', path, opts: routes('none'), prepare: ready },
    {
      id: 'admin security everyone set',
      path,
      opts: routes('all', [me, account('kim', 'Kim Novak', 'user', true)]),
      prepare: (page) => page.getByRole('note').first().waitFor(),
    },
    {
      id: 'admin security confirm everyone',
      path,
      opts: routes('admins'),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('radio', { name: 'Everyone' }).dispatchEvent('click');
        await page.getByRole('alertdialog').waitFor();
      },
    },
    {
      id: 'admin security load failed',
      path,
      opts: routes('admins', users, { 'GET admin/security': { status: 500, body: { error: 'internal' } } }),
      // In a card named by its title, as on every page.
      prepare: (page) =>
        page
          .getByRole('region', { name: 'Couldn’t load the security settings' })
          .getByRole('button', { name: 'Try again' })
          .waitFor(),
    },
  ];
};
