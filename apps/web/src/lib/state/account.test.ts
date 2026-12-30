// Several tabs of one browser, each with its own copy of the modules, on one hub.
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { m } from '#lib/paraglide/messages.js';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { RESET0, type Settings } from '#lib/state/prefs.svelte.ts';
import { TAB_CHANNEL, type SessionInfo } from '#lib/state/session.svelte.ts';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

/** The tab whose code runs, and the time zone the device has as far as it knows. */
const running = new AsyncLocalStorage<{ name: string; zone: string }>();

/** `BroadcastChannel` between these tabs: the others hear of a message a moment later, each as itself. */
class TabChannel {
  static open = new Set<TabChannel>();
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  readonly name: string;
  readonly #tab = running.getStore()!;
  constructor(name: string) {
    this.name = name;
    TabChannel.open.add(this);
  }
  postMessage(data: unknown) {
    for (const other of TabChannel.open) {
      if (other === this || other.name !== this.name) continue;
      running.run(other.#tab, () => setTimeout(() => other.onmessage?.(new MessageEvent('message', { data }))));
    }
  }
  close() {
    TabChannel.open.delete(this);
  }
}

const SESSION: SessionInfo = {
  user: {
    id: '01J',
    email: 'alex@example.com',
    name: 'Alex Example',
    role: 'user',
    locale: 'en',
    avatar: { photo: null, color: null },
  },
  prefs: {} as SessionInfo['prefs'],
  session: { id: 's1', auth_time: 0 },
  hub: { start: '/hub/start', account: '/hub/account', admin: null, version: '1.0.0' },
};

const ALEX = SESSION.user.id;
const ROBIN = '02K';
const CASEY = '03L';

/**
 * The hub with three accounts and their settings; Alex is signed in, in every tab, as one browser has one session. It
 * refuses a request in the name of anyone else. `asked` lists the requests, each with its tab, `named` in whose name the
 * changes among them came, and `done` whom one that stores nothing here has reached.
 */
function hub(robins: Partial<Settings> = {}, version = 1) {
  const asked: string[] = [];
  const named: unknown[] = [];
  const done: string[] = [];
  const of = (user: SessionInfo['user'], at: number, settings: Partial<Settings>) => ({
    user,
    version: at,
    settings: { ...RESET0, ...settings },
  });
  const alex = of(SESSION.user, 1, {});
  const robin = of({ ...SESSION.user, id: ROBIN, email: 'robin@example.com', name: 'Robin Example' }, version, robins);
  const casey = of({ ...SESSION.user, id: CASEY, email: 'casey@example.com', name: 'Casey Example' }, 1, {});
  let now: typeof alex | undefined = alex;
  let sessions = 1;
  /**
   * What happens once the hub has decided on a request (`GET settings`), before the answer arrives: once each. The
   * answer waits for its promise.
   */
  const after: Record<string, () => unknown> = {};
  type Reply = { status?: number; body?: unknown };
  /** As often as it is asked, for the account of the session then. */
  const every = (reply: (account: NonNullable<typeof now>, body: unknown) => Reply | Promise<Reply>) =>
    Array.from({ length: 50 }, () => ({ method, path, body, account }: Call) => {
      const what = `${method} ${path}`;
      asked.push(`${running.getStore()!.name} ${what}`);
      if (method !== 'GET') named.push(account);
      const answer = !now
        ? { status: 401, body: { error: 'unauthorized' } }
        : account !== null && account !== now.user.id
          ? { status: 409, body: { error: 'account_mismatch' } }
          : reply(now, body);
      const then = after[what];
      delete after[what];
      const waits = then?.();
      return waits instanceof Promise ? waits.then(() => answer) : answer;
    });
  const reach = (status: number, body?: unknown) =>
    every(({ user }) => {
      done.push(user.id);
      return { status, body };
    });
  /** `GET auth/me` of the account as it is now: with a new address that waits for its confirmation. */
  const change = { email: 'new@example.com', expires_at: '2026-12-30T10:00:00Z' };
  const me = ({ user }: NonNullable<typeof now>) => ({
    id: user.id,
    email: user.email,
    display_name: user.name,
    role: user.role,
    avatar: user.avatar,
    email_change: change,
  });
  const stored = ({ user, version, settings }: NonNullable<typeof now>) => ({ id: user.id, version, settings });
  mockApi({
    'GET public/config': Array.from({ length: 5 }, () => ({ body: { setup_required: false } })),
    // A moment later than the settings.
    'GET session': every(async ({ user }) => {
      const body = { ...SESSION, user, session: { id: `s${sessions}`, auth_time: 0 } };
      await new Promise((resolve) => setTimeout(resolve, 2));
      return { body };
    }),
    'GET auth/me': every((account) => ({ body: me(account) })),
    'PATCH auth/me': every((account, body) => {
      account.user = { ...account.user, name: (body as { display_name: string }).display_name };
      return { body: { status: 'ok', user: me(account) } };
    }),
    'PUT auth/me/avatar/color': every((account, body) => {
      account.user = { ...account.user, avatar: { ...account.user.avatar, color: (body as { color: string }).color } };
      return { body: { avatar: account.user.avatar } };
    }),
    'POST auth/me/email/resend': reach(200, change),
    'POST auth/sessions/revoke-others': reach(204),
    'GET admin/security': every(() => ({ body: { mfa_required: 'admins' } })),
    'PUT admin/security': reach(204),
    'GET users': every(() => ({ body: { users: [] } })),
    'POST auth/logout': every(() => {
      now = undefined;
      return { status: 204 };
    }),
    'GET settings': every((account) => ({ body: stored(account) })),
    'PUT settings': every((account, body) => {
      const { version, settings } = body as { version: number; settings: Partial<Settings> };
      if (version !== account.version) {
        return {
          status: 409,
          body: { error: 'version_conflict', version: account.version, settings: account.settings },
        };
      }
      account.version++;
      account.settings = { ...account.settings, ...settings };
      return { body: stored(account) };
    }),
  });
  return {
    asked,
    named,
    done,
    after,
    alex,
    robin,
    casey,
    settings: () => alex.settings,
    /** In another tab of the browser, which tells this one nothing of it (`tell`). */
    signIn: (account: typeof alex) => {
      now = account;
      sessions++;
    },
    /** Likewise. */
    signOut: () => {
      now = undefined;
    },
  };
}

/** Another tab, none of those opened here, names the account that is signed in now. */
function tell(id: string) {
  running.run({ name: 'other', zone: '' }, () => {
    const channel = new TabChannel(TAB_CHANNEL);
    channel.postMessage(id);
    channel.close();
  });
}

/** A tab opens the hub: `signedIn` like the layout does, otherwise it stays at the sign-in. */
async function openTab(name: string, zone = 'Europe/Berlin', signedIn = true) {
  const device = { name, zone };
  const run = <T>(action: () => T): T => running.run(device, action);
  const tab = await run(async () => {
    vi.resetModules();
    const { network, ui } = await import('@roedy/ui');
    const { prefs } = await import('#lib/state/prefs.svelte.ts');
    const { session } = await import('#lib/state/session.svelte.ts');
    const { loadSession, loadSettings, signOut } = await import('#lib/state/account.ts');
    const { ProfilePage } = await import('#lib/profile.svelte.ts');
    const { OtherDevices } = await import('#lib/other-devices.svelte.ts');
    const { AdminSecurity } = await import('#lib/admin-security.svelte.ts');
    const { replaced } = await import('../../frame/base.ts');
    session.watchTabs();
    if (signedIn) {
      await session.load();
      await loadSettings();
    }
    const pages = { profile: new ProfilePage(), devices: new OtherDevices(), admin: new AdminSecurity() };
    const [signIn, out] = [() => run(loadSession), (account?: string) => run(() => signOut(account))];
    return {
      prefs,
      session,
      ...pages,
      network,
      ui,
      signIn,
      signOut: out,
      replaced: (id: string) => run(() => replaced(id)),
    };
  });
  await rest();
  return { ...tab, run, device };
}

/**
 * Everything that follows has happened: many times the turns that a message and its request take. In turns, not in one
 * wait: on a busy machine a single one is over before the answers, which need several turns, are there.
 */
async function rest() {
  for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setTimeout(resolve, 1));
}

