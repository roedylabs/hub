// The hub and the example app end to end, over HTTPS as deployed: plain HTTP
// redirects with HSTS → the hub's icons and manifest → setup with the
// mandatory authenticator app → sign-in with password and code → every address
// of the home page, with Back → a page whose files do not load, without a
// connection and after an update → pairing the example app from Administration
// › Apps → its tile on the home page opens it through the gateway with the
// identity → settings changed in one tab show in the other, and so do the
// account's name and colour → what the hub writes follows the browser's
// language → a profile photo shows in the hub and in the app → SSE and
// WebSocket through the browser → an invitation that leaves the authenticator app for
// later, a user without access gets the 403 page → tabs that still show the
// administrator once that user has signed in, the hub's and an app's, change
// nothing there, sign nobody out and follow → the administrator requires
// multi-factor of everyone, that account without an
// app sets one up at sign-in → it finds the source code of the hub and, once
// it has access, of the example app in Account › General → switching the
// example off (503 page, its licenses still come from it) and on again →
// every page state in desktop and mobile, light and dark → adding a passkey
// with Chromium's virtual authenticator, signing in with it (button, fresh
// sign-in, autofill) and removing it → sign-out closes the streams and clears
// the site data. axe checks every page state. The tests build on each other
// (serial) and share the run's hub.
import { isIP } from 'node:net';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import de from '../../web/messages/de.json' with { type: 'json' };
import { env } from '../env.ts';
import {
  Authenticator,
  LOOKS,
  closeAll,
  expectAccessible,
  need,
  newContext,
  newPage,
  pairExample,
  password,
  totp,
  type Session,
} from './helpers.ts';

test.describe.configure({ mode: 'serial' });

/** The administrator of the setup; `app` is the authenticator app linked there (its codes are valid once). */
const admin: { name: string; email: string; password: string; app?: Authenticator; state?: Session } = {
  name: 'Alex Admin',
  email: 'admin@example.com',
  password: password(),
};
/** The invited user without access to the example app. */
const member: { name: string; email: string; password: string; link?: string; state?: Session } = {
  name: 'Sam Member',
  email: 'member@example.com',
  password: password(),
};

// Also the contexts of a failed test: otherwise their pages would keep running and report errors in the next one.
test.afterEach(async ({ browser }) => {
  expect(await closeAll(browser), 'page errors').toEqual([]);
});

/** The visible button `name`: in the card on desktop, in the bottom bar on mobile. */
function button(page: Page, name: string | RegExp): Locator {
  return page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .filter({ visible: true })
    .last();
}

/** A page state: the level-1 heading is shown and axe finds nothing. */
async function state(page: Page, heading: string | RegExp, what = String(heading)): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expectAccessible(page, what);
}

/**
 * The form that has just opened has moved the focus to `field`, which the page does a moment later (a timer of 40 ms).
 * The test fills the form only then, as a person would: `fill()` focuses its field and then inserts the text, and the
 * page's focus arriving in between would take that text along to `field`.
 */
async function focused(field: Locator): Promise<void> {
  await expect(field).toBeFocused();
}

/** The heading of the authenticator app step (with its soft hyphen). */
const MFA = /^Multi-factor authen­?tication$/;

test('plain HTTP redirects to HTTPS, which sends HSTS', async ({ browser, request }) => {
  const plain = await request.get(`${env.httpUrl}/login?next=%2Fexample%2F`, { maxRedirects: 0 });
  expect(plain.status()).toBe(308);
  expect(plain.headers()['location']).toBe(`${env.url}/login?next=%2Fexample%2F`);
  const secure = await request.get(`${env.url}/`);
  expect(secure.headers()['strict-transport-security']).toMatch(/^max-age=31536000\b/);

  // The browser follows it and trusts the hub's certificate.
  const page = await newPage(await newContext(browser, { view: 'desktop', theme: 'light' }));
  const response = await page.goto(`${env.httpUrl}/`);
  expect(response?.url()).toMatch(new RegExp(`^${env.url}/`));
  expect(response?.request().redirectedFrom()?.url()).toBe(`${env.httpUrl}/`);
});

test('the icons and the manifest the page links to come with the web app', async ({ browser, request }) => {
  const page = await newPage(await newContext(browser, { view: 'desktop', theme: 'light' }));
  await page.goto(`${env.url}/`);
  // As absolute URLs: SvelteKit's router turns the icons' addresses into absolute ones anyway.
  const linked = await page
    .locator('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')
    .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
  expect(linked.map((url) => new URL(url).pathname)).toEqual([
    '/_hub/app-icon-192.png',
    '/_hub/favicon.svg',
    '/_hub/manifest.webmanifest',
    '/_hub/apple-touch-icon.png',
  ]);
  const manifest = await request.get(`${env.url}/_hub/manifest.webmanifest`);
  const { icons, ...app } = (await manifest.json()) as { icons: { src: string }[] };
  // Installed, the hub starts on its home page and keeps the sign-in, the setup and the apps in its window.
  expect(app).toMatchObject({ name: 'Roedy Hub', id: '/hub/start', start_url: '/hub/start', scope: '/' });

  // Fixed addresses without a version: the browser asks again whether they changed.
  for (const url of new Set([...linked, ...icons.map((icon) => new URL(icon.src, env.url).href)])) {
    const file = await request.get(url);
    expect(file.status(), url).toBe(200);
    expect(file.headers()['content-type'], url).toMatch(/^(image\/png|image\/svg\+xml|application\/manifest\+json)$/);
    expect(file.headers()['cache-control'], url).toBe('no-cache');
  }
});

test('setup with the mandatory authenticator app', async ({ browser }) => {
  const page = await newPage(await newContext(browser, { view: 'desktop', theme: 'light' }));
  // The home page waits for it, as do the addresses that lead there.
  for (const path of ['/hub/start', '/hub', '/']) {
    await page.goto(path);
    await expect(page).toHaveURL(`${env.url}/setup`);
  }
  await state(page, 'Set up Roedy Hub', 'setup token');
  await page.locator('#su-token').fill(env.setupToken);
  await button(page, 'Continue').click();

  await state(page, 'Create administrator');
  await page.locator('#su-name').fill(admin.name);
  await page.locator('#su-email').fill(admin.email);
  await button(page, 'Continue').click();

  await state(page, 'Set password');
  await page.locator('#su-pw').fill(admin.password);
  await page.locator('#su-pw2').fill(admin.password);
  await button(page, 'Continue').click();

  // The authenticator app: the key shown next to the QR code, the app's name, a code from it.
  await state(page, MFA, 'authenticator app');
  const key = (await page.locator('.key-value').innerText()).replace(/\s/g, '');
  expect(key).toMatch(/^[A-Z2-7]{16,}$/);
  await page.locator('#su-app').fill('Test phone');
  await page.locator('#su-otp').fill(totp(key));
  admin.app = new Authenticator(key);

  await state(page, 'Recovery codes');
  await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(10);
  await page.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }).click();
  await button(page, 'Continue').click();

  await state(page, 'All set?');
  await expect(page.getByRole('list', { name: 'Your details' })).toContainText('Test phone');
  await button(page, 'Finish setup').click();

  // Signed in right away (no done screen): the home page without apps yet.
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  await state(page, 'Hello, Alex', 'home page without apps');
  await expect(page.getByText('Add your first app')).toBeVisible();
});

test('sign-in with password and authenticator app', async ({ browser }) => {
  const app = need(admin.app, 'authenticator app');
  const context = await newContext(browser, { view: 'mobile', theme: 'dark' });
  const page = await newPage(context);
  // No page of the administration: nothing asks for the sign-in.
  await page.goto('/admin/apps');
  await state(page, 'Page not found', 'page not found as a guest');
  await expect(page).toHaveURL(`${env.url}/admin/apps`);
  await page.goto('/hub/admin/apps');
  await expect(page).toHaveURL(/\/login\?next=%2Fhub%2Fadmin%2Fapps$/);
  await state(page, 'Welcome back', 'sign-in');
  await page.locator('#si-login').fill(admin.email);
  await button(page, 'Continue').click();

  await state(page, 'Enter your password', 'sign-in password');
  await page.locator('#si-pw').fill(admin.password);
  await button(page, 'Sign in').click();

  await state(page, 'Verification code', 'sign-in code');
  // The only app as a fixed value; confirmed in the setup, so used today.
  const from = page.getByRole('group', { name: 'Authenticator app' });
  await expect(from).toContainText('Test phone');
  await expect(from).toContainText('Last used today');
  await page.locator('#si-otp').fill(await app.next());
  await button(page, 'Verify').click();
  // Back where the sign-in started.
  await expect(page).toHaveURL(`${env.url}/hub/admin/apps`);
  await state(page, 'Apps', 'apps without any');
  admin.state = await context.storageState();
});

test('the root and /hub lead to /hub/start, and Back does not stop on the way', async ({ browser }) => {
  // Signed out: the sign-in, without `next` – it leads home by itself.
  const guest = await newPage(await newContext(browser, { view: 'mobile', theme: 'light' }));
  for (const path of ['/', '/hub', '/hub/', '/hub/start', '/hub/start/']) {
    await guest.goto(path);
    await expect(guest).toHaveURL(`${env.url}/login`);
    await expect(guest.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
  }
  // The second page of Start: the sign-in leads back to it.
  await guest.goto('/hub/start/notifications');
  await expect(guest).toHaveURL(`${env.url}/login?next=%2Fhub%2Fstart%2Fnotifications`);

  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  for (const path of [
    '/',
    '/hub',
    '/hub/',
    '/hub/start',
    '/hub/start/',
    '/login',
    '/login?next=%2F',
    '/login?next=%2Fhub%2F',
    '/login?next=%2Fhub%2Fstart',
  ]) {
    // No address of the hub ends with a slash: every page drops it.
    await page.goto('/hub/account/profile/');
    await expect(page).toHaveURL(`${env.url}/hub/account/profile`);
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
    await page.goto(path);
    await expect(page).toHaveURL(`${env.url}/hub/start`);
    await expect(page.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeVisible();
    await expect(page).toHaveTitle('Dashboard · Start · Roedy Hub');
    await page.goBack();
    await expect(page).toHaveURL(`${env.url}/hub/account/profile`);
  }
});

test('a page whose files do not load opens by itself: once the connection is back, and after an update', async ({
  browser,
}) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const page = await newPage(context);
  await page.goto('/hub/account/general');
  await state(page, 'General', 'the page before');
  const link = (name: string) => page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name });

  // No request has an answer, and the browser does not report it.
  await context.route('**/*', (route) => route.abort('connectionreset'));
  await link('Appearance').click();
  const message = page.getByRole('alertdialog', { name: 'No connection' });
  await expect(message).toBeVisible();
  await expect(page).toHaveURL(`${env.url}/hub/account/general`);
  await expectAccessible(page, 'no connection on the way to a page');
  await context.unroute('**/*');
  await state(page, 'Appearance', 'the page after an outage');
  await expect(page).toHaveURL(`${env.url}/hub/account/appearance`);
  await expect(message).toBeHidden();

  // The hub is there, but no longer has the file under the name this tab knows.
  const files = /\/_hub\/immutable\/nodes\//;
  await context.route(files, (route) => route.fulfill({ status: 404 }), { times: 1 });
  await link('Language & region').click();
  await state(page, 'Language & region', 'the page after an update');
  // Back has the page before, not one in between.
  await page.goBack();
  await state(page, 'Appearance', 'back after an update');
});

