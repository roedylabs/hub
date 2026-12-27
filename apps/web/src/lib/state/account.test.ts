// Several tabs of one browser, each with its own copy of the modules, on one hub.
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { RESET0, type Settings } from '#lib/state/prefs.svelte.ts';
import type { SessionInfo } from '#lib/state/session.svelte.ts';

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

/** The hub with this account and its settings; `asked` lists the requests for them, each with its tab. */
function hub() {
  const asked: string[] = [];
  let stored: { version: number; settings: Settings } = { version: 1, settings: { ...RESET0 } };
  let user = SESSION.user;
  /** `GET auth/me` of the account as it is now. */
  const me = () => ({ id: user.id, email: user.email, display_name: user.name, role: user.role, avatar: user.avatar });
  /** As often as it is asked, with what is to be answered then. */
  const every = (reply: (call: Call) => { status?: number; body: unknown } | Promise<{ body: unknown }>) =>
    Array.from({ length: 50 }, () => (call: Call) => {
      asked.push(`${running.getStore()!.name} ${call.method} ${call.path}`);
      return reply(call);
    });
  mockApi({
    'GET public/config': Array.from({ length: 5 }, () => ({ body: { setup_required: false } })),
    // A moment later than the settings.
    'GET session': every(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return { body: { ...SESSION, user } };
    }),
    'GET auth/me': every(() => ({ body: me() })),
    'PATCH auth/me': every(({ body }) => {
      user = { ...user, name: (body as { display_name: string }).display_name };
      return { body: { status: 'ok', user: me() } };
    }),
    'PUT auth/me/avatar/color': every(({ body }) => {
      user = { ...user, avatar: { ...user.avatar, color: (body as { color: string }).color } };
      return { body: { avatar: user.avatar } };
    }),
    'GET settings': every(() => ({ body: stored })),
    'PUT settings': every(({ body }) => {
      const { version, settings } = body as typeof stored;
      if (version !== stored.version) return { status: 409, body: { error: 'version_conflict', ...stored } };
      stored = { version: version + 1, settings: { ...stored.settings, ...settings } };
      return { body: stored };
    }),
  });
  return { asked, settings: () => stored.settings };
}

/** A tab opens the hub: `signedIn` like the layout does, otherwise it stays at the sign-in. */
async function openTab(name: string, zone = 'Europe/Berlin', signedIn = true) {
  const run = <T>(action: () => T): T => running.run({ name, zone }, action);
  const tab = await run(async () => {
    vi.resetModules();
    const { prefs } = await import('#lib/state/prefs.svelte.ts');
    const { session } = await import('#lib/state/session.svelte.ts');
    const { loadSession, loadSettings } = await import('#lib/state/account.ts');
    const { ProfilePage } = await import('#lib/profile.svelte.ts');
    session.watchTabs();
    if (signedIn) {
      await session.load();
      await loadSettings();
    }
    return { prefs, session, profile: new ProfilePage(), signIn: () => run(loadSession) };
  });
  await rest();
  return { ...tab, run };
}

/** Everything that follows has happened: many times what a message and its request take. */
const rest = () => new Promise((resolve) => setTimeout(resolve, 40));

/** What a tab asks for when another one has announced a change, whichever it was. */
const heard = (tab: string) => [`${tab} GET session`, `${tab} GET settings`];

beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', TabChannel);
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    () => ({ timeZone: running.getStore()!.zone }) as Intl.ResolvedDateTimeFormatOptions,
  );
});

afterEach(() => {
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