/** What a tab asks for when another one has announced a change, whichever it was. */
const heard = (tab: string) => [`${tab} GET session`, `${tab} GET settings`];

/** What the tabs listen to on the document, which they all share here: those of a test before no longer hear of it. */
let listened: Parameters<Document['addEventListener']>[] = [];

beforeEach(() => {
  const listen = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((...on: Parameters<Document['addEventListener']>) => {
    listened.push(on);
    listen(...on);
  });
  vi.stubGlobal('BroadcastChannel', TabChannel);
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    () => ({ timeZone: running.getStore()!.zone }) as Intl.ResolvedDateTimeFormatOptions,
  );
});

afterEach(() => {
  for (const on of listened) document.removeEventListener(...on);
  listened = [];
  TabChannel.open.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('settings saved in one tab', () => {
  it('show in the others, which ask for them and the account once each', async () => {
    const { asked } = hub();
    const [a, b, c] = [await openTab('A'), await openTab('B'), await openTab('C')];
    asked.length = 0;
    expect(await a.run(() => a.prefs.save({ lang: 'de', mode: 'dark' }))).toBe(true);
    await rest();
    for (const { prefs } of [b, c]) {
      expect([prefs.lang, prefs.values.mode, prefs.error]).toEqual(['de', 'dark', null]);
      expect(prefs.version).toBe(a.prefs.version);
    }
    expect(asked).toEqual(['A PUT settings', ...heard('B'), ...heard('C')]);
  });

  it('are all kept when two tabs save at the same time', async () => {
    const { asked, settings } = hub();
    const [a, b] = [await openTab('A'), await openTab('B')];
    asked.length = 0;
    const saved = [
      a.run(() => a.prefs.save({ font_size: 'large' })),
      b.run(() => b.prefs.save({ density: 'compact' })),
    ];
    expect(await Promise.all(saved)).toEqual([true, true]);
    await rest();
    for (const values of [settings(), a.prefs.values, b.prefs.values]) {
      expect(values).toMatchObject({ font_size: 'large', density: 'compact' });
    }
    // The second one met the state of the first and went out again.
    expect(asked).toEqual(['A PUT settings', 'B PUT settings', 'B PUT settings', ...heard('B'), ...heard('A')]);
  });

  it('come to rest between tabs that see the device in different time zones', async () => {
    const { asked, settings } = hub();
    const [a, b] = [await openTab('A', 'Europe/Berlin'), await openTab('B', 'Asia/Tokyo')];
    // The second tab reports its zone as every tab does at the start; the first one learns of it and leaves it.
    expect(asked).toEqual([
      'A GET session',
      'A GET settings',
      'B GET session',
      'B GET settings',
      'B PUT settings',
      ...heard('A'),
    ]);
    asked.length = 0;
    await a.run(() => a.prefs.save({ mode: 'dark' }));
    await rest();
    expect(asked).toEqual(['A PUT settings', ...heard('B')]);
    expect([settings().time_zone, b.prefs.values.mode]).toEqual(['Asia/Tokyo', 'dark']);
    asked.length = 0;
    // The first one is shown: now its zone counts.
    await a.run(() => a.prefs.followZone());
    await rest();
    expect(asked).toEqual(['A GET settings', 'A PUT settings', ...heard('B')]);
    expect(settings().time_zone).toBe('Europe/Berlin');
    // Each goes on showing the times of its own.
    expect([a, b].map((tab) => tab.run(() => tab.prefs.timeZone))).toEqual(['Europe/Berlin', 'Asia/Tokyo']);
  });

  it('are told of after the sign-in when that itself saved some and did not know the account yet', async () => {
    const { asked, settings } = hub();
    const [a, b] = [await openTab('A'), await openTab('B', 'Asia/Tokyo', false)];
    asked.length = 0;
    expect(await b.signIn()).toBe('in');
    await rest();
    expect(asked).toEqual(['B GET settings', 'B PUT settings', 'B GET session', ...heard('A')]);
    expect([settings().time_zone, a.prefs.values.time_zone]).toEqual(['Asia/Tokyo', 'Asia/Tokyo']);
  });

  it('stay in their tab without `BroadcastChannel`, until the next one loads', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const { asked } = hub();
    const [a, b] = [await openTab('A'), await openTab('B')];
    asked.length = 0;
    expect(await a.run(() => a.prefs.save({ mode: 'dark' }))).toBe(true);
    await rest();
    expect([asked, b.prefs.values.mode]).toEqual([['A PUT settings'], null]);
    const c = await openTab('C');
    expect(c.prefs.values.mode).toBe('dark');
  });
});

describe('the account changed on Profile in one tab', () => {
  it('shows its name and colour in the others at once, which ask once each and tell nobody', async () => {
    const { asked } = hub();
    const [a, b, c] = [await openTab('A'), await openTab('B'), await openTab('C')];
    await a.run(() => a.profile.load());
    asked.length = 0;
    await a.run(() => {
      a.profile.editName();
      a.profile.setName('Alex Rivera');
      return a.profile.saveName();
    });
    await rest();
    // The tab itself reads its session as well.
    expect(asked).toEqual(['A PATCH auth/me', 'A GET session', ...heard('B'), ...heard('C')]);
    asked.length = 0;
    await a.run(() => a.profile.setColor('sky'));
    await rest();
    expect(asked).toEqual(['A PUT auth/me/avatar/color', ...heard('B'), ...heard('C')]);
    for (const { session } of [a, b, c]) {
      expect([session.user?.name, session.avatar]).toEqual(['Alex Rivera', { photo: null, color: 'sky' }]);
    }
  });

  it('shows on a Profile open in another one, and rests there', async () => {
    const { asked } = hub();
    const [a, b] = [await openTab('A'), await openTab('B')];
    for (const tab of [a, b]) await tab.run(() => tab.profile.load());
    asked.length = 0;
    await a.run(() => a.profile.setColor('sage'));
    await rest();
    // As the page does each time its session was read again.
    for (const tab of [a, b]) await tab.run(() => tab.profile.catchUp());
    await rest();
    expect(b.profile.me?.avatar.color).toBe('sage');
    expect(asked).toEqual(['A PUT auth/me/avatar/color', ...heard('B'), 'B GET auth/me']);
  });

  it('shows in another one also when that has just set the colour from before it', async () => {
    const mock = hub();
    const [a, b] = [await openTab('A'), await openTab('B')];
    await a.run(() => a.profile.load());
    mock.asked.length = 0;
    // What Profile there has read of a change just before arrives while the tab asks for its session.
    mock.after['GET session'] = () => b.session.setAvatar({ photo: null, color: 'rose' });
    await a.run(() => a.profile.setColor('sage'));
    await rest();
    expect(b.session.avatar.color).toBe('sage');
    // Which of the two is the newer one, only another answer tells.
    expect(mock.asked).toEqual(['A PUT auth/me/avatar/color', ...heard('B'), 'B GET session']);
  });

  it('keeps the account and its session here when reading it fails', async () => {
    hub();
    const [a, b] = [await openTab('A'), await openTab('B')];
    const { user } = b.session;
    vi.spyOn(b.session, 'refreshUser').mockRejectedValue(new Error('no answer'));
    await a.run(() => a.prefs.save({ mode: 'dark' }));
    await rest();
    expect([b.session.user, b.prefs.values.mode]).toEqual([user, 'dark']);
  });
});

describe('someone else who has signed in in another tab', () => {
  type Hub = ReturnType<typeof hub>;
  type Tab = Awaited<ReturnType<typeof openTab>>;
  const robins: Partial<Settings> = {
    font_size: 'large',
    lang: 'de',
    time_zone_auto: false,
    time_zone: 'America/New_York',
  };
  /** What a tab asks for once it knows of them: by itself or told by the other tab. */
  const follows = (tab: string) => [`${tab} GET session`, `${tab} GET settings`, `${tab} GET session`];

  /** The tab is Robin's, with their settings, and says nothing of what it found out. */
  function isRobins({ session, prefs, ui }: Tab, { robin }: Hub) {
    expect(session.user).toEqual(robin.user);
    expect(prefs.values).toEqual(robin.settings);
    expect([prefs.mismatched, prefs.error, ui.toast]).toEqual([false, null, null]);
  }

  it.each<[string, (tab: Tab, hub: Hub) => Promise<unknown>, string[]]>([
    [
      'a setting',
      ({ prefs }, mock) => {
        mock.signIn(mock.robin);
        return prefs.save({ mode: 'dark' });
      },
      ['A PUT settings'],
    ],
    [
      'one that met a newer state first',
      ({ prefs }, mock) => {
        mock.alex.version++;
        mock.after['PUT settings'] = () => mock.signIn(mock.robin);
        return prefs.save({ mode: 'dark' });
      },
      ['A PUT settings', 'A PUT settings'],
    ],
    [
      'one that waits behind another',
      async ({ prefs }, mock) => {
        mock.after['PUT settings'] = () => mock.signIn(mock.robin);
        const [first, second] = [prefs.save({ mode: 'dark' }), prefs.save({ density: 'compact' })];
        return (await first) || (await second);
      },
      ['A PUT settings', 'A PUT settings'],
    ],
    [
      'the time zone that the tab reports by itself',
      async ({ prefs, device }, mock) => {
        mock.after['GET settings'] = () => mock.signIn(mock.robin);
        device.zone = 'Asia/Tokyo';
        await prefs.followZone();
        await prefs.settled();
        return false;
      },
      ['A GET settings', 'A PUT settings'],
    ],
  ])('gets nothing of what is changed here, and this tab follows without a word: %s', async (_, change, sent) => {
    const mock = hub(robins);
    const a = await openTab('A');
    const { version, settings } = mock.robin;
    mock.asked.length = 0;
    expect(await a.run(() => change(a, mock))).toBe(false);
    expect([a.prefs.values.mode, a.prefs.values.density, a.prefs.error]).toEqual([
      mock.settings().mode,
      mock.settings().density,
      null,
    ]);
    await rest();
    isRobins(a, mock);
    expect(mock.robin).toMatchObject({ version, settings });
    expect(mock.asked).toEqual([...sent, ...follows('A')]);
    // Told after all, it reads once more, and that is the end of it.
    mock.asked.length = 0;
    tell(ROBIN);
    await rest();
    expect(mock.asked).toEqual(heard('A'));
    expect(await a.run(() => a.prefs.save({ mode: 'light' }))).toBe(true);
    expect([mock.robin.settings.mode, mock.named.at(-1)]).toEqual(['light', ROBIN]);
  });

  it.each([
    ['', 'Europe/Berlin', []],
    [', also when that has the hub refuse what the tab reports', 'Asia/Tokyo', ['A PUT settings']],
  ])('while this tab signs in gets their own settings here%s', async (_, zone, reported) => {
    const mock = hub(robins);
    const a = await openTab('A', zone, false);
    mock.after['GET settings'] = () => mock.signIn(mock.robin);
    expect(await a.signIn()).toBe('in');
    await rest();
    isRobins(a, mock);
    expect(mock.asked).toEqual(['A GET settings', ...reported, 'A GET session', 'A GET session', 'A GET settings']);
    expect([mock.settings(), mock.robin.version]).toEqual([RESET0, 1]);
  });

  it('while this tab signs in gets what it knows of the device too, as after a sign-in here', async () => {
    const mock = hub();
    const a = await openTab('A', 'Asia/Tokyo', false);
    mock.after['GET settings'] = () => mock.signIn(mock.robin);
    await a.signIn();
    await rest();
    isRobins(a, mock);
    expect([mock.settings().time_zone, mock.robin.settings.time_zone]).toEqual([RESET0.time_zone, 'Asia/Tokyo']);
    // Refused for Alex, then theirs.
    expect(mock.named).toEqual([ALEX, ROBIN]);
  });

  it('while this tab signs in and is gone again leaves the settings to be read once more', async () => {
    const mock = hub(robins);
    const a = await openTab('A', 'Asia/Tokyo', false);
    mock.after['GET settings'] = () => mock.signIn(mock.robin);
    mock.after['PUT settings'] = () => {
      mock.signIn(mock.alex);
      mock.alex.settings = { ...RESET0, density: 'compact' };
    };
    expect(await a.signIn()).toBe('in');
    await rest();
    expect([a.session.user?.id, a.prefs.values.density]).toEqual([ALEX, 'compact']);
    expect(mock.asked).toEqual(['A GET settings', 'A PUT settings', ...heard('A').slice(0, 1), ...heard('A')]);
  });

  it('and out again before this tab has their settings leaves nobody signed in here', async () => {
    const mock = hub(robins);
    const a = await openTab('A', 'Europe/Berlin', false);
    mock.after['GET settings'] = () => mock.signIn(mock.robin);
    // The second time the tab asks for the account, since the settings it has are Alex's.
    mock.after['GET session'] = () => (mock.after['GET session'] = mock.signOut);
    await a.signIn();
    await rest();
    expect([a.session.user, a.prefs.remote, a.prefs.values]).toEqual([null, false, RESET0]);
    expect(mock.asked).toEqual(['A GET settings', 'A GET session', ...heard('A'), 'A GET session']);
  });

  it('is followed once each time when they and the one before take turns', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    mock.after['GET session'] = () => mock.signIn(mock.alex);
    tell(ROBIN);
    await rest();
    expect([a.session.user?.id, a.prefs.values, a.prefs.mismatched]).toEqual([ALEX, RESET0, false]);
    expect(mock.asked).toEqual([...follows('A'), 'A GET settings', 'A GET session']);
  });

  it('while this tab opens gets their own account here', async () => {
    const mock = hub(robins);
    mock.after['GET session'] = () => mock.signIn(mock.robin);
    const a = await openTab('A');
    isRobins(a, mock);
    expect(mock.asked).toEqual(['A GET session', 'A GET settings', ...follows('A')]);
  });

  it('gets nothing of the language and theme here when the account is new', async () => {
    const mock = hub({}, 0);
    const a = await openTab('A');
    await a.run(() => a.prefs.save({ lang: 'de', mode: 'dark' }));
    mock.signIn(mock.robin);
    tell(ROBIN);
    await rest();
    isRobins(a, mock);
    // The browser's region as ever, and what goes with it.
    expect(mock.robin.settings).toEqual({ ...RESET0, region: 'US' });
  });

  it('is nobody else when it is the same person again: what waits is stored', async () => {
    const mock = hub();
    const a = await openTab('A');
    mock.named.length = 0;
    mock.after['PUT settings'] = () => mock.signIn(mock.alex);
    const saves = a.run(() => [a.prefs.save({ mode: 'dark' }), a.prefs.save({ density: 'compact' })]);
    expect(await Promise.all(saves)).toEqual([true, true]);
    expect(mock.settings()).toMatchObject({ mode: 'dark', density: 'compact' });
    expect(mock.named).toEqual([ALEX, ALEX]);
  });

  it('and is gone again by the time this tab asks leaves its account, with the settings as they are stored', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    mock.after['PUT settings'] = () => {
      mock.signIn(mock.alex);
      mock.alex.settings = { ...RESET0, density: 'compact' };
    };
    expect(await a.run(() => a.prefs.save({ mode: 'dark' }))).toBe(false);
    await rest();
    expect([a.session.user?.id, a.prefs.values]).toEqual([ALEX, { ...RESET0, density: 'compact' }]);
    expect(mock.asked).toEqual(['A PUT settings', ...heard('A')]);
  });

  it('and is gone again, but the settings cannot be read, leaves those to be read when the connection is back', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    mock.after['PUT settings'] = () => {
      mock.signIn(mock.alex);
      mock.alex.settings = { ...RESET0, density: 'compact' };
      mock.after['GET session'] = () => a.network.simulate(true);
    };
    expect(await a.run(() => a.prefs.save({ mode: 'dark' }))).toBe(false);
    await rest();
    const first = ['A PUT settings', 'A GET session'];
    expect([mock.asked, a.session.user?.id, a.prefs.values]).toEqual([first, ALEX, RESET0]);
    a.run(() => a.network.simulate(false));
    await rest();
    expect([a.session.user?.id, a.prefs.values]).toEqual([ALEX, { ...RESET0, density: 'compact' }]);
    expect(mock.asked).toEqual([...first, ...heard('A')]);
  });

  it('is not asked for without end: not without a connection, and not when the hub’s answers never fit', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    mock.after['PUT settings'] = () => a.network.simulate(true);
    expect(await a.run(() => a.prefs.save({ mode: 'dark' }))).toBe(false);
    await rest();
    expect([mock.asked, a.session.user?.id]).toEqual([['A PUT settings'], ALEX]);
    // Once it is back, the tab follows.
    a.run(() => a.network.simulate(false));
    await rest();
    isRobins(a, mock);
    expect(mock.asked).toEqual(['A PUT settings', ...follows('A')]);

    // Something between the tab and the hub keeps an old answer.
    vi.spyOn(a.session, 'refreshUser').mockImplementation(() => {
      mock.asked.push('A GET session');
      return Promise.resolve();
    });
    mock.signIn(mock.alex);
    mock.asked.length = 0;
    expect(await a.run(() => a.prefs.save({ mode: 'dark' }))).toBe(false);
    await rest();
    expect(mock.asked).toEqual(['A PUT settings', ...heard('A'), ...heard('A'), ...heard('A')]);
  });

  it.each<[string, (tab: Tab) => void, string[]]>([
    ['', () => {}, []],
    [', nor by a change that goes out before', ({ prefs }) => prefs.set({ mode: 'dark' }), ['A PUT settings']],
  ])('stays signed in when the one before signs out here%s: this tab only follows', async (_, change, sent) => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.named.length = 0;
    mock.signIn(mock.robin);
    a.run(() => change(a));
    expect(await a.signOut()).toBe('switched');
    await rest();
    isRobins(a, mock);
    // However far this tab had come by then, it is Alex who signs out.
    expect(mock.named).toEqual([...sent.map(() => ALEX), ALEX]);
    expect(mock.asked.filter((what) => what === 'A POST auth/logout')).toHaveLength(1);
    expect(mock.robin.settings.mode).toBeNull();
    // Whoever signs out from now on is Robin.
    expect(await a.signOut()).toBe('out');
    expect([mock.named.at(-1), a.session.user]).toEqual([ROBIN, null]);
  });

  it('stays signed in when a sign-in that was left here ends the session it had created', async () => {
    const mock = hub(robins);
    const a = await openTab('A', 'Europe/Berlin', false);
    // Alex's was there until Robin signed in.
    mock.signIn(mock.robin);
    expect(await a.signOut(ALEX)).toBe('out');
    expect(mock.named).toEqual([ALEX]);
    expect(await a.signIn()).toBe('in');
    expect(a.session.user?.id).toBe(ROBIN);
  });

  it('is not brought up here by the answer to a change from before the sign-out', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    await a.run(() => a.profile.load());
    const late = Promise.withResolvers<void>();
    mock.after['PATCH auth/me'] = () => late.promise;
    a.profile.editName();
    a.profile.setName('Alex Rivera');
    const saving = a.run(() => a.profile.saveName());
    await rest();
    expect(await a.signOut()).toBe('out');
    mock.signIn(mock.robin);
    mock.asked.length = 0;
    late.resolve();
    await saving;
    await rest();
    expect([a.session.user, mock.asked]).toEqual([null, []]);
  });

  it('and out again leaves nobody to sign out here', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.signIn(mock.robin);
    mock.after['POST auth/logout'] = mock.signOut;
    expect(await a.signOut()).toBe('out');
    expect([a.session.user, a.prefs.values]).toEqual([null, RESET0]);
  });

  it('and is gone again, or cannot be asked for, leaves the account signed in: the sign-out has failed', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.signIn(mock.robin);
    mock.after['POST auth/logout'] = () => mock.signIn(mock.alex);
    expect(await a.signOut()).toBe('failed');
    await rest();
    expect([a.session.user?.id, a.prefs.mismatched]).toEqual([ALEX, false]);

    mock.signIn(mock.robin);
    mock.after['POST auth/logout'] = () => a.network.simulate(true);
    expect(await a.signOut()).toBe('failed');
    expect(a.session.user?.id).toBe(ALEX);
    // Once the connection is back, the tab follows.
    a.run(() => a.network.simulate(false));
    await rest();
    isRobins(a, mock);
  });

  it.each<[string, (tab: Tab) => Promise<void>, string]>([
    [
      'the name',
      async ({ profile }) => {
        profile.editName();
        profile.setName('Alex Rivera');
        await profile.saveName();
        // What is typed stays in its field until the page shows the other account.
        expect([profile.nameDraft, profile.nameErr, profile.saving]).toEqual(['Alex Rivera', null, false]);
      },
      'A PATCH auth/me',
    ],
    ['the colour', ({ profile }) => profile.setColor('sky'), 'A PUT auth/me/avatar/color'],
  ])('keeps their own when the page changes %s, and this tab follows', async (_, change, sent) => {
    const mock = hub(robins);
    const a = await openTab('A');
    await a.run(() => a.profile.load());
    const { user } = mock.robin;
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    await a.run(() => change(a));
    await rest();
    expect(mock.robin.user).toEqual(user);
    isRobins(a, mock);
    expect(mock.asked).toEqual([sent, ...follows('A')]);
    // As the page does when its session is another one.
    a.run(() => a.profile.follow(a.session.user?.id));
    await rest();
    expect([a.profile.me?.display_name, a.profile.nameDraft]).toEqual(['Robin Example', null]);
  });

  it.each<[string, (tab: Tab) => Promise<unknown> | void, string, string]>([
    [
      '"Sign out all others"',
      ({ devices }) => devices.signOut(),
      'A POST auth/sessions/revoke-others',
      'Couldn’t sign out the other devices',
    ],
    [
      '"Resend link"',
      ({ profile }) => profile.resend(),
      'A POST auth/me/email/resend',
      'That didn’t work. Please try again.',
    ],
    [
      'a change in the administration',
      ({ admin }) => admin.pick('none'),
      'A PUT admin/security',
      'That didn’t work. Please try again.',
    ],
  ])('keeps what is theirs when the page still shows the one before and sends %s, which failed', async (...row) => {
    const [, change, sent, said] = row;
    const mock = hub(robins);
    const a = await openTab('A');
    await a.run(() => Promise.all([a.profile.load(), a.admin.load()]));
    mock.asked.length = 0;
    mock.named.length = 0;
    mock.signIn(mock.robin);
    await a.run(() => change(a));
    await rest();
    // Refused, and nobody sends it again. That it failed is said, and still when the page shows who is signed in now.
    expect([mock.done, mock.named, mock.asked]).toEqual([[], [ALEX], [sent, ...follows('A')]]);
    expect([a.ui.toast?.text, a.ui.toast?.error]).toEqual([said, true]);
    expect([a.session.user, a.prefs.values]).toEqual([mock.robin.user, mock.robin.settings]);
  });

  it.each<[string, (tab: Tab) => Promise<unknown> | void, string | undefined]>([
    ['this tab shows them by then', () => tell(ROBIN), ROBIN],
    ['the one before signs out here', ({ signOut }) => signOut(), undefined],
  ])('gets nothing that still waits behind another change of the one before when %s', async (_, change, shown) => {
    const mock = hub(robins);
    const a = await openTab('A');
    await a.run(() => a.admin.load());
    const first = Promise.withResolvers<void>();
    mock.after['PUT admin/security'] = () => first.promise;
    a.run(() => {
      a.admin.pick('none');
      a.admin.pick('admins');
    });
    if (shown) mock.signIn(mock.robin);
    await a.run(() => change(a));
    await rest();
    mock.signIn(mock.robin);
    expect(a.session.user?.id).toBe(shown);
    mock.asked.length = 0;
    first.resolve();
    await rest();
    // The first one was on its way as Alex's. The second has not gone out, which is said as if the hub had refused it.
    expect([mock.done, mock.asked]).toEqual([[ALEX], []]);
    const said = m.error_act({}, { locale: shown ? 'de' : 'en' });
    expect([a.ui.toast?.text, a.ui.toast?.error]).toEqual([said, true]);
    // What Robin does here goes out as ever.
    expect(await a.signIn()).toBe('in');
    await a.run(() => a.admin.load());
    a.run(() => a.admin.pick('none'));
    await rest();
    expect([mock.done, mock.named.at(-1)]).toEqual([[ALEX, ROBIN], ROBIN]);
  });

  it('is found by the bell, too, which asks the hub itself', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.asked.length = 0;
    mock.signIn(mock.robin);
    // It had shown yet another one, whom this tab does not show.
    a.replaced('03C');
    await rest();
    expect(mock.asked).toEqual([]);
    a.replaced(ALEX);
    await rest();
    isRobins(a, mock);
    expect(mock.asked).toEqual(follows('A'));
  });

  it('gets the pages for guests to themselves: what is sent there is for whoever opens them', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    mock.signIn(mock.robin);
    vi.stubGlobal('location', new URL('http://localhost/login?reauth=1'));
    await a.run(() => a.devices.signOut());
    await rest();
    expect([mock.done, mock.named, a.session.user?.id]).toEqual([[ROBIN], [null], ALEX]);
  });

  it('is found also when the page is behind this tab, which knows only of someone in between', async () => {
    const mock = hub(robins);
    const a = await openTab('A');
    await a.run(() => a.profile.load());
    mock.signIn(mock.casey);
    tell(CASEY);
    await rest();
    // It is the component that has the page follow, so here it is still the one before.
    expect([a.session.user?.id, a.profile.me?.id]).toEqual([CASEY, ALEX]);
    mock.signIn(mock.robin);
    await a.run(() => a.profile.setColor('sky'));
    await rest();
    // The page has followed this tab, and the read for Casey was refused in turn.
    isRobins(a, mock);
    expect(a.profile.me).toBeNull();
    expect([mock.alex, mock.casey, mock.robin].map(({ user }) => user.avatar.color)).toEqual([null, null, null]);
  });
});

