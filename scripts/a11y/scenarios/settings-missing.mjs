import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };

// Account when the account's settings did not load. In place of Notifications, Appearance, Language & region and
// General "Couldn't load your settings" with "Try again" (Appearance in every view), while it tries again with the
// focus on the button, "No connection" over it, and the page once they are there, with the focus on its heading. On the
// phone's list the four have their names alone. In English and German: without the settings the browser's language. A
// scenario fails when a default shows, or when the message does not fit the window.
export default ({ mock, pending }) => {
  const FAILED = { status: 500, body: { error: 'internal' } };
  const LOADED = { body: { version: 1, settings: { lang: 'en', mode: null } } };
  const ME = { mfa_enabled: true, mfa_required: false, recovery_unused: 9, system_mail_configured: true };
  const PHONES = ['mobile', 'small'];
  const GERMAN = { locale: 'de-DE' };

  /** A page of Account (without one the phone's list), with these answers to `GET settings`. */
  const at = (id, page, answers, more) => ({
    id: `settings missing${id && ` ${id}`}`,
    path: `/hub/account${page && `/${page}`}`,
    accent: 'orchid',
    opts: mock({ signedIn: true, routes: { 'GET settings': answers, 'GET auth/me': { body: ME } } }),
    ...more,
  });

  /** The message alone under the page's heading, and all of it in the window; `t` are the texts of its language. */
  const says =
    (name, t = en) =>
    async (page) => {
      const main = page.locator('main');
      await main.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      const card = main.getByRole('region', { name: t.settings_load_failed, exact: true });
      await card.getByText(t.prof_load_failed_text, { exact: true }).waitFor();
      await card.getByRole('button', { name: t.prof_retry, exact: true }).waitFor();
      const wrong = await main.evaluate((el) => {
        const controls = el.querySelectorAll('button, input, select, a, [role="switch"], [role="radio"]').length;
        const wide = [el, ...el.querySelectorAll('.empty, .empty *')].filter((e) => e.scrollWidth > e.clientWidth + 1);
        const cut = wide.filter((e) => e.clientWidth > 0).map((e) => `${e.localName}.${e.className} is cut off`);
        return controls === 1 ? cut : [...cut, `${controls} controls`];
      });
      if (wrong.length) throw new Error(`settings-missing.mjs: ${wrong.join(', ')}`);
    };

  /** "Try again" by keyboard. A key comes before the focus, too: without one the browser shows no ring. */
  const again = async (page) => {
    await says(en.nav_general)(page);
    await page.keyboard.press('Tab');
    await page.locator('main').getByRole('button', { name: en.prof_retry }).focus();
    await page.keyboard.press('Enter');
  };

  /** The four names alone, and the other lines as ever. */
  const listed =
    (t = en) =>
    async (page) => {
      const row = (name) => page.locator('main .index').getByRole('link', { name });
      await row(new RegExp(`^${t.nav_security}`))
        .getByText(t.settings_sub_mfa_on, { exact: true })
        .waitFor();
      await row(new RegExp(`^${t.nav_log}`))
        .getByText(t.settings_sub_log, { exact: true })
        .waitFor();
      for (const name of [t.nav_notifications, t.nav_appearance, t.nav_language, t.nav_general]) {
        const alone = page.locator('main .index a').filter({ has: page.getByText(name, { exact: true }) });
        await alone.waitFor();
        if (await alone.locator('.sub').count()) throw new Error(`settings-missing.mjs: "${name}" has a line`);
      }
    };

  return [
    at('', 'appearance', FAILED, {
      views: ['desktop', 'laptop', 'narrow', ...PHONES],
      prepare: says(en.nav_appearance),
    }),
    at('notifications', 'notifications', FAILED, { prepare: says(en.nav_notifications) }),
    at('language', 'language', FAILED, { prepare: says(en.nav_language) }),
    at('general', 'general', FAILED, { prepare: says(en.nav_general) }),
    at('german', 'language', FAILED, {
      ...GERMAN,
      views: ['desktop', ...PHONES],
      prepare: says(de.nav_language, de),
    }),
    // The browser's own ring, which counts as 1 px: `focus` would ask for one of the app's.
    at('trying again', 'general', [FAILED, pending], {
      prepare: async (page) => {
        await again(page);
        const busy = page.locator('main').getByRole('button', { name: en.prof_retrying });
        await busy.waitFor();
        const ring = (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none';
        if (!(await busy.evaluate(ring))) throw new Error('settings-missing.mjs: no focus on the button that tries');
      },
    }),
    at('no connection', 'general', FAILED, {
      before: (page) => page.route('**/api/v1/settings', (req) => req.abort('internetdisconnected')),
      prepare: async (page) => {
        await page.getByRole('alertdialog', { name: en.net_title }).waitFor();
        await page.locator('main .empty').getByText(en.settings_load_failed).waitFor();
      },
    }),
    // The focus on the heading, which shows no ring: `focus` would ask for one.
    at('there again', 'general', [FAILED, LOADED], {
      prepare: async (page) => {
        await again(page);
        await page.getByRole('switch', { name: en.general_confirm }).waitFor();
        await page.waitForFunction(() => document.activeElement?.matches('main h1'), null, { timeout: 5000 });
      },
    }),
    at('list', '', FAILED, { views: PHONES, prepare: listed() }),
    at('list german', '', FAILED, { ...GERMAN, views: PHONES, prepare: listed(de) }),
  ];
};