test('pairing the example app from Administration › Apps', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'dark' }, need(admin.state, 'session')),
  );
  await page.goto('/hub/admin/apps');
  await state(page, 'Apps', 'apps without any');
  await button(page, 'Add app').click();

  const form = page.getByRole('dialog', { name: 'Add app' });
  await expect(form).toBeVisible();
  await focused(form.getByLabel('Address', { exact: true }));
  await expectAccessible(page, 'add app');
  await form.getByLabel('Address', { exact: true }).fill('example');
  await form.getByLabel('Internal address').fill(env.exampleInternal);
  await form.getByRole('button', { name: 'Add', exact: true }).click();

  // The dialog turns into the code, shown this once; the example app pairs with it at its start.
  const shown = page.getByRole('dialog', { name: 'Pairing code for example' });
  await expect(shown).toBeVisible();
  await focused(shown.getByRole('button', { name: 'Copy' }));
  await expectAccessible(page, 'pairing code');
  const code = (await shown.getByRole('code').textContent()) ?? '';
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
  // A click selects it as a whole, exactly as it reads.
  await shown.getByRole('code').click();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(code);
  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('code')).toHaveCount(0);
  await focused(button(page, 'Add app'));
  await expect(page.getByRole('link', { name: 'example, /example, Waiting for pairing', exact: true })).toBeVisible();
  await pairExample(code);

  // Paired with its manifest's name, and reachable.
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('link', { name: 'Example, /example · 1 user, Online', exact: true })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
  await state(page, 'Apps', 'apps with the example');

  await page.getByRole('link', { name: /^Example, / }).click();
  await expect(page).toHaveURL(/\/hub\/admin\/apps\/example$/);
  await state(page, 'Example', 'app details');
  await expect(page.getByText('roedy.example')).toBeVisible();
  await expect(page.getByRole('link', { name: `${admin.name}, Administrator: change access` })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Source code of Example/ })).toHaveAttribute(
    'href',
    'https://github.com/roedylabs/hub/tree/main/crates/example-app',
  );

  // Another code would pair it again: shown in a dialog as after adding, gone once that is closed.
  await button(page, 'New pairing code').click();
  const again = page.getByRole('dialog', { name: 'Pairing code for Example' });
  await focused(again.getByRole('button', { name: 'Copy' }));
  await expectAccessible(page, 'new pairing code');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('code')).toHaveCount(0);
  await focused(button(page, 'New pairing code'));

  // The hub has a page in the list too, with nothing to switch.
  await page.goto('/hub/admin/apps');
  await page.getByRole('link', { name: /^Roedy Hub, / }).click();
  await expect(page).toHaveURL(/\/hub\/admin\/apps\/hub$/);
  await state(page, 'Roedy Hub', 'page of the hub');
  await expect(page.getByRole('switch')).toHaveCount(0);
});

test('the tile on the home page opens the app with the identity', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await page.goto('/hub/start');
  await state(page, 'Hello, Alex', 'home page with the example');
  const tile = page.getByRole('link', { name: 'Example' });
  await expect(tile).toHaveAttribute('href', '/example/');
  await tile.click();

  // Through the gateway: the example verified the identity header the hub signed.
  await expect(page).toHaveURL(`${env.url}/example/`);
  await state(page, 'Example', 'example app');
  await expect(page.getByText(`Signed in as ${admin.name}`)).toBeVisible();
  const identity = await page.evaluate(async () => (await fetch('/example/whoami')).json() as Promise<unknown>);
  expect(identity).toMatchObject({
    iss: env.url,
    aud: 'example',
    email: admin.email,
    name: admin.name,
    role: 'admin',
    app_role: 'admin',
  });
  // Its link back leads to the hub's home page.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  await state(page, 'Hello, Alex', 'home page after the app');
});

test('the search in the header finds the example’s notes through its own search, and the hub’s pages', async ({
  browser,
}) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await page.goto('/hub/start');
  await state(page, 'Hello, Alex', 'home page before the search');
  const field = page.getByRole('combobox', { name: 'Search' });
  await field.click();
  // The example answers the search (manifest `search`, contract § 7.2); the hub lists it as a scope.
  await expect(page.getByRole('radio', { name: 'Example' })).toBeVisible();
  await field.fill('quarterly');
  const hit = page.getByRole('option', { name: /Quarterly figures/ });
  await expect(hit).toBeVisible();
  await expect(hit).toHaveAttribute('href', '/example/echo/notes/1');
  await expectAccessible(page, 'search with the example’s hits');
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(page).toHaveURL(`${env.url}/example/echo/notes/1`);

  // A page of the hub, found by what is on it, opens in place; the search is empty again and closed.
  await page.goto('/hub/start');
  await state(page, 'Hello, Alex', 'home page before the second search');
  await field.fill('password');
  await expect(page.getByRole('option', { name: /^Security/ })).toHaveAttribute('href', '/hub/account/security');
  await field.press('Enter');
  await expect(page).toHaveURL(`${env.url}/hub/account/security`);
  await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('aria-expanded', 'false');
});

test('shared settings reach the example app and its backend', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await page.goto('/example/');
  await expect(page.locator('#prefs')).toBeVisible();
  // Time zone and clock changed in the hub (as Account › Language & region does) …
  const put = await page.evaluate(async () => {
    const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
    const { version } = (await (await fetch('/api/v1/settings')).json()) as { version: number };
    const settings = { time_zone_auto: false, time_zone: 'America/New_York', time_format: '12h' };
    const reply = await fetch('/api/v1/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ version, settings }),
    });
    return reply.status;
  });
  expect(put).toBe(200);
  // … reach the browser with the session and the app's backend with the users endpoint.
  const prefs = await page.evaluate(
    async () => ((await (await fetch('/api/v1/session')).json()) as { prefs: Record<string, unknown> }).prefs,
  );
  expect(prefs).toMatchObject({ time_zone: 'America/New_York', time_zone_auto: false, time_format: '12h' });
  await page.reload();
  await expect(page.locator('#prefs')).toContainText('Time zone America/New_York');
  await expect(page.locator('#prefs')).toContainText('time 12h');
  // The directory lists the users with access to the app.
  const directory = await page.evaluate(
    async () => ((await (await fetch('/api/v1/directory?app=example')).json()) as { users: { email: string }[] }).users,
  );
  expect(directory.map((user) => user.email)).toContain(admin.email);
  // Back to following the device, for the tests after this one.
  await page.evaluate(async () => {
    const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
    const { version } = (await (await fetch('/api/v1/settings')).json()) as { version: number };
    const settings = { time_zone_auto: true, time_format: null };
    await fetch('/api/v1/settings', { method: 'PUT', headers, body: JSON.stringify({ version, settings }) });
  });
});

test('settings changed in one tab show in the other at once, without a reload', async ({ browser }) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const other = await newPage(context);
  await other.goto('/hub/start');
  await state(other, 'Hello, Alex', 'home page in a second tab');
  // A reload would lose it.
  await other.evaluate(() => Object.assign(window, { sameDocument: true }));
  const html = other.locator('html');
  await expect(html).toHaveAttribute('data-mode', 'system');

  const page = await newPage(context);
  const card = (name: string) => page.getByRole('radio', { name });
  await page.goto('/hub/account/appearance');
  await expect(card('System')).toBeChecked();
  await card('Dark').click();
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await page.goto('/hub/account/language');
  await expect(card('System')).toBeChecked();
  await card(de.region_lang_de).click();
  await expect(html).toHaveAttribute('lang', 'de');
  await state(other, de.home_hello.replace('{name}', 'Alex'), 'home page in the scheme and language of another tab');

  // Back to the system's, as the tests after this one expect them.
  await card(de.region_lang_system).click();
  await expect(html).toHaveAttribute('lang', 'en');
  await page.goto('/hub/account/appearance');
  await card('System').click();
  await expect(html).toHaveAttribute('data-mode', 'system');
  await expect(other.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeVisible();
  expect(await other.evaluate(() => 'sameDocument' in window)).toBe(true);
});

test('what the hub writes follows the language of the browser, on its pages and in the frame of an app', async ({
  browser,
}) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const [hub, app] = [await newPage(context), await newPage(context)];
  const userAgent = await hub.evaluate(() => navigator.userAgent);
  // Another language in the browser's settings: its requests ask for it, `navigator.languages` names it, and the pages
  // are told.
  const prefer = async (language: string) => {
    await context.setExtraHTTPHeaders({ 'Accept-Language': language });
    for (const page of [hub, app]) {
      const devtools = await context.newCDPSession(page);
      await devtools.send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: language });
      await page.evaluate(() => dispatchEvent(new Event('languagechange')));
    }
  };
  // The account's language is "System". The name of the example comes from the hub.
  await hub.goto('/hub/start');
  await app.goto('/example/');
  await app.getByRole('button', { name: 'Apps' }).click();
  const shows = async (language: string, name: string) => {
    await expect(hub.locator('html')).toHaveAttribute('lang', language);
    await expect(hub.getByRole('main').getByRole('link', { name })).toBeVisible();
    await expect(app.getByRole('menuitem', { name })).toBeVisible();
  };
  await shows('en', 'Example');
  await prefer('de-DE');
  await shows('de', 'Beispiel');
  await prefer('en-US');
  await shows('en', 'Example');
});

