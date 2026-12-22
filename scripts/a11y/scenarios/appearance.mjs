// Account › Appearance: the system's colour scheme (so the light and the dark run each show it), light and dark
// chosen, large text compact without animations, small text comfortable, "Saved" after a choice, saving failed,
// "No connection" over the page, and the page in German. There is no accent to choose: the page is in Account's
// orchid, also for an account that stored an accent earlier. The defaults and German also on the laptop (one column
// beside the full sidebar), the narrow desktop and a phone of 360 px.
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
  /** "Large" picked: the server answers as `answer` says. */
  const pick = async (page) => {
    await ready(page);
    await page.getByRole('radio', { name: 'Large', exact: true }).first().click();
  };
  return [
    { id: 'appearance', ...at({}, {}, ALL), prepare: ready },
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
        await pick(page);
        await page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor();
      },
    },
    {
      id: 'appearance save failed',
      ...at({}, { 'PUT settings': { status: 500, body: { error: 'internal' } } }),
      prepare: async (page) => {
        await pick(page);
        await page.locator('.toast[role="alert"]').first().waitFor();
        await chosen('Medium')(page);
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
      prepare: (page) => page.getByRole('radiogroup', { name: 'Farbschema' }).first().waitFor(),
    },
  ];
};
