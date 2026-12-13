// Accessibility audit and screenshots of the hub's pages: axe-core in a headless
// Chromium against the Vite dev server, every page state on desktop 1440 × 900
// and mobile 390 × 844 (or in the views a scenario names: the narrow desktop
// 820 × 1180, the laptop 1200 × 800), each in the light and the dark theme. The
// API is answered with made-up data (`mock` below); nothing reaches a server.
//
// Usage (starts the Vite dev server for the run):
//   scripts/dev/browser.sh run scripts/a11y/audit.mjs <output-dir> [--only <part-of-id>[,…]] [--no-shots]
// Prerequisite: scripts/dev/browser.sh install (Playwright and axe-core).
//
// Result: <output-dir>/report.json (all findings), report.md (summary) and,
// unless --no-shots, one screenshot per state in <output-dir>/screenshots/.
// The exit code is 1 if any state has a finding, a page error or could not be audited.
//
// Taken over from Roedy Mail (scripts/a11y/audit.mjs) and trimmed to the axe
// run over the hub's pages before and around the sign-in.
import axe from 'axe-core';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv.splice(i, 2)[1] ?? '') : null;
};
const only = (flag('--only') ?? '').split(',').filter(Boolean);
const shots = !argv.includes('--no-shots');
const outDir = argv.find((a) => !a.startsWith('--'));
if (!outDir) {
  console.error('Usage: audit.mjs <output-dir> [--only …] [--no-shots]');
  process.exit(2);
}
const OUT = path.resolve(outDir);
const PHOTOS = path.join(OUT, 'screenshots');
fs.mkdirSync(PHOTOS, { recursive: true });

const VIEWS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
  // The narrow desktop (under NARROW, 1000 px: a tablet in portrait), for the scenarios that name it.
  narrow: { width: 820, height: 1180 },
  // A laptop (from NARROW to under COLS2, 1440 px): the full sidebar, a settings page's cards in one column.
  laptop: { width: 1200, height: 800 },
};
/** The views a scenario runs in: those it names (`views`), otherwise the desktop and the phone. */
const viewsOf = (scenario) => scenario.views ?? ['desktop', 'mobile'];
const THEMES = ['light', 'dark'];

// --- Made-up data (only against the mocked API) ---------------------------

const BRANDING = {
  kind: 'standard',
  letter: '',
  icon: 'ti-mountain',
  image: null,
  fit: 'padded',
  plate: 'accent',
  tilt: true,
  color: 'apricot',
  userAccent: true,
};
const ORG = {
  name: 'Example Org',
  website: null,
  help: null,
  email: 'support@example.com',
  imprint: 'https://example.com/imprint',
  privacy: 'https://example.com/privacy',
  terms: null,
  source: null,
};
// The public configuration as the server sends it: the pages leave its name and branding aside (`check`).
const CONFIG = { name: 'Example Org', branding: BRANDING, org: ORG, setup_required: false };
const USER = {
  id: '01JUSER',
  email: 'alex@example.com',
  name: 'Alex Example',
  role: 'admin',
  locale: 'en',
  avatar: { photo: null, color: null },
};
const PREFS = {
  theme: 'system',
  accent: null,
  font_size: 'medium',
  density: 'normal',
  animations: true,
  language: 'en',
  region: null,
  time_zone: 'Europe/Berlin',
  time_zone_auto: true,
  date_format: 'iso',
  time_format: '24h',
  week_start: 'monday',
  number_format: '1,234.56',
  confirm_delete: true,
  undo_delay: 5,
  shortcuts: true,
  developer: false,
};
const SESSION = {
  user: USER,
  prefs: PREFS,
  session: { id: '01JSESSION', auth_time: 1795600000 },
  hub: { name: 'Example Org', home: '/', account: '/settings', admin: '/admin', version: '1.0.0' },
};
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const ENROLL = { secret: SECRET, uri: `otpauth://totp/Example%20Org:alex%40example.com?secret=${SECRET}` };
const CODES = Array.from({ length: 10 }, (_, i) => `K7PX-${String(4000 + i * 137).slice(0, 4)}`);
const INVITE = {
  email: 'jordan@example.com',
  name: 'Jordan Hale',
  role: 'user',
  inviter: 'Alex Example',
  expires_at: '2026-12-03T10:00:00Z',
  expired: false,
  mfa_required: true,
};
const PASSWORD = 'Example-Password-2026!';

/**
 * Answers of the API per scenario: `METHOD path` → `{ status, body }` (or
 * `{ raw, contentType }`), a function of the request, or a list of them (one
 * per request, the last one repeats). Everything else gets 404 `not_found`.
 */
function mock({ setup = false, signedIn = false, routes = {} } = {}) {
  return {
    'GET public/config': { body: { ...CONFIG, setup_required: setup } },
    'GET session': signedIn ? { body: SESSION } : { status: 401, body: { error: 'unauthorized' } },
    'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null, accent: null } } },
    'POST auth/logout': { status: 204 },
    // The notice bar of the hub's pages; scenarios with notices override it.
    'GET notices': { body: { maintenance: null, banner: null } },
    ...routes,
  };
}

// --- Scenarios --------------------------------------------------------------

const setupApi = {
  'POST setup/token': { body: {} },
  'POST setup/totp': { body: ENROLL },
  'POST setup/totp/verify': { body: { recovery_codes: CODES } },
  'POST setup/complete': { status: 201, body: { user: {} } },
};

