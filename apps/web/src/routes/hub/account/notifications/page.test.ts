// Page tests of Settings › Notifications, state by state; the helpers and the queue of changes are in
// `#lib/notifications-page.test.ts`.
import { fireEvent, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { goto } from '$app/navigation';
import { network, ui } from '@roedy/ui';
import type { Channel, NotificationSource } from '#lib/notification-settings.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { push, type PushSubscriptionEntry } from '#lib/push.svelte.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import {
  renderSignedIn,
  resetSignedIn,
  setLargePhone,
  setPhone,
  type ApiRoutes,
  type Role,
} from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(goto).mockClear();
  push.reset();
  push.readEnv();
  resetSignedIn();
});

const HOUR = 3_600_000;
const FAILS = { status: 500, body: { error: 'internal' } };
const STORED: { version: number; settings: Partial<Settings> } = { version: 3, settings: { lang: 'en', mode: null } };
/** The account's settings as the server has them. */
const has = (settings: Partial<Settings> = {}) => ({
  body: { ...STORED, settings: { ...STORED.settings, ...settings } },
});

/** An answer that waits until the test gives it. */
function later() {
  const { promise, resolve } = Promise.withResolvers<{ status?: number; body?: unknown }>();
  return { reply: () => promise, answer: resolve };
}
/** Gives what has been answered the time to arrive. */
const arrived = () => new Promise((resolve) => setTimeout(resolve, 5));

interface Shown {
  sources?: NotificationSource[];
  settings?: Partial<Settings>;
  api?: ApiRoutes;
  role?: Role;
  config?: Partial<PublicConfig>;
}

/** The page as it opens. */
const show = ({ sources = sourcesOf(), settings = {}, api = {}, role = 'user', config = {} }: Shown = {}) =>
  renderSignedIn(Page, {
    role,
    config,
    api: {
      'GET settings': [has(settings)],
      'GET notifications/settings': [{ body: { sources } }],
      'GET notifications': [{ body: { notifications: [], unread: 0 } }],
      'GET push/subscriptions': [{ body: { subscriptions: [] } }],
      ...api,
    },
  });
type View = ReturnType<typeof show>;

const loaded = (view: View) => view.findByRole('heading', { level: 2, name: 'Calendar' });
/** The page with everything there, the account's settings as after sign-in. */
async function open(shown: Shown = {}) {
  const view = show(shown);
  await prefs.load();
  await loaded(view);
  return view;
}

const box = (view: View, name: string) => view.getByRole('checkbox', { name });
const toggle = (view: View, name: string) => view.getByRole('switch', { name });
const button = (view: View, name: string) => view.getByRole('button', { name });
const radio = (view: View, name: string) => view.getByRole('radio', { name });
const card = (view: View, name: string) => within(view.getByRole('region', { name }));
const puts = (view: View, path = 'notifications/settings') =>
  view.calls.filter((c) => c.method === 'PUT' && c.path === path).map((c) => c.body);
/** What the banner says first. */
const verdict = (view: View) => view.getByRole('status').textContent.trim();
/** The banner's button; without one no room is kept for it. */
const step = (view: View) => view.getByRole('status').closest('section')!.querySelector('.acts')?.textContent.trim();

/** Clicks what has the focus, as the keyboard does. */
async function press(element: HTMLElement) {
  element.focus();
  await fireEvent.click(element);
  await tick();
}

/** The connection goes and comes back. */
function outage() {
  network.simulate(true);
  network.simulate(false);
}
/** Something in front of the page that takes the focus, as "No connection" does; `close` leaves it nowhere. */
function inFront() {
  const cover = document.createElement('div');
  cover.setAttribute('aria-modal', 'true');
  const inside = document.createElement('button');
  cover.append(inside);
  document.body.append(cover);
  onTestFinished(() => cover.remove());
  inside.focus();
  return { inside, close: () => cover.remove() };
}

/** Everything that can be switched off is off. */
const quiet = () =>
  sourcesOf().map((s) => ({ ...s, topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })) }));
/** The invitations arrive by push, too. */
function withPush() {
  const sources = sourcesOf();
  sources[1]!.topics[0]!.channels = ['app', 'push'];
  return sources;
}

const THIS_BROWSER: PushSubscriptionEntry = {
  id: 'me',
  endpoint: '',
  device: '',
  created_at: '',
  expires_at: null,
  current: true,
};

