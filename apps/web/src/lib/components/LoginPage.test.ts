// Taken over from Roedy Mail (`apps/web/src/lib/components/LoginPage.test.ts`).
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import type { LoginRoute } from '#lib/login.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { RESET0, prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { BRAND0, ui } from '@roedy/ui';
import LoginPage from '#lib/components/LoginPage.svelte';
import { guest } from '#lib/state/guest.svelte.ts';

const CONFIG: PublicConfig = {
  name: 'Roedy Hub',
  branding: BRAND0,
  org: {
    name: null,
    website: null,
    help: null,
    email: null,
    imprint: null,
    privacy: null,
    terms: null,
    source: null,
  },
  setup_required: false,
};

/** User of the sign-in response (`api::auth::user_json`). */
const ME = { id: '01J', username: 'max', email: 'max@example.net', display_name: 'Jane Doe', role: 'user' };
const SESSION = sessionOf({ id: '01J', username: 'max', email: 'max@example.net', name: 'Jane Doe' });

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', () => ({ page }));

const TOKEN = 'c'.repeat(64);

afterEach(() => {
  nav.goto.mockClear();
  page.url = new URL('http://localhost/login');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  prefs.reset();
  ui.reset();
});

function show(route: LoginRoute = { kind: 'login' }, config: Partial<PublicConfig> = {}) {
  session.config = { ...CONFIG, ...config };
  session.status = 'ready';
  const navigate = vi.fn<(to: 'login' | 'forgot') => void>();
  const home = vi.fn();
  const view = render(LoginPage, { route, navigate, home });
  return { ...view, navigate, home };
}

async function type(label: string | RegExp, value: string) {
  await fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

/** Step 1 with `address`, then "Continue": the password step. */
async function toPassword(view: ReturnType<typeof show>, address = 'max@example.net') {
  await type('Email address', address);
  await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
  await view.findByRole('heading', { name: 'Enter your password' });
}

/** Runs `body` in a phone-sized window. */
async function onPhone(body: () => Promise<void>) {
  const width = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { value: 393, configurable: true });
  window.dispatchEvent(new Event('resize'));
  try {
    await body();
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    window.dispatchEvent(new Event('resize'));
  }
}

/** The element `selector` once it is there. */
async function shown(view: ReturnType<typeof show>, selector: string): Promise<Element> {
  return vi.waitFor(() => {
    const el = view.container.querySelector(selector);
    expect(el).not.toBeNull();
    return el!;
  });
}