const fill = (page, selector, value) => page.locator(selector).fill(value);
/**
 * The screen's primary button: `type=submit` in the card on desktop, `button.primary` in the bottom bar on mobile.
 * A dispatched click: Playwright's hit test does not always reach the bottom bar while it settles.
 */
const submit = (page) => page.locator('button.primary').filter({ visible: true }).last().dispatchEvent('click');
const button = (page, name) => page.getByRole('button', { name, exact: true }).first().dispatchEvent('click');

/** The sign-in up to its password step. */
async function toPassword(page) {
  await fill(page, '#si-login', 'alex@example.com');
  await submit(page);
  await page.locator('#si-pw').waitFor();
}

/** Fills the visible fields of the open setup step, ticks its checkbox and continues. */
async function setupStep(page, n) {
  const values = {
    'su-token': 'ABCD-EFGH-JKLM',
    'su-name': 'Alex Example',
    'su-email': 'alex@example.com',
    'su-pw': PASSWORD,
    'su-pw2': PASSWORD,
    'su-app': 'iPhone',
    'su-otp': '123456',
  };
  for (let guard = 0; guard < 12; guard++) {
    // The step bars (one column, mobile), or the current step of the overview on the side panel (two columns).
    const at = await page.evaluate(() => {
      const bars = /Step (\d)/.exec(document.querySelector('.bars')?.getAttribute('aria-label') ?? '');
      if (bars) return Number(bars[1]);
      const li = document.querySelector('ol.overview li[aria-current="step"]');
      return li?.parentElement ? [...li.parentElement.children].indexOf(li) + 1 : 0;
    });
    if (at === n) return;
    if (at > n || !at) throw new Error(`setup: step ${n} not reached (at ${at})`);
    for (const [id, value] of Object.entries(values)) {
      const field = page.locator(`#${id}`);
      if ((await field.count()) && !(await field.inputValue())) await field.fill(value).catch(() => {});
    }
    const box = page.locator('button[role=checkbox][aria-checked=false]').filter({ visible: true });
    if (await box.count()) await box.first().click();
    if (!(await page.locator('#su-otp').count())) await submit(page);
    await page.waitForTimeout(700);
  }
  throw new Error(`setup: step ${n} not reached`);
}

/** An answer that never comes: the step stays busy. */
const pending = () => new Promise(() => {});
/** The visible element `selector` (desktop and mobile each have their own primary button). */
const visible = (page, selector) => page.locator(selector).filter({ visible: true }).first().waitFor();
/** The authenticator app's name and its code typed in (the sixth digit confirms). */
async function typeCode(page) {
  await fill(page, '#su-app', 'iPhone');
  await fill(page, '#su-otp', '123456');
}

/** A state of the setup (canvas "Setup"): step `n`, then `act`, with `routes` answering over `setupApi`. */
const setupState = (id, n, act = async () => {}, routes = {}) => ({
  id: `setup ${id}`,
  path: '/setup',
  opts: mock({ setup: true, routes: { ...setupApi, ...routes } }),
  prepare: async (page) => {
    await setupStep(page, n);
    await act(page);
  },
});

