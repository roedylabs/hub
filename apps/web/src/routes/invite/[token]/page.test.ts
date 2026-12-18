// Page tests of the invitation, one block per screen plus the whole way through. The flow's rules (requests, locks,
// what stays in memory) are in `#lib/invite.test.ts`; the shared steps 3–6 are tested in detail with the setup.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { guest } from '#lib/state/guest.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs, RESET0 } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { heading, INVITE_SECRET, inviteInfo, inviteRoutes, throughInvite } from '#lib/test/invite.ts';
import { sessionOf } from '#lib/test/session.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({
  goto: vi.fn(() => Promise.resolve()),
  page: { url: new URL('http://localhost/invite/tok'), params: { token: 'tok' } },
}));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', () => ({ page: nav.page }));

/** The public configuration as the server sends it. */
const CONFIG: PublicConfig = { setup_required: false };
const INFO = inviteInfo();
const ME = sessionOf({ id: 'tok', email: INFO.email, name: 'Jordan Hale' });

afterEach(() => {
  // The page first: its language and theme would otherwise go to the next test's session.
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.goto.mockClear();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  prefs.reset();
  ui.reset();
  sessionStorage.clear();
});

function renderPage(routes: Parameters<typeof mockApi>[0] = inviteRoutes('tok')) {
  const api = mockApi(routes);
  session.config = CONFIG;
  return { view: render(Page), ...api };
}

async function click(name: string | RegExp) {
  await fireEvent.click(screen.getByRole('button', { name }));
}

