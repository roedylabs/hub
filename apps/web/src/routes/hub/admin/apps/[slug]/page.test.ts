import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const USERS = {
  users: [
    { id: 'u1', status: 'active', name: 'Alex Example', email: 'alex@example.com', role: 'admin', app_role: 'admin' },
    { id: 'u2', status: 'locked', name: 'Sam Rivera', email: 'sam@example.com', role: 'user', app_role: 'user' },
    { id: 'u3', status: 'active', name: null, email: 'robin@example.com', role: 'user', app_role: null },
  ],
  invites: [{ id: 'i1', status: 'invited', name: null, email: 'kim@example.com', role: 'user', app_role: 'user' }],
};

afterEach(() => {
  resetSignedIn();
  nav.goto.mockClear();
});

function open(slug: string, api: ApiRoutes) {
  page.params = { slug };
  return renderSignedIn(Page, { path: `/hub/admin/apps/${slug}`, api });
}

describe('Administration › Apps › an app', () => {
  it('shows a paired app: status, facts, roles and who has access', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
    });
    expect(await view.findByRole('heading', { level: 1, name: 'Mail' })).toBeInTheDocument();
    expect(view.getByText('Email for the team')).toBeInTheDocument();
    expect(view.getByText('Online')).toBeInTheDocument();
    expect(view.getByRole('link', { name: '/mail/' })).toHaveAttribute('href', '/mail/');
    expect(view.getByText('http://mail.internal:8080')).toBeInTheDocument();
    expect(view.getByText('roedy.mail')).toBeInTheDocument();
    // Without entries in its manifest the app is shown as itself: no section for them.
    expect(view.queryByRole('heading', { name: 'Entries' })).toBeNull();
    // Roles with their marks.
    expect(view.getByText('Default')).toBeInTheDocument();
    expect(view.getByText('Full control')).toBeInTheDocument();
    // Who has access: three of four, the locked user and the invitation marked.
    expect(await view.findByText('3 of 4 with access, including open invitations.')).toBeInTheDocument();
    const people = view.getAllByRole('list')[1] as HTMLElement;
    expect(
      within(people)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Alex Example alex@example.com Administrator',
      'Sam Rivera Suspended sam@example.com User',
      'kim@example.com Invited User',
    ]);
    expect(view.getByText('Without access (1)')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Manage access' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/admin/users');
  });

  it('lists the entries of an app with entries: icon, name, description, search and start path', async () => {
    const view = open('webmail', {
      'GET admin/apps/webmail': [{ body: { app: entriesApp() } }],
      'GET admin/apps/webmail/users': [{ body: USERS }],
    });
    const heading = await view.findByRole('heading', { level: 2, name: 'Entries' });
    expect(
      view.getByText('The app appears as these on the start page, in the app switcher and in the search.'),
    ).toBeInTheDocument();
    // Its own name and icon stay at the top.
    expect(view.getByRole('heading', { level: 1, name: 'Webmail' })).toBeInTheDocument();
    const list = heading.closest('section')?.querySelector('ul') as HTMLElement;
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Mail Search Mail for the team /webmail/mail/',
      'Calendar Search Calendar for the team /webmail/calendar/',
      'Contacts Contacts for the team /webmail/contacts/',
    ]);
    expect(within(rows[1]!).getByRole('link', { name: '/webmail/calendar/' })).toHaveAttribute(
      'href',
      '/webmail/calendar/',
    );
    expect(rows[1]!.querySelector('img')).toHaveAttribute(
      'src',
      '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef',
    );
    // The heading's order: after the status, before the access.
    const headings = view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Status', 'Entries', 'Access']);
  });

  it('switches the app off after confirmation and shows it as off', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'PATCH admin/apps/mail': [{ body: { app: disabledApp() } }, { body: { app: pairedApp() } }],
    });
    const toggle = await view.findByRole('switch', { name: 'Switched on' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toHaveAccessibleDescription(
      'People with access see the app on the start page and in the app switcher.',
    );
    await fireEvent.click(toggle);
    expect(ui.confirm?.text).toMatch(/answers “Switched off” for everyone/);
    ui.confirmOk();
    await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(toggle).toHaveAccessibleDescription(/events wait until it’s on again/);
    expect(view.getByText('Switched off', { selector: '.st' })).toBeInTheDocument();
    // Its waiting events are no problem to report.
    expect(view.queryByRole('note')).toBeNull();
    await fireEvent.click(toggle);
    await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(view.calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
      { enabled: false },
      { enabled: true },
    ]);
  });

  it('changes the access default with the keyboard-accessible radio group', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    const group = await view.findByRole('radiogroup', { name: 'New users' });
    const all = within(group).getByRole('radio', { name: /Everyone/ });
    expect(all).toHaveAttribute('aria-checked', 'true');
    expect(all).toHaveTextContent('New users get access as User.');
    await fireEvent.click(within(group).getByRole('radio', { name: /Selected people only/ }));
    expect(within(group).getByRole('radio', { name: /Selected people only/ })).toHaveAttribute('aria-checked', 'true');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    expect(view.getByText(/Applies to new users only/)).toBeInTheDocument();
  });

  it('shows a pending app without access sections and makes a new pairing code', async () => {
    const view = open('wiki', {
      'GET admin/apps/wiki': [{ body: { app: pendingApp('2099-01-01T00:00:00Z') } }],
      'POST admin/apps/wiki/pairing-code': [{ body: { app: pendingApp('2099-01-01T00:00:00Z'), pairing: PAIRING } }],
    });
    expect(await view.findByRole('heading', { level: 1, name: 'wiki' })).toBeInTheDocument();
    expect(view.getByText('Waiting for pairing: give the app a pairing code.')).toBeInTheDocument();
    expect(view.queryByRole('heading', { name: 'Access' })).toBeNull();
    expect(view.queryByRole('heading', { name: 'Entries' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'New pairing code' }));
    const code = await view.findByRole('region', { name: 'Pairing code for wiki' });
    expect(code).toHaveTextContent(PAIRING.display);
  });

  it('marks an offline app and its failing event delivery', async () => {
    const view = open('notes', {
      'GET admin/apps/notes': [{ body: { app: offlineApp() } }],
      'GET admin/apps/notes/users': [{ body: { users: [], invites: [] } }],
    });
    expect(await view.findByText('Offline')).toBeInTheDocument();
    expect(view.getByRole('note')).toHaveTextContent(/Events can’t be delivered/);
  });

  it('removes the app after confirmation and goes back to the list', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'DELETE admin/apps/mail': [{ status: 204 }],
    });
    const remove = await view.findAllByRole('button', { name: 'Remove app' });
    await fireEvent.click(remove[0] as HTMLElement);
    expect(ui.confirm?.title).toBe('Remove Mail?');
    ui.confirmOk();
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/admin/apps'));
  });

  it('says when the app does not exist, and leads back to the list', async () => {
    const view = open('nope', { 'GET admin/apps/nope': [{ status: 404, body: { error: 'not_found' } }] });
    expect(await view.findByText('It may have been removed in the meantime.')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/admin/apps');
  });

  it('offers "Try again" when the app cannot be loaded', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ status: 500, body: { error: 'internal' } }, { body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
    });
    expect(await view.findByRole('alert')).toHaveTextContent('Couldn’t load the app');
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('heading', { level: 1, name: 'Mail' })).toBeInTheDocument();
  });
});
