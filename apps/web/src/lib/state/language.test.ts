// What the hub writes itself – names, notifications, logs – is in the language its account has stored: the way from a
// choice to what every page shows. The frame of an app goes it in `frame/base.test.ts`.
import { render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { onNewLanguage } from '../../frame/base.ts';
import { notifications, PAGE } from '../../frame/notifications.ts';
import { AuditPage, type AuditEntry } from '#lib/audit.svelte.ts';
import { NotificationSettings } from '#lib/notification-settings.svelte.ts';
import { DEBOUNCE_MS } from '#lib/search.svelte.ts';
import '#lib/state/account.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs, RESET0, type Settings } from '#lib/state/prefs.svelte.ts';
import { hubSearch } from '#lib/state/search.svelte.ts';
import { homeApp } from '#lib/test/apps.ts';
import { sessionOf } from '#lib/test/session.ts';
import { resetSignedIn, signIn, TEST_CONFIG, TEST_USER, type Role } from '#lib/test/signed-in.ts';
import AccountLog from '../../routes/hub/account/log/+page.svelte';
import AccountNotifications from '../../routes/hub/account/notifications/+page.svelte';
import AccountSecurity from '../../routes/hub/account/security/+page.svelte';
import AdminLog from '../../routes/hub/admin/audit-log/+page.svelte';
import Start from '../../routes/hub/start/+page.svelte';
import StartNotifications from '../../routes/hub/start/notifications/+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: a page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const AT = '2026-12-01T10:00:00Z';

/**
 * A hub with one account. What it writes names the language that is stored when it is asked: "Mail [en]"; with `system`
 * the browser's, as the last request for the settings or the account told it. `asked` lists the requests without those.
 */
function mockHub(settings: Partial<Settings> = {}, version = 1) {
  const hub = {
    settings: { ...RESET0, lang: 'en', ...settings } satisfies Settings,
    version,
    browser: 'en',
    /** The language it writes in. */
    get writes() {
      return hub.settings.lang === 'system' ? hub.browser : hub.settings.lang;
    },
    asked: [] as string[],
    /** It answers what it has decided only then; a change of the settings has a wait of its own. */
    answers: Promise.resolve() as Promise<unknown>,
    saves: Promise.resolve() as Promise<unknown>,
    /** The status with which a request fails; 0: it does not. */
    fails: (() => 0) as (what: string) => number,
    /** How many entries the audit log has. */
    entries: 3,
    /** Another tab or device. */
    change(patch: Partial<Settings>) {
      Object.assign(hub.settings, patch);
      hub.version++;
    },
  };
  const says = (text: string) => `${text} [${hub.writes}]`;
  const topic = (id: string) => ({ id, name: says(id), description: says('About it'), channels: [], defaults: [] });
  const stored = () => ({ version: hub.version, settings: { ...hub.settings } });
  const audit = (query: URLSearchParams) => {
    const words = hub.writes === 'de' ? ' hat sich angemeldet' : ' signed in';
    const entry = (id: number): AuditEntry => {
      const act = says(id === 2 ? ' changed' : words);
      return { id, at: AT, cat: 'login', icon: 'ti-login-2', who: 'Alex Example', act, meta: '', warn: false };
    };
    const all = Array.from({ length: hub.entries }, (_, i) => entry(hub.entries - i));
    const hits = all.filter(({ act }) => act.includes(query.get('q') ?? ''));
    const rest = hits.filter(({ id }) => id < Number(query.get('before') ?? Infinity));
    const limit = Math.min(Number(query.get('limit') ?? 100), 500);
    const entries = rest.slice(0, limit);
    const counts = { all: hits.length, login: hits.length, users: 0, apps: 0, settings: 0, system: 0 };
    const next = rest.length > limit ? entries.at(-1)!.id : null;
    return { entries, counts, total: hub.entries, next, place_sources: [] };
  };
  const answer = (what: string, query: URLSearchParams): unknown => {
    switch (what) {
      case 'GET public/config':
        return TEST_CONFIG;
      case 'GET session':
        return sessionOf(TEST_USER);
      case 'GET apps':
        return { apps: [homeApp({ name: says('Mail'), description: says('Email'), search: true })] };
      case 'GET admin/apps':
        return { apps: [] };
      case 'GET notifications': {
        const row = { app: null, topic: 'security', link: null, created_at: AT, read: true };
        const items = [{ id: 'N1', title: says('New sign-in'), body: says('Firefox on Linux'), ...row }];
        return { notifications: items, unread: 0, more: false, session: 's1', account: TEST_USER.id };
      }
      case 'GET notifications/settings':
      case 'PUT notifications/settings':
        return {
          sources: [{ app: null, topics: [topic('updates'), topic('backups')].map((t) => ({ ...t, locked: [] })) }],
        };
      case 'GET auth/log': {
        const device = { key: 'Firefox|Linux|desktop', label: says('Firefox on Linux'), kind: 'desktop' };
        const entry = { action: 'auth.login', cat: 'in', details: {}, device, place: says('Berlin'), ip: null };
        const old = { at: AT, by_admin: false, bad: false, unknown: false };
        return { days: 90, more: false, entries: [2, 1].map((id) => ({ id, ...entry, ...old })) };
      }
      case 'GET auth/sessions': {
        const device = { device: says('Firefox on Linux'), device_type: 'desktop', place: says('Berlin'), ip: null };
        const session = { ...device, created_at: AT, last_seen_at: AT };
        return { sessions: ['s1', 's2'].map((id) => ({ id, current: id === 's1', ...session })), place_sources: [] };
      }
      case 'GET auth/totp/devices':
        return { devices: [], recovery: null };
      case 'GET auth/me':
        return { password_changed_at: AT };
      case 'GET auth/passkeys':
        return { passkeys: [] };
      case 'GET auth/tokens':
        return { tokens: [] };
      case 'GET push/subscriptions':
        return { subscriptions: [] };
      case 'GET admin/audit':
        return audit(query);
      case 'GET admin/audit/retention':
        return { days: 90 };
      case 'GET search/mail':
        return {
          results: [{ title: says('Invoice'), detail: null, url: '/mail/1', icon: 'mail', initials: null }],
          total: 1,
        };
      default:
        throw new Error(`no answer for ${what}`);
    }
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetch = async (input: string, init: RequestInit = {}) => {
    const [path = '', query = ''] = input.replace(/^\/api\/v1\//, '').split('?');
    const what = `${init.method ?? 'GET'} ${path}`;
    const status = hub.fails(what);
    if (!status && /^(GET session|(GET|PUT) settings)$/.test(what)) hub.browser = navigator.languages[0]!.slice(0, 2);
    if (what === 'GET settings') return status ? json({}, status) : json({ id: TEST_USER.id, ...stored() });
    if (what === 'PUT settings') {
      await hub.saves;
      const sent = JSON.parse(init.body as string) as { version: number; settings: Partial<Settings> };
      if (status) return json({ error: 'internal' }, status);
      if (sent.version !== hub.version) return json({ error: 'version_conflict', ...stored() }, 409);
      hub.change(sent.settings);
      if (hub.fails(`answer to ${what}`)) throw new TypeError('the connection broke off');
      return json({ id: TEST_USER.id, ...stored() });
    }
    if (what !== 'GET session' && what !== 'GET public/config') hub.asked.push(query ? `${what}?${query}` : what);
    const body = status ? { error: 'internal' } : answer(what, new URLSearchParams(query));
    await hub.answers;
    return json(body, status || 200);
  };
  vi.stubGlobal('fetch', vi.fn(fetch));
  return hub;
}

/** What follows has happened: many turns, as a single wait is over too early on a busy machine. */
async function rest() {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 1));
}

/** From now on the hub's answers wait until the returned function runs. */
function hold(hub: ReturnType<typeof mockHub>, which: 'answers' | 'saves' = 'answers') {
  const { promise, resolve } = Promise.withResolvers<void>();
  hub[which] = promise;
  return resolve;
}

/** What the browser prefers; told at once, as browsers do. */
function browserSpeaks(tag: string) {
  const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue([tag]);
  dispatchEvent(new Event('languagechange'));
  onTestFinished(() => {
    languages.mockRestore();
    dispatchEvent(new Event('languagechange'));
  });
}

/** How often `onNewLanguage` has told since. */
function listen() {
  const heard = vi.fn();
  onTestFinished(onNewLanguage(heard));
  return heard;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetSignedIn();
  myApps.reset();
  hubSearch.reset();
});

