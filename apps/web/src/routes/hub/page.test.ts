import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { HomeApp } from '#lib/apps.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));

const MAIL: HomeApp = homeApp();
const NOTES: HomeApp = homeApp({ slug: 'notes', name: 'Notes', description: 'Shared notes', url: '/notes/' });

afterEach(() => {
  resetSignedIn();
  nav.goto.mockClear();
});

describe('home page', () => {
  test('greets and shows the apps as links to them, offline ones marked', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL, { ...NOTES, status: 'offline' }] } }] },
    });
    expect(view.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeInTheDocument();
    const mail = await view.findByRole('link', { name: 'Mail' });
    expect(mail).toHaveAttribute('href', '/mail/');
    expect(mail).toHaveAccessibleDescription('Email for the team');
    expect(mail.closest('li')?.querySelector('img')).toHaveAttribute('src', MAIL.icon);
    expect(view.getByRole('link', { name: 'Notes' })).toHaveAccessibleDescription('Shared notes Offline');
    expect(view.getAllByRole('listitem')).toHaveLength(2);
  });

  test('shows the empty state for a user without apps', async () => {
    const view = renderSignedIn(Page, { role: 'user', api: { 'GET apps': [{ body: { apps: [] } }] } });
    expect(await view.findByText('No apps yet')).toBeInTheDocument();
    expect(view.queryByRole('link', { name: 'Manage apps' })).toBeNull();
    expect(view.getByRole('status')).toHaveTextContent('No apps yet');
  });

  test('shows the entries of an app as tiles of their own', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL, homeEntriesApp({ status: 'offline' })] } }] },
    });
    const calendar = await view.findByRole('link', { name: 'Calendar' });
    expect(calendar).toHaveAttribute('href', '/webmail/calendar/');
    expect(calendar).toHaveAccessibleDescription('Calendar for the team Offline');
    expect(calendar.closest('li')?.querySelector('img')).toHaveAttribute(
      'src',
      '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef',
    );
    expect(view.getAllByRole('listitem').map((li) => li.querySelector('a')?.textContent)).toEqual([
      'Mail',
      'Mail',
      'Calendar',
      'Contacts',
    ]);
    expect(view.queryByRole('link', { name: 'Webmail' })).toBeNull();
  });

  test('leads an administrator to the administration from the empty state and the pairing hint', async () => {
    const view = renderSignedIn(Page, {
      api: {
        'GET apps': [{ body: { apps: [] } }],
        'GET admin/apps': [{ body: { apps: [{ slug: 'wiki', state: 'pending', name: null }] } }],
      },
    });
    const note = await view.findByRole('note');
    expect(note).toHaveTextContent('wiki is waiting for pairing.');
    const open = view.getByRole('link', { name: 'Open' });
    expect(open).toHaveAttribute('href', '/hub/admin/apps');
    await fireEvent.click(open);
    expect(nav.goto).toHaveBeenCalledWith('/hub/admin/apps');
    const manage = view.getByRole('link', { name: 'Manage apps' });
    expect(manage).toHaveAttribute('href', '/hub/admin/apps');
    await fireEvent.click(manage);
    expect(nav.goto).toHaveBeenCalledTimes(2);
  });

  test('offers "Try again" when the apps cannot be loaded', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ status: 500, body: { error: 'internal' } }, { body: { apps: [MAIL] } }] },
    });
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load your apps');
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    // The card stays while it runs, its button busy.
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    expect(await view.findByRole('link', { name: 'Mail' })).toBeInTheDocument();
  });

  test('loads again when the tab becomes visible', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL] } }, { body: { apps: [MAIL, NOTES] } }] },
    });
    await view.findByRole('link', { name: 'Mail' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await view.findByRole('link', { name: 'Notes' })).toBeInTheDocument();
  });

  test('covers the page with "No connection" without an answer and loads once the hub answers', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET apps': [
          () => Promise.reject(new TypeError('offline')),
          { body: { apps: [MAIL] } },
          { body: { apps: [MAIL] } },
        ],
      },
    });
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog).toHaveTextContent('Your apps show again as soon as you’re back online.');
    expect(dialog).toHaveTextContent('Nothing is lost.');
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    expect(await view.findByRole('link', { name: 'Mail' })).toBeInTheDocument();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });
});