test('a name and a colour changed on Profile in one tab show in the others at once, beside what is typed there', async ({
  browser,
}) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const [home, other, page] = [await newPage(context), await newPage(context), await newPage(context)];
  await home.goto('/hub/start');
  await state(home, 'Hello, Alex', 'home page beside two profiles');
  for (const tab of [other, page]) {
    await tab.goto('/hub/account/profile');
    await expect(tab.getByRole('button', { name: 'Edit display name' })).toBeVisible();
  }
  await other.getByRole('button', { name: 'Change email address' }).click();
  const draft = other.getByLabel('New email address', { exact: true });
  await expect(draft).toBeFocused();
  await draft.fill('draft@exam');

  const rename = async (name: string) => {
    await page.getByRole('button', { name: 'Edit display name' }).click();
    await page.getByLabel('Display name').fill(name);
    await page.getByRole('button', { name: 'Save' }).click();
  };
  const color = (tab: Page, name: string) => tab.getByRole('radio', { name });
  await rename('Robin Admin');
  await expect(home.getByRole('heading', { level: 1, name: 'Hello, Robin' })).toBeVisible();
  // In the hero, in its tile and on the header's button, where the saving tab has it only once it read the session again.
  for (const tab of [page, other]) await expect(tab.getByText('Robin Admin')).toHaveCount(3);
  await color(page, 'Sky').click();
  await expect(color(other, 'Sky')).toBeChecked();
  await expect(draft).toHaveValue('draft@exam');
  await expect(draft).toBeFocused();
  await expectAccessible(other, 'profile that followed another tab');

  // Back, as the tests after this one expect it, and the other way round: the tabs do not answer each other.
  await rename(admin.name);
  await expect(home.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeVisible();
  await color(other, 'Apricot').click();
  await expect(color(page, 'Apricot')).toBeChecked();
});

test('a profile photo shows in the hub and in the example app, until it is removed', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  // Each photo on the page, in the frame as well, by its width in pixels: 0 if the browser could not load it. The frame
  // then puts the initials in its place without a word, so their number counts, too.
  const photos = page.locator('img[src*="/avatar?"]');
  const widths = () => photos.evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth));

  await page.goto('/hub/account/profile');
  await expect(button(page, 'Upload photo')).toBeVisible();
  // Any picture will do: the page cuts a square out of it and scales it to 512 pixels.
  const buffer = await page.screenshot();
  await page.locator('input[type="file"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer });
  // In the header, in the hero and in its tile.
  await expect.poll(widths).toEqual([512, 512, 512]);
  await expectAccessible(page, 'profile with a photo');
  // In the header and in the list.
  await page.goto('/hub/admin/users');
  await expect.poll(widths).toEqual([512, 512]);
  // On the frame's avatar and in the menu behind it.
  await page.goto('/example/');
  await page.getByRole('button', { name: admin.name }).click();
  await expect(page.getByRole('group', { name: admin.name })).toBeVisible();
  await expect.poll(widths).toEqual([512, 512]);
  await expectAccessible(page, 'account menu with a photo');

  // Back to the initials, as the tests after this one expect them.
  await page.goto('/hub/account/profile');
  await button(page, 'Remove').click();
  await expect(button(page, 'Upload photo')).toBeVisible();
  await expect(photos).toHaveCount(0);
});

test('the app switcher in the example app, under its strict CSP', async ({ browser, request }) => {
  const script = await request.get(`${env.url}/api/v1/frame.js`);
  expect(script.status()).toBe(200);
  expect(script.headers()['content-type']).toBe('text/javascript; charset=utf-8');
  expect(script.headers()['cache-control']).toBe('no-cache');

  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'dark' }, need(admin.state, 'session')),
  );
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  await page.goto('/example/');
  await state(page, 'Example', 'example app with the switcher');

  // The menu button opens with the keyboard, on the first item. The hub's entries first, by their short names –
  // Start, Account, Admin –, a line, then the apps: the example, marked as the current app.
  const button = page.getByRole('button', { name: 'Apps' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Apps' });
  await expect(menu).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const items = menu.getByRole('menuitem');
  await expect(items).toHaveCount(4);
  for (const [index, name] of ['Start', 'Account', 'Admin', 'Example'].entries()) {
    await expect(items.nth(index)).toHaveAccessibleName(name);
  }
  await expect(menu.getByRole('separator')).toHaveCount(1);
  const start = menu.getByRole('menuitem', { name: 'Start' });
  await expect(start).toBeFocused();
  await expect(start).toHaveAttribute('href', '/hub/start');
  await expect(menu.getByRole('menuitem', { name: 'Account' })).toHaveAttribute('href', '/hub/account');
  const example = menu.getByRole('menuitem', { name: 'Example' });
  await expect(example).toHaveAttribute('aria-current', 'page');
  await expect(example).toHaveAttribute('href', '/example/');
  // The example's icon from the hub, allowed by `img-src 'self'`.
  await expect
    .poll(() => example.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);

  // Styled by its constructed style sheet (no `style-src` on the page), in the system's dark mode.
  const pop = page.locator('roedy-app-switcher .pop');
  await expect(pop).toHaveCSS('border-radius', '28px');
  await expect(pop).toHaveCSS('background-color', 'rgb(50, 43, 37)');
  // Start's, Account's and Admin's logos, drawn in the page: the mark on the plate in its colour – honey, orchid,
  // lavender –, the same for everyone.
  const startLogo = pop.locator('.tile.logo.start');
  await expect(startLogo).toHaveCSS('background-color', 'rgb(242, 196, 107)');
  await expect(startLogo.locator('svg path')).toHaveCount(4);
  await expect(start.locator('img')).toHaveCount(0);
  const accountLogo = pop.locator('.tile.logo.account');
  await expect(accountLogo).toHaveCSS('background-color', 'rgb(218, 152, 217)');
  await expect(accountLogo.locator('svg path')).toHaveCount(5);
  await expect(accountLogo.locator('path.back')).toHaveCSS('opacity', '0.55');
  await expect(pop.locator('.tile.logo.admin')).toHaveCSS('background-color', 'rgb(176, 162, 242)');
  // In an app none of the hub's entries is open: none of their tiles is tilted, and the app's never is.
  for (const tile of await pop.locator('.tile').all()) await expect(tile).toHaveCSS('transform', 'none');
  await expectAccessible(page, 'app switcher open');

  await page.keyboard.press('End');
  await expect(example).toBeFocused();
  // Up by a row, across the line: the item above the example.
  await page.keyboard.press('ArrowUp');
  await expect(start).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(example).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  // A click outside closes it; Start leads to the hub's home page.
  await button.click();
  await expect(menu).toBeVisible();
  await page.getByRole('heading', { name: 'Example' }).click();
  await expect(menu).toBeHidden();
  await button.click();
  await start.click();
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  await state(page, 'Hello, Alex', 'home page after the switcher');
  expect(blocked).toEqual([]);

  // The hub's own header shows the same entries. The home page: Start's logo with "Roedy Start", and in the apps menu
  // Start is the open entry – marked, and it alone tilted.
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('button', { name: 'Roedy Start' }).locator('.app-icon')).toHaveCSS(
    'background-color',
    'rgb(242, 196, 107)',
  );
  await banner.getByRole('button', { name: 'Apps' }).click();
  const own = page.getByRole('menu', { name: 'Apps' });
  for (const [index, name] of ['Start', 'Account', 'Admin', 'Example'].entries()) {
    await expect(own.getByRole('menuitem').nth(index)).toHaveAccessibleName(name);
  }
  const tileOf = (name: string) => own.getByRole('menuitem', { name }).locator('.tile');
  await expect(own.getByRole('menuitem', { name: 'Start' })).toHaveAttribute('aria-current', 'page');
  await expect(tileOf('Start')).not.toHaveCSS('transform', 'none');
  for (const name of ['Account', 'Admin', 'Example']) await expect(tileOf(name)).toHaveCSS('transform', 'none');
  await expect(tileOf('Start').locator('.app-icon')).toHaveCSS('background-color', 'rgb(242, 196, 107)');
  await expect(tileOf('Account').locator('.app-icon')).toHaveCSS('background-color', 'rgb(218, 152, 217)');
  await expect(tileOf('Admin').locator('.app-icon')).toHaveCSS('background-color', 'rgb(176, 162, 242)');
  await expectAccessible(page, 'apps menu on the home page');

  // Account: its logo as the header's plate with "Roedy Account", and its tile the tilted one.
  await own.getByRole('menuitem', { name: 'Account' }).click();
  await state(page, 'Profile', 'profile after the apps menu');
  const plate = banner.getByRole('link', { name: 'Roedy Account' });
  await expect(plate.locator('.app-icon')).toHaveCSS('background-color', 'rgb(218, 152, 217)');
  await banner.getByRole('button', { name: 'Apps' }).click();
  await expect(own.getByRole('menuitem', { name: 'Account' })).toHaveAttribute('aria-current', 'page');
  await expect(tileOf('Account')).not.toHaveCSS('transform', 'none');
  for (const name of ['Start', 'Admin', 'Example']) await expect(tileOf(name)).toHaveCSS('transform', 'none');
  await expectAccessible(page, 'apps menu on Account');

  // Admin: its logo on lavender with "Roedy Admin".
  await own.getByRole('menuitem', { name: 'Admin' }).click();
  await state(page, 'Users', 'users after the apps menu');
  await expect(banner.getByRole('link', { name: 'Roedy Admin' }).locator('.app-icon')).toHaveCSS(
    'background-color',
    'rgb(176, 162, 242)',
  );
});