describe('Step 1: the invitation', () => {
  it('shows who invited, the address, the role and the expiry; "Sign in" leads to the sign-in', async () => {
    const { view } = renderPage();
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    expect(heading()).toHaveTextContent('Join Roedy Hub');
    expect(view.getByText(/^Alex Example has invited you\. Review the invitation/)).toBeInTheDocument();
    expect(view.getByText('invited you to Roedy Hub')).toBeInTheDocument();
    expect(guest.title).toBe('Invitation · Roedy Hub');
    expect(view.getByRole('img', { name: 'Step 1 of 6' })).toBeInTheDocument();
    const details = view.getAllByRole('term')[0]!.closest('dl')!;
    expect(details).toHaveAccessibleName('Invitation');
    expect(
      within(details)
        .getAllByRole('term')
        .map((t) => t.textContent),
    ).toEqual(['Email address', 'Role', 'Valid until']);
    expect(
      within(details)
        .getAllByRole('definition')
        .map((d) => d.textContent?.trim()),
    ).toEqual(['jordan@example.com', 'User', expect.stringMatching(/3 December/)]);
    expect(view.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    // First step: no Back; the language and the light/dark buttons.
    expect(view.queryByRole('button', { name: /^Back/ })).toBeNull();
    expect(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' })).toBeInTheDocument();
  });

  it('shows placeholders while the invitation loads, with "Accept invitation" greyed out', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view } = renderPage({ 'GET invites/tok': [() => new Promise((resolve) => (answer = resolve))] });
    expect(heading()).toHaveTextContent('Join Roedy Hub');
    expect(view.getByText('Loading the invitation …')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Accept invitation' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByText('Alex Example')).toBeNull();
    answer({ body: INFO });
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    expect(view.getByRole('button', { name: 'Accept invitation' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('names "Your administrator" without an inviter and the administrator’s role', async () => {
    const { view } = renderPage({
      'GET invites/tok': [{ body: { ...INFO, inviter: null, role: 'admin' } }],
    });
    await vi.waitFor(() => expect(view.getByText('Your administrator')).toBeInTheDocument());
    expect(view.getByText(/^Your administrator has invited you\./)).toBeInTheDocument();
    expect(view.getByText('Administrator')).toBeInTheDocument();
  });
});

describe('Step 2: the account', () => {
  it('shows the account preview with the invitation’s address and checks the name while typing', async () => {
    const { view } = renderPage({ 'GET invites/tok': [{ body: { ...INFO, name: null } }] });
    await throughInvite(2);
    expect(guest.title).toBe('Account · Invitation');
    expect(view.getByText('jordan@example.com')).toBeInTheDocument();
    // The preview is hidden from screen readers: its address and role are said once.
    expect(view.getByText('The account gets the email address jordan@example.com and the role User.')).toHaveClass(
      'sr-only',
    );
    // The hub's name in the preview's lower row (the brand names it too).
    expect(view.getAllByText('Roedy Hub').some((el) => el.closest('.acct'))).toBe(true);
    expect(view.getByText('Invited by Alex Example')).toBeInTheDocument();
    // No address field: it comes from the invitation.
    expect(view.queryByLabelText('Email address')).toBeNull();
    const name = view.getByLabelText('Your name');
    expect(name).toHaveValue('');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.input(name, { target: { value: 'Jordan (2)' } });
    expect(within(view.getByRole('alert')).getAllByText(/aren’t allowed/)).toHaveLength(2);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    await fireEvent.input(name, { target: { value: 'Jordan Hale' } });
    expect(view.queryByRole('alert')).toBeNull();
    await click('Continue');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Set password'));
    await click(/^Back/);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Create your account'));
    expect(view.getByLabelText('Your name')).toHaveValue('Jordan Hale');
  });

  it('starts with the name from the invitation and marks an administrator', async () => {
    const { view } = renderPage({ ...inviteRoutes('tok', { ...INFO, role: 'admin' }) });
    await throughInvite(2);
    expect(view.getByLabelText('Your name')).toHaveValue('Jordan Hale');
    expect(view.getByText('Administrator')).toBeInTheDocument();
    expect(view.getByText('Invited by Alex Example')).toBeInTheDocument();
  });
});

describe('Steps 3–6: the setup’s steps for the own account', () => {
  it('leads through password, authenticator app, codes and review to the home page', async () => {
    const { view, calls } = renderPage({
      ...inviteRoutes('tok'),
      'GET settings': [{ body: { version: 0, settings: RESET0 } }],
      'GET session': [{ body: ME }],
    });
    await throughInvite(3);
    expect(view.getByText(/^Choose a strong password for your account\./)).toBeInTheDocument();
    expect(guest.title).toBe('Password · Invitation');
    await throughInviteFrom3(() => {
      expect(view.getByText(/^Protect your account with a second factor\./)).toBeInTheDocument();
      expect(guest.title).toBe('Authenticator app · Invitation');
      // The organization requires the app for the role: nothing to leave for later.
      expect(view.queryByRole('button', { name: 'Set up later' })).toBeNull();
    });

    // Review: who invited and the address can't be changed here.
    const summary = view.getByRole('list', { name: 'Your details' });
    const rows = within(summary).getAllByRole('listitem');
    expect(rows.map((r) => within(r).queryByRole('button')?.getAttribute('aria-label') ?? null)).toEqual([
      null,
      'Change Name',
      null,
      'Change Password',
      'Change Authenticator app',
      'Change Recovery codes',
    ]);
    expect(within(rows[0]!).getByText('Roedy Hub')).toBeInTheDocument();
    expect(guest.title).toBe('Review · Invitation');

    await click('Activate account');
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/', { replace: true }));
    expect(calls.find((c) => c.path === 'invites/tok/accept')?.body).toEqual({
      name: 'Jordan Hale',
      password: 'Safe-enough1',
      key: 'K1',
    });
    expect(calls.find((c) => c.path === 'invites/tok/totp/verify')?.body).toEqual({ code: '123456', name: 'iPhone' });
    expect(ui.toast).toMatchObject({ text: 'Welcome to Roedy Hub.' });
    expect(session.user?.email).toBe('jordan@example.com');
  });

  it('shows the key’s lock in the box with "Try again" greyed out', async () => {
    renderPage({
      ...inviteRoutes('tok'),
      'POST invites/tok/totp': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }],
    });
    await throughInvite(3);
    await click('Continue');
    const box = await screen.findByRole('alert');
    expect(box).toHaveTextContent(/Too many attempts – try again in 6\smin\./);
    expect(within(box).getByRole('button', { name: 'Try again' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows "Something went wrong" with "please try again in a moment" when the key is not created', async () => {
    renderPage({
      ...inviteRoutes('tok'),
      'POST invites/tok/totp': [{ status: 500, body: { error: 'internal' } }],
    });
    await throughInvite(3);
    await click('Continue');
    const box = await screen.findByRole('alert');
    expect(box).toHaveTextContent('The key couldn’t be created. Please try again in a moment.');
  });

  it('shows maintenance under the summary', async () => {
    renderPage({
      ...inviteRoutes('tok'),
      'POST invites/tok/accept': [{ status: 503, body: { error: 'maintenance' } }],
    });
    await throughInvite('done');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Maintenance is under way: only administrators can sign in right now. Please try again later.',
    );
    expect(heading()).toHaveTextContent('All set?');
  });
});

describe('Set up later: where the organization does not require the app', () => {
  const OPTIONAL = { ...INFO, mfa_required: false };

  it('leaves out steps 4 and 5; the review says where to add the app, Back leads to step 4', async () => {
    const { view, calls } = renderPage({
      ...inviteRoutes('tok', OPTIONAL),
      'GET settings': [{ body: { version: 0, settings: RESET0 } }],
      'GET session': [{ body: ME }],
    });
    await throughInvite(4);
    const later = view.getByRole('button', { name: 'Set up later' });
    // After the code field, before Back and Confirm.
    const order = [view.getByLabelText('Verification code'), later, view.getByRole('button', { name: /^Back/ })];
    expect(order.every((el, i) => i === 0 || order[i - 1]!.compareDocumentPosition(el) & 4)).toBe(true);
    await fireEvent.click(later);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
    // Step 6 of 6 as on the way with the app.
    expect(view.getByRole('img', { name: 'Step 6 of 6' })).toBeInTheDocument();
    const rows = within(view.getByRole('list', { name: 'Your details' })).getAllByRole('listitem');
    expect(rows.map((r) => within(r).queryByRole('button')?.getAttribute('aria-label') ?? null)).toEqual([
      null,
      'Change Name',
      null,
      'Change Password',
      'Change Authenticator app',
    ]);
    expect(within(rows[4]!).getByText('Not set up')).toBeInTheDocument();
    expect(within(rows[4]!).getByText('Later under Account › Security')).toHaveClass('wrap');
    // The hub's name stays on one line.
    expect(within(rows[0]!).getByText('Roedy Hub')).not.toHaveClass('wrap');

    await click(/^Back/);
    await vi.waitFor(() => expect(heading()).toHaveTextContent(/^Multi-factor authen/));
    await click('Set up later');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
    await click('Activate account');
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/', { replace: true }));
    expect(calls.find((c) => c.path === 'invites/tok/accept')?.body).toEqual({
      name: 'Jordan Hale',
      password: 'Safe-enough1',
    });
    expect(calls.some((c) => c.path === 'invites/tok/totp/verify')).toBe(false);
    expect(ui.toast).toMatchObject({ text: 'Welcome to Roedy Hub.' });
  });

  it('sets the app up all the same when a code is confirmed', async () => {
    const { view, calls } = renderPage({
      ...inviteRoutes('tok', OPTIONAL),
      'GET settings': [{ body: { version: 0, settings: RESET0 } }],
      'GET session': [{ body: ME }],
    });
    await throughInvite(3);
    await throughInviteFrom3(() => {
      expect(view.getByRole('button', { name: 'Set up later' })).toBeInTheDocument();
    });
    expect(view.getByText('iPhone')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Change Recovery codes' })).toBeInTheDocument();
    await click('Activate account');
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/', { replace: true }));
    expect(calls.find((c) => c.path === 'invites/tok/accept')?.body).toEqual({
      name: 'Jordan Hale',
      password: 'Safe-enough1',
      key: 'K1',
    });
  });

  it('opens step 4 again without "Set up later" once the organization requires the app', async () => {
    const { view } = renderPage({
      ...inviteRoutes('tok', OPTIONAL),
      'POST invites/tok/accept': [{ status: 422, body: { error: 'totp_required' } }],
      'POST invites/tok/totp': [
        { body: { secret: INVITE_SECRET, uri: `otpauth://totp/x?secret=${INVITE_SECRET}` } },
        { body: { secret: INVITE_SECRET, uri: `otpauth://totp/x?secret=${INVITE_SECRET}` } },
      ],
    });
    await throughInvite('done', { later: true });
    await vi.waitFor(() => expect(heading()).toHaveTextContent(/^Multi-factor authen/));
    await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
    expect(view.queryByRole('button', { name: 'Set up later' })).toBeNull();
  });

  it('keeps where to add the app whole in a low window, where the other second lines give way', async () => {
    const { view } = renderPage(inviteRoutes('tok', OPTIONAL));
    await throughInvite(4);
    // A phone of 360 × 640: the review's densest level (jsdom has no layout).
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
    await click('Set up later');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
    const rows = within(view.getByRole('list', { name: 'Your details' })).getAllByRole('listitem');
    expect(within(rows[0]!).queryByText('Roedy Hub')).toBeNull();
    // On a second line where it does not fit one (German on a phone), never cut off.
    expect(within(rows[4]!).getByText('Later under Account › Security')).toHaveClass('wrap');
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const { view } = renderPage(inviteRoutes('tok', OPTIONAL));
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: 'Einladung annehmen' })).toHaveAttribute('aria-disabled', 'false'),
    );
    await click('Einladung annehmen');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Konto anlegen'));
    await click('Weiter');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Passwort festlegen'));
    await fireEvent.input(view.getByLabelText(/^Passwort$/), { target: { value: 'Safe-enough1' } });
    await fireEvent.input(view.getByLabelText('Passwort wiederholen'), { target: { value: 'Safe-enough1' } });
    await click('Weiter');
    await fireEvent.click(await view.findByRole('button', { name: 'Später einrichten' }));
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Alles bereit?'));
    expect(view.getByText('Nicht eingerichtet')).toBeInTheDocument();
    expect(view.getByText('Später unter Konto › Sicherheit')).toBeInTheDocument();
  });
});

/** From step 3 (passwords typed) to the review; `atMfa` checks step 4. */
async function throughInviteFrom3(atMfa: () => void) {
  await click('Continue');
  await vi.waitFor(() => expect(screen.getByLabelText('Verification code')).toBeEnabled());
  atMfa();
  await fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'iPhone' } });
  await fireEvent.input(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
  await vi.waitFor(() => expect(heading()).toHaveTextContent('Recovery codes'));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }));
  await click('Continue');
  await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
}