describe('Settings › Notifications', () => {
  it('shows the banner, the channels, do not disturb and a table per source', async () => {
    const view = await open();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Notifications');
    expect(verdict(view)).toBe('You’re in the loop');
    expect(view.getByText('All 3 kinds of notice are on')).toBeInTheDocument();
    expect(view.getByText('3 at the bell')).toBeInTheDocument();
    expect(view.getByText('2 by email')).toBeInTheDocument();
    // Nothing to change.
    expect(step(view)).toBeUndefined();
    expect(view.getByText('alex@example.com')).toBeInTheDocument();
    expect(toggle(view, 'Notification bell')).toHaveAttribute('aria-checked', 'true');
    expect(radio(view, 'Daily at 07:00')).toHaveAttribute('aria-checked', 'true');
    // jsdom has no service worker and no `PushManager`.
    expect(view.getByText('This browser can’t show push notifications')).toBeInTheDocument();
    expect(toggle(view, 'Push on this device')).toHaveAttribute('aria-disabled', 'true');
    // Security stays on at the bell and by email.
    expect(box(view, 'Bell: Security')).toHaveAttribute('aria-disabled', 'true');
    expect(box(view, 'Bell: Security')).toHaveAttribute('aria-checked', 'true');
    expect(box(view, 'Push: Security')).toHaveAttribute('aria-disabled', 'false');
    expect(box(view, 'Email: Invitations')).toHaveAttribute('aria-checked', 'false');
    expect(await view.findByText('No notices')).toBeInTheDocument();
  });

  it('heads the topics with who tells: the hub’s entries with their logos, an app with its own icon', async () => {
    const [hub, ...apps] = sourcesOf();
    const updates = { ...apps[0]!.topics[1]!, id: 'updates', name: 'Updates', description: null };
    const sources = [{ ...hub!, topics: [...hub!.topics, updates] }, ...apps];
    const view = await open({ sources, role: 'admin' });
    const tile = (name: string) => view.getByRole('region', { name }).querySelector<HTMLElement>('.htile')!;
    expect(tile('Account').querySelector('[data-app="account"]')).not.toBeNull();
    expect(tile('Admin').querySelector('[data-app="admin"]')).not.toBeNull();
    expect(tile('Calendar').querySelector('img')).toHaveAttribute('src', '/api/v1/apps/calendar/icon.svg?v=1');
    expect(card(view, 'Account').queryByRole('checkbox', { name: 'Bell: Updates' })).toBeNull();
    expect(card(view, 'Admin').getByText('Administrators')).toBeInTheDocument();
    expect(card(view, 'Admin').getByRole('checkbox', { name: 'Bell: Updates' })).toBeInTheDocument();
  });

  it('has no card "Admin" for a user', async () => {
    const view = await open();
    const heads = view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent.trim());
    expect(heads).toContain('Account');
    expect(heads).not.toContain('Admin');
  });

  it('says "Off" in the card of an app that tells nothing at all', async () => {
    const view = await open({ sources: quiet() });
    expect(card(view, 'Calendar').getByText('Off')).toBeInTheDocument();
    expect(card(view, 'Account').queryByText('Off')).toBeNull();
  });

  it('closes the check boxes up on a small phone, so that the topics keep their words whole', async () => {
    setPhone(true);
    const view = await open();
    const cells = box(view, 'Bell: Security').closest('.cells');
    const head = view.container.querySelector('.mxhead');
    expect(cells).toHaveClass('mob', 'small');
    expect(head).toHaveClass('mob', 'small');
    // A larger phone keeps the phone's columns.
    setLargePhone(true);
    await vi.waitFor(() => expect(cells).not.toHaveClass('small'));
    expect(cells).toHaveClass('mob');
    expect(head).not.toHaveClass('small');
  });
});