describe('the hub writes in another language', () => {
  it('once the one that is chosen is stored, not before', async () => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const heard = listen();
    const stored = hold(hub, 'saves');
    prefs.set({ lang: 'de' });
    await rest();
    expect(prefs.lang).toBe('de');
    expect(heard).not.toHaveBeenCalled();
    stored();
    await rest();
    expect(heard).toHaveBeenCalledOnce();
  });

  it('after a choice in another tab or on another device, as soon as it shows here', async () => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.change({ lang: 'de', mode: 'dark' });
    await prefs.follow();
    expect(heard).toHaveBeenCalledOnce();
    // One made there meanwhile also comes with the answer to a change made here.
    hub.change({ lang: 'en' });
    await prefs.save({ density: 'compact' });
    expect(prefs.lang).toBe('en');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('also when one made there is replaced by one made here, before it has shown', async () => {
    const hub = mockHub({ lang: 'de' });
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.change({ lang: 'en' });
    expect(await prefs.save({ lang: 'de' })).toBe(true);
    expect([prefs.lang, hub.settings.lang]).toEqual(['de', 'de']);
    // What the page has asked for in between is in that one.
    expect(heard).toHaveBeenCalledOnce();
  });

  it('by itself when the browser prefers another one, if the account follows that', async () => {
    const hub = mockHub({ lang: 'system' });
    signIn('user');
    await prefs.load();
    await myApps.load();
    const heard = listen();
    browserSpeaks('de-DE');
    expect([prefs.lang, hub.writes]).toEqual(['de', 'en']);
    await rest();
    expect(heard).toHaveBeenCalledOnce();
    expect(myApps.apps[0]?.name).toBe('Mail [de]');
    // Chosen, it is the same, and stays so whatever the browser says.
    await prefs.save({ lang: 'de' });
    browserSpeaks('en-US');
    await rest();
    expect([prefs.lang, hub.writes]).toEqual(['de', 'de']);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('not before the hub has heard what the browser prefers', async () => {
    const hub = mockHub({ lang: 'system' });
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.fails = () => 500;
    browserSpeaks('de-DE');
    await rest();
    expect([prefs.lang, hub.writes]).toEqual(['de', 'en']);
    // Nor by a change that it does not store.
    expect(await prefs.save({ density: 'compact' })).toBe(false);
    await rest();
    expect(heard).not.toHaveBeenCalled();
    // With the next request that reaches it, as when the connection is back.
    hub.fails = () => 0;
    await prefs.follow();
    expect(hub.writes).toBe('de');
    expect(heard).toHaveBeenCalledOnce();
  });

  it('also when the browser comes to prefer another one while the settings are loading', async () => {
    const hub = mockHub({ lang: 'system' });
    signIn('user');
    const heard = listen();
    const loading = prefs.load();
    browserSpeaks('de-DE');
    await loading;
    await rest();
    expect([prefs.lang, hub.writes]).toEqual(['de', 'de']);
    // What the page has asked for meanwhile may be in the one before.
    expect(heard).toHaveBeenCalledOnce();
  });

  it('not when it is the same that now follows the browser', async () => {
    const hub = mockHub({ lang: 'de' });
    signIn('user');
    await prefs.load();
    const heard = listen();
    browserSpeaks('de-DE');
    await prefs.save({ lang: 'system' });
    await rest();
    expect([prefs.lang, hub.settings.lang, hub.writes]).toEqual(['de', 'system', 'de']);
    expect(heard).not.toHaveBeenCalled();
  });

  it('once it has heard so, also if a change from before that is still on its way', async () => {
    const hub = mockHub({ lang: 'system' });
    signIn('user');
    await prefs.load();
    const heard = vi.fn(() => hub.writes);
    onTestFinished(onNewLanguage(heard));
    const stored = hold(hub, 'saves');
    prefs.set({ density: 'compact' });
    await rest();
    browserSpeaks('de-DE');
    stored();
    await rest();
    expect(heard.mock.results.map(({ value }) => value as string)).toEqual(['de']);
  });

  it.each([
    ['is taken back at once: it may have written in it meanwhile', 0, 'en'],
    ['cannot be taken back', 500, 'de'],
  ])('told once for a choice that %s', async (_, status, lang) => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.fails = (what) => (what === 'PUT settings' && hub.version > 1 ? status : 0);
    prefs.set({ lang: 'de' });
    await prefs.save({ lang: 'en' });
    expect([hub.settings.lang, prefs.lang]).toEqual([lang, lang]);
    expect(heard).toHaveBeenCalledOnce();
  });

  it('also if the answer to the choice got lost, once the settings are read again', async () => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.fails = (what) => (what.startsWith('answer') ? 1 : 0);
    expect(await prefs.save({ lang: 'de' })).toBe(false);
    expect([prefs.lang, hub.settings.lang]).toEqual(['en', 'de']);
    expect(heard).not.toHaveBeenCalled();
    await prefs.follow();
    expect(prefs.lang).toBe('de');
    expect(heard).toHaveBeenCalledOnce();
  });

  it.each<[string, Partial<Settings>, number]>([
    ['any other setting', { mode: 'dark', region: 'DE', time_zone: 'Asia/Tokyo', time_format: '12h' }, 0],
    ['the same language', { lang: 'en' }, 0],
    ['one that could not be stored', { lang: 'de' }, 500],
  ])('not for %s', async (_, change, status) => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const heard = listen();
    hub.fails = (what) => (what === 'PUT settings' ? status : 0);
    await prefs.save(change);
    await prefs.follow();
    expect(heard).not.toHaveBeenCalled();
  });

  it('not for the first language of an account, and for a new one that keeps that of its sign-in', async () => {
    mockHub({ lang: 'de' });
    const heard = listen();
    signIn('user');
    await prefs.load();
    prefs.reset();
    mockHub();
    await prefs.load();
    await prefs.settled();
    expect(heard).not.toHaveBeenCalled();
    // Nothing is stored yet: the hub goes by the browser until this tab tells what the sign-in was in.
    prefs.reset();
    prefs.set({ lang: 'de' });
    const hub = mockHub({ lang: 'system' }, 0);
    await prefs.load();
    await prefs.settled();
    expect(hub.settings.lang).toBe('de');
    expect(heard).toHaveBeenCalledOnce();
  });
});

