// Account › Log: the entries of the last 90 days by period, filtered to sign-ins and security (as Security's "Show
// all" opens it), every filter with the list of devices open, only what looks unusual, nothing found, more than 1000
// entries, the question before "Sign out all others", the first load, loading failed, and trying again. Each on the
// desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock, button, pending }) => {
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
    entry(15, ago(2), 'users.mfa_reset', 'sec', null, { by_admin: true }),
    entry(14, ago(3), 'auth.login_failed', 'in', SAFARI, {
      details: { reason: 'password' },
      place: 'Warsaw, Poland',
      ip: '203.0.x.x',
      bad: true,
      unknown: true,
    }),
    entry(13, ago(4), 'auth.login', 'in', FIREFOX),
    entry(12, ago(12), 'auth.avatar_change', 'prof', FIREFOX),
    entry(11, ago(16), 'settings.change', 'set', FIREFOX, { details: { keys: ['mode'] } }),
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
  const at = (log, path = '/hub/account/log') => ({
    path,
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({
      signedIn: true,
      routes: { 'GET auth/log': log, 'GET auth/sessions': { body: { sessions: SESSIONS } } },
    }),
  });
  const OK = { body: { days: 90, more: false, entries: ENTRIES } };
  const FAILED = { status: 500, body: { error: 'internal' } };
  const loaded = (page) => page.getByText('Sign-in blocked').first().waitFor();
  /** Every filter in view. The phone keeps period, device and "Only unusual" behind "More filters": then `true`. */
  const everyFilter = async (page) => {
    await loaded(page);
    const more = page.getByRole('link', { name: 'More filters' });
    const phone = (await more.count()) > 0;
    if (phone) await more.dispatchEvent('click');
    return phone;
  };
  const widthOf = async (locator) => (await locator.boundingBox())?.width;
  /** In the page: what lies above an element, by tag and class; only what is in view counts. */
  const above = (el) => {
    const box = el.getBoundingClientRect();
    const found = new Set();
    for (let y = box.top + 8; y < box.bottom - 8; y += 8)
      for (let x = box.left + 12; x < box.right - 12; x += 8) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit)) found.add(`${hit.localName}.${hit.classList[0] ?? ''}`);
      }
    return [...found];
  };
  return [
    { id: 'log', ...at(OK), prepare: loaded },
    { id: 'log sign-ins and security', ...at(OK, '/hub/account/log?cat=in,sec'), prepare: loaded },
    {
      id: 'log every filter',
      ...at(OK),
      prepare: async (page) => {
        const phone = await everyFilter(page);
        const device = page.getByRole('button', { name: /All devices$/ });
        // On the phone the devices span the whole row, as the periods above them.
        const widths = [await widthOf(page.getByRole('radiogroup', { name: 'Period' })), await widthOf(device)];
        if (phone && widths[0] !== widths[1])
          throw new Error(`log.mjs: period and device ${widths.join(' and ')} px wide`);
        // With motion from here on: only then does every card lie on a layer of its own.
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await device.dispatchEvent('click');
        const list = page.getByRole('listbox', { name: 'Device' });
        await list.getByRole('option', { name: 'Safari on iPhone' }).waitFor();
        await page.waitForTimeout(500);
        await list.scrollIntoViewIfNeeded();
        const over = await list.evaluate(above);
        if (over.length) throw new Error(`log.mjs: ${over.join(', ')} above the open list`);
      },
    },
    {
      id: 'log only unusual',
      ...at(OK),
      prepare: async (page) => {
        await everyFilter(page);
        await page.getByRole('switch', { name: 'Only unusual' }).dispatchEvent('click');
      },
    },
    {
      id: 'log nothing found',
      ...at(OK),
      prepare: async (page) => {
        await loaded(page);
        await page.locator('#st-f-lgq').fill('Tokyo');
        await page.getByText('No entries').first().waitFor();
      },
    },
    { id: 'log more than 1000', ...at({ body: { days: 90, more: true, entries: ENTRIES } }), prepare: loaded },
    {
      id: 'log sign out others',
      ...at(OK),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Sign out all others');
        await page.getByRole('alertdialog').first().waitFor();
      },
    },
    {
      id: 'log loading',
      ...at(pending),
      prepare: async (page) => {
        const filters = page.getByRole('region', { name: 'Filters' });
        await filters.waitFor();
        // Nothing is counted before the entries are there, neither in the card's head nor at the categories.
        const counts = await filters.locator('.htext, [role="group"]').allTextContents();
        if (/\d/.test(counts.join(''))) throw new Error(`log.mjs: counted while it loads: ${counts.join(' | ')}`);
      },
    },
    {
      id: 'log load error',
      ...at(FAILED),
      prepare: (page) => page.getByText('Couldn’t load your log').first().waitFor(),
    },
    {
      id: 'log trying again',
      ...at([FAILED, pending]),
      prepare: async (page) => {
        await button(page, 'Try again');
        await page.getByRole('button', { name: 'Loading …' }).waitFor();
      },
    },
  ];
};