describe('page sign-in, email', () => {
  it('shows the hero, title and intro, the address field, language and theme', () => {
    const view = show();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome back');
    expect(view.getByText('Sign in to Roedy Hub with your account.')).toBeInTheDocument();
    const field = view.getByLabelText('Email address');
    expect(field).toHaveAttribute('type', 'email');
    expect(field).toHaveAttribute('autocomplete', 'username');
    expect(field).toHaveAttribute('inputmode', 'email');
    expect(field).toHaveAttribute('placeholder', 'name@example.com');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('type', 'submit');
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Dark theme' })).toBeInTheDocument();
    expect(view.container.querySelector('.tile')).toHaveAttribute('aria-hidden', 'true');
    expect(guest.title).toBe('Sign in · Roedy Hub');
  });

  it('checks the address in place, without a request, then goes on to the password', async () => {
    const { calls } = mockApi({});
    const view = show();
    await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
    const field = view.getByLabelText('Email address');
    const err = view.container.querySelector('#si-login-err');
    expect(err).toHaveTextContent('Enter your email address.');
    expect(err).toHaveAttribute('role', 'alert');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', 'si-login-err');
    await type('Email address', 'max');
    expect(view.container.querySelector('#si-login-err')).toBeNull();
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(view.container.querySelector('#si-login-err')).toHaveTextContent('Enter a valid email address.');
    await toPassword(view);
    expect(calls).toHaveLength(0);
  });

  it('focuses the address when entering, on mobile the heading (the keyboard stays closed)', async () => {
    const desktop = show();
    await vi.waitFor(() => expect(document.activeElement).toBe(desktop.getByLabelText('Email address')));
    desktop.unmount();
    await onPhone(async () => {
      const view = show();
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    });
  });

  it('switches the theme only in the browser', async () => {
    const { calls } = mockApi({});
    const view = show();
    await fireEvent.click(view.getByRole('button', { name: 'Dark theme' }));
    expect(prefs.values.mode).toBe('dark');
    expect(view.getByRole('button', { name: 'Light theme' })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe('page sign-in, password', () => {
  it('shows the account with "Change", the field, "Stay signed in" and "Forgot password?"', async () => {
    const view = show();
    await toPassword(view);
    expect(guest.title).toBe('Password · Sign in · Roedy Hub');
    expect(view.getByText('Sign in with your password.')).toBeInTheDocument();
    const acct = view.container.querySelector('.acct')!;
    expect(acct).toHaveTextContent('M');
    expect(acct).toHaveTextContent('max@example.net');
    expect(view.container.querySelector('input[name="username"]')).toHaveValue('max@example.net');
    const pw = view.getByLabelText('Password');
    expect(pw).toHaveAttribute('autocomplete', 'current-password');
    expect(pw).toHaveAttribute('aria-describedby', 'si-pw-kbd');
    expect(view.getByRole('button', { name: 'Show password' })).toHaveAttribute('tabindex', '-1');
    expect(view.getByRole('checkbox', { name: 'Stay signed in' })).toBeChecked();
    expect(view.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/login/forgot');
    expect(view.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
  });

  it('goes back to the address with "Change" and with "Back"', async () => {
    const view = show();
    await toPassword(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change' }));
    expect(view.getByLabelText('Email address')).toHaveValue('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Email address')));
    await toPassword(view);
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome back');
  });

  it('puts "Back" into the top bar on mobile and the primary button into the bottom bar', async () => {
    await onPhone(async () => {
      const view = show();
      await toPassword(view);
      const back = view.getByRole('button', { name: 'Back' });
      expect(back.closest('.topbar')).not.toBeNull();
      expect(view.getByRole('button', { name: 'Sign in' }).closest('.bottom')).not.toBeNull();
      await fireEvent.click(back);
      expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome back');
    });
  });

  it('reports a missing password under the field and wrong credentials with the attempts left', async () => {
    const { calls } = mockApi({
      'POST auth/login': [{ status: 422, body: { error: 'invalid_credentials', remaining: 4 } }],
    });
    const view = show();
    await toPassword(view);
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(view.container.querySelector('#si-pw-err')).toHaveTextContent('Enter your password.');
    expect(view.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(calls).toHaveLength(0);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('checkbox', { name: 'Stay signed in' }));
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    const msg = await shown(view, '#si-form-msg');
    expect(calls[0]?.body).toEqual({ login: 'max@example.net', password: 'Secure-enough1', remember: false });
    expect(msg).toHaveTextContent('Email address or password is incorrect – 4 attempts left.');
    expect(msg).toHaveAttribute('role', 'alert');
    const pw = view.getByLabelText('Password');
    expect(pw).toHaveValue('');
    // The field is marked wrong and names the sentence under the row.
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveAttribute('aria-describedby', 'si-form-msg si-pw-kbd');
    await type('Password', 'x');
    expect(pw).toHaveAttribute('aria-invalid', 'false');
  });

  it('locks with the time in the sentence, the field and "Sign in" locked, the tile rose', async () => {
    mockApi({ 'POST auth/login': [{ status: 429, body: { error: 'rate_limited', retry_after: 30 } }] });
    const view = show();
    await toPassword(view);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    const msg = await shown(view, '#si-form-msg');
    expect(msg.textContent).toMatch(/Too many attempts – try again in \d+\u00a0s\./);
    // Screen readers hear a still sentence, not the ticking one.
    expect(msg.querySelector('.sr-only')).toHaveTextContent('Too many attempts. Entry is locked for a moment.');
    expect(view.getByLabelText('Password')).toBeDisabled();
    expect(view.getByRole('checkbox', { name: 'Stay signed in' })).toBeDisabled();
    expect(view.getByRole('button', { name: 'Sign in' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.container.querySelector('.tile.bad')).not.toBeNull();
  });

  it('says in place that only administrators sign in during maintenance, other errors as "Something went wrong"', async () => {
    mockApi({
      'POST auth/login': [
        { status: 503, body: { error: 'maintenance' } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    const view = show();
    await toPassword(view);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText(/Maintenance is under way/)).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('shows "No connection" when the sign-in gets no answer, the input stays', async () => {
    mockApi({});
    const view = show();
    await toPassword(view);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    // The setup's design: the scene, and how the sign-in goes on.
    expect(dialog.querySelector('.pic')).toHaveAttribute('aria-hidden', 'true');
    expect(dialog).toHaveAccessibleDescription(
      'Check your internet connection. Sign-in continues as soon as you’re back online. Your details are kept.',
    );
    expect(view.getByLabelText('Password', { selector: 'input' })).toHaveValue('Secure-enough1');
  });

  it('starts a fresh sign-in at the password of the signed-in account, with its own intro', () => {
    page.url = new URL('http://localhost/login?reauth=1&next=%2Fmail%2Fsettings');
    session.user = SESSION.user;
    const view = show();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Enter your password');
    expect(view.getByText('Confirm your password to continue.')).toBeInTheDocument();
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
  });

  it('starts with the address without a signed-in account, also with reauth=1', () => {
    page.url = new URL('http://localhost/login?reauth=1');
    const view = show();
    expect(view.getByLabelText('Email address')).toHaveValue('');
  });

  it('signs in without a code: "Signing in …" until settings and account are there', async () => {
    const { calls } = mockApi({
      'POST auth/login': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: { ...RESET0, lang: 'en' } } }],
      'GET session': [{ body: SESSION }],
    });
    const view = show();
    await toPassword(view);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(session.user?.id).toBe('01J'));
    expect(view.getByRole('button', { name: 'Signing in …' })).toHaveAttribute('aria-busy', 'true');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST auth/login', 'GET settings', 'GET session']);
    // The layout leads on to `next`: the page itself does not navigate.
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it("leads a fresh sign-in back to `next` itself, the hub's pages in the web app", async () => {
    page.url = new URL('http://localhost/login?reauth=1&next=%2Faccount%2Fsecurity');
    session.user = SESSION.user;
    mockApi({
      'POST auth/login': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ body: SESSION }],
    });
    const view = show();
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/account/security', { replace: true }));
  });

  it('leads a fresh sign-in to an app with a full page load, never to another site', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...location, replace, origin: 'http://localhost' });
    for (const [next, to] of [
      ['%2Fmail%2Fmailbox%2Finbox%3Fq%3D1%23top', '/mail/mailbox/inbox?q=1#top'],
      ['https%3A%2F%2Fevil.example%2F', '/'],
      ['%2F%2Fevil.example', '/'],
    ] as const) {
      page.url = new URL(`http://localhost/login?reauth=1&next=${next}`);
      session.user = SESSION.user;
      mockApi({
        'POST auth/login': [{ body: { status: 'ok', user: ME } }],
        'GET settings': [{ body: { version: 1, settings: RESET0 } }],
        'GET session': [{ body: SESSION }],
      });
      const view = show();
      await type('Password', 'Secure-enough1');
      await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
      if (to === '/') await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/', { replace: true }));
      else await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(to));
      view.unmount();
      nav.goto.mockClear();
      replace.mockClear();
    }
  });

  it('opens "Reset password" with the address and reports the route', async () => {
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const view = show();
    await toPassword(view);
    await fireEvent.click(view.getByRole('link', { name: 'Forgot password?' }));
    expect(view.navigate).toHaveBeenCalledWith('forgot');
    await view.rerender({ route: { kind: 'forgot' } });
    expect(view.getByRole('heading', { name: 'Reset password' })).toBeInTheDocument();
    expect(view.getByLabelText('Email address')).toHaveValue('max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    expect(await view.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
  });

  it('shows /login/forgot signed in with "Back to ‹app name›"', async () => {
    session.user = SESSION.user;
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const view = show({ kind: 'forgot' });
    expect(view.getByLabelText('Email address')).toHaveValue('');
    await fireEvent.click(view.getByRole('button', { name: 'Back to Roedy Hub' }));
    expect(view.home).toHaveBeenCalledOnce();
  });
});

/** Signs in up to the code step (`auth/login` answers `totp_required`). */
async function atCode(routes: Parameters<typeof mockApi>[0] = {}) {
  const { calls } = mockApi({ 'POST auth/login': [{ body: { status: 'totp_required' } }], ...routes });
  const view = show();
  await toPassword(view);
  await type('Password', 'Secure-enough1');
  await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
  await view.findByRole('heading', { name: 'Verification code' });
  return { ...view, calls };
}

describe('page code steps', () => {
  it('shows the authenticator step with the account chip, boxes, hint, switch and Back', async () => {
    const view = await atCode();
    expect(guest.title).toBe('Verification code · Roedy Hub');
    expect(view.getByText('Enter the 6-digit code from your authenticator app.')).toBeInTheDocument();
    expect(view.container.querySelector('.chip')).toHaveTextContent('max@example.net');
    const field = view.getByLabelText('Code from your app');
    expect(field).toHaveAttribute('id', 'si-otp');
    expect(field).toHaveAttribute('name', 'otp');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(field).toHaveAttribute('aria-describedby', 'si-otp-hint');
    expect(view.container.querySelectorAll('.box')).toHaveLength(6);
    expect(view.container.querySelector('#si-otp-hint')).toHaveTextContent(
      'Your app shows a new code every 30 seconds.',
    );
    expect(view.getByRole('button', { name: 'Use a recovery code' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Verify' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('focuses the heading when entering on mobile', async () => {
    await onPhone(async () => {
      const view = await atCode();
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    });
  });

  it('keeps "Verify" greyed out until all six digits are there; pasted codes with spaces count in full', async () => {
    const view = await atCode({ 'POST auth/totp': [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }] });
    await type('Code from your app', '123 45');
    expect(view.getByRole('button', { name: 'Verify' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    expect(view.calls).toHaveLength(1);
    await type('Code from your app', '123 456');
    expect(view.calls).toHaveLength(1);
    expect(view.getByRole('button', { name: 'Verify' })).toHaveAttribute('aria-disabled', 'false');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => expect(view.calls.at(-1)?.body).toEqual({ code: '123456' }));
    const err = await shown(view, '#si-otp-err');
    expect(err).toHaveTextContent('Invalid code – 4 attempts left.');
    const field = view.getByLabelText('Code from your app');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', 'si-otp-err si-otp-hint');
    expect(field).toHaveValue('');
  });

  it('keeps the boxes as they are after a server error, the sentence under them', async () => {
    const view = await atCode({ 'POST auth/totp': [{ status: 500, body: { error: 'internal' } }] });
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    expect(await view.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(view.getByLabelText('Code from your app')).toHaveAttribute('aria-invalid', 'false');
    expect(view.container.querySelector('.box.bad')).toBeNull();
  });

  it('moves the focus to the boxes on "Verify" with too few digits, on mobile too', async () => {
    await onPhone(async () => {
      const view = await atCode();
      await type('Code from your app', '12');
      const verify = view.getByRole('button', { name: 'Verify' });
      verify.focus();
      await fireEvent.click(verify);
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Code from your app')));
    });
  });

  it('names an already used code by itself', async () => {
    const view = await atCode({ 'POST auth/totp': [{ status: 422, body: { error: 'code_used' } }] });
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    expect(await view.findByText('Code already used – wait for the next one in your app.')).toBeInTheDocument();
  });

  it('switches to the recovery code and shows the lock that needs the password again', async () => {
    const view = await atCode({
      'POST auth/recovery': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await fireEvent.click(view.getByRole('button', { name: 'Use a recovery code' }));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery code');
    expect(guest.title).toBe('Recovery code · Roedy Hub');
    expect(view.container.querySelectorAll('.box')).toHaveLength(8);
    expect(view.container.querySelector('#si-otp-hint')).toHaveTextContent('A code you’ve used is no longer valid.');
    await type('Recovery code', 'abcd efgh');
    expect(view.getByLabelText('Recovery code')).toHaveValue('ABCD-EFGH');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    const err = await shown(view, '#si-otp-err');
    expect(err.textContent?.trim()).toMatch(
      /^Too many attempts – try again in 15\u00a0min\. Enter your password again afterwards\./,
    );
    expect(view.getByLabelText('Recovery code')).toBeDisabled();
    expect(view.getByRole('button', { name: 'Verify' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.container.querySelector('.tile.bad')).not.toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Use the code from your app' }));
    expect(view.getByRole('heading', { name: 'Verification code' })).toBeInTheDocument();
  });

  it('goes back to the password with the address kept and the focus in the password', async () => {
    const view = await atCode();
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
    expect(view.getByLabelText('Password')).toHaveValue('');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Password')));
  });

  it('returns to the password with "Sign-in expired" under the field', async () => {
    const view = await atCode({ 'POST auth/totp': [{ status: 422, body: { error: 'login_expired' } }] });
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    expect(await view.findByText('Sign-in expired – enter your password again.')).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Enter your password');
  });

  it('signs in with a code: "Checking …" until settings and account are there', async () => {
    const view = await atCode({
      'POST auth/totp': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ body: SESSION }],
    });
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => expect(session.user?.id).toBe('01J'));
    expect(view.getByRole('button', { name: 'Checking …' })).toHaveAttribute('aria-busy', 'true');
  });
});

/** Opens `/login/forgot` directly. */
function atForgot(routes: Parameters<typeof mockApi>[0] = {}) {
  const { calls } = mockApi(routes);
  const view = show({ kind: 'forgot' });
  return { ...view, calls };
}

/** Sends the link from `/login/forgot` up to "Check your inbox". */
async function atSent(routes: Parameters<typeof mockApi>[0] = {}) {
  const view = atForgot({ 'POST auth/password/forgot': [{ status: 202 }], ...routes });
  await type('Email address', 'max@example.net');
  await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
  await view.findByRole('heading', { name: 'Check your inbox' });
  return view;
}

describe('page reset password', () => {
  it('shows the field, the mail preview, Back and "Send link" on the shared shell', async () => {
    const view = atForgot();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Reset password');
    expect(view.getByText(m.login_forgot_intro())).toBeInTheDocument();
    expect(guest.title).toBe('Reset password · Roedy Hub');
    expect(view.container.querySelector('.login')).toBeNull();
    const field = view.getByLabelText('Email address');
    expect(field).toHaveAttribute('id', 'ln-fg');
    expect(field).toHaveAttribute('type', 'email');
    expect(field).toHaveAttribute('name', 'email');
    expect(field).toHaveAttribute('autocomplete', 'email');
    expect(field).toHaveAttribute('inputmode', 'email');
    expect(field).toHaveAttribute('autocapitalize', 'none');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(field).toHaveAttribute('maxlength', '254');
    expect(field).toHaveAttribute('placeholder', 'name@example.com');
    const back = view.getByRole('button', { name: 'Back to sign-in' });
    expect(back).toHaveTextContent('Back');
    // Back sits left of "Send link".
    const send = view.getByRole('button', { name: 'Send link' });
    expect(back.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send.style.padding).toBe('0px 18px');
    expect(send.querySelector('.nowrap')).toHaveTextContent('Send link');
    // Entering on desktop: the field.
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('fills the mail preview live from the field, without saying whether an account exists', async () => {
    const view = atForgot();
    const preview = () => view.container.querySelector('.acct')!;
    expect(preview()).toHaveAttribute('aria-hidden', 'true');
    expect(preview()).toHaveTextContent('Reset your password');
    expect(preview().querySelector('.who-email')).toHaveTextContent('To: name@example.com');
    expect(preview().querySelector('.who-email')).toHaveClass('empty');
    expect(preview()).toHaveTextContent('Reset link');
    expect(preview()).toHaveTextContent('Valid for 60 minutes');
    expect(preview()).toHaveTextContent('Works only once');
    await type('Email address', ' max@example.net ');
    expect(preview().querySelector('.who-email')).toHaveTextContent('To: max@example.net');
    expect(preview().querySelector('.who-email')).not.toHaveClass('empty');
  });

  it('focuses the heading when entering on mobile', async () => {
    await onPhone(async () => {
      const view = atForgot();
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    });
  });

  it('shows what is missing under the field and moves the focus there, on mobile too', async () => {
    await onPhone(async () => {
      const view = atForgot();
      const field = view.getByLabelText('Email address');
      await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
      const err = view.container.querySelector('#ln-fg-err');
      expect(err).toHaveTextContent('Please enter your email address.');
      expect(err).toHaveAttribute('role', 'alert');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveAttribute('aria-describedby', 'ln-fg-err');
      await vi.waitFor(() => expect(document.activeElement).toBe(field));
      await type('Email address', 'max@example');
      expect(view.container.querySelector('#ln-fg-err')).toBeNull();
      await fireEvent.submit(field.closest('form')!);
      expect(view.container.querySelector('#ln-fg-err')).toHaveTextContent('Please enter a valid email address.');
      expect(view.calls).toHaveLength(0);
    });
  });

  it('shows the request lock under the field; the field stays editable, "Send link" greyed out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = atForgot({
      'POST auth/password/forgot': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }],
    });
    const field = view.getByLabelText('Email address');
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    const lock = await vi.waitFor(() => {
      const el = view.container.querySelector('#ln-fg-lock');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(lock).toHaveAttribute('role', 'alert');
    expect(lock).toHaveTextContent('Too many requests.');
    expect(lock).toHaveTextContent('Try again in 6 minutes.');
    expect(lock).toHaveTextContent('6:00');
    expect(field.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field).toHaveAttribute('aria-describedby', 'ln-fg-err ln-fg-lock');
    expect(field).not.toBeDisabled();
    expect(field).toHaveValue('max@example.net');
    // The normal label, greyed out: the time left is only in the lock message.
    const send = view.getByRole('button', { name: 'Send link' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByText(/Send link in/)).toBeNull();
    // Enter while locked checks nothing (no error line under the lock).
    await type('Email address', '');
    await fireEvent.submit(field.closest('form')!);
    expect(view.container.querySelector('#ln-fg-err')).toBeNull();
    expect(field).toHaveAttribute('aria-describedby', 'ln-fg-err ln-fg-lock');
    await type('Email address', 'max');
    vi.advanceTimersByTime(360_000);
    await vi.waitFor(() => expect(view.container.querySelector('#ln-fg-lock')).toBeNull());
    expect(view.getByRole('button', { name: 'Send link' })).toHaveAttribute('aria-disabled', 'false');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    expect(field).toHaveAttribute('aria-describedby', 'ln-fg-err');
  });

  it('sends with a spinner and shows "No connection" without an answer, the address kept', async () => {
    const view = atForgot();
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    const dialog = await view.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Password reset continues as soon as you’re back online.');
    expect(view.getByLabelText('Email address', { selector: 'input' })).toHaveValue('max@example.net');
  });

  it('takes the typed address back to sign-in, the focus in the password', async () => {
    const view = atForgot();
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    // With an address the password step of the sign-in.
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Password')));
  });
});

describe('page check your inbox', () => {
  it('shows the address, the link chips and "Back to sign-in"; the focus on the heading', async () => {
    const view = await atSent();
    const heading = view.getByRole('heading', { level: 1 });
    expect(guest.title).toBe('Check your inbox · Roedy Hub');
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    const status = view.getByRole('status');
    expect(status).toHaveTextContent(
      'If an account exists for max@example.net, you’ll receive an email with a reset link shortly.',
    );
    expect(status.querySelector('strong')).toHaveTextContent('max@example.net');
    const chips = view.getByRole('list', { name: 'About the link' });
    expect(chips).toHaveTextContent('Valid for 60 minutes');
    expect(chips).toHaveTextContent('Works only once');
    expect(view.getByText('Didn’t get an email?')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
  });

  it('counts "Resend" down for 30 s, sends the same address with a spinner and counts again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: () => void = () => undefined;
    const view = await atSent({
      'POST auth/password/forgot': [
        { status: 202 },
        () => new Promise<{ status: number }>((resolve) => (answer = () => resolve({ status: 202 }))),
      ],
    });
    const resend = view.getByRole('button', { name: 'Resend in 0:30' });
    expect(resend).toBeDisabled();
    vi.advanceTimersByTime(30_000);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Resend' })).not.toBeDisabled());
    await fireEvent.click(view.getByRole('button', { name: 'Resend' }));
    const busy = view.getByRole('button', { name: 'Resend' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy.querySelector('.spin')).not.toBeNull();
    answer();
    expect(await view.findByRole('button', { name: 'Resend in 0:30' })).toHaveAttribute('aria-busy', 'false');
    expect(view.calls.map((c) => c.body)).toEqual([{ email: 'max@example.net' }, { email: 'max@example.net' }]);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('counts down to retry_after after a 429 with a red line under "Resend"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atSent({
      'POST auth/password/forgot': [
        { status: 202 },
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
      ],
    });
    vi.advanceTimersByTime(30_000);
    await fireEvent.click(await view.findByRole('button', { name: 'Resend' }));
    expect(await view.findByRole('button', { name: 'Resend in 6:00' })).toBeDisabled();
    const line = view.getByRole('alert');
    expect(line).toHaveTextContent('Too many requests. Try again in 6 minutes.');
    expect(line.querySelector('strong')).toHaveTextContent('Too many requests.');
    vi.advanceTimersByTime(360_000);
    await vi.waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    expect(view.getByRole('button', { name: 'Resend' })).not.toBeDisabled();
  });

  it('puts "Back to sign-in" into the bottom bar on mobile', async () => {
    await onPhone(async () => {
      const view = await atSent();
      const back = view.getByRole('button', { name: 'Back to sign-in' });
      expect(back.closest('.bottom')).not.toBeNull();
    });
  });
});

/** Opens the link from the mail (`/login/reset/‹token›`). */
function atNewPw(routes: Parameters<typeof mockApi>[0] = {}) {
  const { calls } = mockApi(routes);
  const view = show({ kind: 'newpw', token: TOKEN });
  return { ...view, calls };
}

/** Both passwords filled in, "Save password" ready. */
async function fillNewPw(pw = 'New-password-1', pw2 = pw) {
  await type('New password', pw);
  await type('Confirm password', pw2);
}

const save = () => screen.getByRole('button', { name: 'Save password' });

describe('page set a new password', () => {
  it('shows the check card, both fields, Back and "Save password" on the shared shell', async () => {
    const view = atNewPw();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set a new password');
    expect(view.getByText(m.login_newpw_intro())).toBeInTheDocument();
    expect(guest.title).toBe('Set a new password · Roedy Hub');
    expect(view.container.querySelector('.login')).toBeNull();
    const rules = view.getByRole('list', { name: 'Password requirements' });
    expect(rules).toHaveAttribute('id', 'ln-np-rules');
    expect(rules).toHaveTextContent('At least 10 characters');
    expect(rules).toHaveTextContent('Passwords match');
    expect(view.getByText('Not set yet')).toBeInTheDocument();
    const pw = view.getByLabelText('New password');
    expect(pw).toHaveAttribute('id', 'ln-np');
    expect(pw).toHaveAttribute('type', 'password');
    expect(pw).toHaveAttribute('name', 'new-password');
    expect(pw).toHaveAttribute('autocomplete', 'new-password');
    expect(pw).toHaveAttribute('placeholder', 'New password');
    expect(pw).toHaveAttribute('aria-describedby', 'ln-np-rules ln-np-kbd');
    const pw2 = view.getByLabelText('Confirm password');
    expect(pw2).toHaveAttribute('id', 'ln-np2');
    expect(pw2).toHaveAttribute('name', 'confirm-password');
    expect(pw2).toHaveAttribute('autocomplete', 'new-password');
    expect(pw2).toHaveAttribute('placeholder', 'Enter it again');
    // The rules come before the fields; no hidden username field (the link does not name the account).
    expect(rules.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.container.querySelector('input[autocomplete="username"]')).toBeNull();
    const back = view.getByRole('button', { name: 'Back to sign-in' });
    expect(back).toHaveTextContent('Back');
    expect(back.compareDocumentPosition(save()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    // Its own padding (here the mobile bottom bar's) and a label on one line.
    expect(save().style.padding).toBe('0px 18px');
    expect(save().querySelector('.nowrap')).toHaveTextContent('Save password');
    // Entering on desktop: the new password.
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
  });

  it('gives each field its own eye, out of the Tab order', async () => {
    const view = atNewPw();
    const eye = view.getByRole('button', { name: 'Show password' });
    const eye2 = view.getByRole('button', { name: 'Show confirmed password' });
    expect(eye).toHaveAttribute('tabindex', '-1');
    expect(eye2).toHaveAttribute('tabindex', '-1');
    await fireEvent.click(eye);
    expect(view.getByLabelText('New password')).toHaveAttribute('type', 'text');
    expect(view.getByLabelText('Confirm password')).toHaveAttribute('type', 'password');
    await fireEvent.click(eye2);
    expect(view.getByLabelText('Confirm password')).toHaveAttribute('type', 'text');
    expect(view.getByRole('button', { name: 'Hide confirmed password' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('focuses the heading when entering on mobile', async () => {
    await onPhone(async () => {
      const view = atNewPw();
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    });
  });

  it('keeps "Save password" greyed out until complete; Enter moves to what is missing, on mobile too', async () => {
    await onPhone(async () => {
      const view = atNewPw();
      const pw = view.getByLabelText('New password');
      const pw2 = view.getByLabelText('Confirm password');
      await fireEvent.click(save());
      await vi.waitFor(() => expect(document.activeElement).toBe(pw));
      await type('New password', 'New-password-1');
      expect(save()).toHaveAttribute('aria-disabled', 'true');
      await fireEvent.submit(pw.closest('form')!);
      await vi.waitFor(() => expect(document.activeElement).toBe(pw2));
      // Nothing to say yet: no error line, no request.
      expect(view.container.querySelector('#ln-np2-err')).toBeNull();
      await type('Confirm password', 'New-password-1');
      expect(save()).toHaveAttribute('aria-disabled', 'false');
      expect(view.container.querySelector('#ln-np2-ok')).toHaveTextContent('Passwords match');
      expect(view.calls).toHaveLength(0);
    });
  });

  it('shows the mismatch under the confirmation with the focus there', async () => {
    const view = atNewPw();
    await fillNewPw('New-password-1', 'New-password-2');
    const pw2 = view.getByLabelText('Confirm password');
    await fireEvent.click(save());
    const err = view.container.querySelector('#ln-np2-err');
    expect(err).toHaveTextContent('The passwords don’t match.');
    expect(err).toHaveAttribute('role', 'alert');
    expect(pw2).toHaveAttribute('aria-invalid', 'true');
    expect(pw2).toHaveAttribute('aria-describedby', 'ln-np2-err ln-np2-ok ln-np2-kbd');
    await vi.waitFor(() => expect(document.activeElement).toBe(pw2));
    await type('Confirm password', 'New-password-1');
    expect(view.container.querySelector('#ln-np2-err')).toBeNull();
    expect(view.calls).toHaveLength(0);
  });

  it('shows "too long" under the field while typing', async () => {
    const view = atNewPw();
    const pw = view.getByLabelText('New password');
    await fillNewPw(`Aa1${'ü'.repeat(511)}`);
    expect(view.container.querySelector('#ln-np-err')).toHaveTextContent('The password is too long.');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveAttribute('aria-describedby', 'ln-np-err ln-np-rules ln-np-kbd');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await type('New password', 'New-password-1');
    expect(view.container.querySelector('#ln-np-err')).toBeNull();
  });

  it('shows the rules the server named under the field and as red chips; typing clears them', async () => {
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'policy', rules: ['num'] } } } },
      ],
    });
    await fillNewPw();
    const pw = view.getByLabelText('New password');
    await fireEvent.click(save());
    await vi.waitFor(() =>
      expect(view.container.querySelector('#ln-np-err')).toHaveTextContent(
        'The new password needs a number or special character.',
      ),
    );
    const num = view.getByText('A number or special character').closest('li')!;
    expect(num).toHaveClass('bad');
    expect(num).toHaveTextContent('not met yet');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveAttribute('aria-describedby', 'ln-np-err ln-np-rules ln-np-kbd');
    expect(pw).toHaveValue('New-password-1');
    expect(view.getByLabelText('Confirm password')).toHaveValue('New-password-1');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
    await type('New password', 'New-password-12');
    expect(view.container.querySelector('#ln-np-err')).toBeNull();
    expect(view.getByText('A number or special character').closest('li')).not.toHaveClass('bad');
  });

  it('shows the save lock under the fields; they stay editable, "Save password" greyed out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await fillNewPw();
    await fireEvent.click(save());
    const lock = await vi.waitFor(() => {
      const el = view.container.querySelector('#ln-np-lock');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(lock).toHaveAttribute('role', 'alert');
    expect(lock).toHaveTextContent('Too many requests.');
    expect(lock).toHaveTextContent('Try again in 15 minutes.');
    expect(lock).toHaveTextContent('15:00');
    const pw2 = view.getByLabelText('Confirm password');
    expect(pw2.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pw2).not.toBeDisabled();
    expect(pw2).toHaveValue('New-password-1');
    // The normal label, greyed out: the time left is only in the lock message.
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByText(/Save password in/)).toBeNull();
    vi.advanceTimersByTime(900_000);
    await vi.waitFor(() => expect(view.container.querySelector('#ln-np-lock')).toBeNull());
    expect(save()).toHaveAttribute('aria-disabled', 'false');
  });

  it('saves with a spinner and shows "No connection" without an answer, the passwords kept', async () => {
    const view = atNewPw();
    await fillNewPw();
    await fireEvent.click(save());
    expect(await view.findByRole('alertdialog')).toBeInTheDocument();
    expect(view.getByLabelText('New password', { selector: 'input' })).toHaveValue('New-password-1');
    expect(view.getByLabelText('Confirm password', { selector: 'input' })).toHaveValue('New-password-1');
  });

  it('goes back to sign-in', async () => {
    const view = atNewPw();
    await fillNewPw();
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    expect(view.getByLabelText('Email address')).toBeInTheDocument();
  });
});

describe('page password changed', () => {
  it('shows the result with the signed-out chip; signed in, this session ends too', async () => {
    session.user = SESSION.user;
    prefs.remote = true;
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 3 } }],
    });
    await fillNewPw();
    await fireEvent.click(save());
    const heading = await view.findByRole('heading', { name: 'Password changed' });
    expect(guest.title).toBe('Password changed · Roedy Hub');
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    const status = view.getByRole('status');
    expect(status).toHaveTextContent(m.login_done_text());
    expect(status).toHaveTextContent('You’ve been signed out on all devices.');
    expect(session.user).toBeNull();
    // Guest afterwards: the theme switches only in the browser again.
    expect(prefs.remote).toBe(false);
    expect(view.calls.map((c) => [c.path, c.body])).toEqual([
      [`auth/password/reset/${TOKEN}`, { password: 'New-password-1' }],
    ]);
    await fireEvent.click(view.getByRole('button', { name: 'Go to sign-in' }));
    expect(view.navigate).toHaveBeenCalledWith('login');
    // The sign-in starts over with the address.
    expect(view.getByLabelText('Email address')).toHaveValue('');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Email address')));
  });

  it('leaves the chip out when no session ended', async () => {
    const view = atNewPw({ [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 0 } }] });
    await fillNewPw();
    await fireEvent.click(save());
    await view.findByRole('heading', { name: 'Password changed' });
    expect(view.queryByText('You’ve been signed out on all devices.')).toBeNull();
  });
});

describe('page link expired or invalid', () => {
  it('shows the dead end with "Request a new link"; the focus on the heading', async () => {
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }],
    });
    await fillNewPw();
    await fireEvent.click(save());
    const heading = await view.findByRole('heading', { name: 'Link expired or invalid' });
    expect(guest.title).toBe('Link expired or invalid · Roedy Hub');
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    expect(view.getByRole('alert')).toHaveTextContent(m.login_link_bad_text());
    await fireEvent.click(view.getByRole('button', { name: 'Request a new link' }));
    expect(view.navigate).toHaveBeenCalledWith('forgot');
    expect(view.getByRole('heading', { name: 'Reset password' })).toBeInTheDocument();
    expect(view.getByLabelText('Email address')).toHaveValue('');
  });

  it('goes back to sign-in with the identifier kept, the focus in the password', async () => {
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }] });
    const view = show();
    await type('Email address', 'max@example.net');
    await view.rerender({ route: { kind: 'newpw', token: TOKEN } });
    await fillNewPw();
    await fireEvent.click(save());
    await view.findByRole('heading', { name: 'Link expired or invalid' });
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    // With an address the password step of the sign-in.
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Password')));
  });
});
