// Account › General: the defaults, everything switched, "Saved" after a choice, saving failed, and the page in German
// ("No connection" over it: `account-offline.mjs`). The defaults and German also on the laptop (one column beside the
// full sidebar), the narrow desktop and a phone of 360 px. A scenario fails when a setting does not show the value it
// has to, or when a segment or the toast's one line is cut off.
export default ({ mock }) => {
  const path = '/hub/account/general';
  const ALL = ['desktop', 'laptop', 'narrow', 'mobile', 'small'];
  const settings = (patch) => ({ lang: 'en', mode: null, ...patch });
  const at = (patch = {}, more = {}, views = undefined) => ({
    path,
    accent: 'orchid',
    ...(views ? { views } : {}),
    opts: mock({
      signedIn: true,
      routes: { 'GET settings': { body: { version: 1, settings: settings(patch) } }, ...more },
    }),
  });
  const FAILS = { 'PUT settings': { status: 500, body: { error: 'internal' } } };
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
  /** The segments and the toast are there in full. */
  const whole = async (page) => {
    const cut = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll('.seg [role="radio"], .toast .text')]
        .filter((el) => el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent.trim());
    });
    if (cut.length) throw new Error(`cut off: ${cut.join(', ')}`);
  };
  const shown = (state) => async (page) => {
    await holds(page, state);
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
