// Accessibility audit and screenshots of the hub's pages: axe-core in a headless
// Chromium against the Vite dev server, every page state on desktop 1440 × 900
// and mobile 390 × 844 (or in the views a scenario names: the narrow desktop
// 820 × 1180, the smallest one 700 × 900, the laptop 1200 × 800, a small phone
// 360 × 780, the narrowest one 320 × 640), each in the light and the dark theme.
// The API is answered with made-up data (`mock` below); nothing reaches a server.
//
// axe judges only what is on the screen, and not every contrast there. So every
// state is rolled through afterwards, with the same checks at each stop, and what
// axe leaves open or out is measured in pictures or decided (`whole-page.mjs`):
// without findings, the texts of a page have 4.5:1, large ones 3:1. Its head names
// the few that are left out. Not checked is what the pointer changes.
// `scenarios/planted.mjs` tries the audit on planted faults.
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

// Minified, as its source goes into the page of every state: the full one is more than twice as long.
import axe from 'axe-core/axe.min.js';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { judge, rollThrough } from './whole-page.mjs';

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
  // The smallest desktop (from MOBILE_BP, 640 px, to under SMALL_DESKTOP, 760 px): the phone's rows, the logo alone.
  slim: { width: 700, height: 900 },
  // A laptop (from NARROW to under COLS2, 1440 px): the full sidebar, a settings page's cards in one column.
  laptop: { width: 1200, height: 800 },
  // The narrowest phone the pages are drawn for: long words and addresses.
  small: { width: 360, height: 780 },
  // The least width that a page has to fit into without scrolling sideways (WCAG 1.4.10).
  tiny: { width: 320, height: 640 },
};
/** The views a scenario runs in: those it names (`views`), otherwise the desktop and the phone. */
const viewsOf = (scenario) => scenario.views ?? ['desktop', 'mobile'];
const THEMES = ['light', 'dark'];

// --- Made-up data (only against the mocked API) ---------------------------

// The public configuration as the server sends it.
const CONFIG = {
  setup_required: false,
  system_mail_configured: true,
  source: { url: 'https://github.com/roedylabs/hub', license: 'AGPL-3.0' },
};
/** Without a system mail (Administration › Email not set up): the pages say so instead of promising an email. */
const NO_MAIL = { 'GET public/config': { body: { ...CONFIG, system_mail_configured: false } } };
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
  hub: { start: '/hub/start', account: '/hub/account', admin: '/hub/admin', version: '1.0.0' },
};
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const ENROLL = { secret: SECRET, uri: `otpauth://totp/Roedy%20Hub:alex%40example.com?secret=${SECRET}` };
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
    'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null } } },
    'POST auth/logout': { status: 204 },
    // The notice bar of the hub's pages; scenarios with notices override it.
    'GET notices': { body: { maintenance: null, banner: null } },
    // The account may open no app; scenarios with apps override it.
    'GET apps': { body: { apps: [] } },
    ...routes,
  };
}