describe('loading', () => {
  it('keeps the card of a failed load until "Try again" has the settings, then the heading has the focus', async () => {
    const second = later();
    const view = show({
      api: { 'GET notifications/settings': [FAILS, second.reply, { body: { sources: sourcesOf() } }] },
    });
    const alert = await view.findByRole('alert');
    expect(view.getByRole('region', { name: 'Couldn’t load the notification settings' })).toContainElement(alert);
    await press(within(alert).getByRole('button', { name: 'Try again' }));
    expect(within(alert).getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    second.answer(FAILS);
    const again = await within(alert).findByRole('button', { name: 'Try again' });
    expect(again).toHaveFocus();
    await fireEvent.click(again);
    await loaded(view);
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('loads what is missing by itself once the connection is back; the focus waits for what lies in front', async () => {
    const again = later();
    const view = show({
      api: {
        'GET notifications/settings': [FAILS, again.reply],
        'GET notifications': [FAILS, { body: { notifications: [], unread: 0 } }],
      },
    });
    (await view.findByRole('button', { name: 'Try again' })).focus();
    const { inside, close } = inFront();
    outage();
    again.answer({ body: { sources: sourcesOf() } });
    await loaded(view);
    expect(await view.findByText('No notices')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(inside).toHaveFocus();
    close();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  it('follows on the return to the tab what another one has changed; what is being saved here stays', async () => {
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const change = (state: 'visible' | 'hidden') => {
      seen.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const put = later();
    const view = await open({
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }, FAILS, { body: { sources: quiet() } }],
        'PUT notifications/settings': [put.reply],
      },
    });
    const reads = () => view.calls.filter((c) => c.method === 'GET' && c.path === 'notifications/settings').length;
    change('hidden');
    expect(reads()).toBe(1);
    // Not read: the page keeps what it shows, without a word.
    change('visible');
    await arrived();
    expect([reads(), verdict(view), ui.toast]).toEqual([2, 'You’re in the loop', null]);
    change('visible');
    await vi.waitFor(() => expect(verdict(view)).toBe('Only security notices'));
    // The answer to the change on its way has everything.
    await fireEvent.click(box(view, 'Bell: Invitations'));
    change('visible');
    await arrived();
    expect(reads()).toBe(3);
    expect(box(view, 'Bell: Invitations')).toHaveAttribute('aria-checked', 'true');
    put.answer({ body: { sources: sourcesOf() } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(verdict(view)).toBe('You’re in the loop');
    view.unmount();
    change('visible');
    expect(reads()).toBe(3);
  });

  it('leaves the focus where the user has moved it', async () => {
    const again = later();
    const view = show({ api: { 'GET notifications/settings': [FAILS, again.reply] } });
    await press(await view.findByRole('button', { name: 'Try again' }));
    const elsewhere = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => elsewhere.remove());
    elsewhere.focus();
    again.answer({ body: { sources: sourcesOf() } });
    await loaded(view);
    await arrived();
    expect(elsewhere).toHaveFocus();
  });

  it('saves what is changed while the account’s settings still load, as it shows', async () => {
    const settings = later();
    const view = show({ api: { 'GET settings': [settings.reply], 'PUT settings': [has({ quiet_hours: true })] } });
    const loading = prefs.load();
    await loaded(view);
    await fireEvent.click(toggle(view, 'Quiet hours'));
    expect(toggle(view, 'Quiet hours')).toHaveAttribute('aria-checked', 'true');
    expect(ui.toast).toBeNull();
    settings.answer(has());
    await loading;
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(puts(view, 'settings')).toEqual([{ version: 3, settings: { quiet_hours: true } }]);
    expect(toggle(view, 'Quiet hours')).toHaveAttribute('aria-checked', 'true');
  });

  it('starts anew for another account that a different tab has signed in', async () => {
    const late = later();
    const none = { body: { notifications: [], unread: 0 } };
    const view = await open({
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: quiet() } }],
        'GET notifications': [none, none],
        'GET push/subscriptions': [{ body: { subscriptions: [] } }, { body: { subscriptions: [] } }],
        'PUT notifications/settings': [late.reply],
      },
    });
    await fireEvent.click(box(view, 'Bell: Invitations'));
    await fireEvent.click(button(view, 'Pause'));
    session.current = { ...session.current!, id: '01OTHER' };
    session.user = { ...session.user!, id: '01JSAM', email: 'sam@example.com' };
    await vi.waitFor(() => expect(verdict(view)).toBe('Only security notices'));
    expect(view.queryByRole('radiogroup', { name: 'For how long?' })).toBeNull();
    // What the account before it had changed is answered only now.
    late.answer({ body: { sources: sourcesOf() } });
    await arrived();
    expect(verdict(view)).toBe('Only security notices');
    expect(ui.toast).toBeNull();
  });
});

describe('saving', () => {
  it('switches a channel of a topic with its check box and says "Saved" once the server has it', async () => {
    const put = later();
    const view = await open({ api: { 'PUT notifications/settings': [put.reply] } });
    const invitations = box(view, 'Bell: Invitations');
    await fireEvent.click(invitations);
    expect(invitations).toHaveAttribute('aria-checked', 'false');
    await arrived();
    expect(ui.toast).toBeNull();
    put.answer({ body: { sources: sourcesOf(false) } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(puts(view)).toEqual([{ app: 'calendar', topic: 'invitations', channels: [], session: '01SESSION' }]);
    // A locked channel does not switch.
    await fireEvent.click(box(view, 'Email: Security'));
    expect(puts(view)).toHaveLength(1);
  });

  it('takes a channel back that could not be saved', async () => {
    const view = await open({
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [FAILS],
      },
    });
    await fireEvent.click(box(view, 'Bell: Invitations'));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: m.error_pref(), error: true }));
    await vi.waitFor(() => expect(box(view, 'Bell: Invitations')).toHaveAttribute('aria-checked', 'true'));
    await arrived();
    expect(ui.toast?.text).toBe(m.error_pref());
  });

  const HOURS = { quiet_hours: true };
  it.each<[string, (view: View) => HTMLElement, Partial<Settings>, Partial<Settings>]>([
    ['the bell', (view) => toggle(view, 'Notification bell'), { bell: false }, {}],
    ['how emails arrive', (view) => radio(view, 'One by one'), { email_digest: 'instant' }, {}],
    ['quiet hours', (view) => toggle(view, 'Quiet hours'), { quiet_hours: true }, {}],
    ['when they start', (view) => radio(view, '21:00'), { quiet_from: '21:00' }, HOURS],
    ['when they end', (view) => radio(view, '08:00'), { quiet_to: '08:00' }, HOURS],
    ['the weekends', (view) => radio(view, 'All day'), { quiet_weekend: 'day' }, HOURS],
  ])('says "Saved" only once the server has %s, and takes back what it refuses', async (_, of, change, settings) => {
    const put = later();
    const view = await open({ settings, api: { 'PUT settings': [FAILS, put.reply] } });
    const before = of(view).getAttribute('aria-checked');
    await fireEvent.click(of(view));
    expect(of(view)).not.toHaveAttribute('aria-checked', before);
    // The layout says that it failed (`prefs.error`).
    await vi.waitFor(() => expect(of(view)).toHaveAttribute('aria-checked', before));
    await arrived();
    expect(ui.toast).toBeNull();
    await fireEvent.click(of(view));
    await arrived();
    expect(of(view)).not.toHaveAttribute('aria-checked', before);
    expect(ui.toast).toBeNull();
    put.answer(has({ ...settings, ...change }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(of(view)).not.toHaveAttribute('aria-checked', before);
    expect(puts(view, 'settings')).toEqual([change, change].map((s) => ({ version: 3, settings: s })));
  });
});

describe('the bell off', () => {
  const devices = (...subscriptions: object[]): ApiRoutes => ({
    'GET push/subscriptions': [{ body: { subscriptions } }],
  });
  const MAIL = 'Notices only arrive by email, at alex@example.com';

  it('turns off with its switch, which has the focus once the banner has turned it on again', async () => {
    const view = await open({ api: { 'PUT settings': [has({ bell: false }), has()] } });
    await press(toggle(view, 'Notification bell'));
    expect(verdict(view)).toBe('The bell is off');
    expect(view.getByText(MAIL)).toBeInTheDocument();
    expect(box(view, 'Bell: Invitations')).toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByRole('heading', { level: 2, name: 'Recently at the bell' })).toBeNull();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    await press(button(view, 'Turn the bell on'));
    expect(verdict(view)).toBe('You’re in the loop');
    expect(toggle(view, 'Notification bell')).toHaveAttribute('aria-checked', 'true');
    expect(toggle(view, 'Notification bell')).toHaveFocus();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Bell turned on'));
  });

  it.each<[string, ApiRoutes, string]>([
    ['no device gets it', devices(), MAIL],
    ['another device of the account gets it', devices({ id: 'other' }), `${MAIL}, and by push`],
    ['the devices could not be read', { 'GET push/subscriptions': [FAILS] }, `${MAIL}, and by push`],
  ])('names push unless no device gets it: %s', async (_, api, text) => {
    const view = await open({ sources: withPush(), settings: { bell: false }, api });
    await vi.waitFor(() => expect(view.getByText(text)).toBeInTheDocument());
  });

  it.each([
    ['', false],
    [', also when the first read answers last', true],
  ])('reads the devices again once push on this device is turned off%s', async (_, slow) => {
    // This browser holds the account's only subscription.
    vi.spyOn(push, 'resume').mockResolvedValue();
    vi.spyOn(push, 'off').mockImplementation(() => {
      push.current = null;
      return Promise.resolve();
    });
    push.support = 'yes';
    push.permission = 'granted';
    push.current = THIS_BROWSER;
    const first = later();
    const mine = { body: { subscriptions: [{ id: 'me' }] } };
    if (!slow) first.answer(mine);
    const view = await open({
      sources: withPush(),
      settings: { bell: false },
      api: { 'GET push/subscriptions': [first.reply, { body: { subscriptions: [] } }] },
    });
    expect(view.getByText(`${MAIL}, and by push`)).toBeInTheDocument();
    await fireEvent.click(toggle(view, 'Push on this device'));
    await vi.waitFor(() => expect(view.getByText(MAIL)).toBeInTheDocument());
    first.answer(mine);
    await arrived();
    expect(view.getByText(MAIL)).toBeInTheDocument();
  });
});

