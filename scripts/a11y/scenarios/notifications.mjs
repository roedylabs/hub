import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import deServer from '../../../crates/server/locales/de.json' with { type: 'json' };
import enServer from '../../../crates/server/locales/en.json' with { type: 'json' };
import { ICONS } from '../apps-data.mjs';

// Account › Notifications: an administrator's page (its tables on their own, too, and in German with quiet hours), a
// user's, paused, choosing for how long, quiet hours with quiet weekends, the test email sent and refused, emails one by
// one, a change that was not saved, the bell off and turned on again, push on this device on, blocked and missing, only
// security left, also where the apps recommend no more, an account without apps, an app turned off, no system mail, the
// bell off without one, both with push on another device, no notices and none loaded, and topics that did not load, also
// trying again ("No connection" over the page: `account-offline.mjs`; settings that did not load:
// `settings-missing.mjs`). What a scenario is about is in view, as axe judges only the colours that show. It fails when
// something is cut off, a word goes on in the next line or a check box does not stand under its column's name.
export default ({ mock, pending, SESSION, NO_MAIL }) => {
  const PHONES = ['mobile', 'small'];
  const FAILS = { status: 500, body: { error: 'internal' } };
  const AS_USER = { ...SESSION, user: { ...SESSION.user, role: 'user' }, hub: { ...SESSION.hub, admin: null } };
  const app = (slug, name) => ({ slug, name, icon: `/api/v1/apps/${slug}/icon.svg?v=0123456789abcdef` });
  const MAIL = app('mail', 'Mail');
  const CALENDAR = app('calendar', 'Calendar');

  /** A text of the catalogs with its values. */
  const say = (text, values) => Object.entries(values).reduce((s, [name, v]) => s.replaceAll(`{${name}}`, v), text);

  const topic = (id, name, description, channels, locked = []) => ({
    id,
    name,
    description,
    channels,
    defaults: channels,
    locked,
  });
  /** A topic of the hub, in the server's words. */
  const own = (texts, id, ...channels) =>
    topic(
      id,
      texts[`notification.topic.${id}`],
      say(texts[`notification.topic.${id}.description`], { app: 'Roedy Hub' }),
      ...channels,
    );
  const sourcesOf = (texts = enServer, admin = true) => [
    {
      app: null,
      topics: [
        own(texts, 'security', ['app', 'email'], ['app', 'email']),
        ...(admin
          ? [own(texts, 'apps', ['app', 'email']), own(texts, 'updates', ['app']), own(texts, 'users', ['app'])]
          : []),
      ],
    },
    { app: MAIL, topics: [topic('new', 'New email', 'In your inbox, not in other folders', ['app', 'push'])] },
    {
      app: CALENDAR,
      topics: [
        topic('invitations', 'Invitations', 'New invitations and changes to events you’re invited to', [
          'app',
          'email',
          'push',
        ]),
        topic('reminders', 'Reminders', 'Before an event starts, as set on the event', ['app', 'push']),
      ],
    },
  ];
  /** Everything off that can be, of every source or of one app. */
  const off = (slug, sources = sourcesOf()) =>
    sources.map((s) => ({
      ...s,
      topics: s.topics.map((t) => (t.locked.length || (slug && s.app?.slug !== slug) ? t : { ...t, channels: [] })),
    }));
  /** What an app leaves off until the user turns it on. */
  const offByDefault = (sources) =>
    sources.map((s) => ({ ...s, topics: s.topics.map((t) => (t.channels.length ? t : { ...t, defaults: [] })) }));

  const notice = (id, hoursAgo, title, body, more) => ({
    id,
    app: null,
    topic: 'security',
    title,
    body,
    link: null,
    created_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    read: false,
    ...more,
  });
  const NOTICES = {
    notifications: [
      notice('n1', 0.2, 'New email from Sam Example', 'Quarterly figures', { app: MAIL, topic: 'new' }),
      notice('n2', 1, 'Invitation: Design review', 'Tomorrow, 10:00–11:00', { app: CALENDAR, topic: 'invitations' }),
      notice('n3', 26, 'New sign-in to your account', 'Chrome on Android', { read: true }),
    ],
    unread: 2,
    more: false,
  };

  /** A device that gets push, as the hub lists it. */
  const device = (id, name) => ({
    id,
    endpoint: `https://push.example/${id}`,
    device: name,
    created_at: '2026-11-12T10:00:00Z',
    expires_at: null,
    current: id === 'here',
  });
  const HERE = device('here', 'Chrome');
  const ELSEWHERE = { 'GET push/subscriptions': { body: { subscriptions: [device('phone', 'Firefox')] } } };
  /** Push in this browser, which blocks it by itself without a window: not asked yet, `on`, `denied`, or `none` at all. */
  const browserPush = (kind) => (page) =>
    page.addInitScript(
      ({ kind, user }) => {
        if (kind === 'none') delete window.PushManager;
        const permission = { on: 'granted', denied: 'denied' }[kind] ?? 'default';
        Object.defineProperty(Notification, 'permission', { get: () => permission });
        if (kind !== 'on') return;
        localStorage.setItem('roedy.hub.push', user);
        const subscription = { options: {}, toJSON: () => ({ endpoint: 'https://push.example/here', keys: {} }) };
        const worker = { scope: `${location.origin}/`, pushManager: { getSubscription: async () => subscription } };
        navigator.serviceWorker.getRegistration = async () => worker;
      },
      { kind, user: SESSION.user.id },
    );

  /**
   * No text is cut off, no word of a row goes on in the next line (an address may, and a word at a hyphen), and each
   * check box stands under its column's name.
   */
  const whole = async (page) => {
    const wrong = await page.locator('main').evaluate(async (main) => {
      await document.fonts.ready;
      const texts = (el) => [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
      const cut = [main, ...[...main.querySelectorAll('*:not(.sr-only)')].filter((el) => texts(el).length)]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => (el === main ? 'the page is too wide' : `"${el.textContent.trim()}" is cut off`));
      const range = document.createRange();
      // By letter, each by its last box: where a word goes on after a soft hyphen, the first one is the hyphen's.
      const lines = (node, word) => {
        const tops = Array.from(word[0], (_, i) => {
          range.setStart(node, word.index + i);
          range.setEnd(node, word.index + i + 1);
          return [...range.getClientRects()].slice(-1).map((box) => Math.round(box.top));
        });
        return new Set(tops.flat()).size;
      };
      const broken = [...main.querySelectorAll('.row .lbl, .row .desc')]
        .flatMap(texts)
        .flatMap((node) => [...node.data.matchAll(/[^\s\u00ad-]+/g)].filter((word) => lines(node, word) > 1))
        .filter(([word]) => !word.includes('@'))
        .map(([word]) => `"${word}" is broken`);
      const middles = (row) =>
        [...row.children].map((el) => el.getBoundingClientRect()).map((box) => (box.left + box.right) / 2);
      const beside = [...main.querySelectorAll('.mxhead')]
        .filter((head) => {
          const names = middles(head);
          return [...head.parentElement.querySelectorAll('.cells')].some((row) =>
            middles(row).some((x, i) => Math.abs(x - names[i]) > 1),
          );
        })
        .map((head) => `a check box beside "${head.textContent.trim()}"`);
      return [...cut, ...broken, ...beside];
    });
    if (wrong.length) throw new Error(`notifications.mjs: ${wrong.join(', ')}`);
  };

  /**
   * The page with its settings and its topics; every change is saved. `act` goes on from there, to what the scenario is
   * about.
   */
  const at = (
    id,
    { t = en, settings = {}, sources = sourcesOf(), push = 'ask', routes = {}, ready = true, act, ...more },
  ) => {
    const stored = { lang: t === de ? 'de' : 'en', mode: null, time_zone: 'Europe/Berlin', ...settings };
    return {
      id: `notifications${id && ` ${id}`}`,
      path: '/hub/account/notifications',
      accent: 'orchid',
      opts: mock({
        signedIn: true,
        routes: {
          'GET settings': { body: { version: 1, settings: stored } },
          'PUT settings': (request) => ({
            body: { version: 2, settings: { ...stored, ...request.postDataJSON().settings } },
          }),
          'GET notifications/settings': { body: { sources } },
          'GET notifications': { body: NOTICES },
          'GET push/subscriptions': { body: { subscriptions: push === 'on' ? [HERE] : [] } },
          'GET push/vapid-public-key': { body: { key: 'AAAA' } },
          'POST push/subscriptions': { body: HERE },
          ...ICONS,
          ...routes,
        },
      }),
      before: browserPush(push),
      prepare: async (page) => {
        if (ready) await page.getByRole('heading', { level: 2, name: t.nt_dnd_title, exact: true }).waitFor();
        await act?.(page);
        await whole(page);
      },
      ...more,
    };
  };

  const card = (page, key) => page.locator(`main [data-key="${key}"]`);
  /** A card with this text, in view. */
  const shows = (key, text) => async (page) => {
    const found = card(page, key).getByText(text, { exact: true }).first();
    await found.waitFor();
    await found.scrollIntoViewIfNeeded();
  };
  /** The banner says this and has no button, as there is nothing it could do. */
  const saysOnly = (text) => async (page) => {
    await shows('banner', text)(page);
    if (await card(page, 'banner').getByRole('button').count())
      throw new Error('notifications.mjs: a button in the banner that changes nothing');
  };
  /** A card's table: the names of its columns and its first check boxes, in view. */
  const table = (key) => async (page) => {
    await card(page, key).locator('.mxhead').waitFor();
    await card(page, key).locator('.cells').first().scrollIntoViewIfNeeded();
  };
  const toast = (page, text) => page.locator('.toast').filter({ hasText: text }).waitFor();
  /** The control with the focus, once it is there, shows it. */
  const focused = (page, id) =>
    page.waitForFunction(
      (id) => {
        const el = document.activeElement;
        return el?.id === id && el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none';
      },
      id,
      { timeout: 5000 },
    );

  return [
    at('', {
      // The laptop: `columns.mjs`.
      views: ['desktop', 'narrow', ...PHONES],
      act: async (page) => {
        // The hub's entries by their names and logos, then the apps.
        for (const [key, name] of [
          ['hub', en.switcher_account],
          ['adm', en.switcher_admin],
          ['app-mail', MAIL.name],
          ['app-calendar', CALENDAR.name],
        ])
          await card(page, key).getByRole('heading', { level: 2, name, exact: true }).waitFor();
        await card(page, 'hub').locator('[data-app="account"]').waitFor();
        await card(page, 'adm').locator('[data-app="admin"]').waitFor();
      },
    }),
    at('tables', { act: table('adm') }),
    at('german', {
      t: de,
      sources: sourcesOf(deServer),
      settings: { quiet_hours: true, quiet_weekend: 'day' },
      views: ['desktop', ...PHONES],
      act: table('hub'),
    }),
    at('of a user', {
      sources: sourcesOf(enServer, false),
      routes: { 'GET session': { body: AS_USER } },
      act: async (page) => {
        await table('hub')(page);
        if (await card(page, 'adm').count()) throw new Error('notifications.mjs: the administrators’ table');
      },
    }),
    at('paused', {
      settings: { pause_until: new Date(Date.now() + 3 * 3_600_000).toISOString() },
      act: async (page) => {
        await card(page, 'banner').getByText(en.nt_paused_text, { exact: true }).waitFor();
        await shows('dnd', en.nt_paused_desc)(page);
      },
    }),
    at('pause choices', {
      views: ['desktop', ...PHONES],
      act: async (page) => {
        await card(page, 'dnd').getByRole('button', { name: en.nt_pause_go, exact: true }).click();
        await page.getByRole('radiogroup', { name: en.nt_pause_how }).scrollIntoViewIfNeeded();
      },
    }),
    at('quiet hours', {
      settings: { quiet_hours: true, quiet_weekend: 'day' },
      views: ['desktop', ...PHONES],
      act: shows('dnd', en.nt_quiet_day_desc),
    }),
    at('test email', {
      routes: { 'POST notifications/test-email': { body: { sent: true } } },
      act: async (page) => {
        await page.getByRole('button', { name: en.nt_test, exact: true }).click();
        await shows('ch', en.nt_test_desc)(page);
      },
    }),
    at('test email refused', {
      routes: { 'POST notifications/test-email': { status: 502, body: { error: 'mail_failed' } } },
      act: async (page) => {
        await page.getByRole('button', { name: en.nt_test, exact: true }).click();
        await toast(page, en.nt_test_failed);
      },
    }),
    at('one by one', {
      settings: { email_digest: 'instant' },
      act: async (page) => {
        const chosen = page.getByRole('radio', { name: en.nt_digest_instant, checked: true });
        await chosen.waitFor();
        await chosen.scrollIntoViewIfNeeded();
      },
    }),
    at('not saved', {
      routes: { 'PUT settings': FAILS },
      act: async (page) => {
        await page.getByRole('switch', { name: en.nt_quiet, exact: true }).click();
        await toast(page, en.error_pref);
        await page.getByRole('switch', { name: en.nt_quiet, exact: true, checked: false }).waitFor();
      },
    }),
    at('bell off', {
      settings: { bell: false },
      act: async (page) => {
        await shows('banner', say(en.nt_off_text, { addr: SESSION.user.email }))(page);
        await table('hub')(page);
        // The bell's name is as strong as the others; on the desktop axe leaves the text in these cards undecided.
        const looks = await card(page, 'hub')
          .locator('.mxcol')
          .evaluateAll((names) => names.map((el) => getComputedStyle(el)).map(({ color, opacity }) => color + opacity));
        if (new Set(looks).size !== 1) throw new Error('notifications.mjs: the name over a column is paler');
      },
    }),
    at('bell off, push elsewhere', {
      settings: { bell: false },
      routes: ELSEWHERE,
      act: shows('banner', say(en.nt_off_text_push, { addr: SESSION.user.email })),
    }),
    at('bell turned on', {
      settings: { bell: false },
      act: async (page) => {
        // By keyboard: the button goes with what it was for, and the bell's own switch takes the focus.
        await page.keyboard.press('Tab');
        await card(page, 'banner').getByRole('button', { name: en.nt_bell_on, exact: true }).focus();
        await page.keyboard.press('Enter');
        await toast(page, en.nt_bell_on_done);
        await focused(page, 'st-b-bellsw');
      },
    }),
    at('push on', { push: 'on', act: shows('ch', en.nt_push_on) }),
    at('push blocked', { push: 'denied', act: shows('ch', en.nt_push_denied) }),
    at('push missing', { push: 'none', act: shows('ch', en.nt_push_none) }),
    at('only security', { sources: off(), act: shows('banner', en.nt_min_title) }),
    at('only security, as recommended', {
      sources: offByDefault(off(undefined, sourcesOf(enServer, false))),
      routes: { 'GET session': { body: AS_USER } },
      act: saysOnly(en.nt_min_text),
    }),
    at('without apps', {
      sources: sourcesOf(enServer, false).slice(0, 1),
      routes: {
        'GET session': { body: AS_USER },
        'GET notifications': { body: { ...NOTICES, notifications: NOTICES.notifications.slice(-1), unread: 0 } },
      },
      views: ['desktop', 'narrow', ...PHONES],
      act: saysOnly(en.nt_ok_security),
    }),
    at('app off', { sources: off(CALENDAR.slug), act: shows('app-calendar', en.nt_app_off) }),
    at('without a system mail', { routes: NO_MAIL, act: shows('ch', en.nt_mail_desc_no_mail) }),
    at('bell off without a system mail', {
      settings: { bell: false },
      routes: NO_MAIL,
      act: shows('banner', en.nt_off_text_no_mail),
    }),
    at('bell off without a system mail, push elsewhere', {
      settings: { bell: false },
      routes: { ...NO_MAIL, ...ELSEWHERE },
      act: shows('banner', en.nt_off_text_push_no_mail),
    }),
    at('no notices', {
      routes: { 'GET notifications': { body: { notifications: [], unread: 0, more: false } } },
      act: shows('rec', en.nt_recent_none),
    }),
    at('newest not loaded', { routes: { 'GET notifications': FAILS }, act: shows('rec', en.nt_recent_failed) }),
    at('load failed', {
      ready: false,
      routes: { 'GET notifications/settings': FAILS },
      act: (page) =>
        page
          .getByRole('region', { name: en.nt_load_failed, exact: true })
          .getByRole('button', { name: en.prof_retry, exact: true })
          .waitFor(),
    }),
    at('load failed, trying again', {
      ready: false,
      routes: { 'GET notifications/settings': [FAILS, pending] },
      act: async (page) => {
        const again = page.locator('main').getByRole('button', { name: en.prof_retry, exact: true });
        await again.waitFor();
        await page.keyboard.press('Tab');
        await again.focus();
        await page.keyboard.press('Enter');
        await page.locator('main').getByRole('button', { name: en.prof_retrying, exact: true }).waitFor();
      },
    }),
  ];
};
