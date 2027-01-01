// Page tests of the invitation, one block per screen plus the whole way through and what happens between the screens.
// What each state shows is in `states.test.ts`, the flow's rules (requests, locks, what stays in memory) in
// `#lib/invite.test.ts`; the shared steps 3–6 are tested in detail with the setup.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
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
const shake = vi.hoisted(() => vi.fn());
vi.mock('@roedy/ui', async (importOriginal) => ({ ...(await importOriginal<typeof import('@roedy/ui')>()), shake }));

/** The public configuration as the server sends it. */
const CONFIG: PublicConfig = { setup_required: false };
const INFO = inviteInfo();
const ME = sessionOf({ id: 'tok', email: INFO.email, name: 'Jordan Hale' });
const EXPIRED = { body: { ...INFO, expired: true } };
const FAILED = { status: 500, body: { error: 'internal' } };
const lost = () => Promise.reject(new TypeError('Failed to fetch'));

afterEach(() => {
  // The page first: its language and theme would otherwise go to the next test's session.
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.goto.mockClear();
  shake.mockClear();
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

/** A press as a person does it: the button has the focus. */
async function press(name: string) {
  screen.getByRole('button', { name }).focus();
  await click(name);
}

/** What the status region of the pages beside the steps says. */
const said = () => screen.getByRole('status').textContent;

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
    ).toEqual(['jordan@example.com', 'User', 'Thu, December 3']);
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

  it('lets a long address wrap after its signs, not in the middle of a word', async () => {
    const email = 'jordan-anne.example_hale@mail.example.com';
    const { view } = renderPage({ 'GET invites/tok': [{ body: { ...INFO, email } }] });
    const address = (await view.findAllByRole('definition'))[0]!;
    expect(address).toHaveTextContent(email);
    // Hidden from screen readers, which would read a space there.
    for (const wbr of address.querySelectorAll('wbr[aria-hidden="true"]')) wbr.replaceWith('|');
    expect(address).toHaveTextContent('jordan-|anne.|example_|hale@|mail.|example.|com');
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
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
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
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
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
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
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
    const german = { locale: 'de' } as const;
    const [accept, next] = [m.invite_accept({}, german), m.setup_next({}, german)];
    prefs.set({ lang: 'de' });
    const { view } = renderPage(inviteRoutes('tok', OPTIONAL));
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: accept })).toHaveAttribute('aria-disabled', 'false'),
    );
    await click(accept);
    await vi.waitFor(() => expect(heading()).toHaveTextContent(m.invite_account_title({}, german)));
    await click(next);
    await vi.waitFor(() => expect(heading()).toHaveTextContent(m.setup_pw_title({}, german)));
    await fireEvent.input(view.getByLabelText(m.setup_pw_label({}, german)), { target: { value: 'Safe-enough1' } });
    await fireEvent.input(view.getByLabelText(m.setup_pw2_label({}, german)), { target: { value: 'Safe-enough1' } });
    await click(next);
    await fireEvent.click(await view.findByRole('button', { name: m.invite_mfa_later({}, german) }));
    await vi.waitFor(() => expect(heading()).toHaveTextContent(m.setup_review_title({}, german)));
    expect(view.getByText(m.invite_review_app_later({}, german))).toBeInTheDocument();
    expect(view.getByText(m.invite_review_app_later_sub({}, german))).toBeInTheDocument();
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
        'The invitation for jordan@example.com was valid until Thu, December 3. Ask Alex Example for a new one.',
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
});

