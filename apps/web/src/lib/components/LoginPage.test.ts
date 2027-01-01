// Taken over from Roedy Mail (`apps/web/src/lib/components/LoginPage.test.ts`).
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import type { LoginRoute } from '#lib/login.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { RESET0, prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { network, ui } from '@roedy/ui';
import LoginPage from '#lib/components/LoginPage.svelte';
import { guest } from '#lib/state/guest.svelte.ts';
import { ASSERTION, stubSignIn, unstubWebAuthn } from '#lib/test/webauthn.ts';

const CONFIG: PublicConfig = { setup_required: false };

/** User of the sign-in response (`api::auth::user_json`). */
const ME = { id: '01J', email: 'max@example.net', display_name: 'Jane Doe', role: 'user' };
const SESSION = sessionOf({ id: '01J', email: 'max@example.net', name: 'Jane Doe' });

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', () => ({ page }));

const TOKEN = 'c'.repeat(64);

afterEach(() => {
  nav.goto.mockClear();
  page.url = new URL('http://localhost/login');
  unstubWebAuthn();
  vi.useRealTimers();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  // A case in German keeps its language in the shared preferences: the next one starts without them.
  localStorage.clear();
  prefs.reset();
  ui.reset();
});

function show(route: LoginRoute = { kind: 'login' }) {
  session.config = { ...CONFIG };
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

/** A click with Ctrl on `link`, which jsdom cannot follow: whether the page keeps the browser from opening it. */
async function ctrlClick(link: HTMLElement): Promise<boolean> {
  let prevented: boolean | undefined;
  const last = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener('click', last, { once: true });
  await fireEvent.click(link, { ctrlKey: true });
  expect(prevented).toBeDefined();
  return prevented!;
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
    expect(field).toHaveAttribute('autocomplete', 'username webauthn');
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

describe('page sign-in, brand', () => {
  it('shows the hub’s logo and "Roedy Hub", and no links', async () => {
    const view = show({ kind: 'login' });
    const brand = view.container.querySelector<HTMLElement>('.brand')!;
    expect(within(brand).getByText('Roedy Hub')).toHaveClass('name');
    const logo = brand.querySelector<HTMLElement>('.logo .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'hub');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    // No links under the card.
    expect(view.container.querySelector('footer')).toBeNull();
    expect(view.queryAllByRole('link')).toEqual([]);
    await toPassword(view);
    expect(view.container.querySelector('footer')).toBeNull();
  });

  it('shows the same in the top bar on mobile', async () => {
    await onPhone(async () => {
      const view = show({ kind: 'login' });
      const brand = view.container.querySelector<HTMLElement>('.brand.top')!;
      expect(within(brand).getByText('Roedy Hub')).toBeInTheDocument();
      expect(brand.querySelector('.logo .app-icon')).toHaveAttribute('data-app', 'hub');
      expect(view.container.querySelector('footer')).toBeNull();
      await Promise.resolve();
    });
  });
});

/** The server's options for a sign-in with a passkey (`POST auth/passkey/options`). */
const OPTIONS = { publicKey: { challenge: 'AAEC', timeout: 300_000, userVerification: 'required' } };

describe('page sign-in, passkey', () => {
  it('hides the passkey where the browser has no WebAuthn', async () => {
    const view = show();
    expect(view.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull();
    expect(view.queryByText('or')).toBeNull();
    await toPassword(view);
    expect(view.queryByRole('button', { name: 'Use a passkey instead' })).toBeNull();
  });

  it('offers “or” and the passkey under “Continue” (on mobile in the card), the autofill running', async () => {
    const browser = stubSignIn();
    mockApi({ 'POST auth/passkey/options': [{ body: OPTIONS }, { body: OPTIONS }] });
    const view = show();
    const button = view.getByRole('button', { name: 'Sign in with a passkey' });
    expect(button).toHaveAttribute('type', 'button');
    expect(view.getByText('or').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(button.closest('form')).not.toBeNull();
    await vi.waitFor(() => expect(browser.autofillOpen()).toBe(true));
    // The password step ends it.
    await toPassword(view);
    expect(browser.autofillOpen()).toBe(false);
    view.unmount();
    await onPhone(async () => {
      const phone = show();
      const pill = await phone.findByRole('button', { name: 'Sign in with a passkey' });
      expect(pill.closest('.bottom')).toBeNull();
      expect(phone.getByRole('button', { name: 'Continue' }).closest('.bottom')).not.toBeNull();
    });
  });

  it('waits for the browser’s dialog, then signs in and leaves', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<unknown>();
    stubSignIn({ autofill: false, answers: [() => promise] });
    const { calls } = mockApi({
      'POST auth/passkey/options': [{ body: OPTIONS }],
      'POST auth/passkey': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: { ...RESET0, lang: 'en' } } }],
      'GET session': [{ body: SESSION }],
    });
    const view = show();
    await fireEvent.click(view.getByRole('button', { name: 'Sign in with a passkey' }));
    const waiting = await view.findByRole('button', { name: 'Waiting for your passkey …' });
    expect(waiting).toHaveAttribute('aria-busy', 'true');
    answer({ toJSON: () => ASSERTION });
    await vi.waitFor(() => expect(session.user?.id).toBe('01J'));
    expect(view.getByRole('button', { name: 'Signing in …' })).toHaveAttribute('aria-busy', 'true');
    expect(calls.find((c) => c.path === 'auth/passkey')?.body).toEqual({ credential: ASSERTION, remember: true });
  });

  it('cancels the wait with Escape without a word, the focus back on the button', async () => {
    stubSignIn({ autofill: false, answers: [() => new Promise(() => {})] });
    mockApi({ 'POST auth/passkey/options': [{ body: OPTIONS }] });
    const view = show();
    await fireEvent.click(view.getByRole('button', { name: 'Sign in with a passkey' }));
    await view.findByRole('button', { name: 'Waiting for your passkey …' });
    await fireEvent.keyDown(window, { key: 'Escape' });
    const button = await view.findByRole('button', { name: 'Sign in with a passkey' });
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    expect(view.container.querySelector('#si-pk-msg')).toBeNull();
  });

  it('names an unknown passkey under the button, pointing to email address and password', async () => {
    stubSignIn({ autofill: false });
    mockApi({
      'POST auth/passkey/options': [{ body: OPTIONS }],
      'POST auth/passkey': [{ status: 422, body: { error: 'passkey_unknown' } }],
    });
    const view = show();
    const button = view.getByRole('button', { name: 'Sign in with a passkey' });
    await fireEvent.click(button);
    const msg = await shown(view, '#si-pk-msg');
    expect(msg).toHaveAttribute('role', 'alert');
    expect(msg).toHaveTextContent(
      'This passkey isn’t known to Roedy Hub. Sign in with your email address and password.',
    );
    expect(view.getByRole('button', { name: 'Sign in with a passkey' })).toHaveAttribute(
      'aria-describedby',
      'si-pk-msg',
    );
  });

  it('offers “Use a passkey instead” on the password step, its sentence pointing to the password', async () => {
    stubSignIn({ autofill: false });
    mockApi({
      'POST auth/passkey/options': [{ body: OPTIONS }],
      'POST auth/passkey': [{ status: 422, body: { error: 'passkey_invalid' } }],
    });
    const view = show();
    await toPassword(view);
    expect(view.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull();
    expect(view.queryByText('or')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Use a passkey instead' }));
    expect(await shown(view, '#si-pk-msg')).toHaveTextContent(
      'Signing in with the passkey didn’t work. Try again, or sign in with your password.',
    );
  });

  it('keeps “Use a passkey instead” as it is while the password is checked, though it waits; a lock greys it out', async () => {
    const browser = stubSignIn({ autofill: false });
    const { promise, resolve: answer } = Promise.withResolvers<{ status: number; body: unknown }>();
    mockApi({
      'POST auth/login': [() => promise],
      'POST auth/passkey/options': [{ status: 429, body: { error: 'rate_limited', retry_after: 20 } }],
    });
    const view = show();
    await toPassword(view);
    await type('Password', 'not-the-right-one');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    await view.findByRole('button', { name: 'Signing in …' });
    const passkey = view.getByRole('button', { name: 'Use a passkey instead' });
    expect(passkey).toHaveAttribute('aria-disabled', 'true');
    expect(passkey).not.toHaveClass('off');
    await fireEvent.click(passkey);
    expect(browser.get).not.toHaveBeenCalled();
    answer({ status: 422, body: { error: 'invalid_credentials', remaining: 4 } });
    await vi.waitFor(() => expect(passkey).not.toHaveAttribute('aria-disabled'));

    await fireEvent.click(passkey);
    await shown(view, '#si-pk-msg');
    expect(passkey).toHaveAttribute('aria-disabled', 'true');
    expect(passkey).toHaveClass('off');
  });

  describe('account suspended', () => {
    /** The step (`email` or `password`) after the right passkey of a suspended account, in `lang`. */
    async function suspended(step: 'email' | 'password', lang: 'en' | 'de') {
      prefs.set({ lang });
      const texts = { locale: lang };
      stubSignIn({ autofill: false });
      mockApi({
        'POST auth/passkey/options': [{ body: OPTIONS }],
        'POST auth/passkey': [{ status: 422, body: { error: 'account_suspended' } }],
      });
      const view = show({ kind: 'login' });
      if (step === 'password') {
        await fireEvent.input(view.getByLabelText(m.login_email_label({}, texts)), {
          target: { value: 'max@example.net' },
        });
        await fireEvent.click(view.getByRole('button', { name: m.login_continue({}, texts) }));
        await view.findByLabelText(m.login_pw_label({}, texts));
      }
      const name = step === 'email' ? m.login_pk_button({}, texts) : m.login_pk_use({}, texts);
      await fireEvent.click(view.getByRole('button', { name }));
      const msg = await shown(view, '#si-pk-msg');
      return { view, msg, button: view.getByRole('button', { name }) };
    }

    it.each([
      ['email', 'en'],
      ['email', 'de'],
      ['password', 'en'],
      ['password', 'de'],
    ] as const)('says so under the passkey’s button (%s step, %s)', async (step, lang) => {
      const { view, msg, button } = await suspended(step, lang);
      expect(msg.textContent?.trim()).toBe(m.login_suspended({}, { locale: lang }));
      expect(msg).toHaveAttribute('role', 'alert');
      expect(msg.querySelector('a')).toBeNull();
      expect(msg.querySelector('.sr-only')).toBeNull();
      // Under the button, which names the sentence and is usable again.
      expect(button.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button).toHaveAttribute('aria-describedby', 'si-pk-msg');
      expect(button).not.toHaveAttribute('aria-disabled');
      expect(button).not.toHaveAttribute('aria-busy');
      await vi.waitFor(() => expect(button).toHaveFocus());
      // Not the password's sentence, and nobody is signed in.
      expect(view.container.querySelector('#si-form-msg')).toBeNull();
      expect(session.user).toBeNull();
    });

    it.each(['email', 'password'] as const)('says so in the card on mobile (%s step)', async (step) => {
      await onPhone(async () => {
        const { view, msg, button } = await suspended(step, 'de');
        expect(msg.textContent?.trim()).toBe(m.login_suspended({}, { locale: 'de' }));
        expect(msg.closest('.bottom')).toBeNull();
        expect(button.closest('.bottom')).toBeNull();
        expect(button).toHaveAttribute('aria-describedby', 'si-pk-msg');
        view.unmount();
      });
    });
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

  it('lets the address go on in a second line after "@" and "."', async () => {
    const view = show();
    await toPassword(view);
    const addr = view.container.querySelector('.addr')!;
    const parts = [...addr.childNodes].map((n) => n.textContent?.trim()).filter(Boolean);
    expect(parts).toEqual(['max@', 'example.', 'net']);
    expect(addr.querySelectorAll('wbr[aria-hidden="true"]')).toHaveLength(2);
    expect(addr).toHaveTextContent('max@example.net');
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

  describe('account suspended', () => {
    const SUSPENDED = { status: 422, body: { error: 'account_suspended' } };

    /** The password step after "Sign in" with the right password of a suspended account, in `lang`. */
    async function suspended(lang: 'en' | 'de') {
      prefs.set({ lang });
      const texts = { locale: lang };
      const { calls } = mockApi({ 'POST auth/login': [SUSPENDED] });
      const view = show({ kind: 'login' });
      await fireEvent.input(view.getByLabelText(m.login_email_label({}, texts)), {
        target: { value: 'max@example.net' },
      });
      await fireEvent.click(view.getByRole('button', { name: m.login_continue({}, texts) }));
      const pw = await view.findByLabelText(m.login_pw_label({}, texts));
      await fireEvent.input(pw, { target: { value: 'Secure-enough1' } });
      const submit = view.getByRole('button', { name: m.login_submit({}, texts) });
      await fireEvent.click(submit);
      const msg = await shown(view, '#si-form-msg');
      return { view, pw, submit, msg, calls };
    }

    it.each(['en', 'de'] as const)(
      'says so under "Stay signed in", the password kept and not marked wrong (%s)',
      async (lang) => {
        const { view, pw, submit, msg, calls } = await suspended(lang);
        expect(calls).toHaveLength(1);
        expect(msg.textContent?.trim()).toBe(m.login_suspended({}, { locale: lang }));
        expect(msg).toHaveAttribute('role', 'alert');
        // One plain sentence: no link and no still sentence beside it.
        expect(msg.querySelector('a')).toBeNull();
        expect(msg.querySelector('.sr-only')).toBeNull();
        // Under the row "Stay signed in" / "Forgot password?", above the buttons.
        const row = view.container.querySelector('.row')!;
        expect(row.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(msg.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The password was right: it stays, the field is not marked wrong and names the sentence.
        expect(pw).toHaveValue('Secure-enough1');
        expect(pw).toHaveAttribute('aria-invalid', 'false');
        expect(pw).toHaveAttribute('aria-describedby', 'si-form-msg si-pw-kbd');
        expect(view.container.querySelector('#si-pw-err')).toBeNull();
        // Nothing is locked: the key tile, the field and "Sign in" as before.
        expect(pw).toBeEnabled();
        expect(submit).toHaveAttribute('aria-disabled', 'false');
        expect(submit).not.toHaveAttribute('aria-busy', 'true');
        expect(view.container.querySelector('.tile.bad')).toBeNull();
        expect(session.user).toBeNull();
        // Editing the password takes the sentence away.
        await fireEvent.input(pw, { target: { value: 'Secure-enough12' } });
        expect(view.container.querySelector('#si-form-msg')).toBeNull();
        expect(pw).toHaveAttribute('aria-describedby', 'si-pw-kbd');
      },
    );

    it.each(['en', 'de'] as const)('says so in the card on mobile, "Sign in" in the bottom bar (%s)', async (lang) => {
      await onPhone(async () => {
        const { view, pw, submit, msg } = await suspended(lang);
        expect(msg.textContent?.trim()).toBe(m.login_suspended({}, { locale: lang }));
        expect(msg).toHaveAttribute('role', 'alert');
        expect(msg.closest('.bottom')).toBeNull();
        expect(msg.closest('form')).not.toBeNull();
        expect(submit.closest('.bottom')).not.toBeNull();
        expect(submit).toHaveAttribute('aria-disabled', 'false');
        expect(pw).toHaveValue('Secure-enough1');
        expect(pw).toHaveAttribute('aria-invalid', 'false');
        view.unmount();
      });
    });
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

  it('keeps the account of a fresh sign-in (no "Change"); "Cancel" in place of "Back" leads back to `next`', async () => {
    page.url = new URL('http://localhost/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity');
    session.user = SESSION.user;
    const view = show();
    expect(view.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    // The label follows the language button, as the links under the card do.
    await fireEvent.click(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' }));
    expect(await view.findByRole('button', { name: 'Abbrechen' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'DE Switch to English' }));
    await fireEvent.click(await view.findByRole('button', { name: 'Cancel' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/account/security', { replace: true });
    // Nothing leads to the address step.
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Enter your password');
    view.unmount();
    nav.goto.mockClear();
    // Mobile: "Cancel" in the top bar.
    await onPhone(async () => {
      const phone = show();
      const cancel = phone.getByRole('button', { name: 'Cancel' });
      expect(cancel).toHaveClass('top-back');
      await fireEvent.click(cancel);
      expect(nav.goto).toHaveBeenCalledWith('/hub/account/security', { replace: true });
    });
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
    page.url = new URL('http://localhost/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity');
    session.user = SESSION.user;
    mockApi({
      'POST auth/login': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ body: SESSION }],
    });
    const view = show();
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/account/security', { replace: true }));
  });

  it('makes "Cancel" of a fresh sign-in wait while the passkey is checked: the session it came with stays', async () => {
    page.url = new URL('http://localhost/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity');
    session.user = SESSION.user;
    stubSignIn({ autofill: false });
    let answer: (reply: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'POST auth/passkey/options': [{ body: OPTIONS }],
      'POST auth/passkey': [() => new Promise((resolve) => (answer = resolve))],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ body: SESSION }],
    });
    const view = show();
    await fireEvent.click(view.getByRole('button', { name: 'Use a passkey instead' }));
    await vi.waitFor(() => expect(calls.some((c) => c.path === 'auth/passkey')).toBe(true));
    // Leaving now would discard the answer, and the flow signs out a session whose answer it no longer shows.
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(nav.goto).not.toHaveBeenCalled();
    answer({ body: { status: 'ok', user: ME } });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/account/security', { replace: true }));
    expect(calls.some((c) => c.path === 'auth/logout')).toBe(false);
  });

  it('keeps "Cancel" after an accepted password whose account did not load: back to `next`, nothing sent', async () => {
    page.url = new URL('http://localhost/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity');
    session.user = SESSION.user;
    const { calls } = mockApi({
      'POST auth/login': [{ body: { status: 'ok', user: ME } }],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ status: 500, body: { error: 'internal' } }],
    });
    const view = show();
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    // The hub has accepted the password (`auth_time` is new, `docs/app-contract.md` § 5.2): the person is not held
    // on the page, and the app at `next` compares the time itself.
    const sent = calls.length;
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/account/security', { replace: true });
    expect(calls).toHaveLength(sent);
  });

  it('leads a fresh sign-in to an app with a full page load, never to another site', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...location, replace, origin: 'http://localhost' });
    for (const [next, to] of [
      ['%2Fmail%2Fmailbox%2Finbox%3Fq%3D1%23top', '/mail/mailbox/inbox?q=1#top'],
      ['https%3A%2F%2Fevil.example%2F', '/hub/start'],
      ['%2F%2Fevil.example', '/hub/start'],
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
      if (to === '/hub/start') await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(to, { replace: true }));
      else await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(to));
      view.unmount();
      nav.goto.mockClear();
      replace.mockClear();
    }
  });

  it('leaves "Forgot password?" with a modifier key to the browser, with "next" in the address', async () => {
    page.url = new URL('http://localhost/login?next=%2Fmail%2F');
    const view = show();
    await toPassword(view);
    const forgot = view.getByRole('link', { name: 'Forgot password?' });
    expect(forgot).toHaveAttribute('href', '/login/forgot?next=%2Fmail%2F');
    expect(await ctrlClick(forgot)).toBe(false);
    expect(view.navigate).not.toHaveBeenCalled();
    expect(view.getByRole('heading', { name: 'Enter your password' })).toBeInTheDocument();
  });

  it('locks "Forgot password?" while the password is checked', async () => {
    mockApi({ 'POST auth/login': [() => new Promise(() => {})] });
    const view = show();
    await toPassword(view);
    await type('Password', 'Secret-1');
    const forgot = view.getByRole('link', { name: 'Forgot password?' });
    expect(forgot).not.toHaveAttribute('aria-disabled');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(forgot).toHaveAttribute('aria-disabled', 'true');
    expect(forgot.inert).toBe(true);
    await fireEvent.click(forgot);
    expect(view.navigate).not.toHaveBeenCalled();
    expect(view.getByRole('heading', { name: 'Enter your password' })).toBeInTheDocument();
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
    await fireEvent.click(view.getByRole('link', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
  });

  it('shows /login/forgot signed in with "Back to ‹app name›"', async () => {
    session.user = SESSION.user;
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const view = show({ kind: 'forgot' });
    expect(view.getByLabelText('Email address')).toHaveValue('');
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.home).toHaveBeenCalledOnce();
  });
});

/** The account's authenticator apps: the phone used 34 days ago, the tablet yesterday, whatever the time is now. */
function apps() {
  const ago = (days: number) => {
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    noon.setDate(noon.getDate() - days);
    return noon.toISOString();
  };
  return [
    { id: 'd1', name: 'Phone', last_used_at: ago(34) },
    { id: 'd2', name: 'Tablet', last_used_at: ago(1) },
  ];
}

describe('page without a connection', () => {
  it.each(['login', 'forgot'] as const)(
    'opens "%s" under the message; the field has the focus after it',
    async (kind) => {
      const lost = () => Promise.reject(new TypeError('offline'));
      // "Reset password" asks for the configuration itself on opening.
      mockApi({ 'GET public/config': [...(kind === 'forgot' ? [lost] : []), { body: CONFIG }, { body: CONFIG }] });
      // What a request before showed: the browser's "Back" leads here from the hub.
      network.record(location.origin, false);
      const view = show({ kind });
      const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
      const retry = within(dialog).getByRole('button', { name: 'Try now' });
      await vi.waitFor(() => expect(retry).toHaveFocus());
      await fireEvent.click(retry);
      await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
      await vi.waitFor(() => expect(view.getByLabelText('Email address')).toHaveFocus());
    },
  );

  it('says so when a request beside the page shows it, and gives the focus back where it was', async () => {
    mockApi({ 'GET public/config': [{ body: CONFIG }] });
    const view = show();
    await toPassword(view);
    const change = view.getByRole('button', { name: 'Change' });
    change.focus();
    network.record(location.origin, false);
    await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await vi.waitFor(() => expect(change).toHaveFocus());
  });
});

/** Signs in up to the code step (`auth/login` answers `totp_required` with `devices`, by default the phone alone). */
async function atCode(routes: Parameters<typeof mockApi>[0] = {}, devices = apps().slice(0, 1)) {
  const { calls } = mockApi({ 'POST auth/login': [{ body: { status: 'totp_required', devices } }], ...routes });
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
    await vi.waitFor(() => expect(view.calls.at(-1)?.body).toEqual({ code: '123456', code_app: 'd1' }));
    const err = await shown(view, '#si-otp-err');
    expect(err).toHaveTextContent('Invalid code from “Phone” – 4 attempts left.');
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

  it('names an already used code by itself, with the app', async () => {
    const view = await atCode({ 'POST auth/totp': [{ status: 422, body: { error: 'code_used' } }] });
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    expect(await view.findByText('Code already used – wait for the next one in “Phone”.')).toBeInTheDocument();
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

describe('page code step, authenticator app', () => {
  afterEach(() => sessionStorage.clear());

  it('shows the only app as a fixed value above the code', async () => {
    const view = await atCode();
    expect(view.getByText('Enter the 6-digit code from your authenticator app.')).toBeInTheDocument();
    const app = view.getByRole('group', { name: 'Authenticator app' });
    expect(app).toHaveTextContent('Phone');
    expect(app).toHaveTextContent('Last used 34 days ago');
    expect(view.queryByRole('button', { name: /^Authenticator app/ })).toBeNull();
    // The recovery code comes from no app.
    await fireEvent.click(view.getByRole('button', { name: 'Use a recovery code' }));
    expect(view.queryByRole('group', { name: 'Authenticator app' })).toBeNull();
  });

  it('offers several apps in a menu, preselected the one used last', async () => {
    const view = await atCode({}, apps());
    expect(
      view.getByText('Choose your authenticator app and enter the 6-digit code it shows right now.'),
    ).toBeInTheDocument();
    // The name holds everything the button shows (WCAG 2.5.3): the label, the app and when it was last used.
    const button = view.getByRole('button', { name: 'Authenticator app Tablet Last used yesterday' });
    expect(button).toHaveAttribute('aria-haspopup', 'listbox');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveTextContent('Last used yesterday');
    expect(view.queryByRole('listbox')).toBeNull();

    await fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const list = view.getByRole('listbox', { name: 'Authenticator app' });
    const [phone, tablet] = view.getAllByRole('option');
    expect(phone).toHaveTextContent(/^Phone\s*Last used 34 days ago$/);
    expect(phone).toHaveAttribute('aria-selected', 'false');
    expect(tablet).toHaveAttribute('aria-selected', 'true');
    expect(tablet!.querySelector('.check svg')).not.toBeNull();
    // Opening focuses the chosen app; the arrows move round, Home and End jump to the ends.
    await vi.waitFor(() => expect(document.activeElement).toBe(tablet));
    await fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(phone);
    await fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(tablet);
    await fireEvent.keyDown(list, { key: 'Home' });
    expect(document.activeElement).toBe(phone);
    await fireEvent.keyDown(list, { key: 'End' });
    expect(document.activeElement).toBe(tablet);
  });

  it('clears the code on another app, moves on to the boxes and sends the code for it', async () => {
    const view = await atCode(
      { 'POST auth/totp': [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }] },
      apps(),
    );
    await type('Code from your app', '123');
    await fireEvent.click(view.getByRole('button', { name: /^Authenticator app Tablet / }));
    await fireEvent.click(view.getByRole('option', { name: /^Phone/ }));
    expect(view.queryByRole('listbox')).toBeNull();
    const button = view.getByRole('button', { name: /^Authenticator app Phone / });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    const field = view.getByLabelText('Code from your app');
    expect(field).toHaveValue('');
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => expect(view.calls.at(-1)?.body).toEqual({ code: '123456', code_app: 'd1' }));
    expect((await shown(view, '#si-otp-err')).textContent).toContain('Invalid code from “Phone” – 4 attempts left.');
  });

  it('closes the menu with Escape back to the button, opens it with the arrows, closes it on Tab', async () => {
    const view = await atCode({}, apps());
    const button = view.getByRole('button', { name: /^Authenticator app Tablet / });
    await fireEvent.click(button);
    const list = view.getByRole('listbox');
    await fireEvent.keyDown(list, { key: 'Escape' });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(button);
    await fireEvent.keyDown(button, { key: 'ArrowDown' });
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('option', { name: /^Tablet/ })));
    await fireEvent.keyDown(view.getByRole('listbox'), { key: 'Tab' });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(view.getByRole('button', { name: /^Authenticator app Tablet / })).toBeInTheDocument();
  });

  it('closes the menu when the focus leaves it', async () => {
    const view = await atCode({}, apps());
    await fireEvent.click(view.getByRole('button', { name: /^Authenticator app Tablet / }));
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('option', { name: /^Tablet/ })));
    view.getByLabelText('Code from your app').focus();
    await vi.waitFor(() => expect(view.queryByRole('listbox')).toBeNull());
  });

  it('keeps the focus on the field after choosing on mobile, so the keyboard stays shut', async () => {
    await onPhone(async () => {
      const view = await atCode({}, apps());
      await fireEvent.click(view.getByRole('button', { name: /^Authenticator app Tablet / }));
      await fireEvent.click(view.getByRole('option', { name: /^Phone/ }));
      const button = view.getByRole('button', { name: /^Authenticator app Phone / });
      await vi.waitFor(() => expect(document.activeElement).toBe(button));
    });
  });

  it('locks the menu with the boxes', async () => {
    const view = await atCode(
      { 'POST auth/totp': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }] },
      apps(),
    );
    await type('Code from your app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
    await shown(view, '#si-otp-err');
    const button = view.getByRole('button', { name: /^Authenticator app Tablet / });
    expect(button).toBeDisabled();
    await fireEvent.click(button);
    expect(view.queryByRole('listbox')).toBeNull();
  });
});

/** The key of the required setup. */
const SETUP_KEY = {
  id: 'k1',
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/Hub:max?secret=JBSWY3DP',
};

/** Signs in up to the required setup (`auth/login` answers `totp_setup_required`), whatever the key's request gets. */
async function toSetup(routes: Parameters<typeof mockApi>[0] = {}) {
  const { calls } = mockApi({
    'POST auth/login': [{ body: { status: 'totp_setup_required' } }],
    'POST auth/totp/setup': [{ body: SETUP_KEY }],
    ...routes,
  });
  const view = show();
  await toPassword(view);
  await type('Password', 'Secure-enough1');
  await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
  await view.findByRole('heading', { name: 'Multi-factor authentication' });
  return { ...view, calls };
}

/** The required setup with its key there. */
async function atSetup(routes: Parameters<typeof mockApi>[0] = {}) {
  const view = await toSetup(routes);
  await vi.waitFor(() => expect(screen.getByLabelText('Verification code')).toBeEnabled());
  return view;
}

describe('page required setup', () => {
  const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(i).padStart(2, '2')}`);

  it('sets an app up after the password: step 2 of 3 with QR code, name and code, Back to the password', async () => {
    const view = await atSetup();
    expect(guest.title).toBe('Authenticator app · Sign-in');
    expect(view.getByText(/^Your organization requires a second step\./)).toBeInTheDocument();
    expect(view.getByRole('img', { name: 'QR code for the authenticator app' })).toBeInTheDocument();
    expect(view.getByLabelText('Name')).toBeInTheDocument();
    expect(view.getByRole('img', { name: 'Step 2 of 3' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    await view.findByRole('heading', { name: 'Enter your password' });
    expect(view.getByLabelText('Password')).toHaveValue('');
  });

  it('comes behind "No connection" too, and has the focus after it', async () => {
    let answer = () => {};
    mockApi({
      'POST auth/login': [
        () => new Promise((done) => (answer = () => done({ body: { status: 'totp_setup_required' } }))),
      ],
      'POST auth/totp/setup': [{ body: SETUP_KEY }],
      'GET public/config': [{ body: CONFIG }],
    });
    const view = show();
    await toPassword(view);
    await type('Password', 'Secure-enough1');
    await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    // The window goes offline with the request on its way; its answer still arrives.
    window.dispatchEvent(new Event('offline'));
    const retry = await view.findByRole('button', { name: 'Try now' });
    answer();
    const name = await view.findByLabelText('Name');
    // Longer than the step takes to move the focus.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(retry).toHaveFocus();
    await fireEvent.click(retry);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await vi.waitFor(() => expect(name).toHaveFocus());
  });

  it('locks “Try again” after too many keys, with the wait in the box, and gets one after it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await toSetup({
      'POST auth/totp/setup': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }, { body: SETUP_KEY }],
    });
    const box = await view.findByRole('alert');
    // The visible sentence ticks; screen readers hear a still one.
    expect(box).toHaveTextContent('Too many attempts – try again in 6 min.');
    expect(box.querySelector('.sr-only')).toHaveTextContent('Too many attempts. Try again in 6 minutes.');
    expect(box).not.toHaveTextContent('Something went wrong.');
    const again = view.getByRole('button', { name: 'Try again' });
    expect(again).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(again);
    const keys = () => view.calls.filter((c) => c.path === 'auth/totp/setup').length;
    expect(keys()).toBe(1);

    await vi.advanceTimersByTimeAsync(361_000);
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('img', { name: 'QR code for the authenticator app' })).toBeInTheDocument();
    expect(keys()).toBe(2);
  });

  it('adds the app, shows the recovery codes without Back and opens the hub', async () => {
    const view = await atSetup({
      'POST auth/totp/setup/verify': [{ body: { status: 'ok', user: ME, recovery_codes: CODES } }],
      'POST auth/totp/setup/confirm': [{ status: 204 }],
      'GET settings': [{ body: { version: 1, settings: RESET0 } }],
      'GET session': [{ body: SESSION }],
    });
    await type('Name', 'iPhone');
    await type('Verification code', '123456');
    await view.findByRole('heading', { name: 'Recovery codes' });
    expect(view.calls.find((c) => c.path === 'auth/totp/setup/verify')?.body).toEqual({
      id: 'k1',
      name: 'iPhone',
      code: '123456',
    });
    expect(guest.title).toBe('Recovery codes · Sign-in');
    expect(view.getByRole('img', { name: 'Step 3 of 3' })).toBeInTheDocument();
    expect(view.getByText(CODES[0]!)).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();

    await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
    expect(await view.findByText('Confirm that you’ve saved the codes.')).toBeInTheDocument();
    expect(session.user).toBeNull();
    await fireEvent.click(view.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }));
    await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
    await vi.waitFor(() => expect(session.user?.id).toBe('01J'));
    expect(view.getByRole('button', { name: 'Signing in …' })).toHaveAttribute('aria-busy', 'true');
    // Continue confirmed the codes for the app the step set up, before the account loaded.
    const paths = view.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths.indexOf('POST auth/totp/setup/confirm')).toBeLessThan(paths.lastIndexOf('GET session'));
    expect(view.calls.find((c) => c.path === 'auth/totp/setup/confirm')?.body).toEqual({ id: 'k1' });
  });

  it('ends the session of this sign-in, and only that, when the recovery codes are left', async () => {
    const view = await atSetup({
      'POST auth/totp/setup/verify': [{ body: { status: 'ok', user: ME, recovery_codes: CODES } }],
      'POST auth/logout': [{ status: 204 }],
    });
    await type('Name', 'iPhone');
    await type('Verification code', '123456');
    await view.findByRole('heading', { name: 'Recovery codes' });
    view.unmount();
    await vi.waitFor(() => expect(view.calls.at(-1)).toMatchObject({ path: 'auth/logout', account: ME.id }));
  });

  it('returns to the password with "Sign-in expired" when the intermediate step ran out', async () => {
    const view = await atSetup({ 'POST auth/totp/setup/verify': [{ status: 422, body: { error: 'login_expired' } }] });
    await type('Name', 'iPhone');
    await type('Verification code', '123456');
    expect(await view.findByText('Sign-in expired – enter your password again.')).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Enter your password');
  });
});

/** Opens `/login/forgot` directly. */
function atForgot(routes: Parameters<typeof mockApi>[0] = {}) {
  const { calls } = mockApi(routes);
  const view = show({ kind: 'forgot' });
  return { ...view, calls };
}

/** What the page sent, without the configuration it asks for on opening. */
const posted = (view: { calls: Call[] }) => view.calls.filter((c) => c.method === 'POST').map((c) => c.body);

/** Sends the link from `/login/forgot` up to "Check your inbox". */
async function atSent(routes: Parameters<typeof mockApi>[0] = {}) {
  const view = atForgot({ 'POST auth/password/forgot': [{ status: 202 }], ...routes });
  await type('Email address', 'max@example.net');
  await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
  await view.findByRole('heading', { name: 'Check your inbox' });
  return view;
}

/** The plain sentence under the fields (`#si-form-msg`), once it shows. */
async function formMsg(view: ReturnType<typeof show>) {
  return vi.waitFor(() => {
    const el = view.container.querySelector('#si-form-msg');
    expect(el).not.toBeNull();
    return el!;
  });
}

describe('page reset password', () => {
  it('shows the key tile, the field, Back and "Send link" on the sign-in frame', async () => {
    const view = atForgot();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Reset password');
    expect(view.getByText(m.login_forgot_intro())).toBeInTheDocument();
    expect(guest.title).toBe('Reset password · Roedy Hub');
    // The sign-in's narrow card with the deck; no overview, no mail preview.
    expect(view.container.querySelector('.card.compact')).not.toBeNull();
    expect(view.queryByRole('list')).toBeNull();
    expect(view.queryByRole('figure')).toBeNull();
    const field = view.getByLabelText('Email address');
    expect(field).toHaveAttribute('id', 'si-fg');
    expect(field).toHaveAttribute('type', 'email');
    expect(field).toHaveAttribute('name', 'email');
    expect(field).toHaveAttribute('autocomplete', 'email');
    expect(field).toHaveAttribute('inputmode', 'email');
    expect(field).toHaveAttribute('autocapitalize', 'none');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(field).toHaveAttribute('maxlength', '254');
    expect(field).toHaveAttribute('placeholder', 'name@example.com');
    // Back sits left of "Send link".
    const back = view.getByRole('button', { name: 'Back' });
    const send = view.getByRole('button', { name: 'Send link' });
    expect(back.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send).toHaveAttribute('aria-disabled', 'false');
    // Entering on desktop: the field.
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('focuses the heading when entering on mobile; "Back" in the top bar, "Send link" in the bottom bar', async () => {
    await onPhone(async () => {
      const view = atForgot();
      await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
      expect(view.getByRole('button', { name: 'Back' }).closest('.topbar')).not.toBeNull();
      expect(view.getByRole('button', { name: 'Send link' }).closest('.bottom')).not.toBeNull();
    });
  });

  it('shows what is missing as a sentence under the field and moves the focus there, on mobile too', async () => {
    await onPhone(async () => {
      const view = atForgot();
      const field = view.getByLabelText('Email address');
      await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
      const err = view.container.querySelector('#si-fg-err');
      expect(err).toHaveTextContent('Enter your email address.');
      expect(err).toHaveClass('plain');
      expect(err).toHaveAttribute('role', 'alert');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveAttribute('aria-describedby', 'si-fg-err');
      await vi.waitFor(() => expect(document.activeElement).toBe(field));
      await type('Email address', 'max@example');
      expect(view.container.querySelector('#si-fg-err')).toBeNull();
      await fireEvent.submit(field.closest('form')!);
      expect(view.container.querySelector('#si-fg-err')).toHaveTextContent('Enter a valid email address.');
      expect(posted(view)).toEqual([]);
    });
  });

  it('shows the request lock as a sentence; the field stays editable, "Send link" greyed out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = atForgot({
      'POST auth/password/forgot': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }],
    });
    const field = view.getByLabelText('Email address');
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    const lock = await formMsg(view);
    expect(lock).toHaveAttribute('role', 'alert');
    expect(lock).toHaveClass('plain');
    // The visible sentence ticks; screen readers hear a still one.
    expect(lock.querySelector('.plain-text')).toHaveTextContent('Too many attempts – try again in 6 min.');
    expect(lock.querySelector('.plain-text')).toHaveAttribute('aria-hidden', 'true');
    expect(lock.querySelector('.sr-only')).toHaveTextContent('Too many attempts. Entry is locked for a moment.');
    expect(field).toHaveAttribute('aria-describedby', 'si-form-msg');
    expect(field).not.toBeDisabled();
    expect(field).toHaveValue('max@example.net');
    const send = view.getByRole('button', { name: 'Send link' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(send).toHaveClass('off');
    // Enter while locked checks nothing.
    await type('Email address', '');
    await fireEvent.submit(field.closest('form')!);
    expect(view.container.querySelector('#si-fg-err')).toBeNull();
    await type('Email address', 'max@example.net');
    vi.advanceTimersByTime(360_000);
    await vi.waitFor(() => expect(view.container.querySelector('#si-form-msg')).toBeNull());
    expect(view.getByRole('button', { name: 'Send link' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('says who can help without a system mail: "Send link" greyed out, the field stays editable', async () => {
    const view = atForgot({ 'POST auth/password/forgot': [{ status: 202 }] });
    session.config = { ...CONFIG, system_mail_configured: false };
    expect(
      await view.findByText('Password reset by email isn’t set up. Ask your administrator for a reset link.'),
    ).toBeInTheDocument();
    expect(view.queryByText(m.login_forgot_intro())).toBeNull();
    const send = view.getByRole('button', { name: 'Send link' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(send).toHaveClass('off');
    const field = view.getByLabelText('Email address');
    expect(field).not.toBeDisabled();
    // Neither Enter nor the button sends or checks anything, an empty field included.
    await fireEvent.submit(field.closest('form')!);
    await type('Email address', 'max@example.net');
    expect(field).toHaveValue('max@example.net');
    await fireEvent.keyDown(field, { key: 'Enter' });
    await fireEvent.click(send);
    expect(view.container.querySelector('#si-fg-err')).toBeNull();
    expect(posted(view)).toEqual([]);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Reset password');
    // "Back" still leads to the sign-in.
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
  });

  it('asks the hub on opening whether the system mail is set up, signed in too', async () => {
    session.user = SESSION.user;
    const view = atForgot({ 'GET public/config': [{ body: { ...CONFIG, system_mail_configured: false } }] });
    expect(view.getByText(m.login_forgot_intro())).toBeInTheDocument();
    expect(await view.findByText(m.login_forgot_no_mail())).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Send link' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('says "Something went wrong" under the field after an unexpected answer', async () => {
    const view = atForgot({ 'POST auth/password/forgot': [{ status: 500, body: { error: 'internal' } }] });
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    expect(await formMsg(view)).toHaveTextContent('Something went wrong. Please try again.');
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Reset password');
    await type('Email address', 'max@example.org');
    expect(view.container.querySelector('#si-form-msg')).toBeNull();
  });

  it('sends with a spinner and shows "No connection" without an answer, the address kept', async () => {
    let answer: () => void = () => undefined;
    const view = atForgot({
      'POST auth/password/forgot': [
        () => new Promise<{ status: number }>((_, reject) => (answer = () => reject(new TypeError('offline')))),
      ],
    });
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Send link' }));
    expect(view.getByRole('button', { name: 'Sending …' })).toHaveAttribute('aria-busy', 'true');
    answer();
    const dialog = await view.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Password reset continues as soon as you’re back online.');
    expect(view.getByLabelText('Email address', { selector: 'input' })).toHaveValue('max@example.net');
  });

  it('takes the typed address back to sign-in, the focus in the password', async () => {
    const view = atForgot();
    await type('Email address', 'max@example.net');
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    // With an address the password step of the sign-in.
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Password')));
  });
});

describe('page check your inbox', () => {
  it('shows the address, the link chips, the mail preview and "Back to sign-in"; the focus on the heading', async () => {
    const view = await atSent();
    const heading = view.getByRole('heading', { level: 1 });
    expect(guest.title).toBe('Check your inbox · Roedy Hub');
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    const intro = view.container.querySelector('.intro')!;
    expect(intro).toHaveTextContent(
      'If an account exists for max@example.net, you’ll receive an email with a reset link shortly.',
    );
    expect(intro.querySelector('strong')).toHaveTextContent('max@example.net');
    expect(view.container.querySelector('.float.on')).not.toBeNull();
    const chips = view.getByRole('list', { name: 'About the link' });
    expect(chips).toHaveTextContent('Valid for 60 minutes');
    expect(chips).toHaveTextContent('Works only once');
    // The mail as it arrives, with the hub's own texts; its button is only a picture.
    const preview = view.getByRole('figure', { name: 'Preview of the email in your inbox' });
    expect(preview).toHaveTextContent('Roedy Hub');
    expect(preview).toHaveTextContent('Reset your Roedy Hub password');
    expect(preview).toHaveTextContent('A new password was requested for your Roedy Hub account.');
    expect(preview.querySelector('.fake')).toHaveTextContent('Set password');
    expect(preview.querySelector('.fake')).toHaveAttribute('aria-hidden', 'true');
    expect(preview.querySelector('a, button')).toBeNull();
    expect(view.getByText('Didn’t get an email?')).toBeInTheDocument();
    const back = view.getByRole('link', { name: 'Back to sign-in' });
    expect(back).toHaveAttribute('href', '/login');
    await fireEvent.click(back);
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
  });

  it('counts "Resend" down for 30 s, sends the same address with a spinner and says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: () => void = () => undefined;
    const view = await atSent({
      'POST auth/password/forgot': [
        { status: 202 },
        () => new Promise<{ status: number }>((resolve) => (answer = () => resolve({ status: 202 }))),
      ],
    });
    const resend = view.getByRole('button', { name: 'Resend in 0:30' });
    expect(resend).toHaveAttribute('aria-disabled', 'true');
    vi.advanceTimersByTime(30_000);
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: 'Resend' })).toHaveAttribute('aria-disabled', 'false'),
    );
    await fireEvent.click(view.getByRole('button', { name: 'Resend' }));
    const busy = view.getByRole('button', { name: 'Sending …' });
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy.querySelector('.spin')).not.toBeNull();
    answer();
    expect(await view.findByRole('button', { name: 'Resend in 0:30' })).toHaveAttribute('aria-busy', 'false');
    expect(posted(view)).toEqual([{ email: 'max@example.net' }, { email: 'max@example.net' }]);
    const sent = view.getByRole('status');
    expect(sent).toHaveTextContent('Email sent again.');
    expect(sent).toHaveClass('ok');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('counts down to retry_after after a 429 with a red sentence under "Resend"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atSent({
      'POST auth/password/forgot': [
        { status: 202 },
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
      ],
    });
    vi.advanceTimersByTime(30_000);
    await fireEvent.click(await view.findByRole('button', { name: 'Resend' }));
    expect(await view.findByRole('button', { name: 'Resend in 6:00' })).toHaveAttribute('aria-disabled', 'true');
    const line = view.getByRole('alert');
    expect(line).toHaveClass('plain');
    expect(line.querySelector('.plain-text')).toHaveTextContent('Too many attempts – try again in 6 min.');
    expect(line.querySelector('.sr-only')).toHaveTextContent('Too many attempts. Entry is locked for a moment.');
    vi.advanceTimersByTime(360_000);
    await vi.waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    expect(view.getByRole('button', { name: 'Resend' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('says "Something went wrong" under "Resend" after an unexpected answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atSent({
      'POST auth/password/forgot': [{ status: 202 }, { status: 500, body: { error: 'internal' } }],
    });
    vi.advanceTimersByTime(30_000);
    await fireEvent.click(await view.findByRole('button', { name: 'Resend' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(view.getByRole('button', { name: 'Resend' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('returns to the address on "Use a different email"', async () => {
    const view = await atSent();
    await fireEvent.click(view.getByRole('button', { name: 'Use a different email' }));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Reset password');
    expect(view.getByLabelText('Email address')).toHaveValue('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Email address')));
  });

  it('takes "next" along in the address of "Back to sign-in"', async () => {
    page.url = new URL('http://localhost/login/forgot?next=%2Fmail%2F');
    const view = await atSent();
    expect(view.getByRole('link', { name: 'Back to sign-in' })).toHaveAttribute('href', '/login?next=%2Fmail%2F');
  });

  it('leads signed in back to the home page with "Back to ‹app name›"', async () => {
    session.user = SESSION.user;
    const view = await atSent();
    const back = view.getByRole('link', { name: 'Back to Roedy Hub' });
    expect(back).toHaveAttribute('href', '/hub/start');
    await fireEvent.click(back);
    expect(view.home).toHaveBeenCalledOnce();
  });

  it('puts "Back to sign-in" into the bottom bar and "Back" into the top bar on mobile', async () => {
    await onPhone(async () => {
      const view = await atSent();
      expect(view.getByRole('link', { name: 'Back to sign-in' }).closest('nav.bottom')).not.toBeNull();
      await fireEvent.click(view.getByRole('button', { name: 'Back' }));
      expect(view.getByLabelText('Email address')).toHaveValue('max@example.net');
    });
  });
});

/** Opens the link from the mail (`/login/reset/‹token›`); the link check answers `check` (default: valid). */
function atNewPw(routes: Parameters<typeof mockApi>[0] = {}, check: { status?: number; body?: unknown } = {}) {
  const { calls } = mockApi({
    [`GET auth/password/reset/${TOKEN}`]: [{ body: { email: 'max@example.net' }, ...check }],
    ...routes,
  });
  const view = show({ kind: 'newpw', token: TOKEN });
  return { ...view, calls, saves: () => calls.filter((c) => c.method === 'POST') };
}

/** Both passwords filled in, "Save password" ready. */
async function fillNewPw(pw = 'New-password-1', pw2 = pw) {
  await type('New password', pw);
  await type('Confirm password', pw2);
}

const save = () => screen.getByRole('button', { name: 'Save password' });

describe('page set a new password', () => {
  it('shows the check card, both fields and "Save password" on the sign-in frame', async () => {
    const view = atNewPw();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set a new password');
    expect(view.getByText(m.login_newpw_intro())).toBeInTheDocument();
    expect(guest.title).toBe('New password · Roedy Hub');
    expect(view.container.querySelector('.card.compact')).not.toBeNull();
    const rules = view.getByRole('list', { name: 'Password requirements' });
    expect(rules).toHaveAttribute('id', 'si-np-rules');
    expect(rules).toHaveTextContent('At least 10 characters');
    expect(rules).toHaveTextContent('Passwords match');
    expect(view.container.querySelector('.check.compact')).not.toBeNull();
    expect(view.getByText('Not set yet')).toBeInTheDocument();
    const pw = view.getByLabelText('New password');
    expect(pw).toHaveAttribute('id', 'si-np');
    expect(pw).toHaveAttribute('type', 'password');
    expect(pw).toHaveAttribute('name', 'new-password');
    expect(pw).toHaveAttribute('autocomplete', 'new-password');
    expect(pw).toHaveAttribute('placeholder', 'New password');
    expect(pw).toHaveAttribute('aria-describedby', 'si-np-rules si-np-kbd');
    const pw2 = view.getByLabelText('Confirm password');
    expect(pw2).toHaveAttribute('id', 'si-np2');
    expect(pw2).toHaveAttribute('name', 'confirm-password');
    expect(pw2).toHaveAttribute('autocomplete', 'new-password');
    expect(pw2).toHaveAttribute('placeholder', 'Enter it again');
    expect(rules.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No "Back": the page behind the link has only "Save password".
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    // Entering on desktop: the new password.
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
  });

  it('checks the link on opening and names its account for password managers', async () => {
    const view = atNewPw();
    const user = view.container.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    expect(user).toHaveAttribute('hidden');
    await vi.waitFor(() => expect(user).toHaveValue('max@example.net'));
    expect(view.calls[0]).toMatchObject({ method: 'GET', path: `auth/password/reset/${TOKEN}` });
  });

  it('opens "Link expired or invalid" at once for a spent link', async () => {
    const view = atNewPw({}, { status: 422, body: { error: 'invalid_token' } });
    const heading = await view.findByRole('heading', { name: 'Link expired or invalid' });
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    expect(view.saves()).toHaveLength(0);
  });

  it('shows "No connection" while the link check gets no answer, then checks again by itself', async () => {
    const lost = () => Promise.reject(new TypeError('offline'));
    const view = atNewPw({
      [`GET auth/password/reset/${TOKEN}`]: [lost, { status: 422, body: { error: 'invalid_token' } }],
      'GET public/config': [{ body: CONFIG }],
    });
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toHaveTextContent(m.net_text_reset());
    // Still "Set a new password" behind it, with what was typed.
    await type('New password', 'New-password-1');
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    expect(await view.findByRole('heading', { name: 'Link expired or invalid' })).toBeInTheDocument();
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(view.calls.map((c) => c.path)).toEqual([
      `auth/password/reset/${TOKEN}`,
      'public/config',
      `auth/password/reset/${TOKEN}`,
    ]);
  });

  it('puts the focus back on "New password" after "No connection"; the second check leaves it where it went', async () => {
    // The server goes away while the page waits for the check; it answers the second one only when the test says so.
    let fail = () => {};
    let answer = () => {};
    const lost = () => new Promise<never>((_, reject) => (fail = () => reject(new TypeError('offline'))));
    const late = () =>
      new Promise<{ body: unknown }>((resolve) => (answer = () => resolve({ body: { email: 'max@example.net' } })));
    const view = atNewPw({
      [`GET auth/password/reset/${TOKEN}`]: [lost, late],
      'GET public/config': [{ body: CONFIG }],
    });
    const pw = view.getByLabelText('New password');
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
    fail();
    await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.calls).toHaveLength(3));
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(pw);
    // On to the second field before the answer: it does not take the focus back.
    const pw2 = view.getByLabelText('Confirm password');
    pw2.focus();
    answer();
    const user = view.container.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    await vi.waitFor(() => expect(user).toHaveValue('max@example.net'));
    expect(document.activeElement).toBe(pw2);
  });

  it('leaves the page as it is when the link check fails on the server', async () => {
    const view = atNewPw({}, { status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(view.calls).toHaveLength(1));
    await fillNewPw();
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(view.queryByRole('alert')).toBeNull();
    expect(save()).toHaveAttribute('aria-disabled', 'false');
  });

  it('gives each field its own eye, out of the Tab order, the shortcut in the tooltip', async () => {
    const view = atNewPw();
    const eye = view.getByRole('button', { name: 'Show password' });
    const eye2 = view.getByRole('button', { name: 'Show confirmed password' });
    expect(eye).toHaveAttribute('tabindex', '-1');
    expect(eye2).toHaveAttribute('tabindex', '-1');
    expect(eye.getAttribute('title')).toContain('Alt+Shift+P');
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
      expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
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
      expect(view.container.querySelector('#si-np2-err')).toBeNull();
      await type('Confirm password', 'New-password-1');
      expect(save()).toHaveAttribute('aria-disabled', 'false');
      expect(view.container.querySelector('#si-np2-ok')).toHaveTextContent('Passwords match');
      expect(view.saves()).toHaveLength(0);
    });
  });

  it('shows the mismatch as a sentence under the confirmation with the focus there', async () => {
    const view = atNewPw();
    await fillNewPw('New-password-1', 'New-password-2');
    const pw2 = view.getByLabelText('Confirm password');
    await fireEvent.click(save());
    const err = view.container.querySelector('#si-np2-err');
    expect(err).toHaveTextContent('The passwords don’t match.');
    expect(err).toHaveClass('plain');
    expect(err).toHaveAttribute('role', 'alert');
    expect(pw2).toHaveAttribute('aria-invalid', 'true');
    expect(pw2).toHaveAttribute('aria-describedby', 'si-np2-err si-np2-ok si-np2-kbd');
    await vi.waitFor(() => expect(document.activeElement).toBe(pw2));
    await type('Confirm password', 'New-password-1');
    expect(view.container.querySelector('#si-np2-err')).toBeNull();
    expect(view.saves()).toHaveLength(0);
  });

  it('shows "too long" under the field while typing', async () => {
    const view = atNewPw();
    const pw = view.getByLabelText('New password');
    await fillNewPw(`Aa1${'ü'.repeat(511)}`);
    expect(view.container.querySelector('#si-np-err')).toHaveTextContent('The password is too long.');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveAttribute('aria-describedby', 'si-np-err si-np-rules si-np-kbd');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await type('New password', 'New-password-1');
    expect(view.container.querySelector('#si-np-err')).toBeNull();
  });

  it('shows the rule the server named under the field and as a red chip; typing clears them', async () => {
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'policy', rules: ['num'] } } } },
      ],
    });
    await fillNewPw();
    const pw = view.getByLabelText('New password');
    await fireEvent.click(save());
    await vi.waitFor(() =>
      expect(view.container.querySelector('#si-np-err')).toHaveTextContent(
        'The new password needs a number or special character.',
      ),
    );
    const num = view.getByText('A number or special character').closest('li')!;
    expect(num).toHaveClass('bad');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveValue('New-password-1');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await vi.waitFor(() => expect(document.activeElement).toBe(pw));
    await type('New password', 'New-password-12');
    expect(view.container.querySelector('#si-np-err')).toBeNull();
    expect(view.getByText('A number or special character').closest('li')).not.toHaveClass('bad');
  });

  it('shows the save lock as a sentence under the fields; they stay editable, "Save password" greyed out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await fillNewPw();
    await fireEvent.click(save());
    const lock = await formMsg(view);
    expect(lock).toHaveAttribute('role', 'alert');
    expect(lock.querySelector('.plain-text')).toHaveTextContent('Too many attempts – try again in 15 min.');
    expect(lock.querySelector('.sr-only')).toHaveTextContent('Too many attempts. Entry is locked for a moment.');
    const pw2 = view.getByLabelText('Confirm password');
    expect(pw2.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pw2).not.toBeDisabled();
    expect(pw2).toHaveValue('New-password-1');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    vi.advanceTimersByTime(900_000);
    await vi.waitFor(() => expect(view.container.querySelector('#si-form-msg')).toBeNull());
    expect(save()).toHaveAttribute('aria-disabled', 'false');
  });

  it('says "Something went wrong" under the fields after an unexpected answer', async () => {
    const view = atNewPw({ [`POST auth/password/reset/${TOKEN}`]: [{ status: 500, body: { error: 'internal' } }] });
    await fillNewPw();
    await fireEvent.click(save());
    expect(await formMsg(view)).toHaveTextContent('Something went wrong. Please try again.');
    await type('Confirm password', 'New-password-1');
    expect(view.container.querySelector('#si-form-msg')).toBeNull();
  });

  it('saves with a spinner and shows "No connection" without an answer, the passwords kept', async () => {
    let answer: () => void = () => undefined;
    const view = atNewPw({
      [`POST auth/password/reset/${TOKEN}`]: [
        () => new Promise<{ status: number }>((_, reject) => (answer = () => reject(new TypeError('offline')))),
      ],
    });
    await fillNewPw();
    await fireEvent.click(save());
    expect(view.getByRole('button', { name: 'Saving …' })).toHaveAttribute('aria-busy', 'true');
    answer();
    expect(await view.findByRole('alertdialog')).toBeInTheDocument();
    expect(view.getByLabelText('New password', { selector: 'input' })).toHaveValue('New-password-1');
    expect(view.getByLabelText('Confirm password', { selector: 'input' })).toHaveValue('New-password-1');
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
    expect(view.getByText(m.login_done_text())).toBeInTheDocument();
    expect(view.getByText('You’ve been signed out on all devices.')).toBeInTheDocument();
    expect(view.container.querySelector('.tile.ok')).not.toBeNull();
    expect(session.user).toBeNull();
    // Guest afterwards: the theme switches only in the browser again.
    expect(prefs.remote).toBe(false);
    expect(view.saves().map((c) => [c.path, c.body])).toEqual([
      [`auth/password/reset/${TOKEN}`, { password: 'New-password-1' }],
    ]);
    const go = view.getByRole('link', { name: 'Go to sign-in' });
    expect(go).toHaveAttribute('href', '/login');
    await fireEvent.click(go);
    expect(view.navigate).toHaveBeenCalledWith('login');
    // The sign-in starts over with the address.
    expect(view.getByLabelText('Email address')).toHaveValue('');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Email address')));
  });

  it('shows the chip also when no other session ended', async () => {
    const view = atNewPw({ [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 0 } }] });
    await fillNewPw();
    await fireEvent.click(save());
    await view.findByRole('heading', { name: 'Password changed' });
    expect(view.getByText('You’ve been signed out on all devices.')).toBeInTheDocument();
  });

  it('centres the content on mobile with "Go to sign-in" in the bottom bar', async () => {
    await onPhone(async () => {
      const view = atNewPw({ [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 1 } }] });
      await fillNewPw();
      await fireEvent.click(save());
      await view.findByRole('heading', { name: 'Password changed' });
      expect(view.container.querySelector('.card.mid')).not.toBeNull();
      expect(view.getByRole('link', { name: 'Go to sign-in' }).closest('nav.bottom')).not.toBeNull();
    });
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
    expect(guest.title).toBe('Link invalid · Roedy Hub');
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    expect(view.getByText(m.login_link_bad_text())).toBeInTheDocument();
    expect(view.container.querySelector('.tile.bad')).not.toBeNull();
    const again = view.getByRole('link', { name: 'Request a new link' });
    expect(again).toHaveAttribute('href', '/login/forgot');
    await fireEvent.click(again);
    expect(view.navigate).toHaveBeenCalledWith('forgot');
    expect(view.getByRole('heading', { name: 'Reset password' })).toBeInTheDocument();
    expect(view.getByLabelText('Email address')).toHaveValue('');
  });

  it('leaves a click with a modifier key to the browser, with "next" in the address', async () => {
    page.url = new URL(`http://localhost/login/reset/${TOKEN}?next=%2Fmail%2F`);
    const view = atNewPw({}, { status: 422, body: { error: 'invalid_token' } });
    const again = await view.findByRole('link', { name: 'Request a new link' });
    expect(again).toHaveAttribute('href', '/login/forgot?next=%2Fmail%2F');
    expect(await ctrlClick(again)).toBe(false);
    expect(view.navigate).not.toHaveBeenCalled();
    expect(view.getByRole('heading', { name: 'Link expired or invalid' })).toBeInTheDocument();
  });

  it('goes back to sign-in with the identifier kept, the focus in the password', async () => {
    mockApi({ [`GET auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }] });
    const view = show();
    await type('Email address', 'max@example.net');
    await view.rerender({ route: { kind: 'newpw', token: TOKEN } });
    await view.findByRole('heading', { name: 'Link expired or invalid' });
    await fireEvent.click(view.getByRole('button', { name: 'Back to sign-in' }));
    expect(view.navigate).toHaveBeenLastCalledWith('login');
    // With an address the password step of the sign-in.
    expect(view.container.querySelector('.acct')).toHaveTextContent('max@example.net');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByLabelText('Password')));
  });
});