test('the account menu in the example app: sign-in, colour scheme, language and font size, sign-out', async ({
  browser,
}) => {
  // A session of its own, since the test ends it. Signed out, the menu leads to the sign-in and back.
  const context = await newContext(browser, { view: 'desktop', theme: 'light' });
  const page = await newPage(context);
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  await page.goto('/example/');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const guest = page.getByRole('group', { name: 'Account' });
  await expect(guest).toContainText('You’re not signed in');
  await expectAccessible(page, 'account menu without an account');
  await guest.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${env.url}/login?next=%2Fexample%2F`);
  await page.locator('#si-login').fill(admin.email);
  await button(page, 'Continue').click();
  await page.locator('#si-pw').fill(admin.password);
  await button(page, 'Sign in').click();
  await page.locator('#si-otp').fill(await need(admin.app, 'authenticator app').next());
  await button(page, 'Verify').click();
  await expect(page).toHaveURL(`${env.url}/example/`);

  const avatar = page.getByRole('button', { name: admin.name });
  await avatar.click();
  await expect(avatar).toHaveAttribute('aria-expanded', 'true');
  const menu = page.getByRole('group', { name: admin.name });
  await expect(menu).toContainText(admin.email);
  await expect(menu.getByRole('link', { name: 'Manage account' })).toHaveAttribute('href', '/hub/account');
  await expect(menu.getByRole('link', { name: 'Administration' })).toHaveAttribute('href', '/hub/admin');
  // Left to the system: what it shows is marked.
  await expect(menu.getByRole('radio', { name: 'Light' })).toBeChecked();
  // Styled without a `style-src` on the page.
  const pop = page.locator('roedy-account-menu .pop');
  await expect(pop).toHaveCSS('border-radius', '30px');
  await expect(pop).toHaveCSS('background-color', 'rgb(255, 253, 250)');
  await expectAccessible(page, 'account menu open');

  // Beside it another tab of the app and one of the hub. Neither loads again below, which would lose `sameDocument`.
  const [other, hub] = [await newPage(context), await newPage(context)];
  await other.goto('/example/');
  await hub.goto('/hub/start');
  await expect(hub.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeVisible();
  for (const tab of [page, other, hub]) await tab.evaluate(() => Object.assign(window, { sameDocument: true }));
  const requests: string[] = [];
  context.on('request', (request) => {
    if (/\/api\/v1\/(session|settings)$/.test(request.url())) requests.push(`${request.method()} ${request.url()}`);
  });

  await menu.getByRole('radio', { name: 'Dark' }).click();
  for (const tab of [page, other]) await expect(tab.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(hub.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(menu.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect(pop).toHaveCSS('background-color', 'rgb(50, 43, 37)');
  await expectAccessible(page, 'account menu after the choice of dark');

  // The menu speaks the language chosen in it, and the focus stays on the choice.
  const german = menu.getByRole('radio', { name: `DE ${de.region_lang_de}` });
  await german.focus();
  await page.keyboard.press('Space');
  await expect(menu.getByRole('radio', { name: de.account_dark })).toBeVisible();
  await expect(german).toBeChecked();
  await expect(german).toBeFocused();
  await expect(other.getByRole('button', { name: de.bell_toggle })).toBeVisible();
  await expect(hub.locator('html')).toHaveAttribute('lang', 'de');

  // Then there is quiet: the tabs do not answer each other.
  let seen = -1;
  const quiet = () => {
    const before = seen;
    seen = requests.length;
    return seen === before;
  };
  await expect.poll(quiet, { intervals: [1_000] }).toBe(true);
  expect(requests.filter((request) => request.startsWith('PUT'))).toHaveLength(2);
  for (const tab of [page, other, hub]) expect(await tab.evaluate(() => 'sameDocument' in window)).toBe(true);

  // The other way round: the menu follows the hub's tab, back to the system's as the tests after this one expect it.
  await hub.goto('/hub/account/language');
  await hub.getByRole('radio', { name: de.region_lang_system }).click();
  await expect(menu.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(german).not.toBeChecked();
  await hub.goto('/hub/account/appearance');
  await hub.getByRole('radio', { name: 'System' }).click();
  await expect(menu.getByRole('radio', { name: 'Light' })).toBeChecked();
  await expect(pop).toHaveCSS('background-color', 'rgb(255, 253, 250)');

  // The font size zooms the app's page and the open menu with it, which stays under the avatar.
  const rect = (part: typeof pop) => part.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  const placed = async () => {
    const [at, box] = [await rect(avatar), await rect(pop)];
    return { width: box.width, gap: box.top - at.bottom };
  };
  const medium = await placed();
  await hub.getByRole('radio', { name: 'Large' }).click();
  for (const tab of [page, other]) await expect(tab.locator('body')).toHaveCSS('zoom', '1.1');
  await expect(async () => {
    const { width, gap } = await placed();
    expect(width).toBeCloseTo(medium.width * 1.1, 0);
    expect(Math.abs(gap - medium.gap * 1.1)).toBeLessThanOrEqual(1);
  }).toPass();
  await hub.getByRole('radio', { name: 'Medium' }).click();
  await expect(page.locator('body')).toHaveCSS('zoom', '1');

  const loggedOut = page.waitForResponse((response) => response.url().endsWith('/api/v1/auth/logout'));
  await menu.getByRole('button', { name: 'Sign out' }).click();
  expect((await loggedOut).status()).toBe(204);
  await expect(page).toHaveURL(`${env.url}/login`);
  // The other tabs hear of it: the hub's leads to the sign-in, the app's menu offers it.
  await expect(hub).toHaveURL(/\/login\?next=/);
  await expect(other.getByRole('button', { name: 'Account', exact: true })).toBeVisible();
  expect(blocked).toEqual([]);
});

test('on the phone the app switcher and the account menu of the example app are sheets', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'mobile', theme: 'dark' }, need(admin.state, 'session')),
  );
  await page.goto('/example/');
  await state(page, 'Example', 'example app on the phone');
  /** The sheet lies at the lower edge of the window, from side to side. */
  const atTheEdge = async (sheet: Locator) => {
    const { x, y, width, height } = need((await sheet.boundingBox()) ?? undefined, 'sheet');
    expect([x, width, Math.round(y + height)]).toEqual([0, 390, 844]);
  };

  // From a button of the app's own, as in its bar at the bottom: the focus returns there.
  await page.evaluate(() => {
    const tab = Object.assign(document.createElement('button'), { textContent: 'All apps' });
    tab.style.minHeight = '44px';
    const switcher = document.querySelector('roedy-app-switcher') as HTMLElement & { show(opener: HTMLElement): void };
    tab.addEventListener('click', () => switcher.show(tab));
    document.querySelector('main')?.append(tab);
  });
  const opener = page.getByRole('button', { name: 'All apps' });
  await opener.click();
  const apps = page.getByRole('dialog', { name: 'Apps' });
  await expect(apps).toBeFocused();
  await atTheEdge(apps);
  await expect(apps.getByRole('link')).toHaveText(['Start', 'Account', 'Admin', 'Example']);
  await expect(apps.getByRole('link', { name: 'Example' })).toHaveAttribute('aria-current', 'page');
  await expectAccessible(page, 'app switcher as a sheet');
  await page.keyboard.press('Escape');
  await expect(apps).toBeHidden();
  await expect(opener).toBeFocused();

  const avatar = page.getByRole('button', { name: admin.name });
  await avatar.click();
  const account = page.getByRole('dialog', { name: admin.name });
  await expect(account).toBeFocused();
  await atTheEdge(account);
  await expect(account.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expectAccessible(page, 'account menu as a sheet');

  // A choice that does not reach the hub: the sheet goes back to what applied, and the message lies above it.
  await page.route('**/api/v1/settings', (route) => route.abort());
  await account.getByRole('radio', { name: 'Light' }).click();
  const message = page.getByRole('alert');
  await expect(message).toHaveText('Change not saved. Please try again.');
  await expect(account.getByRole('radio', { name: 'Dark' })).toBeChecked();
  const onTop = await message.evaluate((toast) => {
    const { left, top, width, height } = toast.getBoundingClientRect();
    return toast.contains((toast.getRootNode() as ShadowRoot).elementFromPoint(left + width / 2, top + height / 2));
  });
  expect(onTop).toBe(true);
  await expectAccessible(page, 'account menu after a choice that was not stored');
  await page.unroute('**/api/v1/settings');

  // A tap beside the sheet closes it.
  await page.mouse.click(195, 60);
  await expect(account).toBeHidden();
  await expect(avatar).toBeFocused();

  await avatar.click();
  await account.getByRole('link', { name: 'Manage account' }).click();
  await expect(page).toHaveURL(/\/hub\/account$/);
});

test('the example app sends a notification; the bell shows it live in every tab', async ({ browser }) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  /** The unread count a bell's button names. */
  const unread = async (bell: Locator) =>
    Number((await bell.getAttribute('aria-label'))?.match(/(\d+) unread/)?.[1] ?? 0);

  // The hub's home page with the bell in its header.
  const hub = await newPage(context);
  // The bell's first load: its count is the baseline (sign-ins from new
  // devices put security notices on the bell before).
  const loaded = hub.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/notifications');
  await hub.goto('/hub/start');
  await state(hub, 'Hello, Alex', 'home page with the bell');
  const hubBell = hub.getByRole('button', { name: /^Notifications/ });
  const before = ((await (await loaded).json()) as { unread: number }).unread;
  await expect.poll(() => unread(hubBell)).toBe(before);

  // The example app, under its strict CSP.
  const app = await newPage(context);
  const blocked: string[] = [];
  app.on('console', (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  await app.goto('/example/');
  await state(app, 'Example', 'example app with the bell');
  // Without an answer the page says so and sends nothing again.
  await app.route('**/example/notify', (route) => route.abort());
  await app.getByRole('button', { name: 'Send a test notification' }).click();
  await expect(app.getByRole('button', { name: /^No answer: / })).toBeVisible();
  await app.unroute('**/example/notify');
  await app.reload();
  await app.getByRole('button', { name: 'Send a test notification' }).click();
  await expect(app).toHaveURL(/\/example\/\?sent=1$/);

  // Both tabs follow without a reload (one stream per browser).
  await expect.poll(() => unread(hubBell)).toBe(before + 1);
  const appBell = app.getByRole('button', { name: /^Notifications/ });
  await expect.poll(() => unread(appBell)).toBe(before + 1);

  await appBell.click();
  const panel = app.getByRole('dialog', { name: 'Notifications' });
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();
  const row = panel.getByRole('listitem').filter({ hasText: 'Hello from the example' });
  await expect(row).toContainText(`A test notification for ${admin.name}.`);
  await expect(row).toContainText('Example');
  await expect(row.locator('img')).toHaveAttribute('src', /^\/api\/v1\/apps\/example\/icon\.svg\?v=/);
  await expect(app.locator('roedy-notification-bell .pop')).toHaveCSS('border-radius', '28px');
  await expectAccessible(app, 'bell open');

  // Opening it marks it read and follows its link.
  await row.getByRole('link').first().click();
  await expect(app).toHaveURL(/\/example\/$/);
  await expect.poll(() => unread(hubBell)).toBe(before);

  // "All notifications" below the list leads from the app to the hub's page, which has it as well.
  await state(app, 'Example', 'example app after the notification');
  await appBell.click();
  await panel.getByRole('link', { name: 'All notifications' }).click();
  await expect(app).toHaveURL(`${env.url}/hub/start/notifications`);
  await state(app, 'Notifications', 'all notifications, from the app');
  const main = app.getByRole('main');
  await expect(main.getByRole('listitem').filter({ hasText: 'Hello from the example' })).toBeVisible();
  // There the link is the page that is open.
  await appBell.click();
  await expect(panel.getByRole('link', { name: 'All notifications' })).toHaveAttribute('aria-current', 'page');

  // Account › Notifications lists the example's topic.
  await hub.goto('/hub/account/notifications');
  await state(hub, 'Notifications', 'notification settings');
  await expect(hub.getByRole('heading', { level: 2, name: 'Example' })).toBeVisible();
  await expect(hub.getByRole('checkbox', { name: 'Bell: Greetings' })).toBeChecked();
  // A check box per channel and topic, how emails arrive and push on this device (no push service in the test: the
  // switch, blocked where the headless browser blocks notifications).
  const byEmail = hub.getByRole('checkbox', { name: 'Email: Greetings' });
  await expect(byEmail).not.toBeChecked();
  await byEmail.click();
  await expect(byEmail).toBeChecked();
  await expect(hub.getByRole('checkbox', { name: 'Push: Greetings' })).not.toBeChecked();
  await expect(hub.getByRole('radio', { name: /^Daily/ })).toHaveAttribute('aria-checked', 'true');
  await expect(hub.getByRole('switch', { name: 'Push on this device' })).toBeVisible();
  await expectAccessible(hub, 'notification settings');

  // The hub's service worker for web push lives at the root of the origin; the example app's pages, under the
  // worker's scope, load and post as before (it has no fetch handler).
  const scope = await hub.evaluate(
    async () => (await navigator.serviceWorker.register('/service-worker.js', { scope: '/' })).scope,
  );
  expect(scope).toBe(new URL('/', hub.url()).href);
  await app.goto('/example/');
  await app.getByRole('button', { name: 'Send a test notification' }).click();
  await expect(app).toHaveURL(/\/example\/\?sent=1$/);
  expect(blocked).toEqual([]);
  await context.close();
});

test('the page Notifications follows live, opens what it is about, marks as read and removes', async ({ browser }) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const page = await newPage(context);
  await page.goto('/hub/start');
  await state(page, 'Hello, Alex', 'dashboard before the notifications');
  const entry = page.getByRole('navigation', { name: 'Roedy Start' }).getByRole('link', { name: /^Notifications/ });
  await entry.click();
  await expect(page).toHaveURL(`${env.url}/hub/start/notifications`);
  await state(page, 'Notifications', 'notifications');
  await expect(page).toHaveTitle('Notifications · Start · Roedy Hub');

  // All read: nothing is left under "Unread", nor the number in the sidebar.
  await button(page, 'Mark all as read').click();
  await expect(entry).toHaveAccessibleName('Notifications');
  await page.getByRole('radio', { name: /^Unread/ }).click();
  await expect(page.getByText('All caught up')).toBeVisible();
  await expectAccessible(page, 'no unread notifications');

  // What the example sends now shows without a reload.
  const app = await newPage(context);
  const send = async () => {
    await app.goto('/example/');
    await app.getByRole('button', { name: 'Send a test notification' }).click();
    await expect(app).toHaveURL(/\/example\/\?sent=1$/);
  };
  const rows = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Hello from the example' });
  await send();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`A test notification for ${admin.name}.`);
  await expect(rows.locator('img')).toHaveAttribute('src', /^\/api\/v1\/apps\/example\/icon\.svg\?v=/);
  await expect(entry).toHaveAccessibleName('Notifications 1 unread');

  // Opening it leads to the app and marks it as read.
  await rows.getByRole('link').click();
  await state(page, 'Example', 'example app from its notification');
  await page.goBack();
  await state(page, 'Notifications', 'notifications after the app');
  await expect(entry).toHaveAccessibleName('Notifications');

  // Removed for good.
  const before = await rows.count();
  await rows.first().getByRole('button', { name: 'Remove: Hello from the example' }).click();
  await expect(rows).toHaveCount(before - 1);
  await page.reload();
  await state(page, 'Notifications', 'notifications after a reload');
  await expect(rows).toHaveCount(before - 1);
  await context.close();

  // On the phone the bell leads to the page, which is a tab as well; "Apps" beside it opens the app switcher as a sheet.
  const phone = await newPage(
    await newContext(browser, { view: 'mobile', theme: 'dark' }, need(admin.state, 'session')),
  );
  await phone.goto('/hub/start');
  await state(phone, 'Hello, Alex', 'dashboard on the phone');
  await phone
    .getByRole('banner')
    .getByRole('link', { name: /^Notifications/ })
    .click();
  await expect(phone).toHaveURL(`${env.url}/hub/start/notifications`);
  await phone.goBack();
  const tabs = phone.getByRole('navigation', { name: 'Navigation' });
  await tabs.getByRole('button', { name: /^Notifications/ }).click();
  await state(phone, 'Notifications', 'notifications on the phone');
  await tabs.getByRole('button', { name: 'Apps' }).click();
  const sheet = phone.getByRole('dialog', { name: 'Apps' });
  await expect(sheet.getByRole('link', { name: 'Start' })).toHaveAttribute('aria-current', 'page');
  await expectAccessible(phone, 'apps sheet');
  await sheet.getByRole('link', { name: 'Example' }).click();
  await state(phone, 'Example', 'example app from the apps sheet');
});

test('SSE and WebSocket through the browser', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'mobile', theme: 'light' }, need(admin.state, 'session')),
  );
  await page.goto('/example/');
  await expect(page.getByText(`Signed in as ${admin.name}`)).toBeVisible();

  /** The `tick` events of `/example/sse?<query>` until `count` arrived (or the stream fails). */
  const ticks = (query: string, count: number) =>
    page.evaluate(
      ([query, count]) =>
        new Promise<string[]>((resolve, reject) => {
          const source = new EventSource(`/example/sse?${query}`);
          const data: string[] = [];
          source.addEventListener('tick', (e) => {
            data.push(e.data as string);
            if (data.length === count) {
              source.close();
              resolve(data);
            }
          });
          source.onerror = () => {
            source.close();
            reject(new Error(`EventSource failed after ${data.length} events`));
          };
        }),
      [query, count] as const,
    );
  // Not buffered: the first event of an endless stream (the next one would follow after a minute) arrives at once.
  const started = Date.now();
  expect(await ticks('count=0&interval_ms=60000', 1)).toEqual(['tick 0']);
  expect(Date.now() - started).toBeLessThan(10_000);
  // A finite stream arrives complete and in order.
  expect(await ticks('count=3&interval_ms=100', 3)).toEqual(['tick 0', 'tick 1', 'tick 2']);

  // WebSocket echo through the gateway, text and binary, and a clean close.
  const ws = await page.evaluate(
    () =>
      new Promise<{ text: string; binary: number[]; code: number }>((resolve, reject) => {
        const socket = new WebSocket(`wss://${location.host}/example/ws`);
        socket.binaryType = 'arraybuffer';
        const got: { text?: string; binary?: number[] } = {};
        socket.onopen = () => {
          socket.send('hello through the hub');
          socket.send(new Uint8Array([1, 2, 3, 250]));
        };
        socket.onmessage = (e) => {
          if (typeof e.data === 'string') got.text = e.data;
          else got.binary = [...new Uint8Array(e.data as ArrayBuffer)];
          if (got.text !== undefined && got.binary) socket.close(1000, 'done');
        };
        socket.onclose = (e) => resolve({ text: got.text ?? '', binary: got.binary ?? [], code: e.code });
        socket.onerror = () => reject(new Error('WebSocket failed'));
      }),
  );
  expect(ws).toEqual({ text: 'hello through the hub', binary: [1, 2, 3, 250], code: 1000 });
});

