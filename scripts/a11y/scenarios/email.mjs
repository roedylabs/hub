// Administration › Email: the sending account connected, none set up, without a connection, with a new app password
// not saved yet (the bar "Unsaved changes"), with field errors, while saving ("Checking …"), and the settings that
// don't load. Each on the desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock }) => {
  const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
  const STORED = {
    server_url: 'https://mail.example.com',
    user: 'noreply@example.com',
    has_secret: true,
    identity_id: 'i1',
    sender_name: null,
    reply_to: null,
    keep_sent: true,
    status: 'ok',
    reason: null,
    identities: [{ id: 'i1', name: 'Roedy Hub', email: 'noreply@example.com' }],
  };
  const NONE = {
    ...STORED,
    server_url: null,
    user: '',
    has_secret: false,
    identity_id: null,
    status: 'none',
    identities: [],
  };
  const at = (answer, extra = {}) => ({
    path: '/hub/admin/email',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({ signedIn: true, routes: { 'GET admin/system-mail': answer, ...extra } }),
  });
  /** The stored account, checked `minutes` ago by the time of the request. */
  const account = (mail = {}, minutes = 12) => {
    return () => ({ body: { ...STORED, checked_at: minutesAgo(minutes), ...mail } });
  };
  const ready = (page) => page.getByRole('region', { name: 'Status' }).waitFor();
  const bar = (page) => page.getByRole('region', { name: 'Unsaved changes' });
  return [
    { id: 'email connected', ...at(account()), prepare: ready },
    { id: 'email not set up', ...at({ body: { ...NONE, checked_at: null } }), prepare: ready },
    { id: 'email no connection', ...at(account({ status: 'err', reason: 'auth_failed' }, 5)), prepare: ready },
    {
      id: 'email password unsaved',
      ...at(account()),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-pass').fill('new-password');
        await bar(page).waitFor();
      },
    },
    {
      id: 'email field error',
      ...at(account()),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-url').fill('mail.example.com');
        await page.locator('#ml-reply').fill('support@');
        await page.getByRole('alert').nth(1).waitFor();
      },
    },
    {
      id: 'email saving',
      ...at(account(), { 'PUT admin/system-mail': () => new Promise(() => {}) }),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-pass').fill('new-password');
        await page.locator('#ml-name').fill('Example Support');
        await bar(page).getByRole('button', { name: 'Save' }).dispatchEvent('click');
        await page.getByText('Connecting to mail.example.com.').waitFor();
      },
    },
    {
      id: 'email load failed',
      ...at({ status: 500, body: { error: 'internal' } }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
