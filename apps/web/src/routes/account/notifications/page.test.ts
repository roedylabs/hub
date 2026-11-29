import { fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { renderSignedIn, resetSignedIn } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.restoreAllMocks();
  resetSignedIn();
});

describe('Account › Notifications', () => {
  it('lists the hub and the apps with their topics and a switch per channel; security stays on', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET notifications/settings': [{ body: { sources: sourcesOf() } }] },
    });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Notifications');
    await view.findByRole('heading', { level: 2, name: 'Calendar' });
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Example Org',
      'Calendar',
      'Delivery',
    ]);
    expect(view.getAllByRole('img', { name: /Always on/ }).map((i) => i.getAttribute('aria-label'))).toEqual([
      'Security: at the bell, Always on',
      'Security: by email, Always on',
    ]);
    expect(
      view
        .getAllByRole('switch')
        .filter((s) => s.getAttribute('aria-label')!.includes(':'))
        .map((s) => [s.getAttribute('aria-label'), s.getAttribute('aria-checked')]),
    ).toEqual([
      ['Security: by push', 'false'],
      ['Accounts: at the bell', 'true'],
      ['Accounts: by email', 'true'],
      ['Accounts: by push', 'false'],
      ['Invitations: at the bell', 'true'],
      ['Invitations: by email', 'false'],
      ['Invitations: by push', 'false'],
    ]);
    expect(view.getByText('What Calendar tells you about.')).toBeInTheDocument();
    expect(view.queryByText('None of your apps sends notifications yet.')).toBeNull();
  });

  it('switches email and push for a topic, keeping the other channels', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
      },
    });
    await fireEvent.click(await view.findByRole('switch', { name: 'Accounts: by push' }));
    await fireEvent.click(view.getByRole('switch', { name: 'Security: by push' }));
    await waitFor(() => expect(view.calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { app: null, topic: 'accounts', channels: ['app', 'email', 'push'] },
      { app: null, topic: 'security', channels: ['app', 'email', 'push'] },
    ]);
  });

  it('chooses the email digest and the quiet hours, and offers no push without support', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET notifications/settings': [{ body: { sources: sourcesOf() } }] },
    });
    const digest = view.getByRole('radiogroup', { name: 'Emails' });
    expect(digest).toBeInTheDocument();
    expect(view.getByRole('radio', { name: 'Daily' })).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(view.getByRole('radio', { name: 'Each' }));
    expect(prefs.values.email_digest).toBe('instant');
    expect(view.queryByLabelText('From')).toBeNull();
    await fireEvent.click(view.getByRole('switch', { name: 'Quiet hours' }));
    expect(prefs.values.quiet_hours).toBe(true);
    const from = view.getByLabelText('From');
    expect(from).toHaveValue('22:00');
    await fireEvent.change(from, { target: { value: '21:30' } });
    expect(prefs.values.quiet_from).toBe('21:30');
    const until = view.getByLabelText('Until');
    await fireEvent.change(until, { target: { value: '' } });
    expect(prefs.values.quiet_to).toBe('07:00');
    expect(until).toHaveValue('07:00');
    // jsdom has no service worker and no `PushManager`.
    expect(view.getByText('This browser can’t show push notifications.')).toBeInTheDocument();
  });

  it('switches the bell for a topic, keeping the other channels', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [{ body: { sources: sourcesOf(false) } }],
      },
    });
    const invitations = await view.findByRole('switch', { name: 'Invitations: at the bell' });
    await fireEvent.click(invitations);
    expect(invitations).toHaveAttribute('aria-checked', 'false');
    const accounts = view.getByRole('switch', { name: 'Accounts: at the bell' });
    expect(accounts).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(view.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(view.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      app: 'calendar',
      topic: 'invitations',
      channels: [],
    });
  });

  it('a failed change toasts and loads again', async () => {
    const show = vi.spyOn(ui.toasts, 'show');
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [{ status: 500, body: { error: 'internal' } }],
      },
    });
    await fireEvent.click(await view.findByRole('switch', { name: 'Accounts: at the bell' }));
    await waitFor(() => expect(show).toHaveBeenCalledWith('Couldn’t save the change'));
    expect(view.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      app: null,
      topic: 'accounts',
      channels: ['email'],
    });
    await waitFor(() =>
      expect(view.getByRole('switch', { name: 'Accounts: at the bell' })).toHaveAttribute('aria-checked', 'true'),
    );
  });

  it('keeps the latest switch state while earlier saves return', async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [
          async () => {
            await first.promise;
            return { body: { sources: sourcesOf(false) } };
          },
          async () => {
            await second.promise;
            return { body: { sources: sourcesOf() } };
          },
        ],
      },
    });
    const invitations = () => view.getByRole('switch', { name: 'Invitations: at the bell' });
    const saves = () => view.calls.filter((c) => c.method === 'PUT').map((c) => c.body);
    await view.findByRole('switch', { name: 'Invitations: at the bell' });
    try {
      await fireEvent.click(invitations());
      expect(invitations()).toHaveAttribute('aria-checked', 'false');
      await fireEvent.click(invitations());
      expect(invitations()).toHaveAttribute('aria-checked', 'true');
      expect(saves()).toEqual([{ app: 'calendar', topic: 'invitations', channels: [] }]);

      first.resolve();
      await waitFor(() =>
        expect(saves()).toEqual([
          { app: 'calendar', topic: 'invitations', channels: [] },
          { app: 'calendar', topic: 'invitations', channels: ['app'] },
        ]),
      );
      expect(invitations()).toHaveAttribute('aria-checked', 'true');
    } finally {
      first.resolve();
      second.resolve();
    }
  });

  it('after a failed change, loads again only once the queued changes are through', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }, { body: { sources: sourcesOf(false) } }],
        'PUT notifications/settings': [
          { status: 500, body: { error: 'internal' } },
          async () => {
            await gate;
            return { body: { sources: sourcesOf(false) } };
          },
        ],
      },
    });
    await fireEvent.click(await view.findByRole('switch', { name: 'Accounts: at the bell' }));
    await fireEvent.click(view.getByRole('switch', { name: 'Invitations: at the bell' }));
    await waitFor(() => expect(view.calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(view.calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    release();
    await waitFor(() => expect(view.calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    await waitFor(() =>
      expect(view.getByRole('switch', { name: 'Invitations: at the bell' })).toHaveAttribute('aria-checked', 'false'),
    );
  });

  it('says so when no app sends notifications, and when loading fails', async () => {
    const hubOnly = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET notifications/settings': [{ body: { sources: sourcesOf().slice(0, 1) } }] },
    });
    expect(await hubOnly.findByText('None of your apps sends notifications yet.')).toBeInTheDocument();
    hubOnly.unmount();
    resetSignedIn();
    const failed = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET notifications/settings': [{ status: 500, body: { error: 'internal' } }] },
    });
    expect(await failed.findByText('Couldn’t load the notification settings')).toBeInTheDocument();
  });
});