test('a user without access gets the 403 page', async ({ browser }) => {
  // The administrator invites without access to the example (no system mail: the link is copied).
  const adminPage = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await adminPage.goto('/hub/admin/users');
  await state(adminPage, 'Users');
  await button(adminPage, 'Invite').click();
  await focused(adminPage.getByLabel('Email addresses'));
  await adminPage.getByLabel('Email addresses').fill(member.email);
  await adminPage.getByLabel('Email addresses').press('Enter');
  const form = adminPage.getByRole('dialog', { name: 'Invite people' });
  await form.getByLabel('Name (optional)').fill(member.name);
  // The app's access is a menu ("Example" and its current choice).
  await form.getByRole('button', { name: /^Example\b/ }).click();
  await form.getByRole('option', { name: 'No access' }).click();
  await expect(form.getByRole('button', { name: /^Example\b/ })).toHaveAccessibleName(/No access/);
  await expectAccessible(adminPage, 'invite form');
  const created = adminPage.waitForResponse(
    (r) => r.url().endsWith('/api/v1/invites') && r.request().method() === 'POST',
  );
  await button(adminPage, 'Create invitation').click();
  const invite = ((await (await created).json()) as { invites: { id: string }[] }).invites[0];
  const link = await adminPage.evaluate(
    async (id) => {
      const r = await fetch(`/api/v1/invites/${id}/link`, { headers: { 'X-Requested-With': 'fetch' } });
      return ((await r.json()) as { url: string }).url;
    },
    need(invite?.id, 'invitation'),
  );
  expect(link).toMatch(new RegExp(`^${env.url}/invite/`));
  member.link = link;

  // The invitation on a phone, in the setup's steps. The hub requires multi-factor authentication of administrators
  // only (the server's default), so the member leaves the authenticator app for later and steps 4 and 5 are left out (the
  // way with the app: `crates/server/tests/mail.rs`, the page's tests).
  const context = await newContext(browser, { view: 'mobile', theme: 'light' });
  const page = await newPage(context);
  await page.goto(link);
  await state(page, 'Join Roedy Hub', 'invitation');
  await expect(page.getByText('invited you to Roedy Hub')).toBeVisible();
  await button(page, 'Accept invitation').click();

  // The name from the invitation; the address comes from it and has no field.
  await state(page, 'Create your account', 'invitation account');
  await expect(page.locator('#su-name')).toHaveValue(member.name);
  await button(page, 'Continue').click();

  await state(page, 'Set password', 'invitation password');
  await page.locator('#su-pw').fill(member.password);
  await page.locator('#su-pw2').fill(member.password);
  await button(page, 'Continue').click();

  await state(page, MFA, 'invitation authenticator app');
  // The key is there all the same, should the member set the app up after all.
  const key = (await page.locator('.key-value').innerText()).replace(/\s/g, '');
  expect(key).toMatch(/^[A-Z2-7]{16,}$/);
  await button(page, 'Set up later').click();

  await state(page, 'All set?', 'invitation review');
  const details = page.getByRole('list', { name: 'Your details' });
  await expect(details).toContainText('Not set up');
  await expect(details).toContainText('Later under Account › Security');
  await button(page, 'Activate account').click();

  // Signed in right away without apps; the example answers with the hub's 403 page.
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  await state(page, 'Hello, Sam', 'home page without access');
  await expect(page.getByText('No apps yet')).toBeVisible();
  const denied = await page.goto('/example/');
  expect(denied?.status()).toBe(403);
  await state(page, 'No access to this app');
  member.state = await context.storageState();
});