/** The banner of Administration › Banner as the notice bar fetches it. */
const BANNER = {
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

/** The notice bar has fetched its notices (the banner's title), and the page takes only what it leaves of the window. */
async function underBar(page) {
  await page.locator('roedy-notice-bar').getByText('New: Calendar', { exact: true }).first().waitFor();
  const over = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
  if (over > 0) throw new Error(`the page ${over} px taller than the window under the notice bar`);
}

/** A guest page's main button (`selector`) lies inside the window. */
async function mainInView(page, selector = '.primary') {
  const below = await page.evaluate((sel) => {
    const main = [...document.querySelectorAll(sel)].find((el) => el.getClientRects().length);
    return main ? main.getBoundingClientRect().bottom - innerHeight : NaN;
  }, selector);
  if (!(below <= 0)) throw new Error(`the main button ${below} px below the window's edge`);
}

/** Nothing on a guest page is wider than the window, the card or its own column, and no label is cut off. */
async function fits(page) {
  const wide = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.card, .primary .ell, .quiet, .chip, .rs, .intro, .who-text, .rights'),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0)
      .map((el) => `${el.tagName.toLowerCase()}.${el.classList[0] ?? ''}`),
  );
  if (wide.length) throw new Error(`cut off or wider than its place: ${wide}`);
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

/** What the mouse changes on a button or a link. */
const look = (el) => {
  const { transform, backgroundColor, textDecorationLine } = getComputedStyle(el);
  return { transform, backgroundColor, textDecorationLine };
};
/** Presses a button or a link (`role`, by its name) with the mouse, calls `then` and lets go beside it. */
async function pressed(page, name, role, then) {
  const el = page.getByRole(role, { name, exact: true }).filter({ visible: true }).first();
  const box = await el.boundingBox();
  const before = await el.evaluate(look);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await then(el, before);
  await page.mouse.move(1, 1);
  await page.mouse.up();
}
/** Pressed, a button, or a link that looks like one (`role`), gives way, although it lifts under the mouse. */
const givesWay = (page, name, role = 'button') =>
  pressed(page, name, role, async (el) => {
    await page.waitForFunction(
      (node) => Math.abs(new DOMMatrix(getComputedStyle(node).transform).a - 0.98) < 0.001,
      await el.elementHandle(),
      { timeout: 2000 },
    );
    const { textDecorationLine } = await el.evaluate(look);
    if (textDecorationLine !== 'none') throw new Error(`“${name}” is underlined under the mouse`);
  });
/** Locked, a button rests: it neither moves nor changes its colour. */
const rests = (page, name) =>
  pressed(page, name, 'button', async (el, before) => {
    if ((await el.getAttribute('aria-disabled')) !== 'true') throw new Error(`“${name}” is not locked`);
    // A transition starts where the button was: it counts as soon as it is there.
    const moving = await el.evaluate((node) =>
      node.getAnimations().some((a) => ['transform', 'background-color'].includes(a.transitionProperty)),
    );
    const after = await el.evaluate(look);
    if (moving || JSON.stringify(after) !== JSON.stringify(before))
      throw new Error(`“${name}” is locked, but not still under the mouse: ${JSON.stringify(after)}`);
  });
/** A quiet link shows its tint alone, without a line under its text. */
const tints = (page, name) =>
  pressed(page, name, 'link', async (el, before) => {
    await page.waitForFunction(
      ([node, from]) => getComputedStyle(node).backgroundColor !== from,
      [await el.elementHandle(), before.backgroundColor],
      { timeout: 2000 },
    );
    const { textDecorationLine } = await el.evaluate(look);
    if (textDecorationLine !== 'none') throw new Error(`“${name}” is underlined under the mouse`);
  });

/** The sign-in up to its password step. */
async function toPassword(page) {
  await fill(page, '#si-login', 'alex@example.com');
  await submit(page);
  await page.locator('#si-pw').waitFor();
}

/** Goes to step `n` of the setup: fills the visible fields of each step before it, ticks its checkbox and continues. */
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
  let done = 0;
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
    // Each step once: its answer may open the next one at any moment, and a second round would press that one's button.
    if (at !== done) {
      done = at;
      for (const [id, value] of Object.entries(values)) {
        const field = page.locator(`#${id}`);
        if ((await field.count()) && !(await field.inputValue())) await field.fill(value).catch(() => {});
      }
      // Step 4 goes on by itself with the sixth digit: a checkbox and a button after it can be step 5's already.
      if (at !== 4) {
        const box = page.locator('button[role=checkbox][aria-checked=false]').filter({ visible: true });
        if (await box.count()) await box.first().click();
        await submit(page);
      }
    }
    await page.waitForTimeout(700);
  }
  throw new Error(`setup: step ${n} not reached`);
}

/** An answer that never comes: the step stays busy. */
const pending = () => new Promise(() => {});
/**
 * For `before`: from the first request for `path` (below `/api/v1/`) on, that one included, nothing gets an answer any
 * more, nor does the bell's list, which may be on its way by then. The app asks whether the hub is there before it says
 * "No connection": one lost request does not bring it up, and any answer meanwhile says that the hub is.
 */
