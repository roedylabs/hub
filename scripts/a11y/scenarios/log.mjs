// Settings › Log: the entries of the last 90 days by period, filtered to sign-ins and security (as Security's
// "Show all" opens it), only what looks unusual, nothing found, more than 1000 entries, and loading failed.
export default ({ mock }) => {
  const now = Date.now();
  const ago = (days, hours = 0) => new Date(now - days * 86_400_000 - hours * 3_600_000).toISOString();
  const FIREFOX = { key: 'Firefox|Linux|desktop', label: 'Firefox on Linux', kind: 'desktop' };
  const CHROME = { key: 'Chrome|Android|mobile', label: 'Chrome on Android', kind: 'mobile' };
  const SAFARI = { key: 'Safari|iPhone|mobile', label: 'Safari on iPhone', kind: 'mobile' };
  const entry = (id, at, action, cat, device, extra = {}) => ({
    id,
    at,
    action,
    cat,
    details: {},
    device,
    place: device ? 'Berlin, Germany' : null,
    ip: device ? '198.51.x.x' : null,
    by_admin: false,
    bad: false,
    unknown: false,
    ...extra,
  });
  const ENTRIES = [
    entry(16, ago(1, 2), 'auth.login', 'in', CHROME),
    entry(15, ago(2), 'stalwart.account_needs_sign_in', 'acc', null, { details: { address: 'team@example.com' } }),
    entry(14, ago(3), 'auth.login_failed', 'in', SAFARI, {
      details: { reason: 'password' },
      place: 'Warsaw, Poland',
      ip: '203.0.x.x',
      bad: true,
      unknown: true,
    }),
    entry(13, ago(4), 'auth.login', 'in', FIREFOX),
    entry(12, ago(12), 'stalwart.account_add', 'acc', FIREFOX, { details: { address: 'team@example.com' } }),
    entry(11, ago(16), 'settings.change', 'set', FIREFOX, { details: { keys: ['accent'] } }),
    entry(10, ago(18), 'auth.totp_add', 'sec', FIREFOX, { details: { name: 'Pixel 10 Pro' } }),
    entry(9, ago(18, 1), 'auth.login', 'in', CHROME),
    entry(8, ago(20), 'auth.profile_change', 'prof', FIREFOX, { details: { fields: ['display_name'] } }),
    entry(7, ago(21), 'auth.login', 'in', CHROME, { details: { method: 'recovery' } }),
    entry(6, ago(35), 'auth.password_change', 'sec', FIREFOX),
    entry(5, ago(48), 'users.role', 'sec', null, { details: { role: 'admin' }, by_admin: true }),
    entry(4, ago(62), 'auth.totp_add', 'sec', CHROME, { details: { name: 'iPhone' } }),
    entry(3, ago(62, 1), 'auth.login', 'in', CHROME),
  ];
  const SESSIONS = [
    { id: '01JSESSION', current: true, device: 'Firefox on Linux', device_type: 'desktop' },
    { id: 's1', current: false, device: 'Chrome on Android', device_type: 'mobile' },
    { id: 's2', current: false, device: 'Safari on iPhone', device_type: 'mobile' },
  ];
  const api = (log) =>
    mock({
      signedIn: true,
      routes: { 'GET auth/log': log, 'GET auth/sessions': { body: { sessions: SESSIONS } } },
    });
  const ok = { body: { days: 90, more: false, entries: ENTRIES } };
  const loaded = (page) => page.getByText('Sign-in blocked').first().waitFor();
  return [
    { id: 'log', path: '/settings/log', opts: api(ok), prepare: loaded },
    { id: 'log sign-ins and security', path: '/settings/log?cat=in,sec', opts: api(ok), prepare: loaded },
    {
      id: 'log only unusual',
      path: '/settings/log',
      opts: api(ok),
      prepare: async (page) => {
        await loaded(page);
        // The phone keeps the switch behind "More filters".
        const more = page.getByRole('link', { name: 'More filters' });
        if (await more.count()) await more.first().dispatchEvent('click');
        await page.getByRole('switch', { name: 'Only unusual' }).first().dispatchEvent('click');
      },
    },
    {
      id: 'log nothing found',
      path: '/settings/log',
      opts: api(ok),
      prepare: async (page) => {
        await loaded(page);
        await page.locator('#st-f-lgq').fill('Tokyo');
        await page.getByText('No entries').first().waitFor();
      },
    },
    {
      id: 'log more than 1000',
      path: '/settings/log',
      opts: api({ body: { days: 90, more: true, entries: ENTRIES } }),
      prepare: loaded,
    },
    {
      id: 'log load error',
      path: '/settings/log',
      opts: api({ status: 500, body: { error: 'internal' } }),
      prepare: (page) => page.getByText('Couldn’t load your log').first().waitFor(),
    },
  ];
};