test('tabs that missed another account’s sign-in change nothing there, sign nobody out, and show that account', async ({
  browser,
}) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  /**
   * A tab of the administrator's that hears nothing from the others, nor from the hub: without the channel each would
   * keep a stream of its own open, and the browser has six connections for all of them.
   */
  const alone = async (path: string) => {
    const tab = await newPage(context);
    await tab.addInitScript(() => {
      for (const name of ['BroadcastChannel', 'EventSource']) Reflect.deleteProperty(window, name);
    });
    await tab.goto(path);
    return tab;
  };
  const [settings, profile, log, security, start, app] = [
    await alone('/hub/account/appearance'),
    await alone('/hub/account/profile'),
    await alone('/hub/account/log'),
    await alone('/hub/admin/security'),
    await alone('/hub/start'),
    await alone('/example/'),
  ];
  await expect(settings.getByRole('radio', { name: 'System' })).toBeChecked();
  await profile.getByRole('button', { name: 'Edit display name' }).click();
  await profile.getByLabel('Display name').fill('Robin Admin');
  await button(log, 'Sign out all others').click();
  const question = log.getByRole('alertdialog', { name: 'Sign out all other devices?' });
  await expect(question).toBeVisible();
  await expect(security.getByRole('radio', { name: 'Administrators' })).toHaveAttribute('aria-checked', 'true');
  await start.getByRole('banner').getByRole('button', { name: admin.name }).click();
  await app.getByRole('button', { name: admin.name }).click();
  await expect(app.getByRole('group', { name: admin.name })).toContainText(admin.email);
  // After one choice this menu knows the version of the settings and sends the next one at once. Then back to the
  // system's, as the tests after this one expect it.
  const chosen = app.waitForResponse((response) => response.request().method() === 'PUT');
  await app.getByRole('radio', { name: 'Light' }).click();
  const { version } = (await (await chosen).json()) as { version: number };
  const reset = await context.request.put('/api/v1/settings', {
    headers: { 'X-Requested-With': 'fetch' },
    data: { version, settings: { mode: null } },
  });
  expect(reset.status()).toBe(200);

  // The browser gets the member's session; the administrator's goes on, as the tests after this one need it.
  await context.clearCookies();
  const page = await newPage(context);
  await page.goto('/login');
  await page.locator('#si-login').fill(member.email);
  await button(page, 'Continue').click();
  await page.locator('#si-pw').fill(member.password);
  await button(page, 'Sign in').click();
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  const stored = () =>
    page.evaluate(async () => {
      const get = async (path: string) =>
        (await fetch(`/api/v1/${path}`, { headers: { 'X-Requested-With': 'fetch' } })).json() as Promise<unknown>;
      const { sessions } = (await get('auth/sessions')) as { sessions: { id: string }[] };
      return [await get('settings'), await get('auth/me'), sessions.map(({ id }) => id), await get('notifications')];
    });
  const before = await stored();
  // With the phone on which the member accepted the invitation.
  expect(before).toMatchObject([{ settings: { mode: null } }, { display_name: member.name }, { length: 2 }, {}]);

  /** The hub refuses what `act` sends from `tab`: `what` is its method and path. */
  const refused = async (tab: Page, what: string, act: () => Promise<void>) => {
    const answer = tab.waitForResponse(
      (response) => `${response.request().method()} ${new URL(response.url()).pathname}` === what,
    );
    await act();
    expect([(await answer).status(), await (await answer).json()]).toEqual([409, { error: 'account_mismatch' }]);
  };
  await refused(settings, 'PUT /api/v1/settings', () => settings.getByRole('radio', { name: 'Dark' }).click());
  await expect(settings.getByRole('button', { name: member.name })).toBeVisible();
  await expect(settings.getByRole('radio', { name: 'System' })).toBeChecked();
  await expect(settings.locator('html')).toHaveAttribute('data-mode', 'system');

  await refused(profile, 'PATCH /api/v1/auth/me', () => profile.getByRole('button', { name: 'Save' }).click());
  // In the hero, in its tile and on the header's button.
  await expect(profile.getByText(member.name)).toHaveCount(3);
  await expect(profile.getByRole('button', { name: 'Edit display name' })).toBeVisible();

  // Signing out ends nobody else's session: the tab stays, for the member.
  await refused(start, 'POST /api/v1/auth/logout', () => start.getByRole('button', { name: 'Sign out' }).click());
  await expect(start.getByRole('heading', { level: 1, name: 'Hello, Sam' })).toBeVisible();
  await expect(start).toHaveURL(`${env.url}/hub/start`);

  // The frame in the app names the account too, also in a request that would outlive the page (`keepalive`).
  await refused(app, 'PUT /api/v1/settings', () => app.getByRole('radio', { name: 'Dark' }).click());
  const menu = app.getByRole('group', { name: member.name });
  await expect(menu).toContainText(member.email);
  await expect(menu.getByRole('radio', { name: 'Light' })).toBeChecked();
  for (const tab of [settings, profile, start, app]) await expect(tab.getByRole('alert')).toHaveCount(0);

  // The app's own page still shows the administrator. The app never gets to see what that sends, and the member hears of
  // no access only from the page that loads anew.
  await expect(app.getByText(`Signed in as ${admin.name}`)).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  const answer = app.waitForResponse('**/example/notify');
  await button(app, 'Send a test notification').click();
  // Not 403, though the member has no access. The body is gone with the page.
  expect((await answer).status()).toBe(409);
  await state(app, 'No access to this app', 'the app after the refusal');

  // That these did not work is said, still when the page is the member's.
  await refused(log, 'POST /api/v1/auth/sessions/revoke-others', () =>
    question.getByRole('button', { name: 'Sign out all others' }).click(),
  );
  await expect(log.getByText('Couldn’t sign out the other devices')).toBeVisible();
  await expect(log.getByRole('button', { name: member.name })).toBeVisible();
  await expect(question).toBeHidden();
  await refused(security, 'PUT /api/v1/admin/security', () => security.getByRole('radio', { name: 'Nobody' }).click());
  await expect(security.getByText('That didn’t work. Please try again.')).toBeVisible();
  await expect(security.getByRole('button', { name: member.name })).toBeVisible();

  expect(await stored()).toEqual(before);
});

test('multi-factor required of everyone: an account without an app sets one up at sign-in', async ({ browser }) => {
  // The administrator requires multi-factor for everyone; the member left the app for later with the invitation.
  const adminPage = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await adminPage.goto('/hub/admin/security');
  await state(adminPage, 'Security');
  const required = adminPage.getByRole('radiogroup', { name: 'Security' });
  await expect(required.getByRole('radio', { name: 'Administrators' })).toHaveAttribute('aria-checked', 'true');
  await required.getByRole('radio', { name: 'Everyone' }).click();
  const question = adminPage.getByRole('alertdialog', { name: 'Require it for everyone?' });
  await expect(question).toContainText('Nobody is signed out.');
  await expectAccessible(adminPage, 'require multi-factor for everyone');
  await question.getByRole('button', { name: 'Require for everyone' }).click();
  await expect(adminPage.getByText('Requirement saved')).toBeVisible();
  await expect(required.getByRole('radio', { name: 'Everyone' })).toHaveAttribute('aria-checked', 'true');
  await expect(required.getByRole('status')).toContainText('At the next sign-in');
  await expectAccessible(adminPage, 'administration security');

  // The member signs in: after the password the app is set up (step 2 of 3), then the recovery codes.
  const context = await newContext(browser, { view: 'mobile', theme: 'dark' });
  const page = await newPage(context);
  const setUp = async (first: boolean) => {
    await page.goto('/login');
    await page.locator('#si-login').fill(member.email);
    await button(page, 'Continue').click();
    await page.locator('#si-pw').fill(member.password);
    await button(page, 'Sign in').click();

    // The accessibility checks once.
    const heading = (name: string | RegExp, what: string) =>
      first ? state(page, name, what) : expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await heading(MFA, 'required authenticator app');
    // Counted after the password: step 2 of three (the phone shows the short intro).
    await expect(page.getByRole('img', { name: 'Step 2 of 3' })).toBeVisible();
    const key = (await page.locator('.key-value').innerText()).replace(/\s/g, '');
    expect(key).toMatch(/^[A-Z2-7]{16,}$/);
    await page.locator('#su-app').fill('Sam tablet');
    await page.locator('#su-otp').fill(totp(key));

    await heading('Recovery codes', 'required recovery codes');
    await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
  };
  await setUp(true);

  // Until Continue the session opens nothing, whatever the browser keeps: no storage involved, a reload shows the
  // sign-in and the API answers `codes_unconfirmed`.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.locator('#si-login')).toBeVisible();
  const unconfirmed = await page.evaluate(async () => {
    const reply = await fetch('/api/v1/session', { headers: { 'X-Requested-With': 'fetch' } });
    return [reply.status, ((await reply.json()) as { error: string }).error];
  });
  expect(unconfirmed).toEqual([401, 'codes_unconfirmed']);
  // Set up anew (the administrator resets the second factor); this time Continue confirms the codes.
  const again = await adminPage.evaluate(async (email) => {
    const headers = { 'X-Requested-With': 'fetch' };
    const list = (await (await fetch('/api/v1/users', { headers })).json()) as {
      users: { id: string; email: string }[];
    };
    const id = list.users.find((u) => u.email === email)?.id ?? '';
    return (await fetch(`/api/v1/users/${id}/reset-mfa`, { method: 'POST', headers })).status;
  }, member.email);
  expect(again).toBe(200);
  await setUp(false);
  await page.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }).click();
  await button(page, 'Continue').click();
  await expect(page).toHaveURL(`${env.url}/hub/start`);
  await state(page, 'Hello, Sam', 'home page after the required setup');

  // Account › Security says so, and the only app can't be removed.
  await page.goto('/hub/account/security');
  await expect(page.getByText('Required by your administrator')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'The last app can’t be removed: multi-factor is required' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await expectAccessible(page, 'security with multi-factor required');
  member.state = await context.storageState();

  // Back to nobody for the tests that follow.
  await required.getByRole('radio', { name: 'Nobody' }).click();
  await expect(required.getByRole('radio', { name: 'Nobody' })).toHaveAttribute('aria-checked', 'true');
  await expect(adminPage.getByText('Requirement saved')).toBeVisible();
});

