// Page tests of Settings › Profile; the flows' rules (requests, errors, races) are in `#lib/profile.test.ts`.
import { fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { ProfileApp, ProfileAnswer } from '#lib/profile.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { renderSignedIn, resetSignedIn, type ApiRoutes } from '#lib/test/signed-in.ts';
import { sessionOf } from '#lib/test/session.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const ME: ProfileAnswer = {
  id: '01JUSER',
  email: 'alex@example.com',
  display_name: 'Alex Example',
  role: 'admin',
  mfa_enabled: true,
  password_changed_at: '2026-10-20T10:00:00Z',
  email_change: null,
  sole_admin: false,
  avatar: { photo: null, color: null },
  created_at: '2026-01-10T10:00:00Z',
  system_mail_configured: true,
};
const USER = { id: ME.id, email: ME.email, display_name: ME.display_name, role: 'admin' };
const OPEN = { email: 'new@example.com', expires_at: '2026-10-27T10:00:00Z' };
/** The new address kept without a link, as there was no system mail. */
const KEPT = { email: 'new@example.com', expires_at: null };
const APPS: ProfileApp[] = [
  { id: 't1', name: 'iPhone', created_at: '2026-09-01T10:00:00Z', last_used_at: '2026-10-20T10:00:00Z' },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
  nav.goto.mockClear();
});

function show(me: ProfileAnswer | null = ME, api: ApiRoutes = {}, path = '/hub/account/profile') {
  const { 'GET auth/me': reads = [], ...rest } = api;
  return renderSignedIn(Page, {
    path,
    api: {
      'GET auth/me': [me ? { body: me } : { status: 500, body: {} }, ...reads],
      'GET auth/totp/devices': [{ body: { devices: me?.mfa_enabled ? APPS : [], recovery: { unused: 9 } } }],
      'GET auth/sessions': [{ body: { sessions: [{}, {}] } }],
      ...rest,
    },
  });
}

type View = ReturnType<typeof show>;
const loaded = (view: View) => view.findByRole('button', { name: 'Edit display name' });
const input = (view: View, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });
/** The tile of the email address, and the labels of its buttons. */
const emailTile = (view: View) => view.getByText('Email address').closest('.row') as HTMLElement;
const emailButtons = (view: View) =>
  within(emailTile(view))
    .getAllByRole('button')
    .map((b) => b.textContent?.trim());
/** Sends a new address (an account without multi-factor) with the keyboard: the form's button has the focus. */
async function sendNewAddress(view: View) {
  await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
  await input(view, 'New email address', 'new@example.com');
  await input(view, 'Repeat new email address', 'new@example.com');
  await input(view, 'Current password', 'Secret-123');
  const send = view.getByRole('button', { name: /^(Change address|Send confirmation link)$/ });
  send.focus();
  await fireEvent.click(send);
}

