import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };

// The phone's lists of settings. Account: what is set on every row, with a photo, and what needs a look – a second step
// that is required, recovery codes running out, notifications paused, the bell off; Security while its answer is on its
// way and when it fails; a long name and address. Administration: what each page is for, with and without updates. In
// English and German, the sentences also on a window of 360 px, where none may be cut off. Then the same marks in the
// desktop's sidebar, wide and as the rail (its recovery codes and updates: `narrow.mjs`, `folded.mjs`).
export default ({ mock, pending, SESSION }) => {
  const ME = { mfa_enabled: true, mfa_required: false, recovery_unused: 9, system_mail_configured: true };
  const OFF = { ...ME, mfa_enabled: false, recovery_unused: null };
  const REQUIRED = { ...OFF, mfa_required: true };
  const PAUSED = { pause_until: '2099-01-05T11:00:00Z', time_format: '24h' };
  // A 1 × 1 PNG: the photo on the account's card.
  const PHOTO = '/api/v1/users/01JUSER/avatar?v=1';
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const me = (body) => ({ 'GET auth/me': { body } });
  const codes = (n) => me({ ...ME, recovery_unused: n });
  const settings = (set) => ({ 'GET settings': { body: { version: 1, settings: { mode: null, ...set } } } });
  const user = (more) => ({ 'GET session': { body: { ...SESSION, user: { ...SESSION.user, ...more } } } });
  const updates = (n) => ({ 'GET admin/updates': { body: { available: n } } });

  const all =
    (...steps) =>
    async (page) => {
      for (const step of steps) await step(page);
    };
  const row = (page, name) => page.locator('main .index').getByRole('link', { name });
  /** The name of a row that begins with a text of the catalogue. */
  const starts = (text) => new RegExp(`^${text}`);
  /** The line under a row's name. */
  const says = (name, text) => (page) => row(page, name).getByText(text, { exact: true }).waitFor();
  /** The row has the mark of what needs attention. */
  const marked = (name) => (page) => row(page, name).locator('.mark').waitFor();
  /** The count beside Updates, read as what it counts. */
  const counts = (text) => (page) => row(page, new RegExp(`^Updates.* ${text}$`)).waitFor();

  /** A window of 360 px: every sentence is there in full, and nothing is wider than the window. */
  const narrowest = async (page) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const sentences = await page
      .locator('main .index .sub.wrap')
      .evaluateAll((lines) =>
        lines.map((el) => [el.textContent, el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight]),
      );
    if (!sentences.length) throw new Error('lists.mjs: no sentence on the list');
    const cut = sentences.filter(([, isCut]) => isCut).map(([text]) => text);
    if (cut.length) throw new Error(`lists.mjs: cut off: ${cut.join(' | ')}`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error('lists.mjs: the list is wider than the window');
  };
  /** How far a row's name lies under the top of its row. */
  const nameAt = (page, name) =>
    row(page, name).evaluate(
      (el) => el.querySelector('.lbl').getBoundingClientRect().top - el.getBoundingClientRect().top,
    );

  /** A state of an area's list, in English or, with `lang`, in German; `set` are the account's settings. */
  const list =
    (area, path, accent, base = {}) =>
    (id, prepare, { routes = {}, set = {}, lang = 'en' } = {}) => ({
      id: `${area} list${id && ` ${id}`}${lang === 'de' ? ' (German)' : ''}`,
      path,
      accent,
      views: ['mobile'],
      ...(lang === 'de' ? { locale: 'de-DE' } : {}),
      opts: mock({ signedIn: true, routes: { ...base, ...settings({ lang, ...set }), ...routes } }),
      prepare: async (page) => {
        await page.locator(`html[lang="${lang}"]`).waitFor({ state: 'attached' });
        await prepare(page);
      },
    });
  const account = list('settings', '/hub/account', 'orchid', me(ME));
  const admin = list('administration', '/hub/admin', 'lavender');

  /** The sidebar beside General: the hint under its row's name, with the mark (a dot on the rail) or without. */
  const sidebar = (id, hint, mark, { routes = {}, set = {} } = {}) => ({
    id: `settings sidebar ${id}`,
    path: '/hub/account/general',
    accent: 'orchid',
    views: ['desktop', 'narrow'],
    opts: mock({ signedIn: true, routes: { ...me(ME), ...settings({ lang: 'en', ...set }), ...routes } }),
    prepare: async (page) => {
      const item = page.getByRole('navigation', { name: en.shell_account }).getByRole('link', { name: hint });
      await item.waitFor();
      const marks = await item.locator('.mark, .dot').count();
      if (marks !== (mark ? 1 : 0)) throw new Error(`lists.mjs: ${marks} marks beside "${hint}"`);
    },
  });

  return [
    account('', all(says(/^Security/, en.settings_sub_mfa_on), says(/^Language/, 'English · Berlin'))),
    account(
      '',
      all(
        says(starts(de.nav_security), de.settings_sub_mfa_on),
        says(starts(de.nav_language), `${de.region_lang_de} · Berlin`),
      ),
      { lang: 'de' },
    ),
    account('with photo', (page) => page.locator('main .index .acct img').waitFor(), {
      routes: {
        ...user({ avatar: { photo: PHOTO, color: null } }),
        'GET users/01JUSER/avatar': { raw: PNG, contentType: 'image/png' },
      },
    }),
    account('multi-factor off', says(/^Security/, en.settings_sub_mfa_off), { routes: me(OFF) }),
    account(
      'multi-factor required',
      all(says(/^Security/, en.settings_hint_mfa_required), marked(/^Security/), narrowest),
      { routes: me(REQUIRED) },
    ),
    account(
      'two codes left',
      all(says(/^Security/, en.settings_hint_codes.replace('{n}', '2')), marked(/^Security/), narrowest),
      { routes: codes(2) },
    ),
    account(
      'two codes left',
      all(
        says(starts(de.nav_security), de.settings_hint_codes.replace('{n}', '2')),
        marked(starts(de.nav_security)),
        narrowest,
      ),
      { routes: codes(2), lang: 'de' },
    ),
    account('one code left', all(says(/^Security/, en.settings_hint_codes_one), marked(/^Security/), narrowest), {
      routes: codes(1),
    }),
    account('no code left', all(says(/^Security/, en.settings_hint_codes_none), marked(/^Security/), narrowest), {
      routes: codes(0),
    }),
    account('paused', says(/^Notifications/, en.settings_sub_paused.replace('{t}', '12:00')), { set: PAUSED }),
    account('bell off', says(/^Notifications/, en.settings_sub_bell_off), { set: { bell: false } }),
    account('quiet hours', says(/^Notifications/, `${en.settings_sub_bell_on} · ${en.settings_sub_quiet}`), {
      set: { quiet_hours: true },
    }),
    account(
      'loading',
      async (page) => {
        await says(/^Notifications/, en.settings_sub_bell_on)(page);
        // Its line is kept free: the name lies where it will once the answer is there.
        const [waiting, known] = [await nameAt(page, /^Security$/), await nameAt(page, /^Notifications/)];
        if (Math.abs(waiting - known) > 0.5) throw new Error('lists.mjs: no line kept free on Security');
      },
      { routes: { 'GET auth/me': pending } },
    ),
    account(
      'not loaded',
      async (page) => {
        await row(page, /^Security$/)
          .filter({ hasNot: page.locator('.sub') })
          .waitFor();
        await says(/^Notifications/, en.settings_sub_bell_on)(page);
      },
      { routes: { 'GET auth/me': { status: 500, body: { error: 'internal' } } } },
    ),
    account(
      'long name',
      async (page) => {
        await page.setViewportSize({ width: 360, height: 780 });
        await says(/^Security/, en.settings_sub_mfa_on)(page);
        // The name, the address and the line of Profile each keep to one line and end in "…", not just clipped.
        const ended = await page.locator('main .index :is(.name, .mail, .box .row:first-child .sub)').evaluateAll(
          (lines) =>
            lines.filter((el) => {
              const { overflowX, textOverflow } = getComputedStyle(el);
              return el.scrollWidth > el.clientWidth && overflowX !== 'visible' && textOverflow === 'ellipsis';
            }).length,
        );
        if (ended !== 3) throw new Error(`lists.mjs: ${ended} lines end in "…", not 3`);
      },
      {
        routes: user({
          name: 'Alexandra-Wilhelmine Morgan-Featherstonehaugh',
          email: 'alexandra-wilhelmine.morgan-featherstonehaugh@accounting.example.com',
        }),
      },
    ),
    admin('', all(counts(en.nav_updates_badge_many.replace('{n}', '2')), narrowest), { routes: updates(2) }),
    admin('', all(counts(de.nav_updates_badge_one), narrowest), { routes: updates(1), lang: 'de' }),
    admin(
      'without updates',
      (page) =>
        row(page, /^Updates/)
          .filter({ hasNot: page.locator('.badge') })
          .waitFor(),
      { routes: updates(0) },
    ),
    sidebar('multi-factor required', en.settings_hint_mfa_required, true, { routes: me(REQUIRED) }),
    sidebar('paused', en.settings_sub_paused.replace('{t}', '12:00'), false, { set: PAUSED }),
    sidebar('bell off', en.settings_sub_bell_off, false, { set: { bell: false } }),
  ];
};