describe('a sign-in here while this tab still loads', () => {
  it('counts, also when what it was loading for the account before is through only then', async () => {
    const mock = hub();
    const a = await openTab('A');
    // Robin has signed in in another tab. Before their settings are here, they sign out in this one.
    const late = Promise.withResolvers<void>();
    mock.signIn(mock.robin);
    mock.after['GET settings'] = () => late.promise;
    tell(ROBIN);
    await rest();
    expect(await a.signOut()).toBe('out');
    // Alex signs in at once, and is asked for when the settings come that nobody waits for any more.
    mock.signIn(mock.alex);
    mock.after['GET session'] = () => late.resolve();
    mock.asked.length = 0;
    expect(await a.signIn()).toBe('in');
    await rest();
    expect([a.session.user?.id, a.prefs.remote, a.prefs.mismatched]).toEqual([ALEX, true, false]);
    expect(mock.asked).toEqual(['A GET settings', 'A GET session']);
  });

  it('is what the one before it tells, too, that has the answer of a moment ago: nobody', async () => {
    const mock = hub();
    const a = await openTab('A', 'Europe/Berlin', false);
    mock.signOut();
    let second: Promise<unknown> | undefined;
    mock.after['GET session'] = () => {
      mock.signIn(mock.robin);
      second = a.signIn();
    };
    expect(await a.signIn()).toBe('in');
    expect([await second, a.session.user?.id]).toEqual(['in', ROBIN]);
  });

  it('is what the one before it tells, too: who is signed in now', async () => {
    const mock = hub();
    const a = await openTab('A', 'Europe/Berlin', false);
    const late = Promise.withResolvers<void>();
    mock.after['GET settings'] = () => late.promise;
    const first = a.signIn();
    await rest();
    mock.signOut();
    expect(await a.signIn()).toBe('out');
    late.resolve();
    expect(await first).toBe('out');
    expect(mock.asked).toEqual(['A GET settings', 'A GET settings', 'A GET session']);
  });

  it('brings the settings also when an answer from before it, that nobody is signed in, arrives only then', async () => {
    const mock = hub();
    const a = await openTab('A');
    // The session ends, and the hub's word on that takes its time.
    const late = Promise.withResolvers<void>();
    mock.signOut();
    mock.after['GET session'] = () => late.promise;
    void a.run(() => a.session.refreshUser());
    await rest();
    // Alex signs in once more on this page, which still shows them.
    mock.signIn(mock.alex);
    mock.after['GET settings'] = async () => {
      late.resolve();
      await rest();
    };
    mock.asked.length = 0;
    expect(await a.signIn()).toBe('in');
    await rest();
    expect([a.session.user?.id, a.prefs.loaded, a.prefs.remote]).toEqual([ALEX, true, true]);
    expect(mock.asked).toEqual(['A GET settings', 'A GET session', 'A GET settings']);
  });
});