const SCENARIOS = [
  ...[1, 2, 3, 4, 5, 6].map((n) => setupState(`step ${n}`, n)),
  setupState(
    'token checking',
    1,
    async (page) => {
      await fill(page, '#su-token', 'ABCD-EFGH-JKLM');
      await submit(page);
      await visible(page, 'button[aria-busy="true"]');
    },
    { 'POST setup/token': pending },
  ),
  ...[
    ['token invalid', { status: 422, body: { error: 'invalid_token', remaining: 4 } }],
    ['token locked', { status: 429, body: { error: 'rate_limited', retry_after: 30 } }],
    ['token server error', { status: 500, body: { error: 'internal' } }],
  ].map(([id, answer]) =>
    setupState(
      id,
      1,
      async (page) => {
        await fill(page, '#su-token', 'ABCD-EFGH-JKLM');
        await submit(page);
        await page.locator('#su-token-err').waitFor();
      },
      { 'POST setup/token': answer },
    ),
  ),
  setupState('token accepted', 2, async (page) => {
    await button(page, 'Back');
    await page.locator('#su-token-ok').waitFor();
  }),
  setupState('name invalid', 2, async (page) => {
    await fill(page, '#su-name', 'Alex (2)');
    await page.locator('#su-name-err').waitFor();
  }),
  setupState('name at limit', 2, async (page) => {
    await fill(page, '#su-name', 'a'.repeat(100));
    await page.locator('#su-name-count.full').waitFor();
  }),
  setupState('caps lock', 3, async (page) => {
    await page.locator('#su-pw').focus();
    await page.locator('#su-pw').dispatchEvent('keydown', { key: 'A', modifierCapsLock: true });
    await page.locator('.plain.caps').waitFor();
  }),
  setupState(
    'key loading',
    4,
    async (page) => {
      await page.getByText('Creating the key …').first().waitFor();
    },
    { 'POST setup/totp': pending },
  ),
  setupState(
    'key not created',
    4,
    async (page) => {
      await page.locator('#su-key-alert').waitFor();
    },
    { 'POST setup/totp': { status: 500, body: {} } },
  ),
  setupState(
    'code checking',
    4,
    async (page) => {
      await typeCode(page);
      await visible(page, 'button[aria-busy="true"]');
    },
    { 'POST setup/totp/verify': pending },
  ),
  ...[
    ['code invalid', { status: 422, body: { error: 'invalid_code', remaining: 4 } }],
    ['code locked', { status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    ['code server error', { status: 502, body: {} }],
  ].map(([id, answer]) =>
    setupState(
      id,
      4,
      async (page) => {
        await typeCode(page);
        await page.locator('#su-code-alert').waitFor();
      },
      { 'POST setup/totp/verify': answer },
    ),
  ),
  setupState('app name missing', 4, async (page) => {
    await fill(page, '#su-otp', '123456');
    await page.locator('#su-app-err').waitFor();
  }),
  setupState('app name invalid', 4, async (page) => {
    await fill(page, '#su-app', 'iPhone (privat)');
    await page.locator('#su-app-err').waitFor();
  }),
  setupState('app name at limit', 4, async (page) => {
    await fill(page, '#su-app', 'x'.repeat(64));
    await page.locator('#su-app-count.full').waitFor();
  }),
  setupState('codes not confirmed', 5, async (page) => {
    await submit(page);
    await page.locator('#su-saved-err').waitFor();
  }),
  setupState(
    'finishing',
    6,
    async (page) => {
      await submit(page);
      await visible(page, 'button[aria-busy="true"]');
    },
    { 'POST setup/complete': pending },
  ),
  setupState(
    'finish error',
    6,
    async (page) => {
      await submit(page);
      await page.locator('#su-finish-err').waitFor();
    },
    { 'POST setup/complete': { status: 500, body: {} } },
  ),
  {
    id: 'setup no connection',
    path: '/setup',
    opts: mock({ setup: true, routes: setupApi }),
    prepare: async (page) => {
      await page.locator('#su-token').waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('alertdialog').waitFor();
    },
  },
  { id: 'login', path: '/login', opts: mock() },
  {
    id: 'login email invalid',
    path: '/login',
    opts: mock(),
    prepare: async (page) => {
      await fill(page, '#si-login', 'alex');
      await submit(page);
      await page.locator('#si-login-err').waitFor();
    },
  },
  {
    id: 'login password',
    path: '/login',
    opts: mock(),
    prepare: (page) => toPassword(page),
  },
  ...[
    ['login wrong', { status: 422, body: { error: 'invalid_credentials', remaining: 4 } }],
    ['login locked', { status: 429, body: { error: 'rate_limited', retry_after: 30 } }],
    ['login maintenance', { status: 503, body: { error: 'maintenance' } }],
    // The right password of a suspended account (the mock answers whatever is typed).
    ['login suspended', { status: 422, body: { error: 'account_suspended' } }],
  ].map(([id, answer]) => ({
    id,
    path: '/login',
    opts: mock({ routes: { 'POST auth/login': answer } }),
    prepare: async (page) => {
      await toPassword(page);
      await fill(page, '#si-pw', 'wrong');
      await submit(page);
      await page.locator('#si-form-msg').waitFor();
    },
  })),
  {
    id: 'login signing in',
    path: '/login',
    opts: mock({
      routes: {
        'POST auth/login': { body: { status: 'ok', user: { ...USER, display_name: USER.name } } },
        // Not signed in at first; then the session is held, so that "Signing in …" stays.
        'GET session': [{ status: 401, body: { error: 'unauthorized' } }, () => new Promise(() => {})],
      },
    }),
    prepare: async (page) => {
      await toPassword(page);
      await fill(page, '#si-pw', PASSWORD);
      // The held request after the sign-in: registered before "Sign in", so the capture shows "Signing in …" there.
      const held = page.waitForRequest(
        (req) => req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/api/v1/session'),
      );
      await submit(page);
      await held;
      await page.locator('button.primary[aria-busy="true"]').filter({ visible: true }).waitFor();
    },
  },
  ...[
    ['login code', null, null],
    ['login code invalid', null, { status: 422, body: { error: 'invalid_code', remaining: 4 } }],
    ['login code used', null, { status: 422, body: { error: 'code_used' } }],
    ['login code locked', null, { status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    ['login recovery code', 'bc', null],
    ['login recovery code invalid', 'bc', { status: 422, body: { error: 'invalid_code', remaining: 1 } }],
  ].map(([id, kind, answer]) => ({
    id,
    path: '/login',
    opts: mock({
      routes: {
        'POST auth/login': { body: { status: 'totp_required' } },
        ...(answer ? { 'POST auth/totp': answer, 'POST auth/recovery': answer } : {}),
      },
    }),
    prepare: async (page) => {
      await toPassword(page);
      await fill(page, '#si-pw', PASSWORD);
      await submit(page);
      await page.locator('#si-otp').waitFor({ state: 'attached' });
      if (kind === 'bc') await button(page, 'Use a recovery code');
      if (!answer) return;
      await fill(page, '#si-otp', kind === 'bc' ? 'ABCD-EFGH' : '123456');
      await submit(page);
      await page.locator('#si-otp-err').waitFor();
    },
  })),
  {
    id: 'login expired',
    path: '/login',
    opts: mock({
      routes: {
        'POST auth/login': { body: { status: 'totp_required' } },
        'POST auth/totp': { status: 422, body: { error: 'login_expired' } },
      },
    }),
    prepare: async (page) => {
      await toPassword(page);
      await fill(page, '#si-pw', PASSWORD);
      await submit(page);
      await page.locator('#si-otp').waitFor({ state: 'attached' });
      await fill(page, '#si-otp', '123456');
      await submit(page);
      await page.locator('#si-pw-err').waitFor();
    },
  },
  {
    id: 'login no connection',
    path: '/login',
    opts: mock(),
    prepare: async (page) => {
      await page.locator('#si-login').waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('alertdialog').waitFor();
    },
  },
  { id: 'login reauth', path: '/login?reauth=1&next=%2Fmail%2F', opts: mock({ signedIn: true }) },
  ...passwordReset(),
  ...invitation(),
  ...errorPages(),
  ...offline(),
  // The home page, account and administration: one module per page in `scenarios/`, each a function of the
  // shared helpers.
  ...(await pageScenarios()),
];

/**
 * The error pages (canvas boards `fehler-nicht-gefunden` and `fehler-gateway`), each in English and in German: the
 * router's 404 and 500 (a page whose module does not load), the gateway's errors on a rewritten page
 * (`<meta name="roedy-error">`, `#lib/errors.ts`) with maintenance mode's notice, the hub's maintenance page of a
 * signed-in account without administrator rights, "Access denied" inside the settings' frame (not drawn) and "Try
 * again" while it runs (500, 502). The notice bar sits above each (the boards' tweak "Banner"): the banner on the 404,
 * a gateway's error and both maintenance pages, whose bar leaves maintenance mode out (their card has the notice).
 */
function errorPages() {
  const maintenance = {
    message: { en: 'New hardware for the mail server.', de: 'Neue Hardware für den Mailserver.' },
    until: '2099-01-01T12:00:00Z',
    manage: null,
  };
  /** The banner of Administration › Banner as the notice bar fetches it. */
  const banner = {
    revision: 1,
    title: { en: 'New: Calendar', de: 'New: Calendar' },
    text: { en: 'Plan together with your team.', de: 'Plan together with your team.' },
    link: 'https://example.com/calendar',
    link_label: null,
    tone: 'soft',
    icon: 'ti-calendar-event',
    closable: true,
    ends_at: null,
  };
  const withMaintenance = {
    'GET public/config': { body: { ...CONFIG, maintenance } },
    'GET notices': { body: { maintenance, banner: null } },
  };
  const withBanner = { 'GET notices': { body: { maintenance: null, banner } } };
  const withBoth = { ...withMaintenance, 'GET notices': { body: { maintenance, banner } } };
  /** The notice bar has fetched its notices (the banner's title), and the page takes only what it leaves of the window. */
  const bar = async (page) => {
    await page.locator('roedy-notice-bar').getByText('New: Calendar', { exact: true }).first().waitFor();
    const over = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    if (over > 0) throw new Error(`the page ${over} px taller than the window under the notice bar`);
  };
  /** On the maintenance pages the bar shows the banner alone: maintenance mode is the card's. */
  const bannerAlone = async (page) => {
    await bar(page);
    if (await page.locator('roedy-notice-bar [data-notice="maintenance"]').count())
      throw new Error('maintenance mode in the notice bar above the maintenance page');
  };
  /** A signed-in account without administrator rights. */
  const member = { ...SESSION, user: { ...USER, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const gateway = (code, extra = {}) => ({
    id: `gateway ${code}`,
    path: '/mail/',
    opts: mock({ routes: code === 'maintenance' ? withMaintenance : {} }),
    gateway: code,
    ...extra,
  });
  /**
   * "Try again" spins until the page has loaded again: the reload gets 204, so the browser stays on the page. The
   * router has dropped the address's trailing slash by then (`/mail/` → `/mail`).
   */
  const retrying = (label, at) => async (page) => {
    const bare = (path) => path.replace(/(.)\/$/, '$1');
    await page.route(
      (url) => bare(url.pathname) === bare(at),
      (req) => req.fulfill({ status: 204 }),
    );
    await button(page, label);
    await page.locator('button.pill[aria-busy="true"]').filter({ visible: true }).waitFor();
  };
  const states = [
    { id: 'not found', path: '/does-not-exist/', opts: mock() },
    {
      id: 'not found with the banner',
      path: '/does-not-exist/',
      opts: mock({ routes: withBanner }),
      prepare: bar,
    },
    {
      id: 'router error',
      path: '/',
      opts: mock(),
      // The home page's module fails to load: the router shows its error page with 500.
      before: (page) =>
        page.route(
          (url) => url.pathname === '/src/routes/+page.svelte',
          (req) => req.fulfill({ contentType: 'text/javascript', body: 'throw new Error("audit: page not loaded");' }),
        ),
    },
    gateway('no_app_access'),
    gateway('origin_mismatch'),
    gateway('app_unreachable'),
    gateway('app_not_ready'),
    gateway('app_disabled'),
    gateway('maintenance'),
    gateway('maintenance', {
      id: 'gateway maintenance with the banner',
      opts: mock({ routes: withBoth }),
      prepare: bannerAlone,
    }),
    gateway('app_timeout'),
    gateway('app_unreachable', {
      id: 'gateway app_unreachable with the banner',
      opts: mock({ routes: withBanner }),
      prepare: bar,
    }),
    {
      id: 'maintenance page',
      path: '/',
      opts: mock({ signedIn: true, routes: { ...withMaintenance, 'GET session': { body: member } } }),
    },
    {
      id: 'maintenance page with the banner',
      path: '/',
      opts: mock({ signedIn: true, routes: { ...withBoth, 'GET session': { body: member } } }),
      prepare: bannerAlone,
    },
    // Not drawn: "Access denied" inside the settings' frame, the administration for an account without the rights.
    {
      id: 'access denied in the frame',
      path: '/admin/users',
      opts: mock({ signedIn: true, routes: { 'GET session': { body: member } } }),
    },
  ];
  const busy = (id) => ({ ...states.find((s) => s.id === id), id: `${id}, trying again`, busy: true });
  const all = [...states, busy('router error'), busy('gateway app_unreachable')];
  const english = all.map(({ busy, ...s }) => ({ ...s, ...(busy ? { prepare: retrying('Try again', s.path) } : {}) }));
  const german = all.map(({ busy, ...s }) => ({
    ...s,
    id: `${s.id} (German)`,
    locale: 'de-DE',
    // A signed-in account's language is its setting's.
    opts: {
      ...s.opts,
      'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null, accent: null } } },
    },
    ...(busy ? { prepare: retrying('Erneut versuchen', s.path) } : {}),
  }));
  return [...english, ...german];
}

/**
 * The offline page (the hub does not answer as the app starts), in English and in German: waiting for the next
 * attempt, with the focus and its ring on "Try now", and checking – an attempt of "Try now" that the hub leaves
 * without an answer until it gives up (10 s). Waiting, the page's time stands still once the page is there, so that
 * no attempt starts during the checks; the timers keep running, as axe-core waits on them. Checking, the focus check
 * after the screenshot finds an attempt that gave up meanwhile ("Try now" in place of "Checking the connection …").
 */
function offline() {
  const still = async (page) => page.clock.setFixedTime(await page.evaluate(() => Date.now()));
  const checking = (label) => async (page) => {
    await page.route('**/api/v1/**', () => {});
    await button(page, label);
    await page.locator('button.pill[aria-busy="true"]').filter({ visible: true }).waitFor();
  };
  const opts = { offline: true };
  return [
    { id: 'offline', path: '/', opts, clock: true, prepare: still, focus: 'Try now' },
    { id: 'offline, checking', path: '/', opts, prepare: checking('Try now'), focus: 'Checking the connection …' },
    { id: 'offline (German)', path: '/', opts, locale: 'de-DE', clock: true, prepare: still, focus: 'Jetzt versuchen' },
    {
      id: 'offline, checking (German)',
      path: '/',
      opts,
      locale: 'de-DE',
      prepare: checking('Jetzt versuchen'),
      focus: 'Verbindung wird geprüft …',
    },
  ];
}

/** Scenarios of `scenarios/*.mjs` (sorted by file name); each module's default export returns a list. */
async function pageScenarios() {
  const dir = path.join(import.meta.dirname, 'scenarios');
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mjs'))
    .sort();
  const helpers = {
    mock,
    fill,
    submit,
    button,
    toPassword,
    pending,
    USER,
    SESSION,
    CONFIG,
    BRANDING,
    ORG,
    ENROLL,
    CODES,
    PASSWORD,
  };
  const lists = await Promise.all(files.map(async (f) => (await import(path.join(dir, f))).default(helpers)));
  return lists.flat();
}

/**
 * The invitation's states: its six steps (with placeholders while it loads, an administrator's and an orphaned
 * invitation, an invalid name, the key's lock, a wrong code, the app the organization does not require with
 * "Set up later" and the review without it, maintenance on "Activate account"), no connection, and the pages beside
 * the steps (expired with its request's answers, request sent, invalid, not loaded).
 */
function invitation() {
  const flow = {
    'GET invites/x': { body: INVITE },
    'POST invites/x/totp': { body: ENROLL },
    'POST invites/x/totp/verify': { body: { recovery_codes: CODES, key: 'K1' } },
    'POST invites/x/accept': { status: 201, body: { user: { ...USER, role: 'user' } } },
  };
  const heading = (page, text) => page.getByRole('heading', { level: 1, name: text }).first().waitFor();
  const toStep = async (page, n) => {
    await page.getByText('invited you to').first().waitFor();
    if (n < 2) return;
    await submit(page);
    await heading(page, 'Create your account');
    if (n < 3) return;
    await submit(page);
    await page.locator('#su-pw').waitFor();
    if (n < 4) return;
    await fill(page, '#su-pw', PASSWORD);
    await fill(page, '#su-pw2', PASSWORD);
    await submit(page);
    await page.locator('#su-app').waitFor();
    if (n < 5) return;
    await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
    await fill(page, '#su-app', 'iPhone');
    await page.locator('#su-otp').fill('123456');
    await page.getByRole('list', { name: 'Recovery codes' }).waitFor();
    if (n < 6) return;
    await page.locator('button[role=checkbox]').first().click();
    await submit(page);
    await heading(page, 'All set?');
  };
  const step = (id, n, routes = {}, then = async () => {}) => ({
    id: `invitation ${id}`,
    path: '/invite/x',
    opts: mock({ routes: { ...flow, ...routes } }),
    prepare: async (page) => {
      await toStep(page, n);
      await then(page);
    },
  });
  const optional = { 'GET invites/x': { body: { ...INVITE, mfa_required: false } } };
  const expired = { 'GET invites/x': { body: { ...INVITE, expired: true } } };
  const request = (id, answer, wait) => ({
    id: `invitation ${id}`,
    path: '/invite/x',
    opts: mock({ routes: { ...expired, 'POST invites/x/request': answer } }),
    prepare: async (page) => {
      await page.getByText('Invitation expired').first().waitFor();
      await button(page, 'Request a new invitation');
      await wait(page);
    },
  });
  return [
    {
      id: 'invitation loading',
      path: '/invite/x',
      opts: mock({ routes: { 'GET invites/x': () => new Promise(() => {}) } }),
      prepare: (page) => page.getByText('Loading the invitation …').waitFor({ state: 'attached' }),
    },
    step('step 1 invitation', 1),
    step('step 1 administrator', 1, { 'GET invites/x': { body: { ...INVITE, role: 'admin' } } }),
    step('step 1 without inviter', 1, { 'GET invites/x': { body: { ...INVITE, inviter: null } } }),
    step('step 2 account', 2),
    step('step 2 invalid name', 2, {}, async (page) => {
      await fill(page, '#su-name', 'Jordan (2)');
      await page.locator('#su-name-err').waitFor();
    }),
    step('step 3 password', 3),
    step('step 4 authenticator app', 4),
    step(
      'step 4 key locked',
      4,
      { 'POST invites/x/totp': { status: 429, body: { error: 'rate_limited', retry_after: 360 } } },
      (page) => page.locator('#su-key-alert').waitFor(),
    ),
    step(
      'step 4 invalid code',
      4,
      { 'POST invites/x/totp/verify': { status: 422, body: { error: 'invalid_code', remaining: 4 } } },
      async (page) => {
        await page.locator('#su-otp:not([disabled])').waitFor({ state: 'attached' });
        await fill(page, '#su-app', 'iPhone');
        await page.locator('#su-otp').fill('111111');
        await page.locator('#su-code-alert').waitFor();
      },
    ),
    step('step 4 optional', 4, optional),
    step('step 5 recovery codes', 5),
    step('step 6 review', 6),
    step('step 6 set up later', 4, optional, async (page) => {
      await button(page, 'Set up later');
      await heading(page, 'All set?');
    }),
    step(
      'step 6 maintenance',
      6,
      { 'POST invites/x/accept': { status: 503, body: { error: 'maintenance' } } },
      async (page) => {
        await submit(page);
        // The slot holds a hidden copy of the sentence for its height: the visible one.
        await page.getByText('Maintenance is under way').filter({ visible: true }).first().waitFor();
      },
    ),
    step('no connection', 1, {}, async (page) => {
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByRole('alertdialog').waitFor();
    }),
    {
      id: 'invitation expired',
      path: '/invite/x',
      opts: mock({ routes: expired }),
      prepare: (page) => page.getByText('Invitation expired').first().waitFor(),
    },
    request(
      'expired sending',
      () => new Promise(() => {}),
      (page) => page.getByText('Sending …').first().waitFor(),
    ),
    request('expired locked', { status: 429, body: { error: 'rate_limited', retry_after: 360 } }, (page) =>
      page.locator('#in-req-msg').waitFor(),
    ),
    request('expired server error', { status: 500, body: { error: 'internal' } }, (page) =>
      page.locator('#in-req-msg').waitFor(),
    ),
    request('requested', { status: 202 }, (page) => page.getByText('Request sent').first().waitFor()),
    {
      id: 'invitation invalid',
      path: '/invite/x',
      opts: mock({ routes: { 'GET invites/x': { status: 404, body: { error: 'not_found' } } } }),
      prepare: (page) => page.getByText('Invitation invalid').first().waitFor(),
    },
    {
      id: 'invitation not loaded',
      path: '/invite/x',
      opts: mock({ routes: { 'GET invites/x': { status: 500, body: { error: 'internal' } } } }),
      prepare: (page) => page.getByText('Invitation not loaded').first().waitFor(),
    },
    {
      id: 'invitation not loaded checking',
      path: '/invite/x',
      opts: mock({
        routes: { 'GET invites/x': [{ status: 500, body: { error: 'internal' } }, () => new Promise(() => {})] },
      }),
      prepare: async (page) => {
        await page.getByText('Invitation not loaded').first().waitFor();
        await button(page, 'Try again');
        await page.getByText('Checking …').first().waitFor();
      },
    },
  ];
}

/** The password reset's states: reset password, check your inbox, set a new password, password changed, link invalid. */
function passwordReset() {
  const LINK = { 'GET auth/password/reset/x': { body: { email: 'alex@example.com' } } };
  const sendLink = async (page, address = 'alex@example.com') => {
    if (address) await fill(page, '#si-fg', address);
    await submit(page);
  };
  const toSent = async (page) => {
    await sendLink(page);
    await page.getByText('Check your inbox').first().waitFor();
  };
  const saveNew = async (page, confirm = PASSWORD) => {
    await page.locator('#si-np').waitFor();
    await fill(page, '#si-np', PASSWORD);
    await fill(page, '#si-np2', confirm);
    await submit(page);
  };
  const resend = (id, answer, wait) => ({
    id,
    path: '/login/forgot',
    clock: true,
    opts: mock({ routes: { 'POST auth/password/forgot': [{ status: 202 }, answer] } }),
    prepare: async (page) => {
      await toSent(page);
      await page.clock.fastForward(30_000);
      await button(page, 'Resend');
      await page.locator(wait).waitFor();
    },
  });
  return [
    { id: 'forgot password', path: '/login/forgot', opts: mock() },
    {
      id: 'forgot password missing',
      path: '/login/forgot',
      opts: mock(),
      prepare: async (page) => {
        await sendLink(page, '');
        await page.locator('#si-fg-err').waitFor();
      },
    },
    ...[
      ['forgot password locked', { status: 429, body: { error: 'rate_limited', retry_after: 360 } }],
      ['forgot password error', { status: 500, body: { error: 'internal' } }],
    ].map(([id, answer]) => ({
      id,
      path: '/login/forgot',
      opts: mock({ routes: { 'POST auth/password/forgot': answer } }),
      prepare: async (page) => {
        await sendLink(page);
        await page.locator('#si-form-msg').waitFor();
      },
    })),
    {
      id: 'forgot password no connection',
      path: '/login/forgot',
      opts: mock(),
      prepare: async (page) => {
        await page.locator('h1').first().waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog').waitFor();
      },
    },
    {
      id: 'forgot password sent',
      path: '/login/forgot',
      opts: mock({ routes: { 'POST auth/password/forgot': { status: 202 } } }),
      prepare: toSent,
    },
    resend('forgot password sent again', { status: 202 }, '#si-sent.ok'),
    resend(
      'forgot password resend locked',
      { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
      '#si-sent.err',
    ),
    resend('forgot password resend error', { status: 500, body: { error: 'internal' } }, '#si-sent.err'),
    { id: 'new password', path: '/login/reset/x', opts: mock({ routes: LINK }) },
    {
      id: 'new password mismatch',
      path: '/login/reset/x',
      opts: mock({ routes: LINK }),
      prepare: async (page) => {
        await saveNew(page, `${PASSWORD}x`);
        await page.locator('#si-np2-err').waitFor();
      },
    },
    ...[
      ['new password locked', { status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
      ['new password error', { status: 500, body: { error: 'internal' } }],
    ].map(([id, answer]) => ({
      id,
      path: '/login/reset/x',
      opts: mock({ routes: { ...LINK, 'POST auth/password/reset/x': answer } }),
      prepare: async (page) => {
        await saveNew(page);
        await page.locator('#si-form-msg').waitFor();
      },
    })),
    {
      id: 'new password saved',
      path: '/login/reset/x',
      opts: mock({ routes: { ...LINK, 'POST auth/password/reset/x': { body: { status: 'ok', sessions_ended: 2 } } } }),
      prepare: async (page) => {
        await saveNew(page);
        await page.getByText('Password changed').first().waitFor();
      },
    },
    {
      id: 'reset link invalid',
      path: '/login/reset/x',
      opts: mock({ routes: { 'GET auth/password/reset/x': { status: 422, body: { error: 'invalid_token' } } } }),
      prepare: (page) => page.getByText('Link expired or invalid').first().waitFor(),
    },
  ];
}

// --- Running ----------------------------------------------------------------

async function route(page, opts) {
  const used = new Map();
  await page.route('**/api/v1/**', async (req) => {
    if (opts.offline) return req.abort('internetdisconnected');
    const url = new URL(req.request().url());
    const key = `${req.request().method()} ${url.pathname.replace(/^\/api\/v1\//, '')}`;
    let answer = opts[key] ?? { status: 404, body: { error: 'not_found' } };
    if (Array.isArray(answer)) {
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      answer = answer[Math.min(n, answer.length - 1)];
    }
    if (typeof answer === 'function') answer = await answer(req.request());
    // `raw` with `contentType`: sent as it is (an app's icon), otherwise `body` as JSON.
    await req.fulfill({
      status: answer.status ?? 200,
      contentType: answer.contentType ?? 'application/json',
      body: answer.raw ?? (answer.body === undefined ? '' : JSON.stringify(answer.body)),
    });
  });
  // Branding files of the server: none in the audit. Matched on the path's start only: a module Vite serves under
  // `/src/` must still load.
  await page.route(
    (url) => /^\/(branding\/|manifest\.webmanifest$)/.test(url.pathname),
    (req) => req.fulfill({ status: 404, body: '' }),
  );
}

async function runAxe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: axe.source });
  return page.evaluate(async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: n.failureSummary })),
    }));
  }, AXE_TAGS);
}

