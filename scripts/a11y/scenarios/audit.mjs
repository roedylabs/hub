// Administration › Audit log: the filters, the entries by day with a red tile and the retention; the end of the list with
// "Load more entries" and the credit for the places, loading more and that failed; several areas at once, a search,
// nothing found; a search that failed later, in the entries' place; exporting, and an export that failed; the retention
// still loading, and failed; the first load: slow, failed, and trying again; "No connection"; the page in German.
export default ({ mock, button }) => {
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const entry = (id, hoursAgo, cat, icon, who, act, patch = {}) => ({
    id,
    at: at(hoursAgo),
    cat,
    icon,
    who,
    act,
    meta: '',
    warn: false,
    ...patch,
  });
  const ENTRIES = [
    entry(9, 0.2, 'login', 'ti-login-2', 'Jordan Hale', ' signed in', { meta: 'Berlin, Germany' }),
    entry(8, 0.4, 'login', 'ti-lock-x', 'Robin Lee', ': Sign-in denied, account suspended', {
      meta: '192.0.2.x',
      warn: true,
    }),
    entry(7, 26, 'settings', 'ti-mail-cog', 'Alex Example', ' changed the email settings'),
    entry(6, 27, 'users', 'ti-user-plus', 'Alex Example', ' invited casey@example.com as a user'),
    entry(5, 80, 'system', 'ti-user-shield', 'System', ': administrator access reset', { warn: true }),
    entry(4, 81, 'apps', 'ti-plug-connected', 'System', ': App webmail paired, version 1.4.0'),
  ];
  const COUNTS = { all: 1284, login: 1100, users: 90, apps: 50, settings: 40, system: 4 };
  const NONE = { all: 0, login: 0, users: 0, apps: 0, settings: 0, system: 0 };
  const DATA = {
    entries: ENTRIES,
    counts: COUNTS,
    total: 1284,
    next: 4,
    place_sources: [{ name: 'DB-IP', url: 'https://db-ip.com' }],
  };
  const OK = { body: DATA };
  const FAILED = { status: 500, body: { error: 'internal' } };
  const never = () => new Promise(() => {});

  /** The page with these answers in turn, the last one for good. */
  const page = (list, extra = {}, views = ['desktop', 'mobile']) => ({
    path: '/hub/admin/audit-log',
    views,
    opts: mock({
      signedIn: true,
      routes: { 'GET admin/audit': list, 'GET admin/audit/retention': { body: { days: 90 } }, ...extra },
    }),
  });
  const ALL = ['desktop', 'laptop', 'narrow', 'mobile'];
  const loaded = (p) => p.getByRole('region', { name: 'Filter' }).waitFor();
  const card = (p, name) => p.getByRole('region', { name }).waitFor();
  const area = (p, name) => p.getByRole('checkbox', { name: new RegExp(`^${name}`) }).click();
  const search = (p, text) => p.getByRole('searchbox', { name: 'Search audit log' }).fill(text);
  /** Into view: axe judges only the colours that show. */
  const shows = async (locator) => {
    await locator.waitFor();
    await locator.scrollIntoViewIfNeeded();
  };

  return [
    { id: 'audit', ...page(OK, {}, ALL), prepare: loaded },
    {
      id: 'audit end of the list',
      ...page(OK),
      prepare: async (p) => {
        await loaded(p);
        await shows(p.getByRole('link', { name: 'DB-IP' }));
      },
    },
    {
      id: 'audit loading more',
      ...page([OK, never]),
      prepare: async (p) => {
        await button(p, 'Load more entries');
        await shows(p.getByRole('button', { name: 'Loading …' }));
      },
    },
    {
      id: 'audit loading more failed',
      ...page([OK, FAILED]),
      prepare: async (p) => {
        await button(p, 'Load more entries');
        await p.getByText('That didn’t work. Please try again.').waitFor();
      },
    },
    {
      id: 'audit areas',
      ...page([OK, never]),
      prepare: async (p) => {
        await loaded(p);
        await area(p, 'Sign-in');
        await area(p, 'System');
        await p.getByRole('button', { name: 'Reset filters' }).waitFor();
      },
    },
    {
      id: 'audit search',
      ...page([
        OK,
        { body: { ...DATA, entries: ENTRIES.slice(0, 1), counts: { ...NONE, all: 1, login: 1 }, next: null } },
      ]),
      prepare: async (p) => {
        await loaded(p);
        await search(p, 'jordan');
        await p.getByText('1 of 1,284 entries').waitFor();
      },
    },
    {
      id: 'audit nothing found',
      ...page([OK, { body: { entries: [], counts: NONE, total: 1284, next: null } }], {}, ALL),
      prepare: async (p) => {
        await loaded(p);
        await search(p, 'kim');
        await card(p, 'No entries found');
      },
    },
    {
      id: 'audit search failed',
      ...page([OK, { status: 429, body: { error: 'rate_limited', retry_after: 40 } }], {}, ALL),
      prepare: async (p) => {
        await loaded(p);
        await area(p, 'Users');
        await card(p, 'Couldn’t load the audit log');
      },
    },
    {
      id: 'audit exporting',
      ...page(OK, { 'POST admin/audit/export': never }),
      prepare: async (p) => {
        await loaded(p);
        await button(p, 'Export as CSV');
        await p.getByRole('button', { name: 'Exporting …' }).waitFor();
      },
    },
    {
      id: 'audit export too large',
      ...page(OK, { 'POST admin/audit/export': { status: 422, body: { error: 'export_too_large' } } }),
      prepare: async (p) => {
        await loaded(p);
        await button(p, 'Export as CSV');
        await p.getByText('Too many entries. Use the filters.').waitFor();
      },
    },
    {
      id: 'audit retention changed',
      ...page(OK, { 'PUT admin/audit/retention': { body: { days: 365 } } }),
      prepare: async (p) => {
        await p.getByRole('radio', { name: '1 year' }).click();
        await p.getByText('Retention changed').waitFor();
        await shows(p.getByText('Entries older than one year are deleted'));
      },
    },
    {
      id: 'audit retention loading',
      ...page(OK, { 'GET admin/audit/retention': never }),
      prepare: async (p) => {
        await loaded(p);
        await shows(p.getByText('Loading data …'));
      },
    },
    {
      id: 'audit retention failed',
      ...page(OK, { 'GET admin/audit/retention': FAILED }, ALL),
      prepare: (p) => shows(p.getByText('Couldn’t load the retention setting')),
    },
    { id: 'audit loading', ...page(never), prepare: (p) => p.getByText('Loading data …').waitFor() },
    {
      id: 'audit load failed',
      ...page(FAILED, {}, ALL),
      prepare: (p) => p.getByRole('button', { name: 'Try again' }).waitFor(),
    },
    {
      id: 'audit trying again',
      ...page([FAILED, never]),
      prepare: async (p) => {
        await button(p, 'Try again');
        await p.getByRole('button', { name: 'Loading …' }).waitFor();
      },
    },
    {
      id: 'audit no connection',
      ...page(OK),
      prepare: async (p) => {
        await loaded(p);
        await p.evaluate(() => window.dispatchEvent(new Event('offline')));
        await p.getByRole('alertdialog', { name: 'No connection' }).waitFor();
      },
    },
    {
      id: 'audit german',
      ...page(OK, { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } }),
      prepare: (p) => p.getByRole('region', { name: 'Aufbewahrung' }).waitFor(),
    },
  ];
};
