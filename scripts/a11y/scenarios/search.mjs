import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import { ADMIN_APPS, HOME_APPS, ICONS } from '../apps-data.mjs';

// The header's search in each of its states, in English and in German: the popover under the field on the desktop and
// the narrow desktop, the search screen on the phone. Without text the recent searches, one of them marked, or the
// hint, also with an app chosen as the scope; with text the hits everywhere (an app that does not answer), all hits of
// Start (the hub's entries, the apps and its page Notifications), Account and Admin and those of an app, each chosen
// as the scope, no hits everywhere and in a scope, and the search of a user, who has no Admin. The field says where it
// searches: everywhere, or in the scope. Then the keyboard among the scopes, and the search in Account and
// Administration with the open entry marked – on the phone these two have none.
export default ({ mock, SESSION }) => {
  const hit = (title, detail, path, icon, initials) => ({ title, detail, url: path, icon, initials: initials ?? null });
  const MAIL_HITS = [
    hit('Quarterly figures from Sam', 'Sam Rivera · 10:42', '/mail/m/1', 'mail'),
    hit('Re: Holiday planning', 'Sam Rivera · Nov 9', '/mail/m/2', 'mail'),
    hit('Sam Rivera', 'sam@example.com', '/mail/c/3', null, 'SR'),
  ];
  const asUser = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const answers = (lang, state) => ({
    ...ICONS,
    'GET apps': { body: { apps: HOME_APPS } },
    'GET admin/apps': { body: { apps: ADMIN_APPS } },
    'GET settings': { body: { version: 1, settings: { lang, mode: null } } },
    ...(state.user ? { 'GET session': { body: asUser } } : {}),
    'GET search/mail': { body: state.mail ? { results: MAIL_HITS, total: 7 } : { results: [], total: 0 } },
    'GET search/calendar': state.late
      ? { status: 503, body: { error: 'app_unavailable' } }
      : { body: { results: [], total: 0 } },
  });
  const fit = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
  const phone = (page) => page.viewportSize().width < 640;

  /** Opens the search of `page` – the field on the desktop, the tab "Search" on the phone – and shows `state`. */
  const show = async (page, m, state) => {
    await page.locator(`html[lang="${m === de ? 'de' : 'en'}"]`).waitFor({ state: 'attached' });
    await page.evaluate(
      ([user, items]) => localStorage.setItem('roedy.hub.recent-searches', JSON.stringify({ user, items })),
      [SESSION.user.id, state.recent ?? []],
    );
    const field = page.getByRole('combobox', { name: m.search_label, exact: true });
    if (phone(page))
      await page.getByRole('navigation').getByRole('button', { name: m.tab_search, exact: true }).click();
    else await field.click();
    // The scopes of the apps come with the list of the user's apps.
    const scopes = page.getByRole('radiogroup', { name: m.search_scope_title });
    await scopes.getByRole('radio', { name: 'Calendar', exact: true }).waitFor();
    const admin = await scopes.getByRole('radio', { name: 'Admin', exact: true }).count();
    if (admin !== (state.user ? 0 : 1)) throw new Error(`search.mjs: ${admin} scopes "Admin"`);
    if (state.scope) await scopes.getByRole('radio', { name: state.scope, exact: true }).click();
    const wanted = state.scope ? fit(m.search_placeholder_in, { scope: state.scope }) : m.search_placeholder;
    const placeholder = await field.getAttribute('placeholder');
    if (placeholder !== wanted) throw new Error(`search.mjs: the placeholder is "${placeholder}", not "${wanted}"`);
    if (state.text) await field.fill(state.text);
    for (const text of state.shows?.(m) ?? []) await page.getByText(text, { exact: true }).first().waitFor();
    if (state.hits !== undefined) {
      const hits = await page.getByRole('option').count();
      if (hits !== state.hits) throw new Error(`search.mjs: ${hits} hits, not ${state.hits}`);
    }
    for (const key of state.keys ?? []) await page.keyboard.press(key);
  };

  const recent = ['Invoice', 'Sam Rivera', 'Design review'];
  const states = {
    recent: { recent, shows: (m) => [m.search_recent, 'Invoice'] },
    'recent marked': { recent, shows: () => ['Invoice'], keys: ['ArrowDown', 'ArrowDown'] },
    hint: { shows: (m) => [m.search_idle] },
    'hint in an app': { scope: 'Mail', shows: (m) => [m.search_idle] },
    results: {
      text: 'sam',
      mail: true,
      late: true,
      shows: (m) => [fit(m.search_more, { n: 4 }), fit(m.search_late_one, { app: 'Calendar' })],
      keys: ['ArrowDown'],
    },
    // The hub's own hits: its entries before the apps, its page, the pages of Account and Admin, three of each and
    // "n more".
    'results of the hub': { text: 'a', shows: (m) => [m.search_admin_desc, m.inbox_lead, m.search_page_users] },
    none: { text: 'xyzzy', shows: (m) => [fit(m.search_none_title, { q: 'xyzzy' }), m.search_none_text_all] },
    'in Start': {
      scope: 'Start',
      text: 'a',
      shows: (m) => [m.search_account_desc, m.search_admin_desc, m.inbox_lead],
    },
    'in Account': { scope: 'Account', text: 'a', shows: (m) => [m.search_page_profile], keys: ['ArrowDown'] },
    'in Admin': { scope: 'Admin', text: 'a', shows: (m) => [m.search_page_users], keys: ['ArrowDown'] },
    'in an app': { scope: 'Mail', text: 'sam', mail: true, hits: 3, shows: (m) => [fit(m.search_more, { n: 4 })] },
    'none in Account': { scope: 'Account', text: 'xyzzy', shows: (m) => [m.search_none_text] },
    user: { user: true, text: 'a', shows: (m) => [m.search_account_desc] },
  };
  const languages = [
    ['en', en, ''],
    ['de', de, ' (German)'],
  ];
  const home = Object.entries(states).flatMap(([id, state]) =>
    languages.map(([lang, m, suffix]) => ({
      id: `search ${id}${suffix}`,
      path: '/hub/start',
      views: ['desktop', 'narrow', 'mobile'],
      opts: mock({ signedIn: true, routes: answers(lang, state) }),
      prepare: (page) => show(page, m, state),
    })),
  );

  const keyboard = {
    id: 'search scopes by keyboard',
    path: '/hub/start',
    opts: mock({ signedIn: true, routes: answers('en', {}) }),
    // From the field on to the scopes (on the desktop past the button "Search in"), then to the next one.
    prepare: (page) => show(page, en, { keys: [...(phone(page) ? [] : ['Tab']), 'Tab', 'ArrowRight'] }),
    focus: 'Start',
  };

  const areas = [
    { area: 'account', path: '/hub/account/general', accent: 'orchid', entry: 'Account' },
    { area: 'administration', path: '/hub/admin/apps', accent: 'lavender', entry: 'Admin' },
  ].map(({ area, path, accent, entry }) => ({
    id: `search of the ${area}`,
    path,
    accent,
    views: ['desktop', 'narrow'],
    opts: mock({ signedIn: true, routes: answers('en', {}) }),
    prepare: async (page) => {
      await show(page, en, { text: entry.toLowerCase(), keys: ['ArrowDown'] });
      const current = page.getByRole('option').and(page.locator('[aria-current="page"]'));
      const name = (await current.locator('.title').textContent()).trim();
      if (name !== entry) throw new Error(`search.mjs: ${name} is marked as open, not ${entry}`);
    },
  }));

  return [...home, keyboard, ...areas];
};
