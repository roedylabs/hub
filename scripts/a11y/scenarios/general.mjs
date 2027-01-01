import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { HOME_APPS, ICONS } from '../apps-data.mjs';

// Account › General: the defaults, everything switched, "Saved" after a choice, saving failed, and the page in German
// ("No connection" over it: `account-offline.mjs`). The defaults and German also on the laptop (one column beside the
// full sidebar), the narrow desktop and a phone of 360 px. Under the settings where the source code is, of the hub and
// of the user's apps (Notes does not say it), of the hub alone, and with a changed hub and apps whose names and
// licenses are as long as they may be, on hosts that hardly break, in "Large" and down to a window of 320 px. A
// scenario fails when a setting does not show the value it has to, when the source code of an app is missing or leads
// elsewhere, or when a text of it, a segment or the toast's one line is cut off.
export default ({ mock, CONFIG }) => {
  const path = '/hub/account/general';
  const ALL = ['desktop', 'laptop', 'narrow', 'mobile', 'small'];
  const settings = (patch) => ({ lang: 'en', mode: null, ...patch });
  const appsOf = (apps) => ({ 'GET apps': { body: { apps } } });
  const at = (patch = {}, more = {}, views = undefined) => ({
    path,
    accent: 'orchid',
    ...(views ? { views } : {}),
    opts: mock({
      signedIn: true,
      routes: {
        ...ICONS,
        ...appsOf(HOME_APPS),
        'GET settings': { body: { version: 1, settings: settings(patch) } },
        ...more,
      },
    }),
  });
  const FAILS = { 'PUT settings': { status: 500, body: { error: 'internal' } } };
  const HUB = { name: 'Roedy Hub', source: CONFIG.source };
  /** The longest names (40 characters) and licenses (100) an app may have, and the longest part of a host (63). */
  const LONG = HOME_APPS.slice(0, 2).map((app, i) => ({
    ...app,
    name: ['Donaudampfschifffahrtsgesellschaftsarchi', 'Archive of the northern shipping company'][i],
    source: {
      url: `https://${['w'.repeat(63), 'source-code.department-of-development.branch-office-north'][i]}.example.com/app`,
      license: `LicenseRef-${['Schifffahrtsgesellschaft', 'With-Additional-Terms-'][i].repeat(5)}`.slice(0, 100),
    },
  }));
  const CHANGED = { url: `https://${'m'.repeat(63)}.example.com/hub`, license: 'AGPL-3.0' };

  /** The page in `lang`, with the undo period (in seconds) and the switches as given, by default as they start. */
  const holds = async (page, { lang = 'en', undo = 5, confirm = true, keys = true, devm = false } = {}) => {
    await page.locator(`html[lang="${lang}"]`).waitFor({ state: 'attached' });
    await page
      .locator('[aria-labelledby="st-l-undo"]')
      .getByRole('radio', { name: `${undo} s`, exact: true, checked: true })
      .waitFor();
    for (const [id, on] of Object.entries({ confirm, keys, devm }))
      await page.locator(`[role="switch"][aria-labelledby="st-l-${id}"][aria-checked="${on}"]`).waitFor();
  };
  /** Under the settings a link to the source code of each of `apps`, in their order, and to no other. */
  const leads = async (page, { lang = 'en', apps = [HUB, ...HOME_APPS] } = {}) => {
    const t = { en, de }[lang];
    const wanted = apps
      .filter((app) => app.source)
      .map((app) => `${t.apps_source_open.replace('{name}', app.name)}: ${app.source.url}`);
    const links = page.getByRole('region', { name: t.general_source, exact: true }).getByRole('link');
    await links.nth(wanted.length - 1).waitFor();
    const found = await links.evaluateAll((all) => all.map((a) => `${a.getAttribute('aria-label')}: ${a.href}`));
    if (found.join() !== wanted.join()) throw new Error(`general.mjs: ${found.join(', ')}`);
  };
  /** The segments, the toast and the source code are there in full. */
  const whole = async (page) => {
    const cut = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll('.seg [role="radio"], .toast .text, [id^="st-l-src"], [id^="st-d-src"]')]
        .filter((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0)
        .map((el) => el.textContent.trim());
    });
    if (cut.length) throw new Error(`cut off: ${cut.join(', ')}`);
  };
  const shown = (state) => async (page) => {
    await holds(page, state);
    await leads(page, state);
    await whole(page);
  };
  const choose = (page, undo) => page.getByRole('radio', { name: `${undo} s`, exact: true }).click();
  const failing = (lang) => async (page) => {
    await holds(page, { lang });
    await choose(page, 10);
    await page.locator('.toast[role="alert"]').first().waitFor();
    // Back to the saved period.
    await shown({ lang })(page);
  };
  return [
    { id: 'general', ...at({}, {}, ALL), prepare: shown() },
    { id: 'general german', ...at({ lang: 'de' }, {}, ALL), prepare: shown({ lang: 'de' }) },
    { id: 'general without apps', ...at({}, appsOf([]), ALL), prepare: shown({ apps: [HUB] }) },
    {
      id: 'general without apps german',
      ...at({ lang: 'de' }, appsOf([])),
      prepare: shown({ lang: 'de', apps: [HUB] }),
    },
    {
      id: 'general long names',
      ...at(
        { font_size: 'large' },
        { ...appsOf(LONG), 'GET public/config': { body: { ...CONFIG, source: CHANGED } } },
        [...ALL, 'tiny'],
      ),
      prepare: shown({ apps: [{ ...HUB, source: CHANGED }, ...LONG] }),
    },
    {
      id: 'general switched',
      ...at({ confirm_delete: false, undo_delay: 10, shortcuts: false, developer: true }),
      prepare: shown({ undo: 10, confirm: false, keys: false, devm: true }),
    },
    {
      id: 'general saved',
      ...at({}, { 'PUT settings': { body: { version: 2, settings: settings({ undo_delay: 10 }) } } }),
      prepare: async (page) => {
        await holds(page);
        await choose(page, 10);
        await page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor();
        await shown({ undo: 10 })(page);
      },
    },
    { id: 'general save failed', ...at({}, FAILS), prepare: failing() },
    { id: 'general save failed german', ...at({ lang: 'de' }, FAILS, ['mobile', 'small']), prepare: failing('de') },
  ];
};