describe('what the hub has written', () => {
  type Shown = [name: string, page: Parameters<typeof render>[0], role: Role, asks: string[]];
  /** Every page that shows something of it, with what it asks for once more. */
  const PAGES: Shown[] = [
    ['Start', Start, 'user', ['GET apps']],
    ['Start › Notifications', StartNotifications, 'user', ['GET notifications?limit=200']],
    ['Account › Notifications', AccountNotifications, 'user', ['GET notifications', 'GET notifications/settings']],
    [
      'Account › Security',
      AccountSecurity,
      'user',
      ['log', 'me', 'passkeys', 'sessions', 'tokens', 'totp/devices'].map((path) => `GET auth/${path}`),
    ],
    ['Account › Log', AccountLog, 'user', ['GET auth/log']],
    ['Administration › Audit log', AdminLog, 'admin', ['GET admin/audit?before=4']],
  ];

  /** The page as it opens, and which languages the hub's texts on it are in. */
  function show(page: Shown[1], role: Role) {
    signIn(role);
    const { container, queryByRole } = render(page);
    const texts = () => [...container.textContent.matchAll(/\[(en|de)\]/g)].map(([, lang]) => lang);
    const parts = () => [...container.querySelectorAll<HTMLElement>('li, section, a, button, input, [id]')];
    return { container, texts, parts, alert: () => queryByRole('alert') };
  }

  it.each(PAGES)('follows in place on %s, which asks for it once', async (_, page, role, asks) => {
    const hub = mockHub();
    const { texts, parts, alert } = show(page, role);
    await prefs.load();
    await rest();
    const many = texts().length;
    expect(many).toBeGreaterThan(0);
    expect(new Set(texts())).toEqual(new Set(['en']));
    const before = parts();
    const last = before.filter((el) => el.matches('a[href], button')).at(-1)!;
    last.focus();
    expect(last).toHaveFocus();

    hub.asked.length = 0;
    const answer = hold(hub);
    await prefs.save({ lang: 'de' });
    await rest();
    // The page's own words have changed, the hub's stay until it has answered: nothing goes, nothing comes instead.
    expect(texts()).toEqual(Array.from({ length: many }, () => 'en'));
    expect(parts()).toEqual(before);
    answer();
    await rest();
    expect(texts()).toEqual(Array.from({ length: many }, () => 'de'));
    expect(parts()).toEqual(before);
    expect(last).toHaveFocus();
    expect(hub.asked.toSorted()).toEqual(asks);
    expect([ui.toast, alert()]).toEqual([null, null]);
  });

  it.each(PAGES)('stays as it is on %s when that fails, without a word', async (_, page, role) => {
    const hub = mockHub();
    const { texts, parts, alert } = show(page, role);
    await prefs.load();
    await rest();
    const [many, before] = [texts().length, parts()];
    hub.asked.length = 0;
    hub.fails = (what) => (what.endsWith(' settings') || what === 'GET session' ? 0 : 500);
    await prefs.save({ lang: 'de' });
    await rest();
    expect(hub.asked.length).toBeGreaterThan(0);
    expect(texts()).toEqual(Array.from({ length: many }, () => 'en'));
    expect(parts()).toEqual(before);
    expect([ui.toast, alert()]).toEqual([null, null]);
  });

  it.each(PAGES)('follows on %s once the connection is back, if that failed', async (_, page, role) => {
    const hub = mockHub();
    const { texts } = show(page, role);
    await prefs.load();
    await rest();
    const many = texts().length;
    onTestFinished(() => network.forget());
    /** The connection goes and returns: what the page asks for then. */
    const outage = async () => {
      network.record(location.origin, false);
      dispatchEvent(new Event('offline'));
      await rest();
      hub.fails = () => 0;
      hub.asked.length = 0;
      network.record(location.origin, true);
      dispatchEvent(new Event('online'));
      await rest();
      return hub.asked.toSorted();
    };
    const usual = await outage();
    hub.fails = (what) => (what.endsWith(' settings') || what === 'GET session' ? 0 : 500);
    await prefs.save({ lang: 'de' });
    await rest();
    expect(new Set(texts())).toEqual(new Set(['en']));
    const asked = await outage();
    expect(texts()).toEqual(Array.from({ length: many }, () => 'de'));
    expect(asked).toEqual([...new Set(asked)]);
    expect(await outage()).toEqual(usual);
  });

  it.each(PAGES)('is in the new one on %s that was still loading', async (_, page, role) => {
    const hub = mockHub();
    const answer = hold(hub);
    const { texts } = show(page, role);
    await prefs.load();
    await prefs.save({ lang: 'de' });
    await rest();
    expect(texts()).toEqual([]);
    answer();
    await rest();
    expect(texts().length).toBeGreaterThan(0);
    expect(new Set(texts())).toEqual(new Set(['de']));
  });

  it('follows in the header’s apps, in the search and at the bell, wherever one is', async () => {
    vi.useFakeTimers();
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    onTestFinished(notifications.connect({ rows: PAGE }));
    await myApps.load();
    hubSearch.setQuery('inv');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    const words = () => {
      const result = hubSearch.results.mail;
      const { view } = notifications;
      return [
        myApps.apps[0]?.name,
        result?.state === 'done' ? result.hits[0]?.title : result?.state,
        view.kind === 'ready' ? view.items[0]?.title : view.kind,
      ];
    };
    const [en, de] = ['en', 'de'].map((lang) => ['Mail', 'Invoice', 'New sign-in'].map((text) => `${text} [${lang}]`));
    expect(words()).toEqual(en);

    hub.asked.length = 0;
    hub.fails = (what) => (what.endsWith(' settings') ? 0 : 500);
    await prefs.save({ lang: 'de' });
    await vi.advanceTimersByTimeAsync(0);
    expect(words()).toEqual(en);
    const asks = ['GET apps', 'GET notifications?limit=30', 'GET search/mail?q=inv'];
    expect(hub.asked.toSorted()).toEqual(asks);

    hub.fails = () => 0;
    hub.asked.length = 0;
    await prefs.save({ lang: 'en' });
    await prefs.save({ lang: 'de' });
    await vi.advanceTimersByTimeAsync(0);
    expect(words()).toEqual(de);

    // A text that waits for the end of the typing asks then, and only then.
    hub.asked.length = 0;
    hubSearch.setQuery('invo');
    await prefs.save({ lang: 'en' });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(words()).toEqual(en);
    expect(hub.asked.filter((what) => what.includes('search'))).toEqual(['GET search/mail?q=invo']);
  });

  it('is not asked for where nobody has needed it yet', async () => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    await prefs.save({ lang: 'de' });
    await rest();
    expect(hub.asked).toEqual([]);
  });

  it('follows a change of the notices that is on its way, as its answer may be from before', async () => {
    const hub = mockHub();
    signIn('user');
    await prefs.load();
    const settings = new NotificationSettings();
    await settings.load();
    const answer = hold(hub);
    const switched = settings.toggle(null, settings.sources[0]!.topics[0]!, 'app');
    await rest();
    hub.asked.length = 0;
    hub.change({ lang: 'de' });
    const renewed = settings.renew();
    await rest();
    expect(hub.asked).toEqual([]);
    answer();
    await Promise.all([switched, renewed]);
    expect(hub.asked).toEqual(['GET notifications/settings']);
    expect(settings.sources[0]?.topics.map((t) => t.name)).toEqual(['updates [de]', 'backups [de]']);
  });
});

