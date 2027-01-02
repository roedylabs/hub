// Administration › Users in the canvas's look (board `verwaltung-benutzer`): the list with search, status filter,
// sorting and the selection's bar, "Invite people", its result and the selection's app access as dialogs
// (`DialogHost` renders `ui.pageDialog` as the layout does).
import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { network, NoConnection, Reconnect, ui } from '@roedy/ui';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { pairedApp, pendingApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone, setWidth, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import type { ListedUser } from '#lib/users.svelte.ts';
import Page from './+page.svelte';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const before = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
const base = { mfa: false, created_at: before(500), last_seen_at: before(2) };
const USERS: ListedUser[] = [
  { ...base, id: TEST_USER.id, status: 'active', name: TEST_USER.name, email: TEST_USER.email, role: 'admin' },
  { ...base, id: 'u1', status: 'active', name: 'Alice Brown', email: 'alice@example.com', role: 'admin', mfa: true },
  { ...base, id: 'u3', status: 'locked', name: 'Sophie Taylor', email: 'sophie@example.com', role: 'user' },
  {
    id: 'i2',
    status: 'invited',
    name: null,
    email: 'paul@example.com',
    role: 'user',
    created_at: before(1),
    mail_sent_at: null,
    expires_at: before(-100),
    expired: false,
    requested_at: null,
  },
];
const many = (users: ListedUser[]) => Array.from({ length: 20 }, () => ({ body: { users } }));
const APPS = { body: { apps: [pairedApp(), pendingApp()] } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
});

function renderPage(routes: ApiRoutes = {}, mail = 'ok') {
  return renderSignedIn(DialogHost, {
    path: '/hub/admin/users',
    api: { 'GET users': many(USERS), 'GET admin/system-mail': [{ body: { status: mail } }], ...routes },
  });
}

type View = ReturnType<typeof renderPage>;

/** The row of `name`: its list item. */
const rowOf = (view: View, name: string) => view.getByText(name).closest('li') as HTMLElement;
const dialog = (view: View) => view.getByRole('dialog');

async function openInvite(view: View) {
  await view.findByText('Alice Brown');
  const invite = view.getByRole('button', { name: 'Invite' });
  // A click focuses the button in the browser: the dialog gives the focus back to it.
  invite.focus();
  await fireEvent.click(invite);
  const field = within(dialog(view)).getByLabelText('Email addresses');
  await vi.waitFor(() => expect(field).toHaveFocus());
  return field as HTMLInputElement;
}