const silentFrom = (path) => (page) => {
  let silent = false;
  return page.route('**/api/v1/**', (req) => {
    const { pathname } = new URL(req.request().url());
    silent ||= pathname === `/api/v1/${path}`;
    return silent || pathname === '/api/v1/notifications' ? req.abort('internetdisconnected') : req.fallback();
  });
};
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
      await Promise.all([
        page.waitForRequest((req) => req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/api/v1/session')),
        submit(page),
      ]);
      await page.locator('button.primary[aria-busy="true"]').filter({ visible: true }).waitFor();
      await rests(page, 'Change');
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
 * signed-in account without administrator rights, "Access denied" inside the settings' frame (not drawn), "Try
 * again" while it runs (500, 502), the main action pressed and the card in a window of 560 px, where the app's other
 * pages have their phone layout already. The notice bar sits above each (the boards' tweak "Banner"): the banner on the
 * 404, a gateway's error and both maintenance pages, whose bar leaves maintenance mode out (their card has the notice).
 */
function errorPages() {
  const maintenance = {
    message: { en: 'New hardware for the mail server.', de: 'Neue Hardware für den Mailserver.' },
    until: '2099-01-01T12:00:00Z',
    manage: null,
  };
  const withMaintenance = {
    'GET public/config': { body: { ...CONFIG, maintenance } },
    'GET notices': { body: { maintenance, banner: null } },
  };
  const withBanner = { 'GET notices': { body: { maintenance: null, banner: BANNER } } };
  const withBoth = { ...withMaintenance, 'GET notices': { body: { maintenance, banner: BANNER } } };
  /** On the maintenance pages the bar shows the banner alone: maintenance mode is the card's. */
  const bannerAlone = async (page) => {
    await underBar(page);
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
   * "Try again" spins until the page has loaded again: the reload, half a second later, gets 204, so the browser stays
   * on the page. The router has dropped the address's trailing slash by then (`/mail/` → `/mail`).
   */
  const retrying = (label, at) => async (page) => {
    const bare = (path) => path.replace(/(.)\/$/, '$1');
    await page.route(
      (url) => bare(url.pathname) === bare(at),
      (req) => req.fulfill({ status: 204 }),
    );
    await Promise.all([
      // Asked for its title during the reload, Playwright names none.
      page.waitForResponse((res) => res.status() === 204),
      button(page, label),
      page.locator('button.pill[aria-busy="true"]').filter({ visible: true }).waitFor(),
    ]);
  };
  const states = [
    { id: 'not found', path: '/does-not-exist/', opts: mock() },
    {
      id: 'not found with the banner',
      path: '/does-not-exist/',
      opts: mock({ routes: withBanner }),
      prepare: underBar,
    },
    {
      id: 'router error',
      path: '/hub/start',
      opts: mock(),
      // The home page's module fails to load: the router shows its error page with 500.
      before: (page) =>
        page.route(
          (url) => url.pathname === '/src/routes/hub/start/+page.svelte',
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
      prepare: underBar,
    }),
    {
      id: 'maintenance page',
      path: '/hub/start',
      opts: mock({ signedIn: true, routes: { ...withMaintenance, 'GET session': { body: member } } }),
    },
    {
      id: 'maintenance page with the banner',
      path: '/hub/start',
      opts: mock({ signedIn: true, routes: { ...withBoth, 'GET session': { body: member } } }),
      prepare: bannerAlone,
    },
    // Not drawn: "Access denied" inside the settings' frame, the administration for an account without the rights.
    {
      id: 'access denied in the frame',
      path: '/hub/admin/users',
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
      'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } },
    },
    ...(busy ? { prepare: retrying('Erneut versuchen', s.path) } : {}),
  }));
  const more = [
    {
      id: 'not found, pressed',
      path: '/does-not-exist/',
      opts: mock(),
      prepare: (page) => givesWay(page, 'Go to overview', 'link'),
    },
    {
      ...gateway('app_unreachable'),
      id: 'gateway app_unreachable, pressed',
      prepare: async (page) => {
        await givesWay(page, 'Try again');
        await tints(page, 'Go to overview');
      },
    },
    {
      id: 'not found, 560 px wide',
      path: '/does-not-exist/',
      opts: mock(),
      views: ['mobile'],
      prepare: async (page) => {
        await page.setViewportSize({ width: 560, height: 900 });
        // The card's row with the brand; the phone's layout has a bar.
        await page.locator('.error .card .brand-row').waitFor();
      },
    },
  ];
  return [...english, ...more, ...german];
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
    { id: 'offline', path: '/hub/start', opts, clock: true, prepare: still, focus: 'Try now' },
    {
      id: 'offline, checking',
      path: '/hub/start',
      opts,
      prepare: checking('Try now'),
      focus: 'Checking the connection …',
    },
    {
      id: 'offline (German)',
      path: '/hub/start',
      opts,
      locale: 'de-DE',
      clock: true,
      prepare: still,
      focus: 'Jetzt versuchen',
    },
    {
      id: 'offline, checking (German)',
      path: '/hub/start',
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
    fits,
    underBar,
    mainInView,
    givesWay,
    rests,
    tints,
    toPassword,
    pending,
    silentFrom,
    USER,
    SESSION,
    CONFIG,
    NO_MAIL,
    BANNER,
    INVITE,
    ENROLL,
    CODES,
    PASSWORD,
  };
  const lists = await Promise.all(files.map(async (f) => (await import(path.join(dir, f))).default(helpers)));
  return lists.flat();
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
}

async function runAxe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: axe.source });
  return judge(page, AXE_TAGS);
}

