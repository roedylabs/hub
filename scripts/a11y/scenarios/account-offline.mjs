// "No connection" over every page of Account, in Account's own words: each page as its own scenario has it, then the
// connection gone. Profile, Security, Notifications, Log, Language & region and General (Appearance: `appearance.mjs`),
// the phone's list of the settings, and the message in German.
import general from './general.mjs';
import language from './language.mjs';
import log from './log.mjs';
import notifications from './notifications.mjs';
import profile from './profile.mjs';
import security from './security.mjs';

export default (helpers) => {
  const { mock } = helpers;
  /** The page's own first scenario, with the connection gone once it is there. */
  const offline = (module, id) => {
    const base = module(helpers).find((s) => s.id === id);
    if (!base) throw new Error(`account-offline.mjs: no scenario "${id}"`);
    return {
      ...base,
      id: `${id} no connection`,
      views: ['desktop', 'mobile'],
      accent: 'orchid',
      prepare: async (page) => {
        await base.prepare?.(page);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog', { name: 'No connection' }).waitFor();
      },
    };
  };
  return [
    offline(profile, 'profile'),
    offline(security, 'security'),
    offline(notifications, 'notifications'),
    offline(log, 'log'),
    offline(language, 'language'),
    offline(general, 'general'),
    {
      id: 'account list no connection',
      path: '/hub/account',
      views: ['mobile', 'small'],
      accent: 'orchid',
      opts: mock({ signedIn: true }),
      prepare: async (page) => {
        await page.locator('main .index').first().waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog', { name: 'No connection' }).waitFor();
      },
    },
    {
      id: 'account no connection german',
      path: '/hub/account/appearance',
      accent: 'orchid',
      opts: mock({
        signedIn: true,
        routes: { 'GET settings': { body: { version: 1, settings: { lang: 'de', mode: null } } } },
      }),
      prepare: async (page) => {
        await page.getByRole('radiogroup', { name: 'Farbschema' }).first().waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('alertdialog', { name: 'Keine Verbindung' }).waitFor();
      },
    },
  ];
};
