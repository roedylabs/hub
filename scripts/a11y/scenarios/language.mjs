// Account › Language & region: each language ("System" in an English and a German browser), a member with a country,
// formats and a time zone of their own, each menu open (the country's at its last choice, the time zone's with one that
// is none of its choices on top), "Saved" after a choice and after switching the automatic time zone off, saving
// failed, the language switched on the page, settings that did not load, the notice bar above the page, and the page in
// German ("No connection" over it: `account-offline.mjs`). The defaults also on the laptop (one column beside the full
// sidebar), the narrow desktop and a phone of 360 px. A scenario fails when a name, a value, an example, an option or
// the toast's one line is cut off, or when an open menu reaches out of the window. The clock stands at 12:58 on a day
// in July: the longest time and the longest names of the zones (summer time).
export default ({ mock, underBar, BANNER, SESSION }) => {
  const path = '/hub/account/language';
  const ALL = ['desktop', 'laptop', 'narrow', 'mobile', 'small'];
  const PHONES = ['mobile', 'small'];
  const settings = (patch) => ({ lang: 'en', mode: null, ...patch });
  const at = (patch = {}, more = {}, views = undefined) => ({
    path,
    accent: 'orchid',
    ...(views ? { views } : {}),
    before: (page) => page.clock.setFixedTime('2026-07-28T10:58:00Z'),
    opts: mock({
      signedIn: true,
      routes: { 'GET settings': { body: { version: 1, settings: settings(patch) } }, ...more },
    }),
  });
  const member = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  // The longest names among the choices, and formats other than the country's.
  const OWN = {
    region: 'GB',
    date_format: 'iso',
    time_format: '12h',
    week_start: 'saturday',
    number_format: '1\u00a0234,56',
    time_zone_auto: false,
    time_zone: 'Europe/Athens',
  };
  const FAR = { time_zone_auto: false, time_zone: 'America/Argentina/ComodRivadavia' };
  const US = { region: 'US', time_zone_auto: false, time_zone: 'America/New_York' };
  const stored = (patch) => ({ 'PUT settings': { body: { version: 2, settings: settings(patch) } } });
  const FAILS = { 'PUT settings': { status: 500, body: { error: 'internal' } } };

  /** Every name, value, example and option is there in full, and an open menu inside the window. */
  const whole = async (page) => {
    const wrong = await page.evaluate(async () => {
      await document.fonts.ready;
      const texts = '.lang .name, .lang .sub, .preview dt span, .preview dd, .pick .val, .olbl, .osub, .toast .text';
      const cut = [...document.querySelectorAll(texts)]
        .filter((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0)
        .map((el) => el.textContent.trim());
      const out = [...document.querySelectorAll('.pick [role="listbox"]')]
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.left < 0 || box.right > innerWidth)
        .map((box) => `the menu from ${box.left} to ${box.right}px`);
      return [...cut, ...out];
    });
    if (wrong.length) throw new Error(`cut off: ${wrong.join(', ')}`);
  };
  const ready = (page, name = 'Language') => page.getByRole('radiogroup', { name, exact: true }).first().waitFor();
  const shown = (name) => async (page) => {
    await ready(page, name);
    await whole(page);
  };
  const menu = (page, id) => page.locator(`#st-pk-${id}-b`);
  const opened = (id, name) => async (page) => {
    await ready(page, name);
    await menu(page, id).click();
    await page.getByRole('option', { selected: true }).first().waitFor();
    await whole(page);
  };
  const pick = async (page, id, option) => {
    await menu(page, id).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const saved = (page) => page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor();
  const failed = (page) => page.locator('.toast[role="alert"]').first().waitFor();
  const holds = (page, id, text) => menu(page, id).filter({ hasText: text }).waitFor();

  return [
    { id: 'language', ...at({}, {}, ALL), prepare: shown() },
    { id: 'language system', ...at({ lang: 'system' }, {}, ['desktop', 'mobile', 'small']), prepare: shown() },
    { id: 'language system german', ...at({ lang: 'system' }), locale: 'de-DE', prepare: shown('Sprache') },
    { id: 'language german', ...at({ lang: 'de' }, {}, ALL), prepare: shown('Sprache') },
    {
      id: 'language member own',
      ...at(OWN, { 'GET session': { body: member } }, ALL),
      prepare: async (page) => {
        await shown()(page);
        // Chosen, not dropped as unknown ("Automatic" nowhere), and the time is the one in Athens.
        for (const [id, text] of [
          ['country', 'United Kingdom'],
          ['tz', 'Athens, Helsinki, Kyiv (EEST)'],
          ['date', '2026-07-28'],
          ['time', '12-hour · 1:58 PM'],
          ['week', 'Saturday'],
          ['num', '12\u00a0345,67'],
        ])
          await menu(page, id).getByText(text, { exact: true }).waitFor();
      },
    },
    { id: 'language own german', ...at({ lang: 'de', ...OWN }, {}, ['laptop', ...PHONES]), prepare: shown('Sprache') },
    { id: 'language menu country', ...at(US), prepare: opened('country') },
    { id: 'language menu zone', ...at(FAR), prepare: opened('tz') },
    { id: 'language menu date', ...at(), prepare: opened('date') },
    { id: 'language menu time', ...at({ time_format: '12h' }), prepare: opened('time') },
    { id: 'language menu week', ...at(), prepare: opened('week') },
    { id: 'language menu numbers', ...at(OWN), prepare: opened('num') },
    {
      id: 'language menu zone german',
      ...at({ lang: 'de', ...FAR }, {}, PHONES),
      prepare: opened('tz', 'Sprache'),
    },
    { id: 'language menu time german', ...at({ lang: 'de' }, {}, PHONES), prepare: opened('time', 'Sprache') },
    {
      id: 'language saved',
      ...at({}, stored({ region: 'US' })),
      prepare: async (page) => {
        await ready(page);
        await pick(page, 'country', 'United States');
        await saved(page);
        await holds(page, 'date', 'Automatic (07/28/2026)');
        await whole(page);
      },
    },
    {
      id: 'language zone free',
      ...at({}, stored({ time_zone_auto: false })),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('switch', { name: 'Set time zone automatically' }).click();
        await saved(page);
        await page.locator('#st-pk-tz-b:not([aria-disabled])').waitFor();
        await whole(page);
      },
    },
    {
      id: 'language save failed',
      ...at({}, FAILS),
      prepare: async (page) => {
        await ready(page);
        await pick(page, 'time', '12-hour · 12:58 PM');
        await failed(page);
        await holds(page, 'time', 'Automatic (24-hour · 12:58)');
        await whole(page);
      },
    },
    {
      id: 'language switched',
      ...at({}, stored({ lang: 'de' })),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('radio', { name: 'Deutsch' }).first().click();
        await shown('Sprache')(page);
      },
    },
    {
      id: 'language settings missing',
      ...at({}, { 'GET settings': { status: 500, body: { error: 'internal' } } }),
      prepare: async (page) => {
        await ready(page);
        await pick(page, 'country', 'Austria');
        await holds(page, 'date', 'Automatic (28.07.2026)');
        await whole(page);
      },
    },
    {
      id: 'language under the notice bar',
      ...at({}, { 'GET notices': { body: { maintenance: null, banner: BANNER } } }),
      prepare: async (page) => {
        await shown()(page);
        await underBar(page);
      },
    },
  ];
};
