import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODES } from '@roedy/tokens';
import { ui } from '@roedy/ui';
import { contrast, hex } from '@roedy/ui/testing';
import { greyed } from '#lib/person.ts';
import { pairedApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import { avatarOf, type ListedUser } from '#lib/users.svelte.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-12-09T12:00:00Z');
const before = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
const base = { mfa: false, created_at: before(500), last_seen_at: before(2) };
const ME: ListedUser = {
  ...base,
  id: TEST_USER.id,
  status: 'active',
  name: TEST_USER.name,
  email: TEST_USER.email,
  role: 'admin',
  apps: { mail: 'admin' },
};
const ALICE: ListedUser = {
  ...base,
  id: 'u1',
  status: 'active',
  name: 'Alice Brown',
  email: 'alice@example.com',
  role: 'admin',
  mfa: true,
  apps: { mail: 'admin' },
  avatar: { color: 'sage' },
};
const SOPHIE: ListedUser = {
  ...base,
  id: 'u3',
  status: 'locked',
  name: 'Sophie Taylor',
  email: 'sophie@example.com',
  role: 'user',
  apps: { mail: 'user' },
  avatar: { color: null },
};
/** An invitation to paul@example.com, sent three days ago and valid for four more. */
const invite = (over: Partial<ListedUser> = {}): ListedUser => ({
  id: 'i2',
  status: 'invited',
  name: null,
  email: 'paul@example.com',
  role: 'user',
  created_at: before(72),
  mail_sent_at: before(72),
  expires_at: before(-100),
  expired: false,
  requested_at: null,
  apps: { mail: 'user' },
  ...over,
});
const USERS = [ME, ALICE, SOPHIE, invite()];
const many = (users: ListedUser[]) => Array.from({ length: 20 }, () => ({ body: { users } }));
/** `GET users/:id`: two devices and eight of ten recovery codes, unless `over` says otherwise. */
const details = (u: ListedUser, over: Record<string, unknown> = {}) => ({
  body: {
    user: {
      ...u,
      sessions: [
        { created_at: before(30), last_seen_at: before(2) },
        { created_at: before(60), last_seen_at: before(5) },
      ],
      recovery_codes: { unused: 8, total: 10 },
      ...over,
    },
  },
});

/** A reply that waits until `release()`. */
function held(answer: Held | (() => Held)) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { reply: () => gate.then(() => (typeof answer === 'function' ? answer() : answer)), release: () => release() };
}
type Held = { status?: number; body?: unknown };

/**
 * Alice's account on a server that changes it: `routes` list and load it as it stands, `change` changes it (as
 * another administrator would), `becomes` answers a request by changing it.
 */
function accountServer() {
  let alice = ALICE;
  const listed = () => ({ body: { users: USERS.map((u) => (u.id === 'u1' ? alice : u)) } });
  const change = (patch: Partial<ListedUser>) => {
    alice = { ...alice, ...patch };
  };
  return {
    routes: {
      'GET users': Array.from({ length: 20 }, () => listed),
      'GET users/u1': Array.from({ length: 20 }, () => () => details(alice)),
    },
    change,
    becomes: (patch: Partial<ListedUser>) => () => {
      change(patch);
      return { body: { user: alice } };
    },
  };
}

/** Clicks a button whose confirmation is then confirmed, without waiting for what it runs. */
async function confirmedSoon(button: HTMLElement) {
  await fireEvent.click(button);
  ui.confirmOk();
}

/** Clicks a button whose confirmation is then confirmed, and waits until the confirmation has closed. */
async function confirmed(button: HTMLElement) {
  await confirmedSoon(button);
  await vi.waitFor(() => expect(ui.confirm).toBeNull());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  nav.goto.mockClear();
  resetSignedIn();
});

function open(id: string, routes: ApiRoutes = {}, mail = 'ok') {
  page.params = { id };
  return renderSignedIn(Page, {
    path: `/hub/admin/users/${id}`,
    api: {
      'GET users': many(USERS),
      'GET admin/system-mail': [{ body: { status: mail } }],
      'GET admin/apps': [{ body: { apps: [pairedApp()] } }],
      ...routes,
    },
  });
}

type View = ReturnType<typeof open>;
const card = (view: View, name: string) => view.getByRole('region', { name });
const facts = (view: View, name: string) =>
  [...card(view, name).querySelectorAll('.fact')].map((f) => f.textContent?.trim());