describe('what comes while an old catch-up still waits', () => {
  it('is not lost', async () => {
    const mock = hub({ mode: 'light', lang: 'de' });
    const a = await openTab('A');
    // The answer to the next `GET session` takes its time.
    const late = Promise.withResolvers<void>();
    const fetch = globalThis.fetch;
    let armed = true;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const answer = await fetch(input, init);
      if (armed && String(input).endsWith('/session')) {
        armed = false;
        await late.promise;
      }
      return answer;
    });
    // Someone else has signed in; a change is refused, and the tab catches up, without an answer so far.
    mock.signIn(mock.robin);
    void a.run(() => a.prefs.save({ mode: 'dark' }));
    await rest();
    // Alex signs out elsewhere and in again here, and between the two answers Robin does.
    mock.signOut();
    tell('nobody');
    await rest();
    mock.signIn(mock.alex);
    mock.after['GET settings'] = () => mock.signIn(mock.robin);
    await a.signIn();
    await rest();
    late.resolve();
    await rest();
    expect([a.session.user?.id, a.prefs.mismatched]).toEqual([ROBIN, false]);
  });
});

describe('a hub that has nothing but errors while this tab catches up', () => {
  /** Every request for `what` ends in an error of the hub from now on, until the function returned is called. */
  function failing(what: string) {
    const fetch = globalThis.fetch;
    let asked = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const answer = await fetch(input, init);
      if (!String(input).endsWith(`/${what}`)) return answer;
      asked++;
      return Response.json({ error: 'internal' }, { status: 503 });
    });
    return () => {
      vi.stubGlobal('fetch', fetch);
      return asked;
    };
  }

  it('is asked again with the next request in the name of the account that is still shown', async () => {
    const mock = hub({ density: 'compact' });
    const a = await openTab('A');
    const works = failing('session');
    // Another tab saved something of Alex's just before Robin signed in: what this one reads then are Robin's settings.
    mock.signIn(mock.robin);
    tell(ALEX);
    await rest();
    expect([a.session.user?.id, a.prefs.values.density, a.prefs.mismatched]).toEqual([ALEX, 'compact', true]);
    expect(works()).toBeGreaterThan(1);
    await rest();
    expect(a.session.user?.id).toBe(ALEX);
    // As the bell asks when the tab is shown, say.
    a.replaced(ALEX);
    await rest();
    expect([a.session.user?.id, a.prefs.values.density, a.prefs.mismatched]).toEqual([ROBIN, 'compact', false]);
  });

  it('is asked again when the tab is shown, if the settings are those of someone who is gone again', async () => {
    // The time zone is that of the device for both: a new one would have the settings load anyway.
    const mock = hub({ density: 'compact', time_zone: 'Europe/Berlin' });
    const a = await openTab('A');
    let works = () => 0;
    mock.signIn(mock.robin);
    mock.after['GET settings'] = () => {
      mock.signIn(mock.alex);
      // This request is answered; those after it fail.
      works = failing('settings');
    };
    tell(ALEX);
    await rest();
    expect([a.session.user?.id, a.prefs.values.density, a.prefs.mismatched]).toEqual([ALEX, 'compact', true]);
    expect(works()).toBe(3);
    a.run(() => document.dispatchEvent(new Event('visibilitychange')));
    await rest();
    expect([a.session.user?.id, a.prefs.values.density, a.prefs.mismatched]).toEqual([ALEX, 'normal', false]);
  });
});