describe('only security', () => {
  it('offers the recommended settings when nothing else is on; the focus goes to what the banner says then', async () => {
    const [first, second] = [later(), later()];
    const view = await open({ sources: quiet(), api: { 'PUT notifications/settings': [first.reply, second.reply] } });
    expect(verdict(view)).toBe('Only security notices');
    await press(button(view, 'Recommended settings'));
    expect(verdict(view)).toBe('You’re in the loop');
    expect(view.getByRole('status')).toHaveFocus();
    const half = quiet();
    half[1]!.topics[0]!.channels = ['app'];
    first.answer({ body: { sources: half } });
    await vi.waitFor(() => expect(puts(view)).toHaveLength(2));
    await arrived();
    // "Restored" once the server saved every one.
    expect(ui.toast).toBeNull();
    second.answer({ body: { sources: sourcesOf() } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Recommended settings restored'));
  });

  it('still says so when security comes by push, too', async () => {
    const sources = quiet();
    sources[0]!.topics[0]!.channels = ['app', 'email', 'push'];
    const view = await open({ sources });
    expect(verdict(view)).toBe('Only security notices');
    expect(step(view)).toBe('Recommended settings');
  });

  it('offers nothing where the apps leave their topics off until the user turns them on', async () => {
    const sources = quiet();
    for (const topic of sources[1]!.topics) topic.defaults = [];
    const view = await open({ sources });
    expect(verdict(view)).toBe('Only security notices');
    expect(view.getByText('Everything else is turned off')).toBeInTheDocument();
    expect(step(view)).toBeUndefined();
  });

  it.each<[string, Channel[], string[]]>([
    ['', ['app', 'email'], ['1 at the bell', '1 by email']],
    [', also by push', ['app', 'email', 'push'], ['1 at the bell', '1 by email', '1 by push']],
  ])('is not "only" where there is nothing else, as without apps%s', async (_, channels, facts) => {
    const [hub] = sourcesOf();
    hub!.topics[0]!.channels = channels;
    const view = show({ sources: [hub!] });
    await view.findByRole('heading', { level: 2, name: 'Account' });
    expect(verdict(view)).toBe('You’re in the loop');
    expect(view.getByText('Security notices are on')).toBeInTheDocument();
    for (const fact of facts) expect(view.getByText(fact)).toBeInTheDocument();
    expect(step(view)).toBeUndefined();
  });
});

describe('do not disturb', () => {
  const PAUSE = m.nt_pause_go();
  const RESUME = m.nt_resume();
  const choices = (view: View) => view.queryByRole('radiogroup', { name: 'For how long?' });
  const dnd = (view: View) => card(view, 'Do not disturb');
  /** The server takes whatever change it is sent. */
  const stored = (call: { body: unknown }) => has((call.body as { settings: Partial<Settings> }).settings);

  it('pauses for three hours and resumes; the focus goes along', async () => {
    const view = await open({ api: { 'PUT settings': [stored, stored] } });
    await press(button(view, PAUSE));
    expect(radio(view, '1 hour')).toHaveFocus();
    // The choice has the only "Pause" then.
    const buttons = dnd(view).getAllByRole('button');
    expect(buttons.map((b) => b.textContent.trim()).filter((text) => text === PAUSE)).toHaveLength(1);
    await fireEvent.click(radio(view, '3 hours'));
    const before = Date.now();
    await press(button(view, PAUSE));
    const end = Date.parse(prefs.values.pause_until ?? '');
    expect(end - before).toBeGreaterThanOrEqual(3 * HOUR - 1000);
    expect(end - before).toBeLessThanOrEqual(3 * HOUR + 1000);
    expect(verdict(view)).toMatch(/^Paused until /);
    expect(choices(view)).toBeNull();
    const resume = dnd(view).getByRole('button', { name: RESUME });
    expect(resume).toHaveFocus();
    await vi.waitFor(() => expect(ui.toast?.text).toMatch(/^Paused until /));
    await press(resume);
    expect(verdict(view)).toBe('You’re in the loop');
    expect(dnd(view).getByRole('button', { name: PAUSE })).toHaveFocus();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Notifications resumed'));
    expect(puts(view, 'settings').at(-1)).toEqual({ version: 3, settings: { pause_until: null } });
  });

  it('closes the choice again without a pause', async () => {
    const view = await open();
    await press(button(view, PAUSE));
    await press(button(view, 'Cancel'));
    expect(choices(view)).toBeNull();
    expect(button(view, PAUSE)).toHaveFocus();
    expect(prefs.values.pause_until).toBeNull();
  });

  it('takes a pause back that could not be saved, without saying that it applies', async () => {
    const put = later();
    const view = await open({ api: { 'PUT settings': [put.reply] } });
    await press(button(view, PAUSE));
    await press(button(view, PAUSE));
    expect(verdict(view)).toMatch(/^Paused until /);
    await arrived();
    expect(ui.toast).toBeNull();
    put.answer(FAILS);
    await vi.waitFor(() => expect(verdict(view)).toBe('You’re in the loop'));
    await arrived();
    expect(ui.toast).toBeNull();
    expect(choices(view)).toBeNull();
    expect(button(view, PAUSE)).toHaveFocus();
  });

  it('resumes from the banner, too: "Pause" has the focus then', async () => {
    const settings = { pause_until: new Date(Date.now() + HOUR).toISOString() };
    const view = await open({ settings, api: { 'PUT settings': [stored] } });
    const [banner] = view.getAllByRole('button', { name: RESUME });
    expect(banner!.closest('[data-key]')).toHaveAttribute('data-key', 'banner');
    await press(banner!);
    expect(button(view, PAUSE)).toHaveFocus();
  });

  it('hands the focus on when the pause runs out by itself', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-26T12:00:00Z'), shouldAdvanceTime: true });
    const view = await open({ settings: { pause_until: '2026-10-26T13:00:00Z' } });
    view.getAllByRole('button', { name: RESUME })[0]!.focus();
    await vi.advanceTimersByTimeAsync(HOUR + 1000);
    expect(verdict(view)).toBe('You’re in the loop');
    expect(button(view, PAUSE)).toHaveFocus();
  });

  it('closes the choice for good when another tab pauses', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-26T12:00:00Z'), shouldAdvanceTime: true });
    const view = await open({ api: { 'GET settings': [has(), has({ pause_until: '2026-10-26T13:00:00Z' })] } });
    await press(button(view, PAUSE));
    await prefs.load();
    await waitFor(() => expect(choices(view)).toBeNull());
    expect(dnd(view).getByRole('button', { name: RESUME })).toHaveFocus();
    await vi.advanceTimersByTimeAsync(HOUR + 1000);
    expect(verdict(view)).toBe('You’re in the loop');
    expect(choices(view)).toBeNull();
  });

  it('pauses until the next morning in the time zone that applies, shortly before and after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The device's zone applies (the tests': Europe/Berlin), not the stored one, where it is another day.
    for (const [time_zone, now, end] of [
      ['Asia/Tokyo', '2026-10-26T22:59:00Z', '2026-10-27T07:00:00.000Z'],
      ['America/New_York', '2026-10-26T23:01:00Z', '2026-10-28T07:00:00.000Z'],
    ] as const) {
      vi.setSystemTime(Date.parse(now));
      // The first change is the device's zone, which loading the settings reports.
      const view = await open({ settings: { time_zone }, api: { 'PUT settings': [stored, stored] } });
      await fireEvent.click(button(view, PAUSE));
      await fireEvent.click(radio(view, 'Until tomorrow, 08:00'));
      await fireEvent.click(button(view, PAUSE));
      expect(prefs.values.pause_until).toBe(end);
      expect(verdict(view)).toBe('Paused until tomorrow, 08:00');
      await vi.waitFor(() => expect(ui.toast?.text).toBe('Paused until tomorrow, 08:00'));
      view.unmount();
      resetSignedIn();
    }
  });

  it('has quiet hours with their choices, and says from when to when', async () => {
    const view = await open({ api: { 'PUT settings': [stored, stored] } });
    expect(view.queryByRole('radiogroup', { name: 'Starts' })).toBeNull();
    await fireEvent.click(toggle(view, 'Quiet hours'));
    for (const name of ['Starts', 'Ends', 'On weekends']) {
      expect(view.getByRole('radiogroup', { name })).toBeInTheDocument();
    }
    expect(view.getByText('Quiet 22:00–07:00')).toBeInTheDocument();
    expect(view.queryByText('Quiet all day on weekends')).toBeNull();
    await fireEvent.click(radio(view, 'All day'));
    expect(view.getByText('Quiet all day on weekends')).toBeInTheDocument();
  });

  it('gives the switch the focus when another tab turns quiet hours off', async () => {
    const view = await open({
      settings: { quiet_hours: true },
      api: { 'GET settings': [has({ quiet_hours: true }), has()] },
    });
    radio(view, '22:00').focus();
    await prefs.load();
    await vi.waitFor(() => expect(toggle(view, 'Quiet hours')).toHaveFocus());
  });
});

