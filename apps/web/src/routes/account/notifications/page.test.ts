import { fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { sourcesOf } from '#lib/test/notifications.ts';
import { renderSignedIn, resetSignedIn } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.restoreAllMocks();
  resetSignedIn();
});

describe('Account › Notifications', () => {
  it('lists the hub and the apps with their topics; security stays on', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET notifications/settings': [{ body: { sources: sourcesOf() } }] },
    });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Notifications');
    await view.findByRole('heading', { level: 2, name: 'Calendar' });
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Example Org', 'Calendar']);
    expect(view.getByText('Always on')).toBeInTheDocument();
    expect(
      view.getAllByRole('switch').map((s) => [s.getAttribute('aria-label'), s.getAttribute('aria-checked')]),
    ).toEqual([
      ['Accounts: at the bell', 'true'],
      ['Invitations: at the bell', 'true'],
    ]);
    expect(view.getByText('What Calendar tells you about.')).toBeInTheDocument();
    expect(view.queryByText('None of your apps sends notifications yet.')).toBeNull();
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

  it('keeps the latest choice when an earlier save finishes', async () => {
    let finishFirst: () => void = () => {};
    let finishSecond: () => void = () => {};
    const first = new Promise<void>((resolve) => (finishFirst = resolve));
    const second = new Promise<void>((resolve) => (finishSecond = resolve));
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
        'PUT notifications/settings': [
          async () => {
            await first;
            return { body: { sources: sourcesOf(false) } };
          },
          async () => {
            await second;
            return { body: { sources: sourcesOf() } };
          },
        ],
      },
    });
    const invitations = () => view.getByRole('switch', { name: 'Invitations: at the bell' });
    const saves = () => view.calls.filter((call) => call.method === 'PUT').map((call) => call.body);
    try {
      await fireEvent.click(await view.findByRole('switch', { name: 'Invitations: at the bell' }));
      expect(invitations()).toHaveAttribute('aria-checked', 'false');
      await fireEvent.click(invitations());
      expect(invitations()).toHaveAttribute('aria-checked', 'true');
      expect(saves()).toEqual([{ app: 'calendar', topic: 'invitations', channels: [] }]);

      finishFirst();
      await waitFor(() =>
        expect(saves()).toEqual([
          { app: 'calendar', topic: 'invitations', channels: [] },
          { app: 'calendar', topic: 'invitations', channels: ['app'] },
        ]),
      );
      expect(invitations()).toHaveAttribute('aria-checked', 'true');
    } finally {
      finishFirst();
      finishSecond();
    }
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