/** The colours of the hub's areas (`APP_COLORS` and `ACCENTS` of `@roedy/tokens`), as `--acc` computes in both themes. */
const ACCENT_BASE = { apricot: '#f5a06e', orchid: '#da98d9', lavender: '#b0a2f2' };

async function check(browser, scenario, view, theme) {
  const context = await browser.newContext({
    viewport: VIEWS[view],
    colorScheme: theme,
    reducedMotion: 'reduce',
    locale: scenario.locale ?? 'en-US',
    // The zone of the mocked settings: otherwise the web app reports the device's (an unmocked `PUT settings`).
    timezoneId: 'Europe/Berlin',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await route(page, scenario.opts);
  if (scenario.before) await scenario.before(page);
  // Countdowns (such as "Resend") run on a clock the scenario moves on.
  if (scenario.clock) await page.clock.install();
  if (scenario.gateway) {
    // The gateway serves the hub's page with the error code.
    await page.route(`${BASE}${scenario.path}`, async (req) => {
      const res = await req.fetch();
      const html = (await res.text()).replace(
        '<head>',
        `<head><meta name="roedy-error" content="${scenario.gateway}">`,
      );
      await req.fulfill({ response: res, body: html });
    });
  }
  try {
    await page.goto(BASE + scenario.path);
    await page.locator('h1').first().waitFor({ timeout: 15000 });
    if (scenario.prepare) await scenario.prepare(page);
    await page.waitForTimeout(400);
    const violations = await runAxe(page);
    const title = await page.title();
    const lang = await page.evaluate(() => document.documentElement.lang);
    const h1 = await page.locator('h1').count();
    const main = await page.locator('main, [role=main]').count();
    const problems = [];
    if (!title) problems.push('no <title>');
    if (!lang) problems.push('no lang on <html>');
    if (h1 !== 1) problems.push(`${h1} h1`);
    if (main !== 1) problems.push(`${main} main landmarks`);
    // The fixed colour of the area, where the scenario names it (`accent`): the attribute and the colour it computes to.
    // The hub's brand wherever one shows – its logo and "Roedy Hub" –, never the organization's name the server sends
    // (Account's and Administration's plates are theirs).
    const brands = await page.evaluate(() =>
      [...document.querySelectorAll('.brand')]
        .filter((el) => el.getClientRects().length && !el.querySelector('[data-app="account"], [data-app="admin"]'))
        .map((el) => ({
          hub: !!el.querySelector('.app-icon[data-app="hub"]'),
          name: el.querySelector('.name')?.textContent.trim() ?? '',
        })),
    );
    for (const brand of brands) {
      if (!brand.hub) problems.push('a brand without the hub’s logo');
      if (brand.name !== 'Roedy Hub') problems.push(`the brand "${brand.name}", not "Roedy Hub"`);
    }
    if (title.includes(CONFIG.name)) problems.push(`the organization’s name in the title: ${title}`);
    if (scenario.accent) {
      const [accent, acc] = await page.evaluate(() => [
        document.documentElement.dataset.accent,
        getComputedStyle(document.documentElement).getPropertyValue('--acc').trim().toLowerCase(),
      ]);
      if (accent !== scenario.accent) problems.push(`accent ${accent}, not ${scenario.accent}`);
      if (acc !== ACCENT_BASE[scenario.accent]) problems.push(`--acc ${acc}, not ${ACCENT_BASE[scenario.accent]}`);
    }
    const name = `${scenario.id.replaceAll(/[^a-z0-9]+/gi, '-')}-${view}-${theme}.png`;
    if (shots) await page.screenshot({ path: path.join(PHOTOS, name), fullPage: true });
    // The control with the focus once the state is there, where the scenario names it (`focus`), with a visible ring;
    // after the screenshot, so that a state that changed during the checks or the capture is reported.
    if (scenario.focus) {
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const style = getComputedStyle(el);
        const ring = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
        return { text: el.textContent.trim(), ring: ring && el.matches(':focus-visible') };
      });
      if (focused?.text !== scenario.focus)
        problems.push(`the focus on "${focused?.text ?? 'nothing'}", not on "${scenario.focus}"`);
      else if (!focused.ring) problems.push(`"${scenario.focus}" has the focus without a visible ring`);
    }
    return { id: scenario.id, view, theme, title, violations, problems, errors };
  } catch (error) {
    return {
      id: scenario.id,
      view,
      theme,
      violations: [],
      problems: [`failed: ${error.message.split('\n')[0]}`],
      errors,
    };
  } finally {
    await context.close();
  }
}

