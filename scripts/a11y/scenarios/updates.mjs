// Administration › Updates: an update of the hub and an app, of the hub alone, of an app alone (reached from the app's
// page: "How to update" at the top, its title in focus), up to date, nothing found with the hub still without a release
// and an app that cannot be checked, an app's source without an answer, also beside an update, several after "Check
// now", not checked yet, while checking, "Check now" failed, the check switched off, and the first load: slow, and
// failed. Each on the desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock, button }) => {
  const hoursFromNow = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
  const CHECKED = hoursFromNow(-2);
  const item = (slug, name, patch = {}) => ({
    kind: 'app',
    slug,
    name: { en: name, de: name },
    icon: null,
    enabled: true,
    version: '1.0.0',
    source: { github: `example/${slug}` },
    source_url: `https://example.com/${slug}/releases`,
    latest: '1.0.0',
    available: false,
    notes_url: null,
    checked_at: CHECKED,
    reason: null,
    ...patch,
  });
  const HUB = { ...item('hub', 'Roedy Hub', { version: '0.1.0', latest: '0.1.0' }), kind: 'hub', slug: null };
  const MAIL = item('mail', 'Mail');
  const newer = (app, latest) => ({
    ...app,
    latest,
    available: true,
    notes_url: `${app.source_url}/tag/v${latest}`,
  });
  const silent = (app, reason) => ({ ...app, reason });
  const view = (items, patch = {}) => ({
    enabled: true,
    interval_hours: 24,
    checked_at: CHECKED,
    next_at: hoursFromNow(22),
    available: items.filter((i) => i.available).length,
    items,
    ...patch,
  });
  const unchecked = (app) => ({ ...app, latest: null, checked_at: null });
  const WIKI = { ...unchecked(item('wiki', 'Wiki')), source: null, source_url: null };

  const at = (answer, extra = {}, path = '/hub/admin/updates') => ({
    path,
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({ signedIn: true, routes: { 'GET admin/updates': answer, ...extra } }),
  });
  const never = () => new Promise(() => {});
  const failed = { status: 500, body: { error: 'internal' } };
  const ready = (page) => page.getByRole('region', { name: 'Status' }).waitFor();
  const checkNow = async (page) => {
    await ready(page);
    await button(page, 'Check now');
  };
  return [
    { id: 'updates available', ...at({ body: view([newer(HUB, '0.2.0'), newer(MAIL, '1.1.0')]) }), prepare: ready },
    {
      id: 'updates of the hub',
      ...at({ body: view([newer(HUB, '0.2.0'), MAIL]) }),
      // The end of the page, for the picture.
      prepare: (page) => page.getByText('The hub applies pending migrations').scrollIntoViewIfNeeded(),
    },
    {
      id: 'updates of an app',
      ...at({ body: view([HUB, newer(MAIL, '1.1.0')]) }, {}, '/hub/admin/updates#how-to-update'),
      prepare: (page) => page.waitForFunction(() => document.activeElement?.id === 'st-g-uhow'),
    },
    { id: 'updates current', ...at({ body: view([HUB, MAIL]) }), prepare: ready },
    {
      id: 'updates nothing found',
      ...at({ body: view([{ ...HUB, latest: null }, MAIL, WIKI]) }),
      prepare: (page) => page.getByText('No updates found').waitFor(),
    },
    { id: 'updates source silent', ...at({ body: view([HUB, silent(MAIL, 'unreachable')]) }), prepare: ready },
    {
      id: 'updates source silent beside an update',
      ...at({ body: view([newer(HUB, '0.2.0'), silent(MAIL, 'not_found')]) }),
      prepare: ready,
    },
    {
      id: 'updates sources silent after checking',
      ...at(
        { body: view([HUB, MAIL]) },
        {
          'POST admin/updates/check': {
            body: view([silent(HUB, 'rate_limited'), silent(MAIL, 'invalid')], { checked_at: hoursFromNow(0) }),
          },
        },
      ),
      prepare: async (page) => {
        await checkNow(page);
        await page.getByRole('link', { name: 'Check failed: Roedy Hub and Mail' }).waitFor();
      },
    },
    {
      id: 'updates never checked',
      ...at({ body: view([unchecked(HUB), unchecked(MAIL)], { checked_at: null, next_at: hoursFromNow(0.05) }) }),
      prepare: ready,
    },
    {
      id: 'updates checking',
      ...at({ body: view([HUB, MAIL]) }, { 'POST admin/updates/check': never }),
      prepare: async (page) => {
        await checkNow(page);
        await page.getByText('Looking for new versions').waitFor();
      },
    },
    {
      id: 'updates check now failed',
      ...at({ body: view([HUB, MAIL]) }, { 'POST admin/updates/check': failed }),
      prepare: async (page) => {
        await checkNow(page);
        await page.getByText('That didn’t work. Please try again.').waitFor();
      },
    },
    {
      id: 'updates off',
      ...at({ body: view([HUB, MAIL], { enabled: false, next_at: null }) }),
      prepare: (page) => page.getByText('Turning it back on').waitFor(),
    },
    { id: 'updates loading', ...at(never), prepare: (page) => page.getByText('Loading data …').waitFor() },
    {
      id: 'updates load failed',
      ...at(failed),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
