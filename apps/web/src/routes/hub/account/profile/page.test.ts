// Page tests of Settings › Profile; the flows' rules (requests, errors, races) are in `#lib/profile.test.ts` and, for
// the copy of the data, in `#lib/data-export.test.ts`.
import { fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import type { DataCopy } from '#lib/data-export.svelte.ts';
import { downloadBlob } from '#lib/download.ts';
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
vi.mock('#lib/download.ts', () => ({ downloadBlob: vi.fn(() => true) }));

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
/** The copy of the data: being prepared, and ready. */
const PREPARING = { state: 'preparing', requested_at: '2026-10-26T11:58:00.000Z' } as const satisfies DataCopy;
const READY = {
  state: 'ready',
  requested_at: '2026-10-26T11:58:00.000Z',
  ready_at: '2026-10-26T11:58:02.000Z',
  expires_at: '2026-11-02T11:58:02.000Z',
  file: 'roedy-hub-alex-example.zip',
  size: 2_400_000,
} as const satisfies DataCopy;
const copyIs = (copy: DataCopy | null, status = 200) => ({ status, body: { export: copy } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
  nav.goto.mockClear();
  vi.mocked(downloadBlob).mockClear();
  vi.restoreAllMocks();
});

function show(me: ProfileAnswer | null = ME, api: ApiRoutes = {}, path = '/hub/account/profile') {
  const { 'GET auth/me': reads = [], ...rest } = api;
  return renderSignedIn(Page, {
    path,
    api: {
      'GET auth/me': [me ? { body: me } : { status: 500, body: {} }, ...reads],
      'GET auth/totp/devices': [{ body: { devices: me?.mfa_enabled ? APPS : [], recovery: { unused: 9 } } }],
      'GET auth/sessions': [{ body: { sessions: [{}, {}] } }],
      // Twice, as another account's is read anew.
      'GET auth/me/export': [copyIs(null), copyIs(null)],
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

  it('calls each tile of the security summary by the words on it, in the same order', async () => {
    const view = show();
    await loaded(view);
    const words = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const tiles = view.getAllByRole('link', { name: /open in Security$/ });
    expect(tiles).toHaveLength(4);
    for (const tile of tiles) expect(words(tile.getAttribute('aria-label') ?? '')).toContain(words(tile.textContent));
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

describe('"Your data" on the profile page', () => {
  /** The card, and its row once the state of the copy is there. */
  const card = (view: View) => within(view.getByRole('region', { name: 'Your data' }));
  const text = () => {
    const el = document.getElementById('st-d-exp');
    if (!el) throw new Error('no text in the row');
    return el;
  };
  const buttons = (view: View) =>
    card(view)
      .queryAllByRole('button')
      .map((b) => b.textContent?.trim());
  const row = (view: View) => card(view).getByText('Download your data').closest('.row') as HTMLElement;
  /** The page with this copy (`null`: none) and further answers; resolves once its card shows it. */
  async function showCopy(copy: DataCopy | null, api: ApiRoutes = {}, me = ME) {
    const { 'GET auth/me/export': reads = [], ...rest } = api;
    const view = show(me, { 'GET auth/me/export': [copyIs(copy), ...reads], ...rest });
    await loaded(view);
    await card(view).findByText('Download your data');
    return view;
  }
  const reads = (view: View) => view.calls.filter((c) => c.method === 'GET' && c.path === 'auth/me/export').length;
  /** An answer about the copy that only arrives with `answer()`. */
  function held() {
    let send: (reply: ReturnType<typeof copyIs>) => void = () => {};
    return {
      reply: () => new Promise<ReturnType<typeof copyIs>>((resolve) => (send = resolve)),
      answer: (copy: DataCopy | null, status?: number) => send(copyIs(copy, status)),
    };
  }
  /** Whatever has arrived by now is through. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Clicks with the keyboard: the button has the focus. */
  async function press(view: View, name: string) {
    const button = card(view).getByRole('button', { name });
    button.focus();
    await fireEvent.click(button);
    return button;
  }

  it('offers a copy and names what is in it', async () => {
    const view = await showCopy(null);
    expect(card(view).getByText('A copy of what Roedy Hub stores about you.')).toBeInTheDocument();
    expect(text()).toHaveTextContent(/^Your profile, settings, security, log and notifications as a ZIP file\.$/);
    expect(buttons(view)).toEqual(['Request a copy']);
    expect(row(view)).not.toHaveClass('stack');
    // Before the account goes for good.
    const titles = view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(-2)).toEqual(['Your data', 'Delete account']);
  });

  it('names the address that hears of the copy being prepared', async () => {
    const view = await showCopy(PREPARING);
    expect(row(view)).toHaveTextContent('Being prepared');
    expect(text()).toHaveTextContent(
      'This takes a few minutes. Once your copy is ready, we’ll email you at alex@example.com.',
    );
    expect(buttons(view)).toEqual(['Cancel']);
    expect(row(view)).not.toHaveClass('stack');
    // Only while there is a system mail.
    session.setSystemMail(false);
    await vi.waitFor(() =>
      expect(text()).toHaveTextContent(
        /^This takes a few minutes\. Once your copy is ready, you can download it here\.$/,
      ),
    );
  });

  it('names file, size and last day of the copy that is ready, its buttons under the text', async () => {
    const view = await showCopy(READY);
    expect(card(view).getByText('Ready')).toBeInTheDocument();
    expect(text()).toHaveTextContent('roedy-hub-alex-example.zip · 2.4 MB · available until Nov 2, 2026');
    expect(buttons(view)).toEqual(['Delete copy', 'Download']);
    expect(row(view)).toHaveClass('stack', 'end');
    expect(ui.toast).toBeNull();
  });

  it('shows the state only once the server has named it, and until then no button', async () => {
    const { reply, answer } = held();
    const view = show(ME, { 'GET auth/me/export': [reply] });
    await loaded(view);
    expect(card(view).getByText('Loading data …')).toBeInTheDocument();
    expect(buttons(view)).toEqual([]);
    answer(READY);
    expect(await card(view).findByText('Ready')).toBeInTheDocument();
    expect(card(view).queryByText('Loading data …')).toBeNull();
  });

  it('says on its card alone that the state did not load, and loads it with "Try again"', async () => {
    const { reply, answer } = held();
    const view = show(ME, { 'GET auth/me/export': [{ status: 500, body: { error: 'internal' } }, reply] });
    await loaded(view);
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load the status of your copy That didn’t work. Please try again.');
    expect(card(view).getByRole('alert')).toBe(alert);
    expect(card(view).queryByText('Loading data …')).toBeNull();
    // No "Request a copy" meanwhile: it would replace a copy that is ready.
    expect(buttons(view)).toEqual(['Try again']);
    const again = await press(view, 'Try again');
    await vi.waitFor(() => expect(again).toHaveTextContent('Loading …'));
    expect(again).toHaveFocus();
    answer(null);
    await vi.waitFor(() => expect(text()).toHaveFocus());
    expect(view.queryByRole('alert')).toBeNull();
    expect(buttons(view)).toEqual(['Request a copy']);
  });

  it('requests a copy, and gives the focus to what happens now', async () => {
    const { reply, answer } = held();
    const view = await showCopy(null, { 'POST auth/me/export': [reply] });
    const request = await press(view, 'Request a copy');
    await vi.waitFor(() => expect(request).toHaveAttribute('aria-busy', 'true'));
    // Text and focus stay until the server has answered.
    expect(buttons(view)).toEqual(['Request a copy']);
    expect(request).toHaveFocus();
    answer(PREPARING, 202);
    await vi.waitFor(() => expect(buttons(view)).toEqual(['Cancel']));
    expect(ui.toast?.text).toBe('Preparing your copy');
    expect(view.calls.find((c) => c.method === 'POST')?.body).toEqual({ id: ME.id });
    // Not on "Cancel": a second Enter would drop the request.
    await vi.waitFor(() => expect(text()).toHaveFocus());
  });

  it('cancels the request and deletes the copy, and offers a new one', async () => {
    for (const [copy, name, toast] of [
      [PREPARING, 'Cancel', 'Request canceled'],
      [READY, 'Delete copy', 'Copy deleted'],
    ] as const) {
      const view = await showCopy(copy, { 'DELETE auth/me/export': [copyIs(null)] });
      await press(view, name);
      await vi.waitFor(() => expect(buttons(view)).toEqual(['Request a copy']));
      expect(ui.toast?.text).toBe(toast);
      expect(view.calls.find((c) => c.method === 'DELETE')?.body).toEqual({ id: ME.id });
      await vi.waitFor(() => expect(text()).toHaveFocus());
      view.unmount();
      resetSignedIn();
    }
  });

  it('downloads the copy and keeps the focus on "Download"', async () => {
    const view = await showCopy(READY, { 'GET auth/me/export/download': [{ raw: 'PK' }] });
    const download = await press(view, 'Download');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('roedy-hub-alex-example.zip downloaded'));
    expect(vi.mocked(downloadBlob).mock.calls.map(([name]) => name)).toEqual(['roedy-hub-alex-example.zip']);
    expect(buttons(view)).toEqual(['Delete copy', 'Download']);
    expect(download).not.toHaveAttribute('aria-busy');
    expect(download).toHaveFocus();
  });

  it('saves no file and says nothing once the page is left', async () => {
    let send: (file: { raw: string }) => void = () => {};
    const file = () => new Promise<{ raw: string }>((resolve) => (send = resolve));
    const view = await showCopy(READY, { 'GET auth/me/export/download': [file] });
    await press(view, 'Download');
    view.unmount();
    send({ raw: 'PK' });
    await settle();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(ui.toast).toBeNull();
  });

  it('locks the other button while one is at work', async () => {
    for (const [name, other, route] of [
      ['Delete copy', 'Download', 'DELETE auth/me/export'],
      ['Download', 'Delete copy', 'GET auth/me/export/download'],
    ] as const) {
      const view = await showCopy(READY, { [route]: [() => new Promise<never>(() => {})] });
      const pressed = await press(view, name);
      await vi.waitFor(() => expect(pressed).toHaveAttribute('aria-busy', 'true'));
      expect(pressed).toHaveTextContent(name);
      const locked = card(view).getByRole('button', { name: other });
      expect(locked).toHaveAttribute('aria-disabled', 'true');
      expect(locked).not.toHaveAttribute('aria-busy');
      view.unmount();
      resetSignedIn();
    }
  });

  it('asks again while a copy is being prepared, until it is ready', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
    const view = await showCopy(PREPARING, {
      'GET auth/me/export': [copyIs(PREPARING), copyIs(READY)],
    });
    const cancel = card(view).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    expect(reads(view)).toBe(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reads(view)).toBe(2);
    await tick();
    expect(card(view).getByRole('button', { name: 'Cancel' })).toBe(cancel);
    expect(cancel).toHaveFocus();
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.waitFor(() => expect(buttons(view)).toEqual(['Delete copy', 'Download']));
    expect(ui.toast?.text).toBe('Your copy is ready');
    // The button with the focus is gone: not on "Delete copy", which a second Enter would press. Nobody clicked, so the
    // page does not scroll to it.
    await vi.waitFor(() => expect(text()).toHaveFocus());
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(view)).toBe(3);
  });

  it('asks again only while it is there, and in a tab in the background on the return to it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const view = await showCopy(PREPARING, {
      'GET auth/me/export': [copyIs(PREPARING), copyIs(PREPARING)],
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(view)).toBe(1);
    seen.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reads(view)).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    view.unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reads(view)).toBe(2);
  });

  it('reads the state again once the connection is back, whatever it was', async () => {
    const view = await showCopy(null, { 'GET auth/me/export': [copyIs(PREPARING)] });
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(buttons(view)).toEqual(['Cancel']));
    expect(reads(view)).toBe(2);
    view.unmount();
    network.simulate(true);
    network.simulate(false);
    expect(reads(view)).toBe(2);
  });

  it('leaves the focus where it is when the state changes and the card did not have it', async () => {
    const view = await showCopy(READY, { 'GET auth/me/export': [copyIs(null), copyIs(READY)] });
    const change = async (to: string[]) => {
      network.simulate(true);
      network.simulate(false);
      await vi.waitFor(() => expect(buttons(view)).toEqual(to));
      await settle();
    };
    // On another card, and nowhere.
    const name = view.getByRole('button', { name: 'Edit display name' });
    name.focus();
    await change(['Request a copy']);
    expect(name).toHaveFocus();
    name.blur();
    await change(['Delete copy', 'Download']);
    expect(document.body).toHaveFocus();
  });

  it('shows and requests the copy of the account signed in by another tab', async () => {
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const { reply, answer } = held();
    const view = await showCopy(READY, {
      'GET auth/me': [{ body: other }],
      'GET auth/me/export': [copyIs(null)],
      'DELETE auth/me/export': [reply],
      'POST auth/me/export': [copyIs(PREPARING, 202)],
    });
    await press(view, 'Delete copy');
    session.user = sessionOf({ id: other.id, email: other.email, name: other.display_name }).user;
    await view.findByText('01JOTHER');
    await vi.waitFor(() => expect(buttons(view)).toEqual(['Request a copy']));
    // What was sent for the account before says nothing here.
    answer(null);
    await settle();
    expect(ui.toast).toBeNull();
    await press(view, 'Request a copy');
    await vi.waitFor(() => expect(text()).toHaveTextContent('we’ll email you at jordan@example.com.'));
    expect(view.calls.find((c) => c.method === 'POST')?.body).toEqual({ id: other.id });
  });
});