test('everyone finds the source code of the hub and of their apps in Account › General', async ({ browser }) => {
  const adminPage = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await adminPage.goto('/hub/start');
  /** The administrator gives the member access to the example (`PUT`) or takes it away again (`DELETE`). */
  const access = async (method: 'PUT' | 'DELETE') => {
    const status = await adminPage.evaluate(
      async ([method, email]) => {
        const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
        const list = (await (await fetch('/api/v1/users', { headers })).json()) as {
          users: { id: string; email: string }[];
        };
        const id = list.users.find((u) => u.email === email)?.id ?? '';
        const body = method === 'PUT' ? '{}' : null;
        return (await fetch(`/api/v1/users/${id}/apps/example`, { method, headers, body })).status;
      },
      [method, member.email] as const,
    );
    expect(status, `${method} access to the example`).toBe(200);
  };

  // The member is no administrator.
  const context = await newContext(browser, { view: 'mobile', theme: 'dark' }, need(member.state, 'member session'));
  const page = await newPage(context);
  /** Account › General with the member's apps, and where the links of its card "Source code" lead. */
  const sources = async () => {
    await Promise.all([page.waitForResponse('**/api/v1/apps'), page.goto('/hub/account/general')]);
    const card = page.getByRole('region', { name: 'Source code' });
    const link = (name: string) => card.getByRole('link', { name: `Source code of ${name}`, exact: true });
    return { all: card.getByRole('link'), hub: link('Roedy Hub'), example: link('Example') };
  };
  const without = await sources();
  await expect(without.hub).toHaveAttribute('href', 'https://github.com/roedylabs/hub');
  await expect(without.all).toHaveCount(1);

  // The app's is where its manifest says.
  await access('PUT');
  const withExample = await sources();
  await expect(withExample.example).toHaveAttribute(
    'href',
    'https://github.com/roedylabs/hub/tree/main/crates/example-app',
  );
  await expect(withExample.hub).toBeVisible();
  await expect(withExample.all).toHaveCount(2);
  await state(page, 'General', 'general with the source code');

  // Back to no access for the tests that follow.
  await access('DELETE');
});