describe('a connection that was lost and is back', () => {
  type Hub = ReturnType<typeof hub>;
  type Tab = Awaited<ReturnType<typeof openTab>>;

  /** The hub does what it is asked next with `what`, but its answer gets lost, and with it the connection. */
  function loseAnswer(tab: Tab, mock: Hub, what: string) {
    mock.after[what] = () => {
      tab.network.simulate(true);
      throw new TypeError('Failed to fetch');
    };
  }
  const back = (tab: Tab) => tab.run(() => tab.network.simulate(false));

  it.each<[string, string, (tab: Tab) => Promise<unknown>, (tab: Tab) => unknown, [unknown, unknown]]>([
    [
      'the name',
      'PATCH auth/me',
      ({ profile }) => {
        profile.editName();
        profile.setName('Alex Rivera');
        return profile.saveName();
      },
      ({ session }) => session.user?.name,
      ['Alex Example', 'Alex Rivera'],
    ],
    [
      'the colour',
      'PUT auth/me/avatar/color',
      ({ profile }) => profile.setColor('sky'),
      ({ session }) => session.avatar.color,
      [null, 'sky'],
    ],
    [
      'a setting',
      'PUT settings',
      ({ prefs }) => prefs.save({ mode: 'dark' }),
      ({ prefs }) => prefs.values.mode,
      [null, 'dark'],
    ],
  ])('shows %s as the hub has it when only the answer to saving it got lost', async (_, sent, save, shown, values) => {
    const mock = hub();
    const a = await openTab('A');
    await a.run(() => a.profile.load());
    mock.asked.length = 0;
    loseAnswer(a, mock, sent);
    await a.run(() => save(a));
    await rest();
    expect([shown(a), mock.asked]).toEqual([values[0], [`A ${sent}`]]);
    back(a);
    await rest();
    expect(shown(a)).toEqual(values[1]);
    expect(mock.asked).toEqual([`A ${sent}`, ...heard('A')]);
  });

  it('leaves what is typed, saved or chosen at that moment', async () => {
    const mock = hub();
    const a = await openTab('A');
    await a.run(() => a.profile.load());
    a.run(() => a.network.simulate(true));
    a.run(() => {
      a.profile.editName();
      a.profile.setName('Alex Riv');
    });
    mock.asked.length = 0;
    // The connection returns while a setting is on its way, and before the answers another one and the colour change.
    const slow = Promise.withResolvers<void>();
    mock.after['PUT settings'] = () => slow.promise;
    mock.after['GET session'] = () => a.run(() => void a.profile.setColor('sky'));
    mock.after['GET settings'] = () => a.run(() => a.prefs.set({ density: 'compact' }));
    a.run(() => {
      a.network.simulate(false);
      a.prefs.set({ mode: 'dark' });
    });
    await rest();
    expect([a.session.avatar.color, a.prefs.values.mode]).toEqual(['sky', 'dark']);
    slow.resolve();
    await rest();
    expect(a.profile.nameDraft).toBe('Alex Riv');
    expect([a.session.avatar.color, a.profile.me?.avatar.color]).toEqual(['sky', 'sky']);
    expect(a.prefs.values).toMatchObject({ mode: 'dark', density: 'compact' });
    expect(mock.settings()).toMatchObject({ mode: 'dark', density: 'compact' });
    // The session once more: its answer still named the colour before.
    expect(mock.asked.filter((what) => what.includes(' GET '))).toEqual(['A GET session', ...heard('A')]);
  });

  it('has nobody read beside a sign-in that reads both itself, whose answer may be the one that brings it back', async () => {
    const mock = hub();
    const a = await openTab('A');
    mock.asked.length = 0;
    a.network.record(location.origin, false);
    expect(await a.signIn()).toBe('in');
    await rest();
    expect([a.network.offline, mock.asked]).toEqual([false, ['A GET settings', 'A GET session']]);
  });

  it('has nobody read where nobody is signed in, and nobody read twice for a catch-up under way', async () => {
    const mock = hub();
    const [a, b] = [await openTab('A'), await openTab('B', 'Europe/Berlin', false)];
    mock.asked.length = 0;
    for (const { network } of [a, b]) network.record(location.origin, false);
    b.run(() => b.network.record(location.origin, true));
    await rest();
    expect(mock.asked).toEqual([]);
    mock.signIn(mock.robin);
    // The first answer is that of the catch-up itself.
    a.replaced(ALEX);
    await rest();
    expect([a.network.offline, a.session.user?.id, a.prefs.mismatched]).toEqual([false, ROBIN, false]);
    expect(mock.asked).toEqual(['A GET session', 'A GET settings', 'A GET session']);
  });
});
