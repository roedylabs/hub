// Account › Appearance: the system's colour scheme (so the light and the dark run each show it), light and dark
// chosen, large text compact without animations, small text comfortable, "Saved" after a choice, saving failed,
// "No connection" over the page, and the page in German. There is no accent to choose: the page is in Account's
// orchid, also for an account that stored an accent earlier. The defaults and German also on the laptop (one column
// beside the full sidebar), the narrow desktop and a phone of 360 px. A scenario fails when the name of a scheme, a
// segment or the toast's one line is cut off.
export default ({ mock }) => {
  const path = '/hub/account/appearance';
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
  const chosen = (name) => (page) => page.getByRole('radio', { name, exact: true, checked: true }).first().waitFor();
  const ready = (page) => page.getByRole('radiogroup', { name: 'Color scheme' }).first().waitFor();
  const readyInGerman = (page) => page.getByRole('radiogroup', { name: 'Farbschema' }).first().waitFor();
  const choose = (page, name) => page.getByRole('radio', { name, exact: true }).first().click();
  const FAILS = { 'PUT settings': { status: 500, body: { error: 'internal' } } };
  const failed = (page) => page.locator('.toast[role="alert"]').first().waitFor();
  /** The names of the schemes, the segments and the toast are there in full. */
  const whole = async (page) => {
    const cut = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll('.modes .label, .seg [role="radio"], .toast .text')]
        .filter((el) => el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent.trim());
    });
    if (cut.length) throw new Error(`cut off: ${cut.join(', ')}`);
  };
  return [
    {
      id: 'appearance',
      ...at({}, {}, ALL),
      prepare: async (page) => {
        await ready(page);
        await whole(page);
      },
    },
    { id: 'appearance light', ...at({ mode: 'light' }), prepare: chosen('Light') },
    { id: 'appearance dark', ...at({ mode: 'dark' }), prepare: chosen('Dark') },
    {
      id: 'appearance large compact',
      ...at({ accent: 'sage', font_size: 'large', density: 'compact', animations: false }),
      prepare: chosen('Large'),
    },
    {
      id: 'appearance small comfortable',
      ...at({ font_size: 'small', density: 'comfortable' }, {}, ['desktop', 'mobile', 'small']),
      prepare: chosen('Comfortable'),
    },
    {
      id: 'appearance saved',
      ...at({}, { 'PUT settings': { body: { version: 2, settings: settings({ font_size: 'large' }) } } }),
      prepare: async (page) => {
        await ready(page);
        await choose(page, 'Large');
        await page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor();
        await whole(page);
      },
    },
    {
      id: 'appearance save failed',
      ...at({}, FAILS),
      prepare: async (page) => {
        await ready(page);
        await choose(page, 'Large');
        await failed(page);
        await chosen('Medium')(page);
        await whole(page);
      },
    },
    {
      id: 'appearance no connection',
      ...at(),
      prepare: async (page) => {
        await ready(page);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog', { name: 'No connection' }).waitFor();
      },
    },
    {
      id: 'appearance german',
      ...at({ lang: 'de' }, {}, ALL),
      prepare: async (page) => {
        await readyInGerman(page);
        await whole(page);
      },
    },
    {
      id: 'appearance save failed german',
      ...at({ lang: 'de' }, FAILS, ['mobile', 'small']),
      prepare: async (page) => {
        await readyInGerman(page);
        await choose(page, 'Groß');
        await failed(page);
        await whole(page);
      },
    },
  ];
};