test('switching the example off answers 503, on again it is back', async ({ browser }) => {
  const page = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session')),
  );
  await page.goto('/hub/admin/apps/example');
  await state(page, 'Example', 'app details');
  const toggle = page.getByRole('switch', { name: 'Switched on' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');

  // Off only after the confirmation.
  await toggle.click();
  const dialog = page.getByRole('alertdialog', { name: 'Switch off Example?' });
  await expect(dialog).toBeVisible();
  await expectAccessible(page, 'switch off confirmation');
  await dialog.getByRole('button', { name: 'Switch off', exact: true }).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(dialog).toBeHidden();
  await expectAccessible(page, 'app switched off');

  // The hub asks the app itself for the licenses of what it ships: they are there all the same.
  const row = page.getByRole('link', { name: 'Licenses of all packages' });
  await row.click();
  const licenses = page.getByRole('dialog', { name: 'All licenses' });
  await expect(licenses.getByText('2 packages that Example ships')).toBeVisible();
  await licenses.getByRole('button', { name: /^net-core 3\.0\.1/ }).click();
  await expect(licenses.getByRole('region', { name: 'License text of net-core (1 of 2)' })).toContainText(
    'Apache License',
  );
  await expectAccessible(page, 'licenses of the example');
  await page.keyboard.press('Escape');
  await expect(licenses).toBeHidden();
  await focused(row);

  // The hub answers for the app, even for the administrator, and lists it nowhere.
  const off = await page.goto('/example/');
  expect(off?.status()).toBe(503);
  await state(page, 'App switched off');
  await page.goto('/hub/start');
  await state(page, 'Hello, Alex', 'home page with the example switched off');
  await expect(page.getByText('No apps yet')).toBeVisible();

  // On again: no question, and the app answers at once.
  await page.goto('/hub/admin/apps/example');
  await state(page, 'Example', 'app details switched off');
  await page.getByRole('switch', { name: 'Switched on' }).click();
  await expect(page.getByRole('switch', { name: 'Switched on' })).toHaveAttribute('aria-checked', 'true');
  const on = await page.goto('/example/');
  expect(on?.status()).toBe(200);
  await state(page, 'Example', 'example app switched on again');
});

/** `PUT /api/v1/admin/<what>` from the administrator's page. */
async function adminPut(page: Page, what: 'maintenance' | 'banner', body: unknown): Promise<void> {
  const status = await page.evaluate(
    async ([what, body]) => {
      const r = await fetch(`/api/v1/admin/${what}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify(body),
      });
      return r.status;
    },
    [what, body] as const,
  );
  expect(status, `PUT admin/${what}`).toBe(200);
}

test('maintenance mode and the banner in the hub and in the example app', async ({ browser }) => {
  const adminPage = await newPage(
    await newContext(browser, { view: 'desktop', theme: 'dark' }, need(admin.state, 'session')),
  );
  await adminPage.goto('/hub/start');
  await state(adminPage, 'Hello, Alex', 'home page before maintenance');
  await adminPut(adminPage, 'banner', {
    on: true,
    title: { en: 'New: Calendar', de: 'Neu: Kalender' },
    text: { en: 'Plan together.' },
    link: 'https://example.com/calendar',
    tone: 'soft',
    icon: 'ti-calendar-event',
    closable: true,
  });
  // Maintenance mode from its page: on after the confirmation, with the notice typed before.
  await adminPage.goto('/hub/admin/maintenance');
  await state(adminPage, 'Maintenance', 'maintenance page');
  await adminPage.getByRole('textbox', { name: 'Notice in English' }).fill('New disks for the server.');
  const toggle = adminPage.getByRole('switch', { name: 'Administrators only' });
  await toggle.click();
  const dialog = adminPage.getByRole('alertdialog', { name: 'Turn on maintenance mode?' });
  await expect(dialog).toBeVisible();
  await expectAccessible(adminPage, 'maintenance confirmation');
  await dialog.getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  // On that page the bar names it without "Manage".
  const own = adminPage.getByRole('region', { name: 'Notices' });
  await expect(own).toContainText('Maintenance mode is on');
  await expect(own.getByRole('link', { name: 'Manage' })).toHaveCount(0);
  await expectAccessible(adminPage, 'maintenance mode on');
  // A backup of the hub's database: in the list at once (next to an automatic one the job may have made by now),
  // downloaded as a file, and restorable in maintenance mode.
  await adminPage.getByRole('button', { name: 'Back up now' }).click();
  const backups = adminPage.getByRole('list', { name: 'Backups' });
  const manual = backups.getByRole('listitem').filter({ hasText: 'Manual' });
  await expect(manual).toHaveCount(1);
  const [download] = await Promise.all([
    adminPage.waitForEvent('download'),
    manual.getByRole('link', { name: /^Download the backup of / }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^roedy-hub-\d{8}T\d{6}Z-manual-[0-9A-Z]{26}\.tar\.gz$/);
  await expect(manual.getByRole('button', { name: /^Restore the backup of / })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expectAccessible(adminPage, 'backups in maintenance mode');

  // The administrator works on, in the hub and in the app, with both notices on top (the app under its strict CSP).
  const app = await adminPage.goto('/example/');
  expect(app?.status()).toBe(200);
  await expect(adminPage.getByText(`Signed in as ${admin.name}`)).toBeVisible();
  const notices = adminPage.getByRole('region', { name: 'Notices' });
  await expect(notices.getByRole('listitem')).toHaveCount(2);
  await expect(notices).toContainText('Maintenance mode is on');
  await expect(notices.getByRole('link', { name: 'Manage' })).toHaveAttribute('href', '/hub/admin/maintenance');
  await expect(notices).toContainText('New: Calendar');
  await expect(notices.getByRole('link', { name: 'Learn more' })).toHaveAttribute('target', '_blank');
  await expectAccessible(adminPage, 'notice bar in the example app');
  // Closed, the banner stays closed until it changes; maintenance mode cannot be closed.
  await notices.getByRole('button', { name: 'Close notice' }).click();
  await expect(notices.getByRole('listitem')).toHaveCount(1);
  await adminPage.goto('/hub/start');
  await state(adminPage, 'Hello, Alex', 'home page in maintenance mode');
  await expect(adminPage.getByRole('region', { name: 'Notices' }).getByRole('listitem')).toHaveCount(1);

  // Everyone else: the maintenance page, in the app and in the hub, with the notice; the session stays.
  const memberContext = await newContext(browser, { view: 'mobile', theme: 'light' }, need(member.state, 'session'));
  const memberPage = await newPage(memberContext);
  const refused = await memberPage.goto('/example/');
  expect(refused?.status()).toBe(503);
  await state(memberPage, 'Down for maintenance', 'maintenance page of the gateway');
  await expect(memberPage.getByText('New disks for the server.')).toBeVisible();
  // The notice bar above both maintenance pages has the banner alone: the notice is the card's.
  const memberNotices = memberPage.getByRole('region', { name: 'Notices' });
  await expect(memberNotices).toContainText('New: Calendar');
  await expect(memberNotices.getByRole('listitem')).toHaveCount(1);
  await memberPage.goto('/hub/account/profile');
  await state(memberPage, 'Down for maintenance', 'maintenance page of the hub');
  await expect(memberPage.getByText('New disks for the server.')).toBeVisible();
  await expect(memberNotices).toContainText('New: Calendar');
  await expect(memberNotices.getByRole('listitem')).toHaveCount(1);
  await expect(memberPage.getByRole('button', { name: 'Sign out' })).toBeVisible();
  // Guests see it on the sign-in.
  const guest = await newPage(await newContext(browser, { view: 'desktop', theme: 'light' }));
  await guest.goto('/login');
  await state(guest, 'Welcome back', 'sign-in in maintenance mode');
  await expect(guest.getByRole('region', { name: 'Notices' })).toContainText('Maintenance');

  // Off: the member goes on without signing in again.
  await adminPut(adminPage, 'maintenance', { on: false });
  await adminPut(adminPage, 'banner', { on: false });
  await memberPage.goto('/hub/start');
  await state(memberPage, 'Hello, Sam', 'home page after maintenance');
  await expect(memberPage.getByRole('region', { name: 'Notices' })).toBeHidden();
});

// Each page state once more in every view and theme (the flows above run in one each).
for (const look of LOOKS) {
  test(`page states on ${look.view} in ${look.theme}`, async ({ browser }) => {
    const guest = await newPage(await newContext(browser, look));
    await guest.goto('/login');
    await state(guest, 'Welcome back', `sign-in ${look.view} ${look.theme}`);

    const page = await newPage(await newContext(browser, look, need(admin.state, 'session')));
    for (const [path, heading] of [
      ['/hub/start', 'Hello, Alex'],
      ['/hub/start/notifications', 'Notifications'],
      ['/hub/admin/apps', 'Apps'],
      ['/hub/admin/apps/example', 'Example'],
      ['/hub/admin/apps/hub', 'Roedy Hub'],
      ['/hub/admin/users', 'Users'],
      ['/hub/admin/security', 'Security'],
      ['/hub/account/appearance', 'Appearance'],
      ['/hub/account/language', 'Language & region'],
      ['/hub/account/general', 'General'],
      // Account and Administration live under /hub only.
      ['/settings', 'Page not found'],
      ['/settings/profile', 'Page not found'],
      ['/admin', 'Page not found'],
      ['/admin/users', 'Page not found'],
      ['/example/', 'Example'],
    ] as const) {
      await page.goto(path);
      await state(page, heading, `${path} ${look.view} ${look.theme}`);
    }

    const denied = await newPage(await newContext(browser, look, need(member.state, 'member session')));
    await denied.goto('/example/');
    await state(denied, 'No access to this app', `403 ${look.view} ${look.theme}`);
  });
}

/** A passkey as Chromium's virtual authenticator holds it (`WebAuthn.Credential`). */
interface VirtualPasskey {
  credentialId: string;
  isResidentCredential: boolean;
  rpId?: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
}

/** The administrator's passkey as the virtual authenticator holds it (with its counter, which only rises). */
let adminPasskey: VirtualPasskey | undefined;

/**
 * Chromium's virtual authenticator for `page`: it answers WebAuthn like a platform authenticator with user
 * verification, holding `credential` if given; `credentials()` reads its passkeys back (the counter rose). It also
 * answers the email field's autofill request (conditional mediation) at once with the passkey it holds, as if the
 * user picked it, unless `autofill` is false: then the page sees a browser without autofill for passkeys.
 */
async function authenticator(
  context: BrowserContext,
  page: Page,
  { credential, autofill = true }: { credential?: VirtualPasskey; autofill?: boolean } = {},
) {
  if (!autofill) {
    await page.addInitScript(() => {
      Object.defineProperty(PublicKeyCredential, 'isConditionalMediationAvailable', {
        value: () => Promise.resolve(false),
      });
    });
  }
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  if (credential) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  return {
    async credentials(): Promise<VirtualPasskey[]> {
      return (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
    },
  };
}

test('adding a passkey in Account › Security with a virtual authenticator', async ({ browser }) => {
  // The passkey's relying party is the host of ROEDY_PUBLIC_URL: WebAuthn refuses an IP address there.
  expect(isIP(new URL(env.url).hostname.replace(/^\[|\]$/g, '')), 'RP ID of the e2e hub').toBe(0);
  const app = need(admin.app, 'authenticator app');
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const page = await newPage(context);
  const device = await authenticator(context, page);

  await page.goto('/hub/account/security');
  await state(page, 'Security', 'security without passkeys');
  await page.getByRole('link', { name: 'Add passkey' }).click();
  await focused(page.locator('#st-f-pkname'));
  await page.locator('#st-f-pkname').fill('Work laptop');
  await page.locator('#st-f-pkpw').fill(admin.password);
  await page.locator('#st-f-pkcode').fill(await app.next());
  await expectAccessible(page, 'add passkey');
  await button(page, 'Create passkey').click();
  await expect(page.getByText('Only on one device · Added just now')).toBeVisible();
  await expect(page.getByText('Work laptop', { exact: true })).toBeVisible();
  await expectAccessible(page, 'security with a passkey');
  const credentials = await device.credentials();
  expect(credentials).toHaveLength(1);
  expect(credentials[0]?.isResidentCredential).toBe(true);
  adminPasskey = credentials[0];

  // Still there after a reload: stored on the server, with the date it was added.
  await page.reload();
  await expect(page.getByText(/^Only on one device · added on /)).toBeVisible();

  // The bell tells about it, with the hub's entry and the topic where an app's notification names the app.
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const notice = page.getByRole('dialog', { name: 'Notifications' }).getByRole('listitem');
  await expect(notice.filter({ hasText: 'Passkey added' }).getByText('Account · Security')).toBeVisible();
  await expectAccessible(page, 'bell with a notice of the hub');
});

test('signing in with the passkey: autofill, a fresh sign-in and the button', async ({ browser }) => {
  // Signed out: a browser that holds the administrator's passkey and no session.
  const context = await newContext(browser, { view: 'mobile', theme: 'dark' });
  const page = await newPage(context);
  const device = await authenticator(context, page, { credential: need(adminPasskey, 'passkey') });
  // The email field offers the passkey in its autofill list; picked, the passkey alone signs in: no address, no
  // password, no code (the account has an authenticator app). Back where the sign-in started.
  const signedIn = page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/passkey'));
  await page.goto('/hub/admin/apps');
  expect((await signedIn).status()).toBe(200);
  await expect(page).toHaveURL(`${env.url}/hub/admin/apps`);
  await state(page, 'Apps', 'apps after the passkey from the autofill list');

  // A fresh sign-in (reauth=1) of the same account confirms it with the passkey and keeps the session.
  const cookie = async () => (await context.cookies()).find((c) => c.name === '__Host-roedy_hub_session')?.value;
  const session = await cookie();
  await page.goto('/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity');
  await state(page, 'Enter your password', 'fresh sign-in with a passkey');
  await page.getByRole('button', { name: 'Use a passkey instead' }).click();
  await expect(page).toHaveURL(`${env.url}/hub/account/security`);
  await state(page, 'Security', 'security after a fresh sign-in');
  expect(await cookie()).toBe(session);
  await expect(page.getByText('Work laptop', { exact: true })).toBeVisible();
  await expect(page.getByText(/Used today/)).toBeVisible();

  // A browser without autofill for passkeys: the button under “or”.
  const other = await newContext(browser, { view: 'desktop', theme: 'light' });
  const signIn = await newPage(other);
  const second = await authenticator(other, signIn, {
    credential: need((await device.credentials())[0], 'passkey after the sign-in'),
    autofill: false,
  });
  await signIn.goto('/login');
  await state(signIn, 'Welcome back', 'sign-in with the passkey button');
  await expect(signIn.locator('#si-login')).toHaveAttribute('autocomplete', 'username webauthn');
  await signIn.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(signIn).toHaveURL(`${env.url}/hub/start`);
  await state(signIn, 'Hello, Alex', 'home after the passkey button');
  adminPasskey = (await second.credentials())[0];
});

test('removing the passkey in Account › Security; it no longer signs in', async ({ browser }) => {
  const app = need(admin.app, 'authenticator app');
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  const page = await newPage(context);
  await page.goto('/hub/account/security');
  await state(page, 'Security', 'security with a used passkey');
  await button(page, 'Remove passkey “Work laptop”').click();
  await focused(page.locator('#st-f-pkrmpw'));
  await page.locator('#st-f-pkrmpw').fill(admin.password);
  await page.locator('#st-f-pkrmcode').fill(await app.next());
  await expectAccessible(page, 'remove passkey');
  await button(page, 'Remove').click();
  await expect(page.getByText('Work laptop', { exact: true })).toBeHidden();
  await expect(
    page.getByText('Sign in without a password from now on – faster, and safe from phishing.'),
  ).toBeVisible();

  // The browser still holds it, the hub no longer knows it: the sentence points to address and password.
  const signedOut = await newContext(browser, { view: 'desktop', theme: 'light' });
  const signIn = await newPage(signedOut);
  await authenticator(signedOut, signIn, { credential: need(adminPasskey, 'passkey'), autofill: false });
  await signIn.goto('/login');
  await state(signIn, 'Welcome back', 'sign-in before the unknown passkey');
  await signIn.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(signIn.locator('#si-pk-msg')).toHaveText(
    'This passkey isn’t known to Roedy Hub. Sign in with your email address and password.',
  );
  await expect(signIn).toHaveURL(/\/login$/);
  await expectAccessible(signIn, 'unknown passkey');
});

test('sign-out closes the streams and clears the site data', async ({ browser }) => {
  const context = await newContext(browser, { view: 'desktop', theme: 'light' }, need(admin.state, 'session'));
  // An open SSE stream and WebSocket in the app …
  const app = await newPage(context);
  await app.goto('/example/');
  await expect(app.getByText(`Signed in as ${admin.name}`)).toBeVisible();
  await app.evaluate(
    () =>
      new Promise<void>((resolve) => {
        // The phase in which each stream ended: only an end after the sign-out started counts.
        const w = window as unknown as { phase: string; ended: { sse: string; ws: string } };
        w.phase = 'before sign-out';
        w.ended = { sse: 'open', ws: 'open' };
        // An endless stream; the first end counts (EventSource would connect again, then without identity).
        const sse = new EventSource('/example/sse?count=0&interval_ms=500');
        sse.onerror = () => {
          w.ended.sse = w.phase;
          sse.close();
        };
        const ws = new WebSocket(`wss://${location.host}/example/ws`);
        ws.onclose = () => (w.ended.ws = w.phase);
        let open = 0;
        const opened = () => ++open === 2 && resolve();
        sse.addEventListener('tick', opened, { once: true });
        ws.onopen = opened;
      }),
  );

  // … then the sign-out on the hub's page in another tab.
  const hub = await newPage(context);
  await hub.goto('/hub/start');
  await state(hub, 'Hello, Alex');
  await hub.getByRole('banner').getByRole('button', { name: admin.name }).click();
  await expectAccessible(hub, 'account menu');
  // Both streams still open right before the sign-out.
  expect(await app.evaluate(() => (window as unknown as { ended: unknown }).ended)).toEqual({
    sse: 'open',
    ws: 'open',
  });
  await app.evaluate(() => ((window as unknown as { phase: string }).phase = 'sign-out'));
  const loggedOut = hub.waitForResponse((r) => r.url().endsWith('/api/v1/auth/logout'));
  await hub.getByRole('button', { name: 'Sign out' }).click();
  const response = await loggedOut;
  expect(response.status()).toBe(204);
  // `headers()` leaves out security-related headers.
  expect((await response.allHeaders())['clear-site-data']).toBe('"cache", "storage"');
  await expect(hub).toHaveURL(/\/login$/);
  await state(hub, 'Welcome back', 'sign-in after sign-out');
  expect((await context.cookies()).map((c) => c.name)).not.toContain('__Host-roedy_hub_session');

  // The hub ended the session's stream and WebSocket to the app at once.
  await expect
    .poll(() => app.evaluate(() => (window as unknown as { ended: unknown }).ended), { timeout: 5000 })
    .toEqual({ sse: 'sign-out', ws: 'sign-out' });
  // The app gets no identity any more: its page is public, `whoami` is not (contract § 5.1).
  await app.reload();
  await expect(app.getByText('Not signed in', { exact: true })).toBeVisible();
  expect(await app.evaluate(async () => (await fetch('/example/whoami')).status)).toBe(401);
});