/**
 * What has the focus, by its text or its name, in the frame's elements too, and the sides on which its ring does not
 * show (`faint`). The ring is what a picture of the page has and one without the outline lacks, so it counts as a person
 * sees it, whatever cuts it off, covers it or fades it: across the middle of a side 2 px wide and with 3:1 to what is
 * there without it.
 */
async function focusOn(page) {
  const control = await page.evaluateHandle(() => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el ?? document.body;
  });
  const text = await control.evaluate((el) =>
    el === document.body ? null : el.textContent.trim() || el.getAttribute('aria-label'),
  );
  // Around a tile or a row that is one link the ring is that of what holds the link.
  const ringed = await control.evaluateHandle((el) => {
    let at = el.matches(':focus-visible') ? el : null;
    while (at && getComputedStyle(at).outlineStyle === 'none') at = at.parentElement;
    return at;
  });
  const box = await ringed.evaluate((el) => el?.getBoundingClientRect().toJSON());
  if (!box) return { text, faint: ['no outline'] };
  const pictures = [];
  for (const color of ['', 'transparent']) {
    await ringed.evaluate((el, color) => el.style.setProperty('outline-color', color, 'important'), color);
    // Of the whole window: what lies beyond its edges is cut off, too.
    pictures.push((await page.screenshot()).toString('base64'));
  }
  await ringed.evaluate((el) => el.style.removeProperty('outline-color'));
  const faint = await page.evaluate(
    async ([pictures, box]) => {
      // Around the control and into it: a ring lies up to 8 px outside, that of a menu's entry inside.
      const [room, depth] = [10, 20];
      const canvases = await Promise.all(
        pictures.map(async (png) => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]));
          const canvas = new OffscreenCanvas(Math.round(box.width) + 2 * room, Math.round(box.height) + 2 * room);
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context.drawImage(image, room - Math.round(box.x), room - Math.round(box.y));
          return context;
        }),
      );
      const light = (rgb) => {
        const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
      };
      const apart = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0);
      const shows = (at) => {
        const line = Array.from({ length: depth }, (_, i) =>
          canvases.map((context) => [...context.getImageData(...at(i), 1, 1).data].slice(0, 3)),
        ).filter(([there, without]) => apart(there, without));
        if (!line.length) return false;
        const [ring, ground] = line.toSorted((a, b) => apart(...b) - apart(...a))[0];
        // An edge between two pixels of the screen leaves both paler: they count for the part it fills.
        const width = line.reduce((sum, [there, without]) => sum + apart(there, without) / apart(ring, without), 0);
        const [a, b] = [light(ring), light(ground)];
        return width > 1.9 && Math.max(a, b) / Math.min(a, b) >= 3;
      };
      const { width, height } = canvases[0].canvas;
      const [x, y] = [width >> 1, height >> 1];
      const across = {
        top: (i) => [x, i],
        right: (i) => [width - 1 - i, y],
        bottom: (i) => [x, height - 1 - i],
        left: (i) => [i, y],
      };
      return Object.keys(across).filter((side) => !shows(across[side]));
    },
    [pictures, box],
  );
  return { text, faint };
}