describe('Invitation expired', () => {
  it('requests a new invitation; afterwards "Request sent" without the button', async () => {
    const { view, calls } = renderPage({
      'GET invites/tok': [{ body: { ...INFO, expired: true } }],
      'POST invites/tok/request': [{ status: 202 }],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    expect(guest.title).toBe('Invitation expired · Roedy Hub');
    expect(
      view.getByText(
        /^The invitation for jordan@example\.com was valid until .*3 December\. Ask Alex Example for a new one\.$/,
      ),
    ).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Back to sign-in' })).toHaveAttribute('href', '/login');
    await click('Request a new invitation');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Request sent'));
    expect(
      view.getByText(
        'Your request has been recorded. Once an administrator sends a new invitation, it will arrive at jordan@example.com.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Request a new invitation' })).toBeNull();
    expect(calls.at(-1)?.path).toBe('invites/tok/request');
  });

  it('says that an administrator passes the new link on without a system mail', async () => {
    const { view, calls } = renderPage({
      'GET invites/tok': [{ body: { ...INFO, expired: true } }],
      'POST invites/tok/request': [{ status: 202 }],
    });
    session.config = { ...CONFIG, system_mail_configured: false };
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    // The request is recorded all the same.
    await click('Request a new invitation');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Request sent'));
    expect(calls.at(-1)?.path).toBe('invites/tok/request');
    expect(
      view.getByText(
        'Your request has been recorded. Once an administrator creates a new invitation, they’ll pass the link on to you.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByText(/it will arrive at/)).toBeNull();
  });

  it('asks the administration without an inviter', async () => {
    const { view } = renderPage({ 'GET invites/tok': [{ body: { ...INFO, expired: true, inviter: null } }] });
    await vi.waitFor(() => expect(view.getByText(/Ask your administrator for a new one\.$/)).toBeInTheDocument());
  });

  it('shows the lock and a server error under the button', async () => {
    const { view } = renderPage({
      'GET invites/tok': [{ body: { ...INFO, expired: true } }],
      'POST invites/tok/request': [
        { status: 500, body: { error: 'internal' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
      ],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    await click('Request a new invitation');
    expect(await view.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    await click('Request a new invitation');
    await vi.waitFor(() =>
      expect(view.getByRole('alert')).toHaveTextContent(/Too many attempts – try again in 6\smin\./),
    );
    expect(view.getByRole('button', { name: 'Request a new invitation' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Invitation invalid and not loaded', () => {
  it('shows "Invitation invalid" for an unknown, accepted or withdrawn link', async () => {
    const { view } = renderPage({ 'GET invites/tok': [{ status: 404, body: { error: 'not_found' } }] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation invalid'));
    expect(
      view.getByText(
        'This invitation link isn’t valid. The invitation may already have been accepted or withdrawn, or the link is incomplete.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByRole('button', { name: /invitation|again/i })).toBeNull();
    expect(view.getByRole('link', { name: 'Back to sign-in' })).toBeInTheDocument();
  });

  it('shows "Invitation not loaded" after a server error; "Try again" shows "Checking …" until the answer', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view } = renderPage({
      'GET invites/tok': [
        { status: 500, body: { error: 'internal' } },
        () => new Promise((resolve) => (answer = resolve)),
      ],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation not loaded'));
    expect(
      view.getByText('Something went wrong while loading the invitation. Try again in a moment.'),
    ).toBeInTheDocument();
    await click('Try again');
    expect(view.getByRole('button', { name: 'Checking …' })).toHaveAttribute('aria-busy', 'true');
    answer({ body: INFO });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Join Roedy Hub'));
  });

  it('shows "No connection" when the invitation gets no answer', async () => {
    renderPage({ 'GET invites/tok': [() => Promise.reject(new TypeError('Failed to fetch'))] });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Check your internet connection. You can carry on as soon as you’re back online.');
  });
});

describe('German', () => {
  it('speaks German on every step', async () => {
    prefs.set({ lang: 'de' });
    const { view } = renderPage();
    expect(await view.findByText('hat Sie zu Roedy Hub eingeladen')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Roedy Hub beitreten');
    expect(view.getByRole('button', { name: 'DE Switch to English' })).toBeInTheDocument();
    await click('Einladung annehmen');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Konto anlegen'));
    expect(view.getByText('Eingeladen von Alex Example')).toBeInTheDocument();
  });
});