describe('emails', () => {
  const NO_MAIL = { system_mail_configured: false };

  it('sends the test email, and leads to the profile to change the address', async () => {
    const view = await open({ api: { 'POST notifications/test-email': [{ status: 204 }] } });
    await fireEvent.click(button(view, 'Send test email'));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Test email sent to alex@example.com'));
    expect(view.getByText('Sent just now. Not there? Check your spam folder.')).toBeInTheDocument();
    await fireEvent.click(button(view, 'Change address'));
    expect(goto).toHaveBeenCalledWith('/hub/account/profile?change=email');
  });

  it('says when the test email could not be sent', async () => {
    const view = await open({ api: { 'POST notifications/test-email': [FAILS] } });
    await fireEvent.click(button(view, 'Send test email'));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Couldn’t send the test email', error: true }));
    expect(view.queryByText(/^Sent just now/)).toBeNull();
  });

  it('says that none go out without a system mail, counts none and locks the test email', async () => {
    const view = await open({ config: NO_MAIL });
    const text = 'System email isn’t set up: no emails go out right now, not even a test email.';
    expect(view.getByText(text)).toBeInTheDocument();
    expect(view.queryByText(/^Security notices always; everything else/)).toBeNull();
    expect(view.getByText('3 at the bell')).toBeInTheDocument();
    expect(view.queryByText('2 by email')).toBeNull();
    const test = button(view, 'Send test email');
    expect(test).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(test);
    expect(view.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // The address can still be changed, and how emails arrive be chosen, also per topic.
    expect(button(view, 'Change address')).not.toHaveAttribute('aria-disabled');
    expect(radio(view, 'Daily at 07:00')).toBeInTheDocument();
    expect(box(view, 'Email: Reminders')).toHaveAttribute('aria-disabled', 'false');
    // Set up meanwhile (the settings ask on every page).
    session.setSystemMail(true);
    await vi.waitFor(() => expect(view.queryByText(text)).toBeNull());
    expect(view.getByText('2 by email')).toBeInTheDocument();
    expect(button(view, 'Send test email')).not.toHaveAttribute('aria-disabled');
  });

  it.each([
    [[], 'System email isn’t set up, so no notices reach you right now'],
    [[{ id: 'other' }], 'System email isn’t set up, so notices only arrive by push'],
  ])('promises none with the bell off and no system mail, only push when a device gets it', async (devices, text) => {
    const view = await open({
      sources: withPush(),
      settings: { bell: false },
      config: NO_MAIL,
      api: { 'GET push/subscriptions': [{ body: { subscriptions: devices } }] },
    });
    await vi.waitFor(() => expect(view.getByText(text)).toBeInTheDocument());
    expect(view.queryByText(/only arrive by email/)).toBeNull();
  });
});

describe('push on this device', () => {
  /** A browser that can show push notifications; `allowed` is what its site settings say, also later on. */
  function browser(allowed: NotificationPermission) {
    const site = { allowed };
    const env = push.env;
    push.env = {
      ...env,
      support: () => 'yes',
      permission: () => site.allowed,
      existing: () => Promise.resolve(null),
    };
    onTestFinished(() => void (push.env = env));
    return site;
  }

  it('is on: a test can be sent', async () => {
    browser('granted');
    vi.spyOn(push, 'resume').mockImplementation(() => {
      push.readEnv();
      push.current = THIS_BROWSER;
      return Promise.resolve();
    });
    const view = await open({ sources: withPush(), api: { 'POST push/test': [{ status: 204 }] } });
    expect(view.getByText('1 by push')).toBeInTheDocument();
    expect(toggle(view, 'Push on this device')).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(button(view, 'Send a test'));
    await vi.waitFor(() => expect(ui.toast?.text).toBe(m.push_toast_test()));
  });

  it('is blocked until the browser allows it: the switch has the focus then', async () => {
    const site = browser('denied');
    const view = await open();
    expect(view.getByText('Blocked')).toBeInTheDocument();
    expect(toggle(view, 'Push on this device')).toHaveAttribute('aria-disabled', 'true');
    const check = button(view, 'Check again');
    await press(check);
    await vi.waitFor(() => expect(ui.toast?.text).toBe(m.push_toast_still_blocked()));
    expect(check).toHaveFocus();
    site.allowed = 'default';
    await press(check);
    await vi.waitFor(() => expect(view.queryByRole('button', { name: 'Check again' })).toBeNull());
    expect(toggle(view, 'Push on this device')).toHaveFocus();
    expect(toggle(view, 'Push on this device')).not.toHaveAttribute('aria-disabled', 'true');
  });
});

describe('recently at the bell', () => {
  const at = '2026-10-26T11:00:00Z';
  const calendar = { slug: 'calendar', name: 'Calendar', icon: '/api/v1/apps/calendar/icon.svg?v=1' };
  const NOTICES = {
    notifications: [
      { id: 'n1', title: 'New sign-in', body: 'Chrome on Android', topic: 'security', created_at: at },
      { id: 'n2', title: 'Update installed', topic: 'updates', created_at: at, read: true },
      { id: 'n3', title: 'Design review', body: 'Tomorrow', app: calendar, topic: 'invitations', created_at: at },
      { id: 'n4', title: 'From a newer version', topic: 'unheard', created_at: at, read: true },
    ],
    unread: 2,
  };
  const row = (view: View, title: string) => view.getByText(title).closest<HTMLElement>('.row')!;

  it('lists the newest notices with where they come from, as the bell does, and the unread count', async () => {
    const view = await open({ api: { 'GET notifications': [{ body: NOTICES }] } });
    await view.findByText('New sign-in');
    for (const [title, from, icon] of [
      ['New sign-in', 'Account · Security · Chrome on Android', '.tabler-icon-shield-check'],
      ['Update installed', 'Admin · Updates', '.tabler-icon-download'],
      ['Design review', 'Calendar · Tomorrow', `img[src="${calendar.icon}"]`],
      ['From a newer version', 'Roedy Hub', '.tabler-icon-bell'],
    ] as const) {
      expect(row(view, title), title).toHaveTextContent(from);
      expect(row(view, title).querySelector(icon), title).not.toBeNull();
    }
    expect(view.getByText('2 unread')).toBeInTheDocument();
    expect(view.getAllByText('New')).toHaveLength(2);
  });

  it('says when they could not be loaded, and has them once the connection is back', async () => {
    const view = await open({ api: { 'GET notifications': [FAILS, { body: NOTICES }] } });
    const failed = 'Couldn’t load the newest notices';
    expect(await view.findByText(failed)).toBeInTheDocument();
    expect(view.queryByText('No notices')).toBeNull();
    outage();
    expect(await view.findByText('New sign-in')).toBeInTheDocument();
    expect(view.queryByText(failed)).toBeNull();
  });

  it('gives the bell’s switch the focus when another tab turns the bell off', async () => {
    const view = await open({ api: { 'GET settings': [has(), has({ bell: false })] } });
    button(view, 'Open the bell').focus();
    await prefs.load();
    await vi.waitFor(() => expect(toggle(view, 'Notification bell')).toHaveFocus());
  });

  it('opens a bell of its own on the phone; its button has the focus back once nothing lies in front', async () => {
    class Bell extends HTMLElement {
      show() {
        this.tabIndex = -1;
        this.focus();
      }
      close() {
        this.dispatchEvent(new Event('toggle'));
      }
    }
    if (!customElements.get('roedy-notification-bell')) customElements.define('roedy-notification-bell', Bell);
    setPhone(true);
    const view = await open();
    const bell = () => document.querySelector<Bell>('roedy-notification-bell');
    await press(button(view, 'Open the bell'));
    expect(bell()).toHaveFocus();
    bell()!.close();
    expect(bell()).toBeNull();
    expect(button(view, 'Open the bell')).toHaveFocus();
    // "No connection" comes in front and closes it.
    await press(button(view, 'Open the bell'));
    const { inside, close } = inFront();
    bell()!.close();
    await arrived();
    expect(inside).toHaveFocus();
    close();
    await vi.waitFor(() => expect(button(view, 'Open the bell')).toHaveFocus());
    // It goes with the page.
    await press(button(view, 'Open the bell'));
    view.unmount();
    expect(bell()).toBeNull();
  });
});