describe('Profile page', () => {
  it('shows the account, its details, the access, the security summary and "Delete account"', async () => {
    const view = show();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Profile');
    await loaded(view);
    expect(view.getByText('Your Roedy Hub account')).toBeInTheDocument();
    expect(view.getAllByText('Alex Example').length).toBeGreaterThan(0);
    expect(view.getByText('01JUSER')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Change email address' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Copy user ID' })).toBeInTheDocument();
    expect(view.getByText('Manages users, apps and settings for everyone')).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Manage users' })).toHaveAttribute('href', '/hub/admin/users');
    expect(view.getByRole('status')).toHaveTextContent('Your account is well protected');
    expect(view.getByRole('link', { name: 'Password: 6 days old – open in Security' })).toHaveAttribute(
      'href',
      '/hub/account/security',
    );
    expect(view.getByRole('link', { name: 'Multi-factor: On · 1 app – open in Security' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Devices: 2 signed in – open in Security' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Delete account' })).not.toHaveAttribute('aria-disabled');
  });

  it('names the day since when in the time zone that applies, shortly before and after midnight', async () => {
    // The device's zone applies (the tests': Europe/Berlin), not the stored one, where it is another day.
    for (const [time_zone, created_at, day] of [
      ['Asia/Tokyo', '2026-01-10T22:59:00Z', 'Jan 10, 2026'],
      ['America/New_York', '2026-01-10T23:01:00Z', 'Jan 11, 2026'],
    ] as const) {
      const view = show({ ...ME, created_at });
      prefs.set({ time_zone });
      await loaded(view);
      expect(view.getByText(`Member since ${day}`)).toBeInTheDocument();
      expect(view.getByText(day)).toBeInTheDocument();
      view.unmount();
      resetSignedIn();
    }
  });

  it('warns without multi-factor and marks the stat that needs attention', async () => {
    const view = show({ ...ME, role: 'user', mfa_enabled: false });
    await loaded(view);
    expect(view.getByRole('status')).toHaveTextContent('Protect your account with a second step');
    expect(
      view.getByRole('link', { name: 'Multi-factor: Off – needs attention – open in Security' }),
    ).toBeInTheDocument();
    expect(view.queryByRole('link', { name: 'Manage users' })).toBeNull();
  });

  it('shows the failure card and loads again with "Try again"', async () => {
    const view = show(null, { 'GET auth/me': [{ body: ME }] });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('Couldn’t load your profile');
    await fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await loaded(view);
  });

  it('edits the display name in its tile and saves it', async () => {
    const view = show(ME, {
      'PATCH auth/me': [{ body: { status: 'ok', user: { ...USER, display_name: 'Alex Rivera' } } }],
    });
    await fireEvent.click(await loaded(view));
    const field = view.getByLabelText('Display name');
    expect(field).toHaveValue('Alex Example');
    await fireEvent.input(field, { target: { value: '' } });
    await fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByLabelText('Display name')).toHaveAccessibleDescription('Enter a name.');
    await input(view, 'Display name', 'Alex Rivera');
    await fireEvent.click(view.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(view.calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
      { display_name: 'Alex Rivera' },
    ]);
    expect(view.queryByLabelText('Display name')).toBeNull();
    expect(view.getAllByText('Alex Rivera').length).toBeGreaterThan(0);
  });

  it('sends the confirmation link for a new address and shows "Confirmation pending"', async () => {
    const view = show(ME, {
      'PATCH auth/me': [
        { status: 422, body: { error: 'invalid_password' } },
        { body: { status: 'email_sent', user: USER, email_change: OPEN } },
      ],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
    expect(view.getByText(/^Confirm the change with your password and a code/)).toBeInTheDocument();
    await input(view, 'New email address', 'new@example.com');
    await input(view, 'Repeat new email address', 'new@example.com');
    await input(view, 'Current password', 'wrong');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Send confirmation link' }));
    await vi.waitFor(() =>
      expect(view.getByLabelText('Current password')).toHaveAccessibleDescription('The password is incorrect.'),
    );
    await input(view, 'Current password', 'Secret-123');
    await fireEvent.click(view.getByRole('button', { name: 'Send confirmation link' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Confirmation link sent'));
    expect(view.getByText('Confirmation pending')).toBeInTheDocument();
    expect(view.getByText(/^Link sent to new@example.com\./)).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Resend link' })).toBeInTheDocument();
    expect(view.queryByLabelText('New email address')).toBeNull();
    expect(view.calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({
      email: 'new@example.com',
      password: 'Secret-123',
      code: '123456',
      code_app: 't1',
    });
  });

  it('opens the email form from `?change=email`', async () => {
    const view = show(ME, {}, '/hub/account/profile?change=email');
    expect(await view.findByLabelText('New email address')).toBeInTheDocument();
  });

  it('resends and discards a pending change', async () => {
    const pending = { ...ME, email_change: OPEN };
    const view = show(pending, {
      'POST auth/me/email/resend': [{ status: 502, body: { error: 'mail_failed', previous_link_valid: true } }],
      'GET auth/me': [{ body: pending }, { body: pending }],
      'DELETE auth/me/email': [{ status: 204 }],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'Resend link' }));
    expect(await view.findByRole('alert')).toHaveTextContent(
      'The email couldn’t be sent. The previous link is still valid. Try again later.',
    );
    await fireEvent.click(view.getByRole('button', { name: 'Discard change' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Change discarded'));
    expect(view.queryByText('Confirmation pending')).toBeNull();
    expect(view.getByRole('button', { name: 'Change email address' })).toBeInTheDocument();
  });

  it('without a system mail keeps a new address unconfirmed beside the current one, only to discard', async () => {
    const view = show(
      { ...ME, system_mail_configured: false },
      { 'PATCH auth/me': [{ body: { status: 'email_unconfirmed', user: USER, email_change: KEPT } }] },
    );
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
    expect(
      view.getByText(
        'Confirm the change with your password and a code from your authenticator app. System email isn’t set up, so your current address stays valid until the new one can be confirmed.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Send confirmation link' })).toBeNull();
    await input(view, 'New email address', 'new@example.com');
    await input(view, 'Repeat new email address', 'new@example.com');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Change address' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('New address saved'));
    expect(emailTile(view)).toHaveTextContent('alex@example.com');
    expect(emailTile(view)).toHaveTextContent('Not confirmed');
    expect(emailTile(view)).toHaveTextContent(
      'new@example.com is saved, but can’t be confirmed while system email isn’t set up. Until then, your current address stays valid.',
    );
    expect(emailButtons(view)).toEqual(['Discard change']);
    // The text takes the room of "Change email address".
    expect(emailTile(view).querySelector('.ctl')).toBeNull();
  });

  it('without a system mail and multi-factor asks only for the password', async () => {
    const view = show({ ...ME, mfa_enabled: false, system_mail_configured: false });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
    expect(
      view.getByText(
        'Confirm the change with your password. System email isn’t set up, so your current address stays valid until the new one can be confirmed.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByLabelText('One-time code')).toBeNull();
  });

  it('sends the first link of an address kept without one, once there is a system mail', async () => {
    const view = show({ ...ME, email_change: KEPT }, { 'POST auth/me/email/resend': [{ body: OPEN }] });
    await loaded(view);
    expect(emailTile(view)).toHaveTextContent('Not confirmed');
    expect(emailTile(view)).toHaveTextContent(
      'new@example.com isn’t confirmed yet. Until you open the link, your current address stays valid.',
    );
    expect(emailButtons(view)).toEqual(['Discard change', 'Send confirmation link']);
    await fireEvent.click(view.getByRole('button', { name: 'Send confirmation link' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Confirmation link sent'));
    expect(emailTile(view)).toHaveTextContent('Confirmation pending');
    expect(emailTile(view)).toHaveTextContent('Link sent to new@example.com.');
    expect(emailButtons(view)).toEqual(['Discard change', 'Resend link']);
  });

  it('offers no link anymore once another answer says that there is no system mail', async () => {
    const view = show({ ...ME, email_change: KEPT });
    await loaded(view);
    expect(emailButtons(view)).toEqual(['Discard change', 'Send confirmation link']);
    session.setSystemMail(false);
    await vi.waitFor(() => expect(emailButtons(view)).toEqual(['Discard change']));
    expect(emailTile(view)).toHaveTextContent('can’t be confirmed while system email isn’t set up');
  });

  it('a link sent before stays valid without a system mail, but no new one is offered', async () => {
    const view = show({ ...ME, email_change: OPEN, system_mail_configured: false });
    await loaded(view);
    expect(emailTile(view)).toHaveTextContent('Confirmation pending');
    expect(emailTile(view)).toHaveTextContent(
      'Link sent to new@example.com. Until you open it, your current address stays valid. System email isn’t set up, so no new link can be sent right now.',
    );
    expect(emailButtons(view)).toEqual(['Discard change']);
  });

  it('keeps the focus in the email tile when the button that sends the link goes, but not on "Discard change"', async () => {
    const pending = { ...ME, email_change: OPEN };
    const view = show(pending, {
      'POST auth/me/email/resend': [{ status: 502, body: { error: 'mail_failed', previous_link_valid: true } }],
      'GET auth/me': [{ body: { ...pending, system_mail_configured: false } }],
    });
    const resend = await view.findByRole('button', { name: 'Resend link' });
    resend.focus();
    await fireEvent.click(resend);
    await vi.waitFor(() => expect(emailButtons(view)).toEqual(['Discard change']));
    // The text that says why there is no button: a second Enter must not drop the change.
    await vi.waitFor(() => expect(view.getByText(/no new link can be sent right now/)).toHaveFocus());
  });

  it('gives the focus to the state of a new address after the form, and back to its button after "Discard change"', async () => {
    const view = show(
      { ...ME, mfa_enabled: false, system_mail_configured: false },
      {
        'PATCH auth/me': [{ body: { status: 'email_unconfirmed', user: USER, email_change: KEPT } }],
        'GET auth/me': [{ body: { ...ME, mfa_enabled: false, email_change: KEPT, system_mail_configured: false } }],
        'DELETE auth/me/email': [{ status: 204 }],
      },
    );
    await loaded(view);
    await sendNewAddress(view);
    await vi.waitFor(() => expect(view.getByText(/^new@example.com is saved, but can’t be confirmed/)).toHaveFocus());
    const discard = view.getByRole('button', { name: 'Discard change' });
    discard.focus();
    await fireEvent.click(discard);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Change email address' })).toHaveFocus());
  });

  it('gives the focus back to "Change email address" when the new address applies already', async () => {
    const now = { ...ME, mfa_enabled: false, email: 'new@example.com' };
    const view = show(
      { ...ME, mfa_enabled: false },
      {
        'PATCH auth/me': [{ body: { status: 'ok', user: { ...USER, email: now.email } } }],
        'GET auth/me': [{ body: now }],
      },
    );
    await loaded(view);
    await sendNewAddress(view);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Change email address' })).toHaveFocus());
  });

  it('leaves the focus where it is when the button that sends the link goes without having it', async () => {
    const view = show({ ...ME, email_change: KEPT });
    await loaded(view);
    const sendGoes = async () => {
      session.setSystemMail(true);
      await vi.waitFor(() => expect(emailButtons(view)).toEqual(['Discard change', 'Send confirmation link']));
      session.setSystemMail(false);
      await vi.waitFor(() => expect(emailButtons(view)).toEqual(['Discard change']));
      await tick();
    };
    // Outside the tile, on its other button, and nowhere.
    for (const name of ['Edit display name', 'Discard change']) {
      const button = view.getByRole('button', { name });
      button.focus();
      await sendGoes();
      expect(button).toHaveFocus();
      button.blur();
    }
    await sendGoes();
    expect(document.body).toHaveFocus();
  });

  it('refuses a photo of another type under the row', async () => {
    const view = show();
    await loaded(view);
    const picker = view.container.ownerDocument.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker) throw new Error('no file input');
    const file = new File(['GIF89a'], 'photo.gif', { type: 'image/gif' });
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    await fireEvent.change(picker);
    expect(await view.findByRole('alert')).toHaveTextContent('Choose a JPG, PNG or WebP image.');
    expect(view.calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });

  it('picks the avatar colour', async () => {
    const view = show(ME, {
      'PUT auth/me/avatar/color': [{ body: { avatar: { photo: null, color: 'sky' } } }],
    });
    await loaded(view);
    const sky = view.getByRole('radio', { name: 'Sky' });
    expect(sky).toHaveAttribute('aria-checked', 'false');
    // Until a colour is picked the avatar is apricot, in Account's orchid too: that swatch carries the ring.
    expect(view.getByRole('radio', { name: 'Apricot' })).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(sky);
    expect(sky).toHaveAttribute('aria-checked', 'true');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(view.calls.find((c) => c.method === 'PUT')?.body).toEqual({ color: 'sky', id: '01JUSER' });
    expect(session.avatar.color).toBe('sky');
  });

  it('asks before deleting the account', async () => {
    const view = show();
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Delete account' }));
    expect(ui.pageDialog?.()).toMatchObject({ title: 'Permanently delete your Roedy Hub account?' });
    ui.pageDialog?.()?.close();
    await vi.waitFor(() => expect(ui.pageDialog).toBeNull());
  });

  it('locks "Delete account" for the only administrator', async () => {
    const view = show({ ...ME, sole_admin: true });
    await loaded(view);
    expect(view.getByText('You’re the only administrator')).toBeInTheDocument();
    const button = view.getByRole('button', { name: 'Delete account' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(button);
    expect(ui.pageDialog).toBeNull();
  });

  it('shows the profile of another account signed in by another tab', async () => {
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const view = show(ME, { 'GET auth/me': [{ body: other }] });
    await loaded(view);
    session.user = sessionOf({ id: other.id, email: other.email, name: other.display_name }).user;
    expect(await view.findByText('01JOTHER')).toBeInTheDocument();
    expect(view.queryByText('01JUSER')).toBeNull();
  });
});