/** The rows of app access: label, value (the hub's entries) or menu (an app), and whether the entry is greyed. */
const accessRows = (view: View) =>
  [...card(view, 'App access').querySelectorAll<HTMLElement>('.row')].map((row) => {
    const label = row.querySelector('.lbl')?.textContent?.trim();
    const value = row.querySelector('.val, .val2')?.textContent?.trim();
    const menu = row.querySelector('[aria-haspopup="listbox"]')?.textContent?.trim();
    return [label, value ?? menu, !!row.closest('.no')];
  });
const SOURCE = readFileSync(join(import.meta.dirname, '+page.svelte'), 'utf8');

describe('Administration › Users › a person', () => {
  it('shows an account: hero, role, app access, sign-in and security, account', async () => {
    const view = open('u1', { 'GET users/u1': [details(ALICE)] });
    expect(await view.findByRole('heading', { level: 1, name: 'Alice Brown' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/hub/admin/users');
    expect(ui.pageName?.()).toBe('Alice Brown');
    // The hero: "Account", the address, role, status, multi-factor and the last activity.
    const hero = card(view, 'Alice Brown');
    expect(within(hero).getByText('Account')).toBeInTheDocument();
    expect(within(hero).getByText('alice@example.com')).toBeInTheDocument();
    expect(facts(view, 'Alice Brown')).toEqual([
      'Administrator',
      'Active',
      'Multi-factor enabled',
      'Last active 2 hours ago',
    ]);
    // The initials on the colour Alice picked.
    const [bg] = avatarOf('sage');
    const plate = hero.querySelector('.plate') as HTMLElement;
    expect(plate).toHaveTextContent('AB');
    expect(plate.style.background).toBe(colour(bg));
    // The role as a radio group.
    const role = view.getByRole('radiogroup', { name: 'Role' });
    expect(view.getByText('What this person may do in the hub.')).toBeInTheDocument();
    expect(within(role).getByRole('radio', { name: 'Administrator' })).toHaveAttribute('aria-checked', 'true');
    expect(within(role).getByRole('radio', { name: 'User' })).toHaveAttribute('aria-checked', 'false');
    // App access: a menu per paired app with its role.
    const access = card(view, 'App access');
    expect(within(access).getByText('Email for the team')).toBeInTheDocument();
    expect(within(access).getByRole('button', { name: 'Mail Administrator' })).toHaveAttribute(
      'aria-haspopup',
      'listbox',
    );
    // Sign-in and security from `GET users/u1`.
    const sec = card(view, 'Sign-in & security');
    expect(await within(sec).findByText('Signed in on 2 devices · last active 2 hours ago')).toBeInTheDocument();
    expect(within(sec).getByText('Multi-factor enabled')).toBeInTheDocument();
    expect(within(sec).getByRole('button', { name: 'Reset multi-factor' })).toBeInTheDocument();
    expect(within(sec).getByRole('img', { name: '8 of 10 recovery codes left' })).toBeInTheDocument();
    expect(within(sec).getByText('A link with which Alice Brown sets a new password')).toBeInTheDocument();
    expect(within(sec).getByRole('button', { name: 'Password link' })).toBeInTheDocument();
    // The account: suspend and remove.
    const account = card(view, 'Account');
    expect(within(account).getByText('Alice Brown is signed out at once. You can reactivate the account at any time.'));
    expect(within(account).getByRole('button', { name: 'Suspend' })).toBeInTheDocument();
    expect(within(account).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(view.queryByRole('region', { name: 'Invitation' })).toBeNull();
  });

  it('lists the hub’s entries first in app access: what the role gives, without a menu', async () => {
    const view = open('u1', { 'GET users/u1': [details(ALICE)] });
    const access = await view.findByRole('region', { name: 'App access' });
    expect(
      within(access).getByText(
        'Which apps this person can open, and with which role. Every change applies at once. ' +
          'Everyone has Start and Account; administrators also have Admin.',
      ),
    ).toBeInTheDocument();
    expect(accessRows(view)).toEqual([
      ['Start', 'Always', false],
      ['Account', 'Always', false],
      ['Admin', 'Administrator', false],
      ['Mail', 'Administrator', false],
    ]);
    expect(within(access).getByText('Start page with the apps')).toBeInTheDocument();
    expect(within(access).getByText('Profile, security, and settings')).toBeInTheDocument();
    expect(within(access).getByText('Users, apps, and system')).toBeInTheDocument();
    // Only the app has a menu; the entries show the hub's logos.
    expect(within(access).getAllByRole('button')).toHaveLength(1);
    expect(access.querySelectorAll('.tile svg')).toHaveLength(3);
  });

  it('greys Admin for a user, whose "No access" stays legible', async () => {
    const view = open('u3', { 'GET users/u3': [details(SOPHIE)] });
    await view.findByRole('region', { name: 'App access' });
    expect(accessRows(view)).toEqual([
      ['Start', 'Always', false],
      ['Account', 'Always', false],
      ['Admin', 'No access', true],
      ['Mail', 'User (default)', false],
    ]);
    // Only the logo is pale: the text keeps the colours of the card.
    expect(SOURCE).toMatch(/\.no :global\(\.tile\) \{\s*opacity: 0\.5;\s*\}/);
    expect(card(view, 'App access').querySelector('.no .val')).toHaveClass('muted');
    for (const mode of ['light', 'dark'] as const) {
      for (const ground of ['--surface2', '--surface'] as const) {
        expect(
          contrast(hex(MODES[mode]['--mfg']), hex(MODES[mode][ground])),
          `${mode} ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('takes Admin away with the role', async () => {
    const server = accountServer();
    const view = open('u1', { ...server.routes, 'PATCH users/u1': [server.becomes({ role: 'user' })] });
    const role = await view.findByRole('radiogroup', { name: 'Role' });
    expect(accessRows(view)[2]).toEqual(['Admin', 'Administrator', false]);
    await fireEvent.click(within(role).getByRole('radio', { name: 'User' }));
    await vi.waitFor(() => expect(accessRows(view)[2]).toEqual(['Admin', 'No access', true]));
  });

  it('shows the hub’s entries without paired apps', async () => {
    const view = open('u1', { 'GET users/u1': [details(ALICE)], 'GET admin/apps': [{ body: { apps: [] } }] });
    await view.findByRole('heading', { level: 1, name: 'Alice Brown' });
    expect(accessRows(view)).toEqual([
      ['Start', 'Always', false],
      ['Account', 'Always', false],
      ['Admin', 'Administrator', false],
    ]);
  });

  it('locks the own role and leaves out what only another administrator may do', async () => {
    const view = open(TEST_USER.id, {
      [`GET users/${TEST_USER.id}`]: [details(ME, { recovery_codes: null })],
    });
    const role = await view.findByRole('radiogroup', { name: 'Role' });
    expect(view.getByText('Only another administrator can change your own role.')).toBeInTheDocument();
    for (const radio of within(role).getAllByRole('radio')) expect(radio).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('link', { name: 'Edit your account' })).toHaveAttribute('href', '/hub/account/profile');
    expect(facts(view, 'Alex Example')).toEqual(['Administrator', 'Active', 'Active now', 'You']);
    const sec = card(view, 'Sign-in & security');
    expect(await within(sec).findByText('No recovery codes')).toBeInTheDocument();
    expect(within(sec).getByText('Not set up')).toBeInTheDocument();
    expect(within(sec).queryByRole('button')).toBeNull();
    expect(view.queryByRole('region', { name: 'Account' })).toBeNull();
  });

  it('greys a suspended account and reactivates it at once', async () => {
    const active = { ...SOPHIE, status: 'active' as const };
    const view = open('u3', {
      'GET users': [{ body: { users: USERS } }, ...many(USERS.map((u) => (u.id === 'u3' ? active : u)))],
      'GET users/u3': [details(SOPHIE, { sessions: [] }), details(active, { sessions: [] })],
      'POST users/u3/unlock': [{ body: { user: active } }],
    });
    await view.findByRole('heading', { level: 1, name: 'Sophie Taylor' });
    expect(facts(view, 'Sophie Taylor')).toEqual(['User', 'Suspended', 'Last seen 2 hours ago']);
    // None picked: the hub's apricot, greyed.
    const [bg, fg] = avatarOf(null);
    expect([bg, fg]).toEqual(['#f5a06e', '#3a1b06']);
    const plate = card(view, 'Sophie Taylor').querySelector('.plate') as HTMLElement;
    expect(plate.style.background).toBe(colour(greyed(bg)));
    expect(plate.style.color).toBe(colour(greyed(fg)));
    // No password link for a suspended account.
    expect(await view.findByText('Not signed in on any device')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Password link' })).toBeNull();
    const account = card(view, 'Account');
    expect(within(account).getByText('Sophie Taylor can sign in again.')).toBeInTheDocument();
    await fireEvent.click(within(account).getByRole('button', { name: 'Reactivate' }));
    // At once, without a confirmation.
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Sophie Taylor reactivated', error: false }));
    expect(facts(view, 'Sophie Taylor')).toEqual(['User', 'Active', 'Last active 2 hours ago']);
    expect(within(account).getByRole('button', { name: 'Suspend' })).toBeInTheDocument();
  });

  it('suspends after the confirmation, which waits for the server', async () => {
    const locked = { ...ALICE, status: 'locked' as const };
    const lock = held({ body: { user: locked } });
    const view = open('u1', {
      'GET users': [{ body: { users: USERS } }, ...many(USERS.map((u) => (u.id === 'u1' ? locked : u)))],
      'GET users/u1': [details(ALICE), details(locked, { sessions: [] })],
      'POST users/u1/lock': [lock.reply],
    });
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await fireEvent.click(within(card(view, 'Account')).getByRole('button', { name: 'Suspend' }));
    expect(ui.confirm).toMatchObject({
      title: 'Suspend Alice Brown?',
      text: 'Alice Brown will be signed out immediately and can’t sign in until you reactivate the account.',
      danger: true,
    });
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    // Nothing changes before the server has done it.
    expect(facts(view, 'Alice Brown')).toContain('Active');
    lock.release();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Alice Brown suspended', error: false });
    expect(facts(view, 'Alice Brown')).toContain('Suspended');
    expect(within(card(view, 'Account')).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    // Suspending ends the sessions: the details load again.
    expect(await view.findByText('Not signed in on any device')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Password link' })).toBeNull();
  });

  it('keeps the confirmation open until a failed suspension is reported', async () => {
    const lock = held({ status: 409, body: { error: 'last_admin' } });
    const view = open('u1', { 'GET users/u1': [details(ALICE), details(ALICE)], 'POST users/u1/lock': [lock.reply] });
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await fireEvent.click(within(card(view, 'Account')).getByRole('button', { name: 'Suspend' }));
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    lock.release();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'At least one active administrator must remain.', error: true });
    expect(facts(view, 'Alice Brown')).toContain('Active');
  });

  it('resets multi-factor after the confirmation', async () => {
    const reset = { ...ALICE, mfa: false };
    const view = open('u1', {
      'GET users': [{ body: { users: USERS } }, ...many(USERS.map((u) => (u.id === 'u1' ? reset : u)))],
      'GET users/u1': [details(ALICE), details(reset, { recovery_codes: null })],
      'POST users/u1/reset-mfa': [{ body: { user: reset } }],
    });
    const sec = await view.findByRole('region', { name: 'Sign-in & security' });
    await fireEvent.click(await within(sec).findByRole('button', { name: 'Reset multi-factor' }));
    expect(ui.confirm).toMatchObject({ title: 'Reset multi-factor for Alice Brown?', ok: 'Reset', danger: true });
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Multi-factor reset for Alice Brown', error: false });
    expect(facts(view, 'Alice Brown')).not.toContain('Multi-factor enabled');
    expect(within(sec).getByText('Not set up')).toBeInTheDocument();
    expect(await within(sec).findByText('No recovery codes')).toBeInTheDocument();
    expect(within(sec).queryByRole('button', { name: 'Reset multi-factor' })).toBeNull();
  });

  it('loads the details again when multi-factor was reset meanwhile', async () => {
    const reset = { ...ALICE, mfa: false };
    const view = open('u1', {
      'GET users': [{ body: { users: USERS } }, ...many(USERS.map((u) => (u.id === 'u1' ? reset : u)))],
      'GET users/u1': [details(ALICE), details(reset, { recovery_codes: null })],
      'POST users/u1/reset-mfa': [{ status: 409, body: { error: 'mfa_disabled' } }],
    });
    const sec = await view.findByRole('region', { name: 'Sign-in & security' });
    await fireEvent.click(await within(sec).findByRole('button', { name: 'Reset multi-factor' }));
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Multi-factor is no longer set up for Alice Brown.', error: true });
    // The list and the details load again: no recovery codes left over from before.
    expect(await within(sec).findByText('No recovery codes')).toBeInTheDocument();
    expect(within(sec).queryByRole('img', { name: '8 of 10 recovery codes left' })).toBeNull();
    expect(within(sec).getByText('Not set up')).toBeInTheDocument();
    expect(facts(view, 'Alice Brown')).not.toContain('Multi-factor enabled');
  });

  it('sends a password link with system email', async () => {
    const view = open('u1', {
      'GET users/u1': [details(ALICE)],
      'POST users/u1/password-link': [{ body: { sent: true, email: 'alice@example.com' } }],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'Password link' }));
    expect(ui.confirm).toMatchObject({
      title: 'Password link for Alice Brown?',
      text: 'We’ll send Alice Brown a link that’s valid for one hour and once. With it Alice Brown sets a new password and is signed out on every device.',
      ok: 'Send link',
      icon: 'ti-link',
    });
    // Not dangerous: the accent's confirmation.
    expect(ui.confirm?.danger).toBeFalsy();
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Password link sent to alice@example.com', error: false });
    expect(view.calls.filter((c) => c.path === 'users/u1/password-link')).toHaveLength(1);
  });

  it('creates and copies a password link without system email', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const url = 'https://hub.example.com/login/reset/abc';
    const view = open(
      'u1',
      { 'GET users/u1': [details(ALICE)], 'POST users/u1/password-link': [{ body: { sent: false, url } }] },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    await fireEvent.click(view.getByRole('button', { name: 'Password link' }));
    expect(ui.confirm).toMatchObject({
      text: 'System email isn’t set up: you copy the link and pass it on to Alice Brown yourself. It’s valid for one hour and once; Alice Brown is then signed out on every device.',
      ok: 'Create and copy link',
    });
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(writeText).toHaveBeenCalledWith(url);
    expect(ui.toast).toMatchObject({ text: 'Password link for Alice Brown copied', error: false });
  });

  it('keeps a password link the browser refused to copy on the page', async () => {
    // jsdom has no `execCommand`: with the clipboard refused, copying fails altogether.
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error('denied')));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const url = 'https://hub.example.com/login/reset/abc';
    const next = 'https://hub.example.com/login/reset/def';
    const view = open(
      'u1',
      {
        'GET users/u1': [details(ALICE)],
        'POST users/u1/password-link': [{ body: { sent: false, url } }, { body: { sent: false, url: next } }],
      },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    await fireEvent.click(view.getByRole('button', { name: 'Password link' }));
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true });
    // The link opens under its row, to select by hand or to copy with a new click.
    const sec = card(view, 'Sign-in & security');
    const field = within(within(sec).getByRole('group', { name: 'Password' })).getByRole('textbox', {
      name: 'Password link',
    });
    expect(field).toHaveValue(url);
    expect(field).toHaveAttribute('readonly');
    expect(
      within(sec).getByText(
        'Copying didn’t work. Copy the link here and pass it on to Alice Brown; it’s valid for one hour and once.',
      ),
    ).toBeInTheDocument();
    writeText.mockImplementation(() => Promise.resolve());
    await fireEvent.click(within(sec).getByRole('button', { name: 'Copy link' }));
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'Password link for Alice Brown copied', error: false }),
    );
    expect(writeText).toHaveBeenLastCalledWith(url);
    expect(field).toHaveValue(url);
    // The next link replaces it: copied, nothing stays on the page.
    await fireEvent.click(within(sec).getByRole('button', { name: 'Password link' }));
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(writeText).toHaveBeenLastCalledWith(next);
    expect(ui.toast).toMatchObject({ text: 'Password link for Alice Brown copied', error: false });
    expect(within(sec).queryByRole('textbox')).toBeNull();
    expect(within(sec).queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(within(sec).getByText('A link with which Alice Brown sets a new password')).toBeInTheDocument();
  });

  it('keeps the kept password link while a new one is refused, not once one may have replaced it', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const url = 'https://hub.example.com/login/reset/abc';
    const view = open(
      'u1',
      {
        'GET users/u1': [details(ALICE)],
        'POST users/u1/password-link': [
          { body: { sent: false, url } },
          { status: 429, body: { error: 'rate_limited', retry_after: 60 } },
          { status: 502, body: { error: 'mail_failed' } },
        ],
      },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    const sec = card(view, 'Sign-in & security');
    const create = async () => {
      await fireEvent.click(within(sec).getByRole('button', { name: 'Password link' }));
      ui.confirmOk();
      await vi.waitFor(() => expect(ui.confirm).toBeNull());
    };
    await create();
    expect(within(sec).getByRole('textbox', { name: 'Password link' })).toHaveValue(url);
    // The rate limit refuses before the server creates a link: the kept one is still valid.
    await create();
    expect(ui.toast?.text).toMatch(/^Too many requests\./);
    expect(ui.toast?.error).toBe(true);
    expect(within(sec).getByRole('textbox', { name: 'Password link' })).toHaveValue(url);
    // A link whose mail failed has replaced the kept one on the server, and nobody has it.
    await create();
    expect(ui.toast).toMatchObject({
      text: 'The email with the password link couldn’t be sent. Try again later.',
      error: true,
    });
    expect(within(sec).queryByRole('textbox')).toBeNull();
  });

  it('drops the kept password link once the account is suspended, not when suspending is refused', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const url = 'https://hub.example.com/login/reset/abc';
    const server = accountServer();
    const view = open(
      'u1',
      {
        ...server.routes,
        'POST users/u1/password-link': [{ body: { sent: false, url } }],
        'POST users/u1/lock': [{ status: 409, body: { error: 'last_admin' } }, server.becomes({ status: 'locked' })],
        'POST users/u1/unlock': [server.becomes({ status: 'active' })],
      },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    await confirmed(within(card(view, 'Sign-in & security')).getByRole('button', { name: 'Password link' }));
    expect(within(card(view, 'Sign-in & security')).getByRole('textbox', { name: 'Password link' })).toHaveValue(url);
    // Refused: nothing changed on the server, and the kept link still works.
    await confirmed(within(card(view, 'Account')).getByRole('button', { name: 'Suspend' }));
    expect(ui.toast).toMatchObject({ text: 'At least one active administrator must remain.', error: true });
    expect(within(card(view, 'Sign-in & security')).getByRole('textbox', { name: 'Password link' })).toHaveValue(url);
    // Suspending discards the person's links on the server: reactivating doesn't bring the kept one back.
    await confirmed(within(card(view, 'Account')).getByRole('button', { name: 'Suspend' }));
    expect(ui.toast).toMatchObject({ text: 'Alice Brown suspended', error: false });
    await fireEvent.click(within(card(view, 'Account')).getByRole('button', { name: 'Reactivate' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Alice Brown reactivated', error: false }));
    const sec = card(view, 'Sign-in & security');
    expect(await within(sec).findByRole('button', { name: 'Password link' })).toBeInTheDocument();
    expect(within(sec).getByText('A link with which Alice Brown sets a new password')).toBeInTheDocument();
    expect(within(sec).queryByRole('textbox')).toBeNull();
  });

  it('drops the kept password link once a reload lists the account as suspended', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const url = 'https://hub.example.com/login/reset/abc';
    const server = accountServer();
    const view = open(
      'u1',
      {
        ...server.routes,
        'POST users/u1/password-link': [
          { body: { sent: false, url } },
          // Another administrator has suspended the account in the meantime.
          () => {
            server.change({ status: 'locked' });
            return { status: 409, body: { error: 'user_locked' } };
          },
        ],
        'POST users/u1/unlock': [server.becomes({ status: 'active' })],
      },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    await confirmed(within(card(view, 'Sign-in & security')).getByRole('button', { name: 'Password link' }));
    expect(within(card(view, 'Sign-in & security')).getByRole('textbox', { name: 'Password link' })).toHaveValue(url);
    await confirmed(within(card(view, 'Sign-in & security')).getByRole('button', { name: 'Password link' }));
    await fireEvent.click(await within(card(view, 'Account')).findByRole('button', { name: 'Reactivate' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Alice Brown reactivated', error: false }));
    const sec = card(view, 'Sign-in & security');
    expect(await within(sec).findByRole('button', { name: 'Password link' })).toBeInTheDocument();
    expect(within(sec).queryByRole('textbox')).toBeNull();
  });

  it('doesn’t keep a link still being copied once a reload has listed the account as suspended', async () => {
    const url = 'https://hub.example.com/login/reset/abc';
    let refuse = () => {};
    const writeText = vi.fn(() => new Promise<void>((_, reject) => (refuse = () => reject(new Error('denied')))));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const server = accountServer();
    const [toUser, toAdmin] = [held(server.becomes({ role: 'user' })), held(server.becomes({ role: 'admin' }))];
    const view = open(
      'u1',
      {
        ...server.routes,
        'PATCH users/u1': [toUser.reply, toAdmin.reply],
        'POST users/u1/password-link': [{ body: { sent: false, url } }],
      },
      'none',
    );
    await view.findByText('Signed in on 2 devices · last active 2 hours ago');
    await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
    // Two role changes on their way, whose answers each reload the list; then a password link, whose copy waits for
    // the browser.
    const role = view.getByRole('radiogroup', { name: 'Role' });
    await fireEvent.click(within(role).getByRole('radio', { name: 'User' }));
    await fireEvent.click(within(role).getByRole('radio', { name: 'Administrator' }));
    await confirmedSoon(within(card(view, 'Sign-in & security')).getByRole('button', { name: 'Password link' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    // Meanwhile another administrator suspends the account and reactivates it, and the two reloads list it so.
    server.change({ status: 'locked' });
    toUser.release();
    await vi.waitFor(() => expect(facts(view, 'Alice Brown')).toContain('Suspended'));
    server.change({ status: 'active' });
    toAdmin.release();
    await vi.waitFor(() => expect(facts(view, 'Alice Brown')).toContain('Active'));
    refuse();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true });
    // Suspending discarded the link, and reactivating didn't bring it back.
    const sec = card(view, 'Sign-in & security');
    expect(within(sec).getByRole('button', { name: 'Password link' })).toBeInTheDocument();
    expect(within(sec).queryByRole('textbox')).toBeNull();
  });

  it('reports a password link whose email failed', async () => {
    const view = open('u1', {
      'GET users/u1': [details(ALICE)],
      'POST users/u1/password-link': [{ status: 502, body: { error: 'mail_failed' } }],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'Password link' }));
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast).toMatchObject({
      text: 'The email with the password link couldn’t be sent. Try again later.',
      error: true,
    });
  });

  it('removes an account after the confirmation and goes back to the list', async () => {
    const del = held({ status: 204 });
    const view = open('u1', { 'GET users/u1': [details(ALICE)], 'DELETE users/u1': [del.reply] });
    await fireEvent.click(await view.findByRole('button', { name: 'Remove' }));
    expect(ui.confirm).toMatchObject({
      title: 'Remove Alice Brown?',
      text: 'Alice Brown will be signed out and lose access to Roedy Hub immediately.',
      danger: true,
    });
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    expect(nav.goto).not.toHaveBeenCalled();
    del.release();
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/admin/users'));
    expect(ui.toast).toMatchObject({ text: 'Alice Brown removed', error: false });
  });

  it('shows an invitation that went out, with its link, and revokes it', async () => {
    const view = open('i2', { 'DELETE invites/i2': [{ status: 204 }] });
    expect(await view.findByRole('heading', { level: 1, name: 'paul@example.com' })).toBeInTheDocument();
    const hero = card(view, 'paul@example.com');
    expect(within(hero).getByText('Invitation')).toBeInTheDocument();
    expect(within(hero).getByText('Invitation pending')).toBeInTheDocument();
    expect(facts(view, 'paul@example.com')).toEqual(['User', 'Invited', 'Invited 3 days ago']);
    expect((hero.querySelector('.plate') as HTMLElement).style.background).toBe('var(--sunken)');
    const inv = card(view, 'Invitation');
    expect(within(inv).getByText('An invitation is valid for seven days. Whoever accepts it sets up the account.'));
    expect(within(inv).getByText('Invited 3 days ago')).toBeInTheDocument();
    expect(within(inv).getByText(/^Valid until /)).toBeInTheDocument();
    expect(within(inv).queryByRole('alert')).toBeNull();
    expect(within(inv).getByText('Invitation link')).toBeInTheDocument();
    expect(within(inv).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(within(inv).getByRole('button', { name: 'Resend' })).toBeInTheDocument();
    expect(view.queryByRole('region', { name: 'Sign-in & security' })).toBeNull();
    expect(view.queryByRole('region', { name: 'Account' })).toBeNull();
    await fireEvent.click(within(inv).getByRole('button', { name: 'Revoke' }));
    expect(ui.confirm).toMatchObject({ title: 'Revoke invitation?', icon: 'ti-link-off', danger: true });
    ui.confirmOk();
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/admin/users'));
    expect(ui.toast).toMatchObject({ text: 'Invitation revoked', error: false });
  });

  it('says when an invitation was not sent: copy the link or resend it', async () => {
    const unsent = invite({ mail_sent_at: null });
    const view = open('i2', {
      'GET users': many([ME, unsent]),
      'POST invites/i2/resend': [{ body: { invite: invite() } }],
    });
    const banner = await view.findByRole('alert');
    expect(banner).toHaveTextContent('Invitation couldn’t be sent');
    expect(banner).toHaveTextContent(
      'The invitation email couldn’t be sent. Copy the link and share it yourself, or resend the invitation.',
    );
    expect(view.queryByText('Invitation link')).toBeNull();
    await fireEvent.click(within(banner).getByRole('button', { name: 'Resend' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Invitation resent', error: false }));
  });

  it('offers to resend or extend an invitation its invitee asked for again', async () => {
    const asked = invite({ expires_at: before(20), expired: true, requested_at: before(3) });
    const view = open('i2', { 'GET users': many([ME, asked]) });
    const banner = await view.findByRole('status');
    expect(banner).toHaveTextContent('New invitation requested');
    expect(banner).toHaveTextContent('The invitee asked for a new invitation 3 hours ago.');
    expect(
      within(banner)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['Resend', 'Extend']);
    expect(facts(view, 'paul@example.com')).toEqual(['User', 'Expired', expect.stringMatching(/^Expired on /)]);
  });

  it('offers only "Extend" for an expired invitation without system email', async () => {
    const expired = invite({ expires_at: before(20), expired: true });
    const view = open('i2', { 'GET users': many([ME, expired]) }, 'none');
    await vi.waitFor(() => expect(view.getByRole('status')).toHaveTextContent(/^Expired on /));
    const banner = view.getByRole('status');
    expect(
      within(banner)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['Extend']);
  });

  it('says that invitations are not sent without system email', async () => {
    const view = open('i2', { 'GET users': many([ME, invite({ mail_sent_at: null })]) }, 'none');
    const note = await view.findByRole('note');
    expect(note).toHaveTextContent('Invitations aren’t sent by email');
    expect(
      within(note)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['Copy link']);
  });

  it('shows the devices loading, then their error with "Try again"', async () => {
    const first = held({ status: 500, body: { error: 'internal' } });
    const second = held({ status: 500, body: { error: 'internal' } });
    const third = held(details(ALICE, { sessions: [] }));
    const view = open('u1', { 'GET users/u1': [first.reply, second.reply, third.reply] });
    const sec = await view.findByRole('region', { name: 'Sign-in & security' });
    expect(within(sec).getByText('Loading devices…')).toBeInTheDocument();
    first.release();
    const alert = await within(sec).findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load devices and recovery codes.');
    expect(within(sec).queryByText('Devices')).toBeNull();
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    retry.focus();
    for (const answer of [second, third]) {
      await fireEvent.click(retry);
      // The error stays until the answer, its button busy: not a second request, and the focus stays on it.
      expect(retry).toHaveTextContent('Loading …');
      expect(retry).toHaveAttribute('aria-busy', 'true');
      await fireEvent.click(retry);
      expect(within(sec).getByRole('alert')).toBe(alert);
      expect(within(sec).queryByText('Loading devices…')).toBeNull();
      expect(retry).toHaveFocus();
      answer.release();
      if (answer === second) await vi.waitFor(() => expect(retry).toHaveTextContent('Try again'));
    }
    expect(await within(sec).findByText('Not signed in on any device')).toBeInTheDocument();
    expect(within(sec).queryByRole('alert')).toBeNull();
  });

  it('changes the role and an app’s access at once', async () => {
    const view = open('u1', {
      'GET users/u1': [details(ALICE)],
      'PATCH users/u1': [{ body: { user: { ...ALICE, role: 'user' } } }],
      'DELETE users/u1/apps/mail': [{ body: { user: { ...ALICE, apps: {} } } }],
    });
    const role = await view.findByRole('radiogroup', { name: 'Role' });
    await fireEvent.click(within(role).getByRole('radio', { name: 'User' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Role changed', error: false }));
    expect(view.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ role: 'user' });
    const menu = within(card(view, 'App access')).getByRole('button', { name: 'Mail Administrator' });
    await fireEvent.click(menu);
    await fireEvent.click(view.getByRole('option', { name: 'No access' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Access to Mail removed', error: false }));
    expect(within(card(view, 'App access')).getByRole('button', { name: 'Mail No access' })).toBe(menu);
  });

  it('says when the person is not there, with the way back', async () => {
    const view = open('u9');
    const gone = await view.findByRole('status');
    // In a card named by the page's title.
    expect(view.getByRole('region', { name: 'User not found' })).toContainElement(gone);
    expect(gone).toHaveTextContent('User not found');
    expect(gone).toHaveTextContent('The account or invitation may have been removed in the meantime.');
    expect(view.getByRole('link', { name: 'Back to users' })).toHaveAttribute('href', '/hub/admin/users');
    expect(view.getByRole('heading', { level: 1, name: 'User not found' })).toBeInTheDocument();
    expect(ui.pageName?.()).toBe('User not found');
  });

  it('offers "Try again" when the list does not load', async () => {
    const view = open('u1', {
      'GET users': [{ status: 500, body: { error: 'internal' } }, { body: { users: USERS } }],
      'GET users/u1': [details(ALICE)],
    });
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load users');
    expect(view.getByRole('region', { name: 'Couldn’t load users' })).toContainElement(alert);
    await fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('heading', { level: 1, name: 'Alice Brown' })).toBeInTheDocument();
  });

  it('leaves the way back to the bar on the phone', async () => {
    setPhone(true);
    const view = open('u1', { 'GET users/u1': [details(ALICE)] });
    await view.findByRole('heading', { level: 1, name: 'Alice Brown' });
    expect(view.queryByRole('link', { name: 'Users' })).toBeNull();
    expect(ui.pageName?.()).toBe('Alice Brown');
  });
});

/** A colour as the browser's style gives it back. */
function colour(value: string): string {
  const probe = document.createElement('span');
  probe.style.background = value;
  return probe.style.background;
}