describe('the audit log in another language', () => {
  /** The list as it is once the page has opened. */
  async function opened(entries: number) {
    const hub = mockHub();
    hub.entries = entries;
    signIn('admin');
    const p = new AuditPage();
    onTestFinished(() => p.dispose());
    await p.load();
    hub.asked.length = 0;
    return { hub, p };
  }
  const ids = (p: AuditPage) => [p.entries.length, p.entries[0]?.id, p.entries.at(-1)?.id];
  const languages = (p: AuditPage) => [...new Set(p.entries.map((e) => e.act.slice(-3, -1)))];

  it('has the entries it showed, as many and no newer ones', async () => {
    const { hub, p } = await opened(1000);
    for (let page = 2; page <= 7; page++) await p.more();
    hub.asked.length = 0;
    hub.entries = 1002;
    hub.change({ lang: 'de' });
    const renewed = p.renew();
    expect([ids(p), languages(p)]).toEqual([[700, 1000, 301], ['en']]);
    await renewed;
    expect([ids(p), languages(p), p.next]).toEqual([[700, 1000, 301], ['de'], 301]);
    // The server cuts a page at 500.
    expect(hub.asked).toEqual(['before=1001&limit=700', 'before=501&limit=200'].map((q) => `GET admin/audit?${q}`));
    // They are still further pages, which stay when the connection returns, and go on.
    hub.asked.length = 0;
    p.reload();
    await rest();
    expect(hub.asked).toEqual(['GET admin/audit/retention']);
    await p.more();
    expect(ids(p)).toEqual([800, 1000, 201]);
  });

  it('has them once the connection is back, if that failed', async () => {
    const { hub, p } = await opened(250);
    await p.more();
    hub.change({ lang: 'de' });
    hub.fails = () => 500;
    await p.renew();
    expect([ids(p), languages(p), p.error]).toEqual([[200, 250, 51], ['en'], null]);
    hub.fails = () => 0;
    for (const asks of [['GET admin/audit?before=251&limit=200'], []]) {
      hub.asked.length = 0;
      p.reload();
      await rest();
      expect(hub.asked.toSorted()).toEqual([...asks, 'GET admin/audit/retention'].toSorted());
      expect([ids(p), languages(p)]).toEqual([[200, 250, 51], ['de']]);
    }
  });

  it('has a further page that was on its way as well', async () => {
    const { hub, p } = await opened(250);
    const answer = hold(hub);
    const more = p.more();
    hub.change({ lang: 'de' });
    const renewed = p.renew();
    answer();
    await Promise.all([more, renewed]);
    expect([ids(p), languages(p), p.loadingMore]).toEqual([[200, 250, 51], ['de'], false]);
  });

  it('has what the search finds in it, the newest as well', async () => {
    const { hub, p } = await opened(3);
    vi.useFakeTimers();
    p.setQuery('ang');
    await vi.runAllTimersAsync();
    expect(p.entries.map((e) => e.id)).toEqual([2]);
    hub.change({ lang: 'de' });
    await p.renew();
    expect(p.entries.map((e) => e.id)).toEqual([3, 2, 1]);
    expect([p.counts?.all, p.found]).toEqual([3, 3]);
  });

  it('leaves it to a search that is about to go out, or has gone out since', async () => {
    const { hub, p } = await opened(3);
    vi.useFakeTimers();
    hub.change({ lang: 'de' });
    p.setQuery('sich');
    await p.renew();
    expect(hub.asked).toEqual([]);
    await vi.runAllTimersAsync();
    expect(hub.asked).toEqual(['GET admin/audit?q=sich']);
    expect(languages(p)).toEqual(['de']);
  });

  it('asks anew for a list that is on its way, and not for one that has failed', async () => {
    const { hub, p } = await opened(3);
    const answer = hold(hub);
    p.setCats(['login']);
    hub.change({ lang: 'de' });
    void p.renew();
    answer();
    await rest();
    expect(hub.asked).toEqual(['GET admin/audit?cat=login', 'GET admin/audit?cat=login']);
    expect(languages(p)).toEqual(['de']);

    hub.fails = () => 500;
    p.setCats([]);
    await rest();
    expect(p.error).not.toBeNull();
    hub.asked.length = 0;
    await p.renew();
    expect(hub.asked).toEqual([]);
  });

  it('goes on when the connection returns meanwhile, and the file waits for it', async () => {
    const { hub, p } = await opened(250);
    await p.more();
    hub.asked.length = 0;
    const answer = hold(hub);
    hub.change({ lang: 'de' });
    void p.renew();
    await rest();
    p.reload();
    const exported = p.exportCsv('UTC');
    await rest();
    expect(hub.asked).toEqual(['GET admin/audit?before=251&limit=200', 'GET admin/audit/retention']);
    p.dispose();
    answer();
    await exported;
  });
});
