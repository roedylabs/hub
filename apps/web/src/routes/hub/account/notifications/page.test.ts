// Page tests of Settings › Notifications; the helpers and the queue of changes are in
// `#lib/notifications-page.test.ts`.
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { ui } from '@roedy/ui';
import type { NotificationSource } from '#lib/notification-settings.svelte.ts';
import { push } from '#lib/push.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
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
  vi.mocked(goto).mockClear();
  resetSignedIn();
});

function show(
  sources: NotificationSource[] | null = sourcesOf(),
  api: ApiRoutes = {},
  role: Role = 'user',
  config: Partial<PublicConfig> = {},
) {
  return renderSignedIn(Page, {
    role,
    config,
    api: {
      'GET notifications/settings': [sources ? { body: { sources } } : { status: 500, body: {} }],
      'GET notifications': [{ body: { notifications: [], unread: 0 } }],
      ...api,
    },
  });
}

type View = ReturnType<typeof show>;
const loaded = (view: View) => view.findByRole('heading', { level: 2, name: 'Calendar' });
const box = (view: View, name: string) => view.getByRole('checkbox', { name });
const puts = (view: View) => view.calls.filter((c) => c.method === 'PUT').map((c) => c.body);

describe('Settings › Notifications', () => {
  it('shows the banner, the channels, do not disturb and a table per source', async () => {
    const view = show();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Notifications');
    await loaded(view);
    expect(view.getByRole('status')).toHaveTextContent('You’re in the loop');
    expect(view.getByText('All 3 kinds of notice are on')).toBeInTheDocument();
    expect(view.getByText('3 at the bell')).toBeInTheDocument();
    // Nothing to change: no room is kept for a button.
    expect(view.getByRole('status').closest('section')?.querySelector('.acts')).toBeNull();
    expect(view.getByText('alex@example.com')).toBeInTheDocument();
    expect(view.getByRole('switch', { name: 'Notification bell' })).toHaveAttribute('aria-checked', 'true');
    expect(view.getByRole('radio', { name: 'Daily at 07:00' })).toHaveAttribute('aria-checked', 'true');
    // jsdom has no service worker and no `PushManager`.
    expect(view.getByText('This browser can’t show push notifications')).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 2, name: 'Roedy Hub' })).toBeInTheDocument();
    expect(view.queryByRole('heading', { level: 2, name: 'Administration' })).toBeNull();
    // Security stays on at the bell and by email.
    expect(box(view, 'Bell: Security')).toHaveAttribute('aria-disabled', 'true');
    expect(box(view, 'Bell: Security')).toHaveAttribute('aria-checked', 'true');
    expect(box(view, 'Push: Security')).toHaveAttribute('aria-disabled', 'false');
    expect(box(view, 'Email: Invitations')).toHaveAttribute('aria-checked', 'false');
    expect(view.getByText('No notices')).toBeInTheDocument();
  });

  it('closes the check boxes up on a small phone, so that the topics keep their words whole', async () => {
    setPhone(true);
    const view = show();
    await loaded(view);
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

  it('shows the failure card and loads again with "Try again"', async () => {
    const view = show(null, {
      'GET notifications/settings': [{ status: 500, body: {} }, { body: { sources: sourcesOf() } }],
    });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('Couldn’t load the notification settings');
    await fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await loaded(view);
  });

  it('says "Saved" only once the server saved the change', async () => {
    const view = show(sourcesOf(), {
      'PUT notifications/settings': [{ status: 500, body: {} }],
      'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
    });
    await loaded(view);
    await fireEvent.click(box(view, 'Bell: Invitations'));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Couldn’t save the change', error: true }));
    expect(ui.toast?.text).not.toBe('Saved');
  });

  it('switches a channel of a topic with its check box', async () => {
    const view = show(sourcesOf(), { 'PUT notifications/settings': [{ body: { sources: sourcesOf(false) } }] });
    await loaded(view);
    const invitations = box(view, 'Bell: Invitations');
    await fireEvent.click(invitations);
    expect(invitations).toHaveAttribute('aria-checked', 'false');
    // Once the server saved it.
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    await vi.waitFor(() =>
      expect(puts(view)).toEqual([{ app: 'calendar', topic: 'invitations', channels: [], session: '01SESSION' }]),
    );
    // A locked channel does not switch.
    await fireEvent.click(box(view, 'Email: Security'));
    expect(puts(view)).toHaveLength(1);
  });

  it('turns the bell off and on again from the banner', async () => {
    const view = show();
    await loaded(view);
    await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
    expect(prefs.values.bell).toBe(false);
    expect(view.getByRole('status')).toHaveTextContent('The bell is off');
    expect(view.getByText('Notices only arrive by email, at alex@example.com')).toBeInTheDocument();
    expect(box(view, 'Bell: Invitations')).toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByRole('heading', { level: 2, name: 'Recently at the bell' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Turn the bell on' }));
    expect(prefs.values.bell).toBe(true);
    expect(ui.toast?.text).toBe('Bell turned on');
  });

  it('names push with the bell off when another device of the account gets it', async () => {
    const sources = sourcesOf();
    sources[1]!.topics[0]!.channels = ['app', 'push'];
    const view = show(sources, { 'GET push/subscriptions': [{ body: { subscriptions: [{ id: 'other' }] } }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
    await vi.waitFor(() =>
      expect(view.getByText('Notices only arrive by email, at alex@example.com, and by push')).toBeInTheDocument(),
    );
  });

  it('does not rule push out with the bell off when the devices could not be read', async () => {
    const sources = sourcesOf();
    sources[1]!.topics[0]!.channels = ['app', 'push'];
    const view = show(sources, { 'GET push/subscriptions': [{ status: 500, body: {} }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
    await vi.waitFor(() =>
      expect(view.getByText('Notices only arrive by email, at alex@example.com, and by push')).toBeInTheDocument(),
    );
  });

  it('reads the devices again once push on this device is turned off', async () => {
    const sources = sourcesOf();
    sources[1]!.topics[0]!.channels = ['app', 'push'];
    // This browser holds the account's only subscription.
    vi.spyOn(push, 'resume').mockResolvedValue();
    vi.spyOn(push, 'off').mockImplementation(() => {
      push.current = null;
      return Promise.resolve();
    });
    push.support = 'yes';
    push.permission = 'granted';
    push.current = { id: 'me', endpoint: '', device: '', created_at: '', expires_at: null, current: true };
    const view = show(sources, {
      'GET push/subscriptions': [{ body: { subscriptions: [{ id: 'me' }] } }, { body: { subscriptions: [] } }],
    });
    try {
      await loaded(view);
      await fireEvent.click(view.getByRole('switch', { name: 'Push on this device' }));
      await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
      await vi.waitFor(() =>
        expect(view.getByText('Notices only arrive by email, at alex@example.com')).toBeInTheDocument(),
      );
    } finally {
      push.reset();
      vi.restoreAllMocks();
    }
  });

  it('keeps the newer device count when the first read answers last', async () => {
    const sources = sourcesOf();
    sources[1]!.topics[0]!.channels = ['app', 'push'];
    let late: (reply: { body: unknown }) => void = () => {};
    vi.spyOn(push, 'resume').mockResolvedValue();
    vi.spyOn(push, 'off').mockImplementation(() => {
      push.current = null;
      return Promise.resolve();
    });
    push.support = 'yes';
    push.permission = 'granted';
    push.current = { id: 'me', endpoint: '', device: '', created_at: '', expires_at: null, current: true };
    const view = show(sources, {
      'GET push/subscriptions': [() => new Promise((resolve) => (late = resolve)), { body: { subscriptions: [] } }],
    });
    try {
      await loaded(view);
      await fireEvent.click(view.getByRole('switch', { name: 'Push on this device' }));
      await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
      await vi.waitFor(() =>
        expect(view.getByText('Notices only arrive by email, at alex@example.com')).toBeInTheDocument(),
      );
      // The first read, from before the switch, answers only now: it changes nothing.
      late({ body: { subscriptions: [{ id: 'me' }] } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(view.getByText('Notices only arrive by email, at alex@example.com')).toBeInTheDocument();
    } finally {
      push.reset();
      vi.restoreAllMocks();
    }
  });

  it('offers the recommended settings when only security is left', async () => {
    const quiet = sourcesOf().map((s) => ({
      ...s,
      topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })),
    }));
    const view = show(quiet, {
      'PUT notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
    });
    await loaded(view);
    expect(view.getByRole('status')).toHaveTextContent('Only security notices');
    await fireEvent.click(view.getByRole('button', { name: 'Recommended settings' }));
    // Once the server saved it.
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Recommended settings restored'));
    await vi.waitFor(() => expect(puts(view)).toHaveLength(2));
    expect(view.getByRole('status')).toHaveTextContent('You’re in the loop');
  });

  it('pauses for three hours and resumes', async () => {
    const view = show();
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Pause' }));
    await fireEvent.click(view.getByRole('radio', { name: '3 hours' }));
    const before = Date.now();
    await fireEvent.click(view.getByRole('button', { name: 'Pause' }));
    const end = Date.parse(prefs.values.pause_until ?? '');
    expect(end - before).toBeGreaterThanOrEqual(3 * 3_600_000 - 1000);
    expect(end - before).toBeLessThanOrEqual(3 * 3_600_000 + 1000);
    expect(view.getByRole('status')).toHaveTextContent(/^Paused until /);
    expect(ui.toast?.text).toMatch(/^Paused until /);
    await fireEvent.click(view.getAllByRole('button', { name: 'Resume' })[0]!);
    expect(prefs.values.pause_until).toBeNull();
    expect(ui.toast?.text).toBe('Notifications resumed');
    expect(view.getByRole('status')).toHaveTextContent('You’re in the loop');
  });

  it('pauses until the next morning in the time zone that applies, shortly before and after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The device's zone applies (the tests': Europe/Berlin), not the stored one, where it is another day.
    for (const [time_zone, now, end] of [
      ['Asia/Tokyo', '2026-10-26T22:59:00Z', '2026-10-27T07:00:00.000Z'],
      ['America/New_York', '2026-10-26T23:01:00Z', '2026-10-28T07:00:00.000Z'],
    ] as const) {
      vi.setSystemTime(Date.parse(now));
      const view = show();
      prefs.set({ time_zone });
      await loaded(view);
      await fireEvent.click(view.getByRole('button', { name: 'Pause' }));
      await fireEvent.click(view.getByRole('radio', { name: 'Until tomorrow, 08:00' }));
      await fireEvent.click(view.getByRole('button', { name: 'Pause' }));
      expect(prefs.values.pause_until).toBe(end);
      expect(view.getByRole('status')).toHaveTextContent('Paused until tomorrow, 08:00');
      expect(ui.toast?.text).toBe('Paused until tomorrow, 08:00');
      view.unmount();
      resetSignedIn();
    }
  });

  it('turns on quiet hours with their choices', async () => {
    const view = show();
    await loaded(view);
    expect(view.queryByRole('radiogroup', { name: 'Starts' })).toBeNull();
    await fireEvent.click(view.getByRole('switch', { name: 'Quiet hours' }));
    expect(prefs.values.quiet_hours).toBe(true);
    expect(view.getByRole('radiogroup', { name: 'Starts' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('radio', { name: 'All day' }));
    expect(prefs.values.quiet_weekend).toBe('day');
    expect(view.getByText('Quiet all day on weekends')).toBeInTheDocument();
  });

  it('sends the test email, and leads to the profile to change the address', async () => {
    const view = show(sourcesOf(), { 'POST notifications/test-email': [{ status: 204 }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Send test email' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Test email sent to alex@example.com'));
    expect(view.getByText('Sent just now. Not there? Check your spam folder.')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Change address' }));
    expect(goto).toHaveBeenCalledWith('/hub/account/profile?change=email');
  });

  it('says that no emails go out without a system mail and locks the test email', async () => {
    const view = show(sourcesOf(), {}, 'user', { system_mail_configured: false });
    await loaded(view);
    const text = 'System email isn’t set up: no emails go out right now, not even a test email.';
    expect(view.getByText(text)).toBeInTheDocument();
    expect(view.queryByText(/^Security notices always; everything else/)).toBeNull();
    const test = view.getByRole('button', { name: 'Send test email' });
    expect(test).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(test);
    expect(view.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // The address can still be changed, and how emails arrive be chosen.
    expect(view.getByRole('button', { name: 'Change address' })).not.toHaveAttribute('aria-disabled');
    expect(view.getByRole('radio', { name: 'Daily at 07:00' })).toBeInTheDocument();
    // Set up meanwhile (the settings ask on every page).
    session.setSystemMail(true);
    await vi.waitFor(() => expect(view.queryByText(text)).toBeNull());
    expect(view.getByRole('button', { name: 'Send test email' })).not.toHaveAttribute('aria-disabled');
  });

  it('promises no emails with the bell off and no system mail, only push when a device gets it', async () => {
    for (const [devices, text] of [
      [[], 'System email isn’t set up, so no notices reach you right now'],
      [[{ id: 'other' }], 'System email isn’t set up, so notices only arrive by push'],
    ] as const) {
      const sources = sourcesOf();
      sources[1]!.topics[0]!.channels = ['app', 'push'];
      const api = { 'GET push/subscriptions': [{ body: { subscriptions: devices } }] };
      const view = show(sources, api, 'user', { system_mail_configured: false });
      await loaded(view);
      await fireEvent.click(view.getByRole('switch', { name: 'Notification bell' }));
      await vi.waitFor(() => expect(view.getByText(text)).toBeInTheDocument());
      expect(view.queryByText(/only arrive by email/)).toBeNull();
      view.unmount();
      resetSignedIn();
    }
  });

  it('lists the newest notices at the bell with the unread count', async () => {
    const view = show(sourcesOf(), {
      'GET notifications': [
        {
          body: {
            notifications: [
              { id: 'n1', title: 'New sign-in', topic: 'security', created_at: '2026-10-26T11:00:00Z' },
              { id: 'n2', title: 'Update installed', topic: 'updates', created_at: '2026-10-25T11:00:00Z', read: true },
            ],
            unread: 1,
          },
        },
      ],
    });
    expect(await view.findByText('New sign-in')).toBeInTheDocument();
    expect(view.getByText('Update installed')).toBeInTheDocument();
    expect(view.getByText('1 unread')).toBeInTheDocument();
    expect(view.getAllByText('New')).toHaveLength(1);
  });

  it('shows the administrators’ topics in a card of their own', async () => {
    const [hub, ...apps] = sourcesOf();
    const updates = { ...apps[0]!.topics[1]!, id: 'updates', name: 'Updates', description: null };
    const view = show([{ ...hub!, topics: [...hub!.topics, updates] }, ...apps], {}, 'admin');
    expect(await view.findByRole('heading', { level: 2, name: 'Administration' })).toBeInTheDocument();
    expect(view.getByText('Administrators')).toBeInTheDocument();
    expect(box(view, 'Bell: Updates')).toBeInTheDocument();
  });
});