describe('Between the states', () => {
  const card = () => document.querySelector('.card');

  it('leaves the focus on "Sign in" when the invitation arrives', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view } = renderPage({ 'GET invites/tok': [() => new Promise((resolve) => (answer = resolve))] });
    const link = view.getByRole('link', { name: 'Sign in' });
    link.focus();
    answer({ body: INFO });
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    // Longer than the focus takes.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(link).toHaveFocus();
  });

  it('"Request sent" takes the expired invitation’s place in the same card and gets the focus', async () => {
    const { view } = renderPage({ 'GET invites/tok': [EXPIRED], 'POST invites/tok/request': [{ status: 202 }] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    const frame = [card(), heading(), view.container.querySelector('.tile')];
    expect(frame[2]).toHaveClass('bad');
    await press('Request a new invitation');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Request sent'));
    // The frame stays, so it does not come in again; its tile turns sage.
    expect([card(), heading(), view.container.querySelector('.tile')]).toEqual(frame);
    expect(frame[2]).toHaveClass('ok');
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    // The focus says it: the status region stays quiet.
    expect(said()).toBe('');
  });

  it('says a new heading that has the focus already', async () => {
    renderPage({ 'GET invites/tok': [EXPIRED], 'POST invites/tok/request': [{ status: 202 }] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    // A tap leaves the focus where it was.
    await click('Request a new invitation');
    await vi.waitFor(() => expect(said()).toBe('Request sent'));
    expect(heading()).toHaveFocus();
  });

  it.each([
    ['Invitation expired', EXPIRED],
    ['Invitation invalid', { status: 404, body: { error: 'not_found' } }],
  ])('"Try again" leads to "%s" in the same card', async (title, answer) => {
    renderPage({ 'GET invites/tok': [FAILED, answer] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation not loaded'));
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    const frame = [card(), heading()];
    await press('Try again');
    await vi.waitFor(() => expect(heading()).toHaveTextContent(title));
    expect([card(), heading()]).toEqual(frame);
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect([said(), shake.mock.calls.length]).toEqual(['', 0]);
  });

  it('"Try again" failing again shakes the card, the tile around its tilt, and is said', async () => {
    const { view } = renderPage({ 'GET invites/tok': [FAILED, FAILED, FAILED, { body: INFO }] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation not loaded'));
    expect(said()).toBe('');
    await press('Try again');
    const sentence = 'Something went wrong while loading the invitation. Try again in a moment.';
    await vi.waitFor(() => expect(said()).toBe(sentence));
    await vi.waitFor(() =>
      expect(shake.mock.calls).toEqual([[card(), view.container.querySelector('.tile'), [-6, -15, 2, -10, -6]]]),
    );
    expect(view.getByRole('button', { name: 'Try again' })).toHaveFocus();
    // Said anew when it fails once more.
    await click('Try again');
    expect(said()).toBe('');
    await vi.waitFor(() => expect(said()).toBe(sentence));
    // Answered: step 1 with the focus on its heading.
    await click('Try again');
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(shake).toHaveBeenCalledTimes(2);
  });

  it('shows step 1 again when the invitation was sent again meanwhile', async () => {
    renderPage({
      'GET invites/tok': [EXPIRED, { body: INFO }],
      'POST invites/tok/request': [{ status: 422, body: { error: 'invite_valid' } }],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    await press('Request a new invitation');
    await vi.waitFor(() => expect(screen.getByText('Alex Example')).toBeInTheDocument());
    expect(heading()).toHaveTextContent('Join Roedy Hub');
    await vi.waitFor(() => expect(heading()).toHaveFocus());
  });

  // Withdrawn or expired while someone is on their way through the steps: the next request says so.
  describe.each([
    ['withdrawn', 'Invitation invalid', { status: 404, body: { error: 'not_found' } }, null],
    ['expired', 'Invitation expired', { status: 422, body: { error: 'invite_expired' } }, 'Request a new invitation'],
  ])('%s meanwhile', (_what, title, gone, button) => {
    it.each([
      ['the key', 'POST invites/tok/totp', () => throughInvite(3).then(() => click('Continue'))],
      ['the code', 'POST invites/tok/totp/verify', () => throughInvite(4).then(typeCode)],
      ['"Activate account"', 'POST invites/tok/accept', () => throughInvite('done')],
    ])(`leads from %s to "${title}"`, async (_step, request, lead) => {
      const { view } = renderPage({ ...inviteRoutes('tok'), [request]: [gone] });
      await lead();
      await vi.waitFor(() => expect(heading()).toHaveTextContent(title));
      await vi.waitFor(() => expect(heading()).toHaveFocus());
      expect(view.queryByRole('alert')).toBeNull();
      expect(view.getAllByRole('button').map((b) => b.textContent.trim())).toEqual(
        // The language and the light/dark button.
        ['EN Auf Deutsch umstellen', '', button].filter((name) => name !== null),
      );
      expect(view.getByRole('link', { name: 'Back to sign-in' })).toBeInTheDocument();
      expect(shake).not.toHaveBeenCalled();
    });
  });

  async function typeCode() {
    await fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'iPhone' } });
    await fireEvent.input(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
  }
});

describe('No connection', () => {
  /** The server answers an attempt. */
  const answers = () => ({ 'GET public/config': [{ body: CONFIG }] });
  /** The message covers the page: screen readers do not see what is behind it. */
  async function message(view: { container: Element }) {
    const dialog = await screen.findByRole('alertdialog', { name: 'No connection' });
    expect(view.container.querySelector('.root')).toHaveAttribute('aria-hidden', 'true');
    return dialog;
  }
  const gone = () => vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  const paths = (calls: { path: string }[]) => calls.map((c) => c.path);

  it('covers the placeholders of a lost invitation, which loads by itself once the server answers', async () => {
    const { view, calls } = renderPage({ 'GET invites/tok': [lost, { body: INFO }], ...answers() });
    const card = view.container.querySelector('.card')!;
    await message(view);
    // Not "Invitation not loaded": there was no answer.
    expect(card.querySelector('h1')).toHaveTextContent('Join Roedy Hub');
    expect(card.querySelectorAll('.ph').length).toBeGreaterThan(0);
    await click('Try now');
    await gone();
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    expect(paths(calls)).toEqual(['invites/tok', 'public/config', 'invites/tok']);
    expect(view.container.querySelector('.card')).toBe(card);
    await vi.waitFor(() => expect(heading()).toHaveFocus());
  });

  it('comes when a request beside the page gets no answer', async () => {
    const { view, calls } = renderPage({ 'GET invites/tok': [{ body: INFO }], ...answers() });
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    network.record(location.origin, false);
    await message(view);
    await click('Try now');
    await gone();
    expect(paths(calls)).toEqual(['invites/tok', 'public/config']);
  });

  it('is there from the start without a connection; the heading has the focus after it', async () => {
    let answer = () => {};
    const { calls } = mockApi({
      'GET invites/tok': [{ body: INFO }],
      'GET public/config': [() => new Promise((done) => (answer = () => done({ body: CONFIG })))],
    });
    session.config = CONFIG;
    network.record(location.origin, false);
    const view = render(Page);
    await message(view);
    // The invitation arrives behind it, before the message has an answer of its own.
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    await vi.waitFor(() => expect(paths(calls)).toEqual(['invites/tok', 'public/config']));
    // Longer than the focus takes.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.getByRole('alertdialog').querySelector('button')).toHaveFocus();
    answer();
    await gone();
    await vi.waitFor(() => expect(heading()).toHaveFocus());
  });

  it('covers "Invitation not loaded" when "Try again" gets no answer, and tries once more by itself', async () => {
    const { view, calls } = renderPage({ 'GET invites/tok': [FAILED, lost, { body: INFO }], ...answers() });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation not loaded'));
    await press('Try again');
    await message(view);
    expect(screen.getByRole('heading', { level: 1, hidden: true })).toHaveTextContent('Invitation not loaded');
    await click('Try now');
    await gone();
    await vi.waitFor(() => expect(view.getByText('Alex Example')).toBeInTheDocument());
    expect(paths(calls)).toEqual(['invites/tok', 'invites/tok', 'public/config', 'invites/tok']);
    expect(shake).not.toHaveBeenCalled();
  });

  it('keeps the focus while "Request sent" comes behind it; then the new heading gets it', async () => {
    let answer: (a: { status: number }) => void = () => {};
    const { view } = renderPage({
      'GET invites/tok': [EXPIRED],
      'POST invites/tok/request': [() => new Promise((resolve) => (answer = resolve))],
      ...answers(),
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Invitation expired'));
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    await press('Request a new invitation');
    // The window goes offline with the request on its way; its answer still arrives.
    await fireEvent(window, new Event('offline'));
    await message(view);
    const tryNow = screen.getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(tryNow).toHaveFocus());
    answer({ status: 202 });
    const behind = screen.getByRole('heading', { level: 1, hidden: true });
    await vi.waitFor(() => expect(behind).toHaveTextContent('Request sent'));
    // Longer than the focus takes.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(tryNow).toHaveFocus();
    await click('Try now');
    await gone();
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(heading()).toHaveTextContent('Request sent');
  });

  it.each([
    ['"Request a new invitation"', 'POST invites/tok/request', 'Request a new invitation', 'Request sent'],
    ['"Activate account"', 'POST invites/tok/accept', 'Activate account', null],
  ])('covers a lost %s, which waits for its button', async (_name, request, button, next) => {
    const { view, calls } = renderPage({
      ...inviteRoutes('tok', next ? EXPIRED.body : INFO),
      'GET settings': [{ body: { version: 0, settings: RESET0 } }],
      'GET session': [{ body: ME }],
      [request]: [lost, { status: next ? 202 : 201, body: {} }],
      ...answers(),
    });
    if (!next) await throughInvite(6);
    await view.findByRole('button', { name: button });
    // The page's own focus comes first.
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    await press(button);
    await message(view);
    await click('Try now');
    await gone();
    // Nothing is sent by itself: the button has the focus back.
    await vi.waitFor(() => expect(view.getByRole('button', { name: button })).toHaveFocus());
    expect(paths(calls).filter((path) => request.endsWith(path))).toHaveLength(1);
    expect(view.queryByRole('alert')).toBeNull();
    await click(button);
    if (next) await vi.waitFor(() => expect(heading()).toHaveTextContent(next));
    else await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
  });

  it('covers a lost key, which is asked for again by itself', async () => {
    const { view, calls } = renderPage({
      ...inviteRoutes('tok'),
      'POST invites/tok/totp': [lost, ...inviteRoutes('tok')['POST invites/tok/totp']!],
      ...answers(),
    });
    await throughInvite(3);
    await click('Continue');
    await message(view);
    // The message is there before the step has heard that its request failed; nobody presses a button in between.
    await new Promise((resolve) => setTimeout(resolve));
    await click('Try now');
    await gone();
    await vi.waitFor(() => expect(view.getByRole('img', { name: /^QR code/ })).toBeInTheDocument());
    expect(paths(calls).filter((path) => path === 'invites/tok/totp')).toHaveLength(2);
    expect(view.getByLabelText('Verification code')).toBeEnabled();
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