const chosen = SCENARIOS.filter((s) => !only.length || only.some((o) => s.id.includes(o)));
if (!chosen.length) {
  console.error(`--only ${only.join(',')} matches no scenario; known: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  process.exit(2);
}
const browser = await chromium.launch();
const runs = chosen.flatMap((s) => viewsOf(s).flatMap((view) => THEMES.map((theme) => [s, view, theme])));
const results = [];
const queue = [...runs];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let run = queue.shift(); run; run = queue.shift()) {
      const result = await check(browser, ...run);
      results.push(result);
      const bad = result.violations.length + result.problems.length + result.errors.length;
      console.log(`${bad ? '✗' : '✓'} ${result.id} (${result.view}, ${result.theme})${bad ? '' : ''}`);
      for (const v of result.violations)
        console.log(`    ${v.id}: ${v.help} – ${v.nodes.map((n) => n.target).join(', ')}`);
      for (const p of result.problems) console.log(`    ${p}`);
      for (const e of result.errors) console.log(`    page error: ${e}`);
    }
  }),
);
await browser.close();

results.sort((a, b) => `${a.id}${a.view}${a.theme}`.localeCompare(`${b.id}${b.view}${b.theme}`));
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.violations.length || r.problems.length || r.errors.length);
const md = [
  '# Accessibility audit of the hub',
  '',
  `${results.length} states (${SCENARIOS.length} scenarios × desktop/mobile or their views × light/dark), axe tags ${AXE_TAGS.join(', ')}.`,
  '',
  failed.length ? `**${failed.length} with findings:**` : '**No findings.**',
  '',
  ...failed.flatMap((r) => [
    `- ${r.id} (${r.view}, ${r.theme})`,
    ...r.violations.map((v) => `  - ${v.id} (${v.impact}): ${v.help} – ${v.nodes.map((n) => n.target).join(', ')}`),
    ...r.problems.map((p) => `  - ${p}`),
    ...r.errors.map((e) => `  - page error: ${e}`),
  ]),
  '',
];
fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));
console.log(`\n${results.length} states, ${failed.length} with findings → ${path.join(OUT, 'report.md')}`);
// Any finding fails the run: a state that could not be audited proves nothing.
process.exit(failed.length ? 1 : 0);