describe('Administration › Users', () => {
  it('shows the list: search, status filter, columns and rows that open a person’s page', async () => {
    const view = renderPage();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Users');
    expect(view.getByText('Create, edit, and suspend accounts.')).toBeInTheDocument();
    expect(await view.findByText('Alice Brown')).toBeInTheDocument();
    // The card has no head of its own: the page's heading names it.
    expect(view.getByRole('heading', { level: 1 })).toHaveAttribute('id', 'st-h1');
    expect(view.getByRole('searchbox', { name: 'Search users' })).toHaveAttribute(
      'placeholder',
      'Name or email address',
    );
    const filter = view.getByRole('radiogroup', { name: 'Filter by status' });
    expect(
      within(filter)
        .getAllByRole('radio')
        .map((r) => [r.getAttribute('aria-label'), r.getAttribute('aria-checked')]),
    ).toEqual([
      ['All, 4 people', 'true'],
      ['Active, 2 people', 'false'],
      ['Invited, 1 person', 'false'],
      ['Suspended, 1 person', 'false'],
    ]);
    expect(view.getByRole('button', { name: 'Sort by Name' })).toHaveAttribute('aria-pressed', 'true');
    expect(view.getByRole('button', { name: 'Sort by Status' })).toHaveAttribute('aria-pressed', 'false');
    expect(view.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'false');
    const list = view.getByRole('list', { name: 'Users' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(
      view.getByRole('link', { name: 'Alice Brown, alice@example.com, Administrator, Multi-factor enabled, Active' }),
    ).toHaveAttribute('href', '/hub/admin/users/u1');
    expect(view.getByRole('link', { name: 'paul@example.com, Invitation pending, User, Invited' })).toHaveAttribute(
      'href',
      '/hub/admin/users/i2',
    );
    // The own account: "You", the green dot, no selection.
    const me = rowOf(view, TEST_USER.name);
    expect(within(me).getByText('You')).toBeInTheDocument();
    expect(me.querySelector('.online')).not.toBeNull();
    expect(within(me).getByRole('checkbox', { name: 'You can’t select your own account' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(view.container.querySelectorAll('.online')).toHaveLength(1);
    expect(within(rowOf(view, 'Alice Brown')).getByText('Multi-factor enabled')).toBeInTheDocument();
    expect(within(rowOf(view, 'paul@example.com')).getByText('Not sent')).toBeInTheDocument();
    expect(rowOf(view, 'Sophie Taylor').querySelector('.av')).toHaveClass('locked');
    // "Invite" beside the title on the desktop, in the phone's bar through `ui.pageAction`.
    expect(view.getByRole('button', { name: 'Invite' })).toHaveAttribute('id', 'ad-invite');
    expect(ui.pageAction?.()).toMatchObject({ id: 'ad-invite', label: 'Invite', icon: 'ti-user-plus' });
    expect(view.queryByText('Invitations aren’t sent by email')).toBeNull();
  });

  it('searches, filters with the search’s counts and resets', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    const search = view.getByRole('searchbox', { name: 'Search users' });
    await fireEvent.input(search, { target: { value: 'brown' } });
    expect(view.getByRole('radio', { name: 'All, 1 person' })).toBeInTheDocument();
    expect(view.getByRole('radio', { name: 'Suspended, 0 people' })).toBeInTheDocument();
    await fireEvent.input(search, { target: { value: 'xyz' } });
    expect(view.getByText('No results for “xyz”')).toBeInTheDocument();
    expect(view.getByText('Check the spelling, or search for the email address.')).toBeInTheDocument();
    expect(view.queryByRole('checkbox', { name: 'Select all' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Clear filter' }));
    expect(view.getByText('Alice Brown')).toBeInTheDocument();
    expect(search).toHaveValue('');
    // Escape and the field's own button clear the search.
    await fireEvent.input(search, { target: { value: 'alice' } });
    await fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    await fireEvent.input(search, { target: { value: 'alice' } });
    await fireEvent.click(view.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    await fireEvent.click(view.getByRole('radio', { name: 'Suspended, 1 person' }));
    expect(view.getByRole('radio', { name: 'Suspended, 1 person' })).toHaveAttribute('aria-checked', 'true');
    expect(view.queryByText('Alice Brown')).toBeNull();
    expect(view.getByText('Sophie Taylor')).toBeInTheDocument();
  });

  it('sorts by a column, again the other way round', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    const names = () => view.getAllByRole('link').map((a) => a.getAttribute('aria-label')?.split(',')[0]);
    expect(names()).toEqual(['Alex Example', 'Alice Brown', 'paul@example.com', 'Sophie Taylor']);
    const status = view.getByRole('button', { name: 'Sort by Status' });
    await fireEvent.click(status);
    expect(status).toHaveAttribute('aria-pressed', 'true');
    expect(view.getByRole('button', { name: 'Sort by Name' })).toHaveAttribute('aria-pressed', 'false');
    expect(names().at(-1)).toBe('Sophie Taylor');
    await fireEvent.click(status);
    expect(names()[0]).toBe('Sophie Taylor');
  });

  it('selects rows and all of them; the bar counts and Escape in it clears', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Sophie Taylor' }));
    const bar = view.getByRole('toolbar');
    expect(within(bar).getByRole('status')).toHaveTextContent('1 selected');
    expect(within(bar).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Suspend' })).toBeNull();
    // No paired app: no "App access".
    expect(within(bar).queryByRole('button', { name: 'App access' })).toBeNull();
    const one = view.getByRole('checkbox', { name: 'Deselect Sophie Taylor' });
    expect(one).toHaveAttribute('aria-checked', 'true');
    // The bar keeps clear of what has the focus; Safari gives it to no button that is clicked.
    expect(one).toHaveFocus();
    const all = view.getByRole('checkbox', { name: 'Select all' });
    expect(all).toHaveAttribute('aria-checked', 'mixed');
    await fireEvent.click(all);
    expect(all).toHaveAttribute('aria-checked', 'true');
    expect(within(bar).getByRole('status')).toHaveTextContent('3 selected');
    expect(within(bar).getByRole('button', { name: 'Suspend' })).toBeInTheDocument();
    await fireEvent.keyDown(bar, { key: 'Escape' });
    expect(view.queryByRole('toolbar')).toBeNull();
    expect(all).toHaveAttribute('aria-checked', 'false');
  });

  it('changes the selection’s role from the list above its bar, with the keyboard too', async () => {
    const view = renderPage({ 'POST users/bulk': [{ body: { changed: ['u1'] } }] });
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Sophie Taylor' }));
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Alice Brown' }));
    const toggle = view.getByRole('button', { name: 'Change role' });
    expect(toggle).toHaveAttribute('aria-haspopup', 'listbox');
    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const roles = view.getByRole('listbox', { name: 'Role for 2 people' });
    const options = within(roles).getAllByRole('option');
    expect(options.map((o) => [o.textContent?.includes('Administrator'), o.getAttribute('aria-selected')])).toEqual([
      [true, 'false'],
      [false, 'false'],
    ]);
    // The roles differ: the focus starts on the first.
    await vi.waitFor(() => expect(options[0]).toHaveFocus());
    await fireEvent.keyDown(roles, { key: 'ArrowDown' });
    expect(options[1]).toHaveFocus();
    await fireEvent.keyDown(roles, { key: 'ArrowDown' });
    expect(options[0]).toHaveFocus();
    await fireEvent.keyDown(roles, { key: 'End' });
    expect(options[1]).toHaveFocus();
    // Escape closes the list, not the selection.
    await fireEvent.keyDown(roles, { key: 'Escape' });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(view.getByRole('toolbar')).toBeInTheDocument();
    expect(toggle).toHaveFocus();
    // A click elsewhere closes it too.
    await fireEvent.click(toggle);
    await fireEvent.click(view.getByRole('heading', { level: 1 }));
    expect(view.queryByRole('listbox')).toBeNull();
    await fireEvent.click(toggle);
    await fireEvent.click(within(view.getByRole('listbox')).getAllByRole('option')[1] as HTMLElement);
    expect(view.queryByRole('listbox')).toBeNull();
    expect(toggle).toHaveFocus();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed for Alice Brown'));
  });

  it('closes the list of roles when the focus goes elsewhere, not to its own button', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Sophie Taylor' }));
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Alice Brown' }));
    const toggle = view.getByRole('button', { name: 'Change role' });
    await fireEvent.click(toggle);
    const roles = view.getByRole('listbox');
    await vi.waitFor(() => expect(within(roles).getAllByRole('option')[0]).toHaveFocus());
    // Its own button keeps it, and Escape there closes it, not the selection.
    toggle.focus();
    await tick();
    expect(view.getByRole('listbox')).toBeInTheDocument();
    await fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(view.getByRole('toolbar')).toBeInTheDocument();
    await fireEvent.click(toggle);
    await vi.waitFor(() => expect(within(view.getByRole('listbox')).getAllByRole('option')[0]).toHaveFocus());
    // Shift+Tab into the bar: the list goes, and Escape is the bar's again.
    const bar = view.getByRole('toolbar');
    within(bar).getByRole('button', { name: 'Remove' }).focus();
    await vi.waitFor(() => expect(view.queryByRole('listbox')).toBeNull());
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.keyDown(bar, { key: 'Escape' });
    expect(view.queryByRole('toolbar')).toBeNull();
  });

  it('closes the list of roles with a click elsewhere, which still does what it is for', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Alice Brown' }));
    const toggle = view.getByRole('button', { name: 'Change role' });
    await fireEvent.click(toggle);
    const box = view.getByRole('checkbox', { name: 'Select Sophie Taylor' });
    // The press takes the focus along: the list goes with the click only.
    await fireEvent.mouseDown(box);
    box.focus();
    await tick();
    expect(view.getByRole('listbox')).toBeInTheDocument();
    await fireEvent.mouseUp(box);
    await fireEvent.click(box);
    expect(view.queryByRole('listbox')).toBeNull();
    expect(box).toHaveAttribute('aria-checked', 'true');
    // Its own button closes it and does not open it again.
    await fireEvent.click(toggle);
    expect(view.getByRole('listbox')).toBeInTheDocument();
    await fireEvent.mouseDown(toggle);
    toggle.focus();
    await fireEvent.click(toggle);
    expect(view.queryByRole('listbox')).toBeNull();
  });

  it('leaves the list of roles open under "No connection", which gives the focus back to it', async () => {
    const view = renderPage();
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Alice Brown' }));
    await fireEvent.click(view.getByRole('button', { name: 'Change role' }));
    const roles = view.getByRole('listbox');
    const chosen = within(roles).getByRole('option', { selected: true });
    // As the list opens: any later it could take the focus from the message.
    expect(chosen).toHaveFocus();
    const lost = render(NoConnection, { net: new Reconnect({ probe: () => Promise.resolve(false) }), text: '' });
    const message = lost.getByRole('alertdialog', { name: 'No connection' });
    const retry = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    for (const target of [message.parentElement!, retry]) {
      await fireEvent.pointerDown(target);
      await fireEvent.mouseDown(target);
      await fireEvent.click(target);
    }
    expect(roles).toBeInTheDocument();
    lost.unmount();
    await tick();
    expect(roles).toBeInTheDocument();
    expect(chosen).toHaveFocus();
  });

  it('suspends and removes the selection after the confirmation, which waits for the server', async () => {
    let answer: (value: { body: unknown }) => void = () => {};
    const server = { users: USERS };
    const view = renderPage({
      'GET users': Array.from({ length: 20 }, () => () => ({ body: { users: server.users } })),
      'POST users/bulk': [() => new Promise((resolve) => (answer = resolve)), { body: { changed: ['u1'] } }],
    });
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Alice Brown' }));
    await fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    expect(ui.confirm).toMatchObject({ title: 'Suspend Alice Brown?', icon: 'ti-lock', ok: 'Suspend', danger: true });
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    expect(within(rowOf(view, 'Alice Brown')).getByText('Active')).toBeInTheDocument();
    server.users = USERS.map((u) => (u.id === 'u1' ? { ...u, status: 'locked' as const } : u));
    answer({ body: { changed: ['u1'] } });
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast?.text).toBe('Alice Brown suspended');
    await vi.waitFor(() => expect(within(rowOf(view, 'Alice Brown')).getByText('Suspended')).toBeInTheDocument());
    await fireEvent.click(view.getByRole('button', { name: 'Remove' }));
    expect(ui.confirm).toMatchObject({ title: 'Remove Alice Brown?', icon: 'ti-user-minus', ok: 'Remove' });
    server.users = USERS.filter((u) => u.id !== 'u1');
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Alice Brown removed'));
    expect(view.queryByText('Alice Brown')).toBeNull();
    expect(view.queryByRole('toolbar')).toBeNull();
  });

  it('invites: chips, the name only for one address, the role cards, sending and the toast', async () => {
    const view = renderPage({
      'POST invites': [
        {
          status: 201,
          body: {
            invites: [
              { id: 'n1', email: 'eve@example.com', sent: true },
              { id: 'n2', email: 'tim@example.com', sent: true },
            ],
            system_mail: true,
          },
        },
      ],
    });
    const field = await openInvite(view);
    const box = dialog(view);
    expect(box).toHaveAccessibleName('Invite people');
    expect(box).toHaveAccessibleDescription('Invitees receive an email with a link to set up their account.');
    expect(field).toHaveAccessibleDescription(
      'Separate addresses with commas, spaces, or Enter. Invitees receive an email with a link.',
    );
    expect(within(box).getByRole('button', { name: 'Send invitation' })).toHaveAttribute('aria-disabled', 'true');
    const name = within(box).getByRole<HTMLInputElement>('textbox', { name: /^Name/ });
    expect(name).not.toBeDisabled();
    const roles = within(box).getByRole('radiogroup', { name: 'Role' });
    expect(within(roles).getByRole('radio', { name: 'User' })).toHaveAttribute('aria-checked', 'true');
    await fireEvent.input(field, { target: { value: 'eve@example.com, tim@example.com ' } });
    expect(field.value).toBe('');
    expect(within(box).getByRole('button', { name: 'Remove eve@example.com' })).toBeInTheDocument();
    expect(name).toBeDisabled();
    expect(name).toHaveAttribute('placeholder', 'Only for a single address');
    await fireEvent.click(within(roles).getByRole('radio', { name: 'Administrator' }));
    expect(within(roles).getByRole('radio', { name: 'Administrator' })).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(within(box).getByRole('button', { name: 'Send 2 invitations' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('2 invitations sent'));
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it('marks taken and invalid addresses, and a name over 100 characters', async () => {
    const view = renderPage();
    const field = await openInvite(view);
    await fireEvent.input(field, { target: { value: 'alice@example.com broken@ ' } });
    const box = dialog(view);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    const errs = within(box).getByRole('alert');
    expect(
      within(errs)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.trim()),
    ).toEqual(['alice@example.com already belongs to an account.', '“broken@” isn’t a valid email address.']);
    expect(within(box).getByRole('button', { name: 'Send 2 invitations' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(within(box).getByRole('button', { name: 'Remove alice@example.com' }));
    await fireEvent.click(within(box).getByRole('button', { name: 'Remove broken@' }));
    expect(within(box).queryByRole('alert')).toBeNull();
    expect(field).toHaveFocus();
    await fireEvent.input(field, { target: { value: 'eve@example.com' } });
    const name = within(box).getByRole<HTMLInputElement>('textbox', { name: /^Name/ });
    expect(name).not.toHaveAttribute('maxlength');
    await fireEvent.input(name, { target: { value: 'E'.repeat(101) } });
    expect(within(box).getByRole('alert')).toHaveTextContent('The name is too long.');
    expect(within(box).getByRole('button', { name: 'Send invitation' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.input(name, { target: { value: 'E'.repeat(100) } });
    expect(within(box).queryByRole('alert')).toBeNull();
    // Escape closes the dialog; the focus goes back to "Invite".
    await fireEvent.keyDown(field, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Invite' })).toHaveFocus());
  });

  it('without system email: the hint, "Create invitation" and the result with "Copy link"', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const tim: ListedUser = { ...USERS[3]!, id: 'n1', email: 'tim@example.com' };
    const view = renderPage(
      {
        'GET users': [{ body: { users: USERS } }, ...many([...USERS, tim])],
        'POST invites': [
          {
            status: 201,
            body: { invites: [{ id: 'n1', email: 'tim@example.com', sent: false }], system_mail: false },
          },
        ],
        'GET invites/n1/link': [{ body: { url: 'https://hub.example.com/invite/abc' } }],
      },
      'none',
    );
    await view.findByText('Alice Brown');
    expect(await view.findByText('Invitations aren’t sent by email')).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Set up email' })).toHaveAttribute('href', '/hub/admin/email');
    const field = await openInvite(view);
    expect(dialog(view)).toHaveAccessibleDescription(
      'No system email is set up: you share the link yourself afterwards.',
    );
    expect(field).toHaveAccessibleDescription(
      'Separate addresses with commas, spaces, or Enter. You can then copy the invitation link.',
    );
    await fireEvent.input(field, { target: { value: 'tim@example.com' } });
    await fireEvent.click(within(dialog(view)).getByRole('button', { name: 'Create invitation' }));
    const result = await view.findByRole('dialog', { name: 'Invitation created' });
    expect(result).toHaveAccessibleDescription(
      'Without system emails, no invitation is sent. Copy the link and share it yourself.',
    );
    const rows = within(result).getByRole('list', { name: 'Invitations' });
    expect(within(rows).getByText('tim@example.com')).toBeInTheDocument();
    expect(within(rows).getByText('Created, not sent by email')).toBeInTheDocument();
    // Only "Done": nothing to cancel.
    expect(within(result).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await fireEvent.click(within(rows).getByRole('button', { name: 'Copy link' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('https://hub.example.com/invite/abc'));
    expect(await within(rows).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await fireEvent.click(within(result).getByRole('button', { name: 'Done' }));
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it('shows the result with "Copy link" when a mail did not go out', async () => {
    const eve: ListedUser = { ...USERS[3]!, id: 'n1', email: 'eve@example.com' };
    const view = renderPage({
      'GET users': [{ body: { users: USERS } }, ...many([...USERS, eve])],
      'POST invites': [
        { status: 201, body: { invites: [{ id: 'n1', email: 'eve@example.com', sent: false }], system_mail: true } },
      ],
    });
    const field = await openInvite(view);
    await fireEvent.input(field, { target: { value: 'eve@example.com' } });
    await fireEvent.click(within(dialog(view)).getByRole('button', { name: 'Send invitation' }));
    const result = await view.findByRole('dialog', { name: 'Invitation couldn’t be sent' });
    const rows = within(result).getByRole('list', { name: 'Invitations' });
    expect(within(rows).getByText('eve@example.com')).toBeInTheDocument();
    expect(within(rows).getByText('Not sent')).toBeInTheDocument();
    expect(within(rows).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    await fireEvent.keyDown(result, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it.each(['small', 'medium', 'large'] as const)(
    'in a window under 760 px: the rows as on the phone, the page as on the desktop (font size %s)',
    async (font_size) => {
      prefs.set({ font_size });
      setWidth(759);
      const view = renderPage();
      await view.findByText('Alice Brown');
      expect(rowOf(view, 'Sophie Taylor').querySelector('.mline')).toHaveTextContent('User · Suspended');
      // An invited person's address stands for the name: it breaks after "@" and ".", which no screen reader hears of.
      expect(rowOf(view, 'paul@example.com').querySelectorAll('.name wbr[aria-hidden="true"]')).toHaveLength(2);
      expect(view.queryByRole('button', { name: 'Sort by Name' })).toBeNull();
      expect(view.getByRole('button', { name: 'Invite' })).toBeInTheDocument();
      // One as wide as a tablet in portrait, or a little less, has the columns.
      setWidth(760);
      await tick();
      expect(rowOf(view, 'Sophie Taylor').querySelector('.mline')).toBeNull();
      expect(view.getByRole('button', { name: 'Sort by Name' })).toBeInTheDocument();
      expect(rowOf(view, 'Sophie Taylor').querySelectorAll('.sub wbr[aria-hidden="true"]')).toHaveLength(2);
    },
  );

  it('keeps the order, who is chosen and the focus while the window is drawn past 760 px', async () => {
    setWidth(800);
    const view = renderPage();
    await view.findByText('Alice Brown');
    const names = () => [...view.container.querySelectorAll('li .name')].map((n) => n.textContent);
    const before = names();
    const byName = view.getByRole('button', { name: 'Sort by Name' });
    await fireEvent.click(byName);
    const sorted = names();
    expect(sorted).toEqual(before.toReversed());
    const check = within(rowOf(view, 'Sophie Taylor')).getByRole('checkbox', { name: 'Select Sophie Taylor' });
    check.focus();
    await fireEvent.click(check);
    // The check box turns into the avatar and back: the same one, with its focus.
    for (const [width, face] of [
      [700, '.mav.on'],
      [800, '.box.on'],
    ] as const) {
      setWidth(width);
      await tick();
      expect(check).toHaveFocus();
      expect(check).toHaveAttribute('aria-checked', 'true');
      expect(check.querySelector(face)).not.toBeNull();
      expect(names()).toEqual(sorted);
    }
    // The columns' head goes: its focus moves to the page's heading instead of being lost.
    view.getByRole('button', { name: 'Sort by Name' }).focus();
    setWidth(700);
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  it('on the phone: the avatar as check box, role and status on one line, "Invite" in the bar', async () => {
    setPhone(true);
    const view = renderPage();
    await view.findByText('Alice Brown');
    expect(view.queryByRole('checkbox', { name: 'Select all' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Sort by Name' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Invite' });
    expect(view.getByRole('searchbox', { name: 'Search users' })).toHaveAttribute('placeholder', 'Name or email');
    const sophie = rowOf(view, 'Sophie Taylor');
    expect(sophie).toHaveTextContent('User · Suspended');
    const check = within(sophie).getByRole('checkbox', { name: 'Select Sophie Taylor' });
    expect(check.querySelector('.mav')).not.toBeNull();
    await fireEvent.click(check);
    expect(check).toHaveAttribute('aria-checked', 'true');
    expect(check.querySelector('.mav')).toHaveClass('on');
    expect(within(rowOf(view, 'paul@example.com')).getByText(/Not sent/)).toBeInTheDocument();
  });

  it('on the phone: the shield for multi-factor after the role, as on the desktop', async () => {
    setPhone(true);
    const view = renderPage();
    await view.findByText('Alice Brown');
    const line = rowOf(view, 'Alice Brown').querySelector('.mline') as HTMLElement;
    const text = within(line).getByText('Multi-factor enabled');
    expect(text).toHaveClass('sr-only');
    expect(text.parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    // After the role, before the status: the text for screen readers between them.
    expect(line).toHaveTextContent(/^AdministratorMulti-factor enabled · Active$/);
    expect(within(rowOf(view, 'Sophie Taylor')).queryByText('Multi-factor enabled')).toBeNull();
    // The row's link names it too, after the role, as on the desktop.
    expect(
      view.getByRole('link', { name: 'Alice Brown, alice@example.com, Administrator, Multi-factor enabled, Active' }),
    ).toBeInTheDocument();
  });

  it('shows the skeleton until the first response, without search and list', async () => {
    const view = renderPage({ 'GET users': [() => new Promise(() => {})] });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Users');
    expect(await view.findByText('Loading data …')).toBeInTheDocument();
    expect(view.queryByRole('searchbox')).toBeNull();
    expect(view.queryByRole('list')).toBeNull();
  });

  it('shows the card instead of the list when the first load fails, without "Invite", and tries again', async () => {
    let answer: (value: { body: unknown }) => void = () => {};
    const view = renderPage({
      'GET users': [
        { status: 500, body: { error: 'internal' } },
        () => new Promise((resolve) => (answer = resolve)),
        ...many(USERS),
      ],
    });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('Couldn’t load users');
    expect(card).toHaveTextContent('That didn’t work. Please try again.');
    // In a card named by its title.
    expect(view.getByRole('region', { name: 'Couldn’t load users' })).toContainElement(card);
    expect(view.queryByRole('searchbox')).toBeNull();
    expect(view.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(ui.pageAction?.()).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    // The card stays, its button busy, until the response.
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load users');
    answer({ body: { users: USERS } });
    expect(await view.findByText('Alice Brown')).toBeInTheDocument();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Invite' });
  });

  it('loads again when the connection returns', async () => {
    const view = renderPage({
      'GET users': [{ status: 500, body: { error: 'internal' } }, ...many(USERS)],
    });
    await view.findByRole('alert');
    network.simulate(true);
    network.simulate(false);
    expect(await view.findByText('Alice Brown')).toBeInTheDocument();
    const loads = () => view.calls.filter((c) => c.method === 'GET' && c.path === 'users').length;
    expect(loads()).toBe(2);
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(loads()).toBe(3));
  });

  it('shows the list and loads once when only the apps for the access choices get no answer', async () => {
    // The list takes longer than a request that the browser itself stops, and than the other answers.
    const list = () => new Promise<{ body: unknown }>((ok) => setTimeout(() => ok({ body: { users: USERS } }), 20));
    const view = renderPage({
      'GET users': Array.from({ length: 50 }, () => list),
      'GET admin/apps': Array.from({ length: 50 }, () => () => Promise.reject(new TypeError('Failed to fetch'))),
      'GET admin/system-mail': Array.from({ length: 50 }, () => ({ body: { status: 'ok' } })),
      [ASKED]: [{ body: {} }],
    });
    expect(await view.findByText('Alice Brown')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const asked = (path: string) => view.calls.filter((c) => c.path === path).length;
    expect([asked('users'), asked('admin/apps')]).toEqual([1, 2]);
    expect(network.offline).toBe(false);
  });

  it('leaves nothing behind once the page is left', async () => {
    let answer: (value: { body: unknown }) => void = () => {};
    mockApi({
      'GET users': [() => new Promise((resolve) => (answer = resolve))],
      'GET admin/system-mail': [{ body: { status: 'ok' } }],
    });
    const view = render(Page);
    expect(ui.pageAction).not.toBeNull();
    view.unmount();
    expect(ui.pageAction).toBeNull();
    expect(ui.pageDialog).toBeNull();
    answer({ body: { users: USERS } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ui.toast).toBeNull();
    // A connection returning afterwards loads nothing.
    network.simulate(true);
    network.simulate(false);
  });
});

describe('Administration › Users › app access', () => {
  const withMail = USERS.map((u) => (u.id === 'u1' ? { ...u, apps: { mail: 'admin' } } : u));

  it('shows each app’s access as a menu in the invitation, with errors at the app', async () => {
    const view = renderPage({
      'GET users': many(withMail),
      'GET admin/apps': [APPS, APPS],
      'POST invites': [{ status: 422, body: { error: 'invalid', fields: { 'apps.mail': { code: 'app_pending' } } } }],
    });
    const field = await openInvite(view);
    const box = dialog(view);
    const access = within(box).getByRole('group', { name: 'App access' });
    // The hub's entries have no menu here: the sentence says who has them.
    expect(
      within(access).getByText(
        'Preset from each app’s default for new users. Everyone has Start and Account; administrators also have Admin.',
      ),
    ).toBeInTheDocument();
    // The pending app offers no access.
    const menu = within(access).getByRole('button', { name: 'Mail User (default)' });
    expect(within(access).getAllByRole('button')).toHaveLength(1);
    // As wide as its place, on the desktop too.
    expect(menu.parentElement).toHaveClass('wide');
    await fireEvent.click(menu);
    const options = within(within(access).getByRole('listbox', { name: 'Mail' })).getAllByRole('option');
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'No access',
      'User (default)Reads and sends email',
      'AdministratorAlso manages mail servers',
    ]);
    await fireEvent.click(options[2] as HTMLElement);
    expect(within(access).getByRole('button', { name: 'Mail Administrator' })).toBeInTheDocument();
    await fireEvent.input(field, { target: { value: 'tim@example.com' } });
    await fireEvent.click(within(box).getByRole('button', { name: 'Send invitation' }));
    expect(await within(access).findByText('This app isn’t paired yet.')).toHaveAttribute('role', 'alert');
    expect(within(box).getByText('Please check the app access.')).toBeInTheDocument();
  });

  it('gives the selection app access in a dialog: "Unchanged" or a choice per app', async () => {
    const view = renderPage({
      'GET admin/apps': [APPS],
      'POST users/bulk': [{ body: { changed: ['u3'] } }],
    });
    await view.findByText('Alice Brown');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Select Sophie Taylor' }));
    await fireEvent.click(await view.findByRole('button', { name: 'App access' }));
    const box = view.getByRole('dialog', { name: 'App access for Sophie Taylor' });
    // The hub's entries have no menu here: the sentence says who has them.
    expect(box).toHaveAccessibleDescription(
      'Choose what the selected people get in each app. Apps left unchanged stay as they are. ' +
        'Everyone has Start and Account; administrators also have Admin.',
    );
    const menu = within(box).getByRole('button', { name: 'Mail Unchanged' });
    expect(menu).toHaveClass('muted');
    expect(within(box).getByRole('button', { name: 'Apply' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(menu);
    await fireEvent.click(within(within(box).getByRole('listbox')).getByRole('option', { name: /^User/ }));
    expect(within(box).getByRole('button', { name: 'Mail User (default)' })).not.toHaveClass('muted');
    await fireEvent.click(within(box).getByRole('button', { name: 'Apply' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('App access changed for Sophie Taylor'));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.calls.filter((c) => c.path === 'users/bulk').map((c) => c.body)).toEqual([
      { action: 'access', ids: ['u3'], slug: 'mail', access: true, app_role: 'user' },
    ]);
  });
});