/**
 * Takes a fault planted to try the audit itself (`finds` of a scenario: rule, id and contrast) out of the findings; the
 * contrast has to be measured to within 0.1. False if it is not among them.
 */
function takeOut(violations, [rule, id, ratio]) {
  for (const v of violations.filter((v) => v.id === rule)) {
    const at = v.nodes.findIndex(({ target }) => new RegExp(`#${id}(?: \\(|$)`).test(target));
    if (at < 0) continue;
    const found = Number(/\(([\d.]+):1\)$/.exec(v.nodes[at].target)?.[1]);
    if (ratio && !(Math.abs(found - ratio) <= 0.1)) continue;
    v.nodes.splice(at, 1);
    if (!v.nodes.length) violations.splice(violations.indexOf(v), 1);
    return true;
  }
  return false;
}

/** The colours of the hub's areas (`COLORS` in `apps/web/src/lib/brand.ts`), as `--acc` computes in both themes. */
const ACCENT_BASE = { apricot: '#f5a06e', honey: '#f2c46b', orchid: '#da98d9', lavender: '#b0a2f2' };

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
    // The brand wherever one shows: on the pages of Start, which are in honey, its logo and "Roedy Start", on every
    // other one the hub's and "Roedy Hub" (Account's and Administration's plates are theirs).
    const [acc, brands] = await page.evaluate(() => [
      getComputedStyle(document.documentElement).getPropertyValue('--acc').trim().toLowerCase(),
      [...document.querySelectorAll('.brand')]
        .filter((el) => el.getClientRects().length && !el.querySelector('[data-app="account"], [data-app="admin"]'))
        .map((el) => ({
          logo: el.querySelector('.app-icon')?.dataset.app ?? 'none',
          name: el.querySelector('.name')?.textContent.trim() ?? '',
        })),
    ]);
    const [logo, called] = acc === ACCENT_BASE.honey ? ['start', 'Roedy Start'] : ['hub', 'Roedy Hub'];
    for (const brand of brands) {
      if (brand.logo !== logo) problems.push(`a brand with the logo "${brand.logo}", not "${logo}"`);
      if (brand.name !== called) problems.push(`the brand "${brand.name}", not "${called}"`);
    }
    // The fixed colour of the area, where the scenario names it (`accent`).
    if (scenario.accent && acc !== ACCENT_BASE[scenario.accent])
      problems.push(`--acc ${acc}, not ${ACCENT_BASE[scenario.accent]} (${scenario.accent})`);
    const name = `${scenario.id.replaceAll(/[^a-z0-9]+/gi, '-')}-${view}-${theme}.png`;
    if (shots) await page.screenshot({ path: path.join(PHOTOS, name), fullPage: true });
    // The control with the focus once the state is there, where the scenario names it (`focus`), with a visible ring;
    // after the screenshot, so that a state that changed during the checks or the capture is reported.
    if (scenario.focus) {
      const { text, faint } = await focusOn(page);
      if (text !== scenario.focus) problems.push(`the focus on "${text ?? 'nothing'}", not on "${scenario.focus}"`);
      else if (faint.length) problems.push(`"${text}" has the focus without a visible ring (${faint.join(', ')})`);
    }
    // Last, as it moves the page: the same checks over whatever was not in view yet.
    violations.push(...(await rollThrough(page, () => runAxe(page))));
    for (const fault of scenario.finds ?? [])
      if (!takeOut(violations, fault)) problems.push(`the planted fault is not found: ${fault.join(' ')}`);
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
// A state's page is gone after two seconds: the code V8 would optimize for it in the background never pays off.
const browser = await chromium.launch({ args: ['--js-flags=--no-maglev --no-opt'] });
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
