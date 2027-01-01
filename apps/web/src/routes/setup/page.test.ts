// Taken over from Roedy Mail (`apps/web/src/routes/setup/page.test.ts`).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { network, ui } from '@roedy/ui';
import { sessionOf } from '#lib/test/session.ts';
import Page from './+page.svelte';
import { guest } from '#lib/state/guest.svelte.ts';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));

afterEach(() => {
  // The page first: its language and theme would otherwise go to the next test's session.
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  nav.goto.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  prefs.reset();
  ui.reset();
  sessionStorage.clear();
});

/** Types into a field (via its label). */
async function type(label: string | RegExp, value: string) {
  await fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

async function next(name: string | RegExp = 'Continue') {
  await fireEvent.click(screen.getByRole('button', { name }));
}

/** Waits longer than an entered step does before it moves the focus. */
const pastFocus = () => new Promise((resolve) => setTimeout(resolve, 60));

type Routes = Parameters<typeof mockApi>[0];

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const URI = `otpauth://totp/Roedy%20Mail:anna%40example.com?secret=${SECRET}&issuer=Roedy%20Mail`;
const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-${String(1000 + i)}`);
/** Answer of `setup/totp`. */
const KEY = { body: { secret: SECRET, uri: URI } };
/** Answer of `setup/totp/verify`. */
const VERIFIED = { body: { recovery_codes: CODES } };
/** Heading of step 4 (it never breaks inside a word). */
const MFA_TITLE = 'Multi-factor authentication';
/** The checkbox of step 5. */
const SAVED = 'I’ve saved the codes in a safe place';

const german = { locale: 'de' } as const;
/** The German words that lead through the steps, from the messages. */
const DE = {
  next: m.setup_next({}, german),
  token: m.setup_token_label({}, german),
  adminTitle: m.setup_admin_title({}, german),
  name: m.setup_name_label({}, german),
  email: m.setup_email_label({}, german),
  pw: m.setup_pw_label({}, german),
  pw2: m.setup_pw2_label({}, german),
  mfaTitle: m.setup_mfa_title({}, german),
  app: m.setup_app_label({}, german),
  authenticator: m.setup_review_app({}, german),
  code: m.invite_otp_label({}, german),
  codes: m.setup_step_codes({}, german),
  saved: m.invite_saved({}, german),
};
/** The document's title of a step in German, and the label of its bars. */
const germanDoc = (step: string) => m.setup_doc_title({ step }, german);
const germanStep = (n: number) => m.setup_step({ n }, german);

/** Opens the wizard at the administrator step (via the token step); `routes` answer the later requests. */
async function atAdmin(routes: Routes = {}) {
  mockApi({ 'POST setup/token': [{ body: {} }], ...routes });
  const view = render(Page);
  // After the focus of entering step 1 (40 ms), as a person would.
  await vi.waitFor(() => expect(view.getByLabelText('Setup token')).toHaveFocus());
  await type('Setup token', 'abcd-efgh-jklm');
  await next();
  await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
  return view;
}

/** Opens the wizard at the password step (via the token and administrator steps). */
async function atPassword(routes: Routes = {}) {
  const view = await atAdmin(routes);
  await type('Your name', 'Anna Becker');
  await type('Email address', 'anna@example.com');
  await next();
  await vi.waitFor(() => expect(view.getByLabelText(/^Password$/)).toHaveFocus());
  return view;
}

/**
 * Opens the wizard at the authenticator app (via the token, administrator and password steps, the app's name stored
 * before); the key is answered unless `routes` answer `setup/totp` themselves.
 */
async function atMfa(routes: Routes = {}, app = 'iPhone') {
  if (app) sessionStorage.setItem('roedy.hub.setup.app', app);
  const view = await atPassword({ 'POST setup/totp': [KEY], ...routes });
  await type(/^Password$/, 'Safe-enough1');
  await type('Confirm password', 'Safe-enough1');
  await next();
  expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
  return view;
}

/** Opens the wizard at the recovery codes (via the steps before them, the code confirmed). */
async function atCodes() {
  const view = await atMfa({ 'POST setup/totp/verify': [VERIFIED] });
  // Enabled once the key is there (the focus is checked without fake timers, which also hold back Svelte's updates).
  await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
  await type('Verification code', '123456');
  await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
  await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
  return view;
}

/** Opens the wizard at the review step (via the steps before it, the code confirmed, the codes saved). */
async function atReview() {
  const view = await atCodes();
  await fireEvent.click(view.getByRole('checkbox', { name: SAVED }));
  await next();
  await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
  expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?');
  return view;
}

describe('Setup page', () => {
  it('shows the token step with brand, terminal, progress and document title', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = render(Page);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set up Roedy Hub');
    expect(view.getByText('Roedy Hub')).toBeInTheDocument();
    expect(view.getByRole('img', { name: 'Step 1 of 6' })).toBeInTheDocument();
    expect(guest.title).toBe('Setup token · Setup');
    // The first step: no "Back".
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
    // One line of text with its spaces (a selection copies the command as it is).
    expect(view.container.querySelector('.cmd-parts')?.textContent).toBe(
      'docker logs roedy-hub 2>&1 | grep Setup-Token',
    );
    expect(view.getByText('Setup-Token:')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Copy: docker logs roedy-hub 2>&1 | grep Setup-Token' }));
    expect(writeText).toHaveBeenCalledWith('docker logs roedy-hub 2>&1 | grep Setup-Token');
    expect(view.getByRole('button', { name: /^Copied:/ })).toBeInTheDocument();
  });

  it('shows a dark terminal in the dark theme, programs in the accent of the stylesheet', () => {
    sessionStorage.setItem('roedy.hub.setup.dark', '1');
    const view = render(Page);
    const term = view.container.querySelector<HTMLElement>('.term')!;
    expect(term).not.toHaveClass('light');
    expect(term.style.getPropertyValue('--t-bg')).toBe('#1b1612');
    // The accent reaches 4.5 : 1 on the terminal as it is: nothing computed on the element.
    expect(term.style.getPropertyValue('--t-prog')).toBe('');
    const progs = [...view.container.querySelectorAll('.cmd-parts .prog')].map((p) => p.textContent);
    expect(progs).toEqual(['docker', 'grep']);
  });

  it('shows a light card in the light theme, programs in --deep and "Setup-Token" in Sage’s --deep', () => {
    sessionStorage.setItem('roedy.hub.setup.dark', '0');
    const view = render(Page);
    const term = view.container.querySelector<HTMLElement>('.term')!;
    expect(term).toHaveClass('light');
    // Background and program colour come from the stylesheet (--surface2, --deep), not from the dark terminal.
    expect(term.style.getPropertyValue('--t-bg')).toBe('');
    expect(term.style.getPropertyValue('--t-prog')).toBe('');
    expect(term.style.getPropertyValue('--sage-deep')).toBe('color-mix(in oklab, #94c48d 52%, #2b1405)');
  });

  it('keeps the log lines in English in German', () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    const view = render(Page);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(
      m.setup_token_title({ app: 'Roedy Hub' }, german),
    );
    expect(guest.title).toBe(germanDoc(m.setup_step_token({}, german)));
    expect(view.getByText('[setup] Not set up yet')).toBeInTheDocument();
    const copy = `${m.setup_copy({}, german)}: docker logs roedy-hub 2>&1 | grep Setup-Token`;
    expect(view.getByRole('button', { name: copy })).toBeInTheDocument();
  });

  it('shows “Copied” only if copying worked, otherwise “Couldn’t copy.”', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    const view = render(Page);
    await fireEvent.click(view.getByRole('button', { name: /^Copy:/ }));
    expect(execCommand).toHaveBeenCalledWith('copy');
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true }));
    expect(view.queryByRole('button', { name: /^Copied:/ })).toBeNull();
    execCommand.mockReturnValue(true);
    await fireEvent.click(view.getByRole('button', { name: /^Copy:/ }));
    await vi.waitFor(() => expect(view.getByRole('button', { name: /^Copied:/ })).toBeInTheDocument());
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('applies the stored language and theme only in the browser', () => {
    sessionStorage.setItem('roedy.hub.setup.dark', '1');
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    const { calls } = mockApi({});
    render(Page);
    expect(prefs.values.mode).toBe('dark');
    expect(prefs.values.lang).toBe('de');
    expect(calls).toHaveLength(0);
  });

  it('switches language and theme with the buttons of the frame and keeps them in the session', async () => {
    mockApi({});
    const view = render(Page);
    // English with the browser's language: the button shows "EN" and names the switch in German (its visible code
    // is part of the name).
    const lang = view.getByRole('button', { name: 'EN Auf Deutsch umstellen' });
    expect(lang.querySelector('.sr-only')).toHaveAttribute('lang', 'de');
    expect(lang).toHaveAttribute('title', 'Auf Deutsch umstellen');
    await fireEvent.click(lang);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Roedy Hub einrichten');
    expect(sessionStorage.getItem('roedy.hub.setup.lang')).toBe('de');
    const back = view.getByRole('button', { name: 'DE Switch to English' });
    expect(back.querySelector('.sr-only')).toHaveAttribute('lang', 'en');
    // The theme button shows the theme it switches to.
    const dark = prefs.values.mode === 'dark' || (prefs.values.mode === null && ui.dark);
    await fireEvent.click(view.getByRole('button', { name: dark ? 'Helles Design' : 'Dunkles Design' }));
    expect(sessionStorage.getItem('roedy.hub.setup.dark')).toBe(dark ? '0' : '1');
    await fireEvent.click(back);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set up Roedy Hub');
  });

  it('goes back keeping the values; Enter on the heading continues', async () => {
    mockApi({ 'POST setup/token': [{ body: {} }] });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
    await type('Your name', 'Anna Becker');
    await type('Email address', 'anna@example.com');
    await fireEvent.keyDown(view.getByRole('heading', { level: 1 }), { key: 'Enter' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set password');
    expect(guest.title).toBe('Password · Setup');
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator');
    expect(view.getByLabelText('Your name')).toHaveValue('Anna Becker');
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByLabelText('Setup token')).toHaveValue('ABCD-EFGH-JKLM');
    expect(sessionStorage.getItem('roedy.hub.setup.name')).toBe('Anna Becker');
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('shows "No connection" without an answer and closes on the first answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi({
      'POST setup/token': [],
      'GET public/config': [{ body: { setup_required: true } }],
    });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    const field = view.getByLabelText('Setup token');
    field.focus();
    await next();
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog).toHaveAccessibleDescription(
      'Check your internet connection. Setup continues as soon as you’re back online. Your details are kept.',
    );
    expect(view.getByText('Trying again in 5 seconds')).toBeInTheDocument();
    const retry = within(dialog).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    // The step behind it is hidden from screen readers; Tab stays on the button.
    expect(view.container.querySelector('[aria-hidden="true"] form')).not.toBeNull();
    await fireEvent.keyDown(retry, { key: 'Tab' });
    expect(retry).toHaveFocus();
    // The window is online again: an attempt at once, the answer closes the message.
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(field).toHaveValue('ABCD-EFGH-JKLM');
    expect(field).toHaveFocus();
    expect(view.container.querySelector('[aria-hidden="true"] form')).toBeNull();
  });

  it('retries after the setup status hung at start, then enters the step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    session.status = 'error';
    session.failure = 'offline';
    const config = {
      setup_required: true,
    };
    let call = 0;
    const fetch = vi.fn((_input: string, init: RequestInit = {}) => {
      call += 1;
      // The first attempt hangs until its deadline, the second gets the status.
      if (call === 1)
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('No answer', 'TimeoutError')));
        });
      return Promise.resolve(new Response(JSON.stringify(config), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetch);
    const view = render(Page);
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    // First attempt after 5 s; it hangs and ends after 10 s without an answer.
    await vi.advanceTimersByTimeAsync(5_000 + 10_000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(view.getByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    expect(view.getByText('Trying again in 10 seconds')).toBeInTheDocument();
    // The next attempt starts a new load and gets the answer.
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.status).toBe('ready');
    await vi.waitFor(() => expect(view.getByLabelText('Setup token')).toHaveFocus());
  });

  it('shows "No connection" on the offline event', async () => {
    mockApi({});
    const view = render(Page);
    window.dispatchEvent(new Event('offline'));
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    expect(ui.toast).toBeNull();
  });

  it('shows "No connection" when a request beside the page gets no answer', async () => {
    mockApi({ 'GET public/config': [{ body: { setup_required: true } }] });
    const view = render(Page);
    network.record(location.origin, false);
    await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it('opens with "No connection" after the status had loaded; the field has the focus after it', async () => {
    mockApi({ 'GET public/config': [{ body: { setup_required: true } }] });
    network.record(location.origin, false);
    const view = render(Page);
    const retry = await view.findByRole('button', { name: 'Try now' });
    await pastFocus();
    expect(retry).toHaveFocus();
    await fireEvent.click(retry);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await vi.waitFor(() => expect(view.getByLabelText('Setup token')).toHaveFocus());
  });

  it('moves on behind "No connection"; the next step has the focus after it', async () => {
    let answer = () => {};
    mockApi({
      'POST setup/token': [() => new Promise((done) => (answer = () => done({ body: {} })))],
      'GET public/config': [{ body: { setup_required: true } }],
    });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    view.getByRole('button', { name: 'Continue' }).focus();
    await next();
    // The window goes offline with the request on its way; its answer still arrives.
    window.dispatchEvent(new Event('offline'));
    const retry = await view.findByRole('button', { name: 'Try now' });
    answer();
    const name = await view.findByLabelText('Your name');
    await pastFocus();
    expect(retry).toHaveFocus();
    await fireEvent.click(retry);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await vi.waitFor(() => expect(name).toHaveFocus());
  });

  it('focuses the first field unless someone already chose another one', async () => {
    mockApi({ 'POST setup/token': [{ body: {} }] });
    vi.useFakeTimers();
    render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    // vi.waitFor advances the fake timers, also past the 40 ms.
    await vi.waitFor(() => expect(screen.getByLabelText('Your name')).toHaveFocus());
    await type('Your name', 'Anna Becker');
    await type('Email address', 'anna@example.com');

    // Step 2 comes immediately without a request; whoever moves to the second
    // field before the 40 ms are up stays there.
    await next();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Set password');
    screen.getByLabelText('Confirm password').focus();
    await vi.advanceTimersByTimeAsync(40);
    expect(screen.getByLabelText('Confirm password')).toHaveFocus();
  });

  it('shows a server error under the boxes, not as a toast', async () => {
    mockApi({ 'POST setup/token': [{ status: 500, body: { error: 'internal' } }] });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Something went wrong.'));
    // One plain sentence, no box.
    expect(view.getByRole('alert')).toHaveClass('plain');
    expect(view.getByLabelText('Setup token')).toHaveValue('ABCD-EFGH-JKLM');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'false');
    expect(ui.toast).toBeNull();
  });

  it('shows "Checking …" while the token is checked, the boxes read-only meanwhile', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({ 'POST setup/token': [() => new Promise((resolve) => (answer = resolve))] });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    const busy = view.getByRole('button', { name: 'Checking …' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByLabelText('Setup token')).toHaveAttribute('readonly');
    // A second Continue sends nothing more.
    await fireEvent.click(busy);
    expect(calls.filter((c) => c.path === 'setup/token')).toHaveLength(1);
    answer({ status: 200, body: {} });
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
  });

  it('reports a wrong token with the attempts left', async () => {
    mockApi({
      'POST setup/token': [
        { status: 422, body: { error: 'invalid_token', remaining: 4 } },
        { status: 422, body: { error: 'invalid_token', remaining: 1 } },
      ],
    });
    const view = render(Page);
    const input = view.getByLabelText('Setup token');
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Invalid token – 4 attempts left.'));
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Invalid token – 4 attempts left.');
    await next();
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Invalid token – 1 attempt left.'));
    await type('Setup token', 'abcd-efgh-jkl');
    expect(view.queryByRole('alert')).toBeNull();
    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('keeps the accepted token when coming back; editing makes it unaccepted', async () => {
    const { calls } = mockApi({ 'POST setup/token': [{ body: {} }] });
    const view = render(Page);
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByRole('status')).toHaveTextContent('Token accepted.');
    expect(view.getByLabelText('Setup token')).toHaveAccessibleDescription('Token accepted.');
    await next();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator');
    expect(calls).toHaveLength(1);
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    await type('Setup token', 'abcd-efgh-jkl');
    expect(view.queryByRole('status')).toBeNull();
  });

  it('shows the token in boxes, greys out Continue until complete, and locks', async () => {
    vi.useFakeTimers();
    const { calls } = mockApi({
      'POST setup/token': [{ status: 429, body: { error: 'rate_limited', retry_after: 12 } }],
    });
    const view = render(Page);
    const input = view.getByLabelText('Setup token');
    const cont = view.getByRole('button', { name: 'Continue' });
    await fireEvent.input(input, { target: { value: 'ab23' } });
    expect(input).toHaveValue('AB23');
    expect(input).not.toHaveAttribute('aria-describedby');
    // Rejected characters do not stay invisibly in the field.
    await fireEvent.input(input, { target: { value: 'AB23!' } });
    expect(input).toHaveValue('AB23');
    expect(cont).toHaveAttribute('aria-disabled', 'true');
    // Incomplete: no message, nothing sent; Enter on the heading moves the focus into the field.
    await fireEvent.keyDown(view.getByRole('heading', { level: 1 }), { key: 'Enter' });
    expect(input).toHaveFocus();
    await next();
    expect(view.queryByRole('alert')).toBeNull();
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(calls).toHaveLength(0);
    await fireEvent.input(input, { target: { value: 'Setup-Token: ab23-cd45-ef67' } });
    expect(input).toHaveValue('AB23-CD45-EF67');
    expect(cont).toHaveAttribute('aria-disabled', 'false');
    await next();
    // The time left in the sentence; it ticks, so screen readers hear the still sentence instead.
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Too many attempts – try again in 12 s.'));
    expect(input).toHaveAccessibleDescription(
      'Too many attempts. Entry is locked for a moment. Then you can try again.',
    );
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    expect(cont).toHaveAttribute('aria-disabled', 'true');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(view.getByRole('alert')).toHaveTextContent('try again in 10 s.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(view.queryByRole('alert')).toBeNull();
    expect(input).toBeEnabled();
  });

  it('leads through the steps and then signs in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { calls } = mockApi({
      'POST setup/token': [{ body: {} }],
      'POST setup/totp': [KEY],
      'POST setup/totp/verify': [VERIFIED, VERIFIED],
      'POST setup/complete': [{ status: 201, body: { user: {} } }],
      // The check that the server answers, then the session.
      'GET public/config': Array.from({ length: 2 }, () => ({
        body: {
          setup_required: false,
        },
      })),
      'GET session': [{ body: sessionOf({ id: '1', email: 'anna@example.com', name: 'Anna Becker', role: 'admin' }) }],
      'GET settings': [{ body: { version: 1, settings: {} } }],
    });
    sessionStorage.setItem('roedy.hub.setup.dark', '1');
    const view = render(Page);

    // 1: Token
    expect(view.getByRole('img', { name: 'Step 1 of 6' })).toBeInTheDocument();
    await type('Setup token', 'abcd-efgh-jklm');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
    expect(view.getByRole('img', { name: 'Step 2 of 6' })).toBeInTheDocument();

    // 2: administrator (incomplete: Continue greyed out, a click only moves to the empty field)
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'true');
    await next();
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByLabelText('Your name')).toHaveFocus();
    await type('Your name', 'Anna Becker');
    await type('Email address', 'anna@example.com');
    await next();

    // 3: password with the check card (Continue greyed out until all four chips are met)
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set password');
    expect(
      view.getByText('Choose a strong password for the administrator account. You’ll use it to sign in.'),
    ).toBeInTheDocument();
    const rules = view.getByRole('list', { name: 'Password requirements' });
    await type(/^Password$/, 'kurz');
    await next();
    expect(view.queryByRole('alert')).toBeNull();
    expect(within(rules).getAllByText(': not met yet')).toHaveLength(4);
    await type(/^Password$/, 'Safe-enough1');
    expect(within(rules).getAllByText(': met')).toHaveLength(3);
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'true');
    await type('Confirm password', 'Safe-enough1');
    expect(within(rules).getAllByText(': met')).toHaveLength(4);
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'false');
    await next();

    // 4: authenticator app (the key from the setup API; the app's name first, the sixth digit confirms by itself)
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
    expect(view.getByRole('img', { name: 'Step 4 of 6' })).toBeInTheDocument();
    expect(guest.title).toBe('Authenticator app · Setup');
    await vi.waitFor(() => expect(view.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible());
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    const totp = calls.find((c) => c.path === 'setup/totp');
    expect(totp?.body).toEqual({ email: 'anna@example.com' });
    expect(totp?.headers['X-Setup-Token']).toBe('ABCD-EFGH-JKLM');
    await vi.waitFor(() => expect(view.getByLabelText('Name')).toHaveFocus());
    await type('Name', 'iPhone');
    await type('Verification code', '123 456');
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
    expect(calls.find((c) => c.path === 'setup/totp/verify')?.body).toEqual({ code: '123456', name: 'iPhone' });

    // 5: recovery codes from the confirmed code (no request of its own); reading them comes first, so the heading
    expect(view.getByRole('img', { name: 'Step 5 of 6' })).toBeInTheDocument();
    expect(guest.title).toBe('Recovery codes · Setup');
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
    const codes = view.getByRole('list', { name: 'Recovery codes' });
    expect(
      within(codes)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(CODES.map((c, i) => `${String(i + 1)} ${c}`));
    // Unticked: Continue (never greyed out) shows the error, shakes and moves to the checkbox.
    const saved = view.getByRole('checkbox', { name: SAVED });
    expect(saved).toHaveAttribute('aria-checked', 'false');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'false');
    await next();
    expect(view.getByRole('alert')).toHaveTextContent('Confirm that you’ve saved the codes.');
    await vi.waitFor(() => expect(saved).toHaveFocus());
    expect(saved).toHaveAttribute('aria-invalid', 'true');
    expect(saved).toHaveAttribute('aria-describedby', 'su-saved-err');
    // Ticking clears the error; then Continue opens the review.
    await fireEvent.click(saved);
    expect(saved).toHaveAttribute('aria-checked', 'true');
    expect(saved).toHaveAttribute('aria-invalid', 'false');
    expect(view.queryByRole('alert')).toBeNull();
    await next();

    // 6: summary and completion
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?'));
    expect(view.getByRole('img', { name: 'Step 6 of 6' })).toBeInTheDocument();
    expect(guest.title).toBe('Review · Setup');
    const summary = view.getByRole('list', { name: 'Your details' });
    const rows = within(summary).getAllByRole('listitem');
    // (The page renders at mobile width here: "Change" is a pencil with its label.)
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Setup token ABCD-EFGH-JKLM',
      'AB Administrator Anna Becker',
      'Email address anna@example.com',
      'Password ••••••••••',
      'Authenticator app iPhone',
      'Recovery codes 10 codes saved',
    ]);
    expect(summary).not.toHaveTextContent('Safe-enough1');
    // No note on what comes next (canvas, 2026-12-10): nothing follows the summary.
    expect(summary.nextElementSibling).toBeNull();
    // No field in the summary: the focus moves to its heading.
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
    // Focus order: Change × 6, Back, Finish setup.
    const order = [
      ...view.container.querySelectorAll<HTMLElement>('form button:not([tabindex="-1"]), .bottom button'),
    ].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
    expect(order).toEqual([
      'Change Setup token',
      'Change Administrator',
      'Change Email address',
      'Change Password',
      'Change Authenticator app',
      'Change Recovery codes',
      'Back',
      'Finish setup',
    ]);
    // "Change" walks forward again through the following steps; the accepted token needs no new check.
    await fireEvent.click(view.getByRole('button', { name: 'Change Setup token' }));
    expect(view.getByLabelText('Setup token')).toHaveValue('ABCD-EFGH-JKLM');
    expect(view.getByRole('status')).toHaveTextContent('Token accepted.');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
    expect(calls.filter((c) => c.path === 'setup/token')).toHaveLength(1);
    await next();
    // On through 3 again: both passwords are still there.
    expect(view.getByLabelText('Confirm password')).toHaveValue('Safe-enough1');
    await next();
    // On step 4 the same key without a new request; the name stays, the code is entered again (no skipping).
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    expect(view.getByLabelText('Name')).toHaveValue('iPhone');
    expect(view.getByLabelText('Verification code')).toHaveValue('');
    await type('Verification code', '654321');
    // Step 5 again: the same codes, the box still ticked.
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
    expect(view.getByRole('checkbox', { name: SAVED })).toHaveAttribute('aria-checked', 'true');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?'));
    expect(calls.filter((c) => c.path === 'setup/totp')).toHaveLength(1);
    // Enter on the heading finishes: "Setting up …" stays until the home page is there (no done screen).
    await fireEvent.keyDown(view.getByRole('heading', { level: 1 }), { key: 'Enter' });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
    expect(view.getByRole('button', { name: 'Setting up …' })).toHaveAttribute('aria-busy', 'true');
    const complete = calls.find((c) => c.path === 'setup/complete');
    expect(complete?.headers['X-Setup-Token']).toBe('ABCD-EFGH-JKLM');
    expect(complete?.body).toEqual({
      name: 'Anna Becker',
      email: 'anna@example.com',
      password: 'Safe-enough1',
      settings: { lang: 'system', mode: 'dark' },
    });
    // The session keys go; the look stays applied.
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('roedy.hub.setup.'))).toEqual([]);
    expect(prefs.values.mode).toBe('dark');
    expect(session.authed).toBe(true);
    expect(ui.toast).toMatchObject({ text: 'Roedy Hub is set up.' });
    // The layout keeps the setup until the home page is there.
    expect(guest.setupLeaving).toBe(true);
    expect(calls.map((c) => c.path)).toContain('settings');
  });
});

describe('Step 4: authenticator app', () => {
  /** The code field. */
  const otp = () => screen.getByLabelText('Verification code');

  it('shows the QR code and the key in groups of four; Copy key copies it without spaces', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = await atMfa();
    expect(view.getByRole('img', { name: 'Step 4 of 6' })).toBeInTheDocument();
    expect(guest.title).toBe('Authenticator app · Setup');
    const qr = await view.findByRole('img', { name: 'QR code for the authenticator app' });
    expect(qr.querySelector('svg path')?.getAttribute('d')).toMatch(/^M\d/);
    expect(view.getByText('Or enter the key manually')).toBeInTheDocument();
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    // The code field gets the focus once the key is there.
    await vi.waitFor(() => expect(otp()).toHaveFocus());
    expect(otp()).toHaveAttribute('autocomplete', 'one-time-code');
    expect(otp()).toHaveAttribute('inputmode', 'numeric');
    expect(otp()).toHaveAttribute('name', 'otp');
    expect(view.getByLabelText('Name')).toHaveValue('iPhone');
    // Focus order: Copy key → name → code field → Back → Confirm.
    const order = [
      ...view.container.querySelectorAll<HTMLElement>('form button, form input:not([hidden]), .bottom button'),
    ]
      .filter((el) => el.tabIndex >= 0)
      .map((el) => el.getAttribute('aria-label') || el.id || el.textContent?.trim());
    expect(order).toEqual(['Copy key', 'su-app', 'su-otp', 'Back', 'Confirm']);
    // Confirm is never greyed out for an incomplete code.
    expect(view.getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'false');
    await fireEvent.click(view.getByRole('button', { name: 'Copy key' }));
    expect(writeText).toHaveBeenCalledWith(SECRET);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Copied' })).toBeInTheDocument());
    expect(JSON.stringify(sessionStorage)).not.toContain(SECRET);
  });

  it('shows "Creating the key …" in the box while the key is being created; the field and Confirm are locked, Back is not', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const view = await atMfa({ 'POST setup/totp': [() => new Promise((resolve) => (answer = resolve))] });
    expect(view.getByRole('status')).toHaveTextContent('Creating the key …');
    expect(view.container.querySelector('.wait')).toHaveAttribute('aria-busy', 'true');
    expect(view.container.querySelector('.wait')).toHaveTextContent('Creating the key …');
    // The layer with the QR code keeps the box's size, invisible and out of reach.
    expect(view.queryByRole('img', { name: 'QR code for the authenticator app' })).toBeNull();
    expect(view.container.querySelector('.ready')).toHaveClass('off');
    expect(view.container.querySelector('.ready')).toHaveAttribute('aria-hidden', 'true');
    expect(otp()).toBeDisabled();
    expect(view.getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('button', { name: 'Back' })).not.toHaveAttribute('aria-disabled', 'true');
    // The heading has the focus meanwhile, the code field once the key is there.
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
    answer(KEY);
    await vi.waitFor(() => expect(otp()).toHaveFocus());
    expect(view.getByRole('status')).toHaveTextContent('');
    expect(view.container.querySelector('.wait')).toBeNull();
    expect(view.container.querySelector('.ready')).not.toHaveClass('off');
  });

  it('leaves the focus on Back when the key arrives after a Tab there', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const view = await atMfa({ 'POST setup/totp': [() => new Promise((resolve) => (answer = resolve))] });
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
    const back = view.getByRole('button', { name: 'Back' });
    back.focus();
    answer(KEY);
    await vi.waitFor(() => expect(view.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible());
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(back).toHaveFocus();
  });

  it('shows "Something went wrong." with "Try again" when the key was not created', async () => {
    const view = await atMfa({ 'POST setup/totp': [{ status: 500, body: {} }, KEY] });
    const alert = await view.findByRole('alert');
    expect(alert).toHaveAttribute('id', 'su-key-alert');
    expect(alert).toHaveTextContent('Something went wrong.');
    expect(alert).toHaveTextContent('The key couldn’t be created. Details are in the container log.');
    // In the box: the dashed tile in the QR code's place (not on mobile).
    expect(view.container.querySelector('.auth .fail')).toBe(alert);
    expect(otp()).toBeDisabled();
    expect(view.getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'true');
    const retry = view.getByRole('button', { name: 'Try again' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    await fireEvent.click(retry);
    expect(view.getByRole('status')).toHaveTextContent('Creating the key …');
    await vi.waitFor(() => expect(view.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible());
    await vi.waitFor(() => expect(otp()).toHaveFocus());
  });

  it('leaves the focus in the empty app name when the key fails at once', async () => {
    const view = await atMfa({ 'POST setup/totp': [{ status: 500, body: {} }] }, '');
    await view.findByRole('alert');
    await vi.waitFor(() => expect(view.getByLabelText('Name')).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(view.getByLabelText('Name')).toHaveFocus();
  });

  it('asks for all six digits, shows a wrong code and a server error', async () => {
    const view = await atMfa({
      'POST setup/totp/verify': [
        { status: 422, body: { error: 'invalid_code', remaining: 4 } },
        { status: 502, body: {} },
      ],
    });
    await vi.waitFor(() => expect(otp()).toHaveFocus());
    await type('Verification code', '1a2');
    expect(otp()).toHaveValue('12');
    await next('Confirm');
    expect(view.getByRole('alert')).toHaveTextContent('Please enter all 6 digits.');
    expect(view.getByRole('alert')).toHaveAttribute('id', 'su-otp-err');
    expect(otp()).toHaveAttribute('aria-invalid', 'true');
    expect(otp()).toHaveAttribute('aria-describedby', 'su-otp-err');
    // Any edit clears it; the sixth digit confirms by itself.
    await type('Verification code', '12345');
    expect(view.queryByRole('alert')).toBeNull();
    expect(otp()).toHaveAttribute('aria-invalid', 'false');
    await type('Verification code', '123456');
    const alert = await view.findByRole('alert');
    expect(alert).toHaveAttribute('id', 'su-code-alert');
    expect(alert).toHaveTextContent('Invalid code – 4 attempts left.');
    // Under the code boxes, as on the setup token step.
    expect(otp().compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(otp()).toHaveValue('');
    expect(otp()).toHaveAttribute('aria-describedby', 'su-code-alert');
    expect(otp()).toHaveAttribute('aria-invalid', 'true');
    expect(view.container.querySelectorAll('.box.bad')).toHaveLength(6);
    await type('Verification code', '6');
    expect(view.queryByRole('alert')).toBeNull();
    // A server error keeps the code in the boxes.
    await type('Verification code', '654321');
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Something went wrong.'));
    expect(otp()).toHaveValue('654321');
    expect(view.container.querySelector('.boxes')?.textContent?.replace(/\s/g, '')).toBe('654321');
    await vi.waitFor(() => expect(otp()).toHaveFocus());
  });

  it('shows "Checking …" while the code is checked; the field is read-only and Back locked meanwhile', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    const view = await atMfa({ 'POST setup/totp/verify': [() => new Promise((resolve) => (answer = resolve))] });
    await vi.waitFor(() => expect(otp()).toBeEnabled());
    await type('Verification code', '123456');
    const busy = view.getByRole('button', { name: 'Checking …' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(otp()).toHaveAttribute('readonly');
    expect(view.getByLabelText('Name')).toHaveAttribute('readonly');
    const back = view.getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(back);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
    answer({ status: 200, ...VERIFIED });
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
  });

  it('locks the field after too many codes with a countdown, then releases it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atMfa({
      'POST setup/totp/verify': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await vi.waitFor(() => expect(otp()).toBeEnabled());
    await type('Verification code', '123456');
    await vi.waitFor(() =>
      expect(view.getByRole('alert')).toHaveTextContent('Too many attempts – try again in 15 min.'),
    );
    // The ticking sentence is hidden from screen readers; they hear the still one.
    expect(otp()).toHaveAccessibleDescription('Too many attempts. Try again in 15 minutes.');
    expect(otp()).toBeDisabled();
    expect(otp()).toHaveValue('');
    // Not marked invalid while locked, but described by the message.
    expect(otp()).toHaveAttribute('aria-invalid', 'false');
    expect(otp()).toHaveAttribute('aria-describedby', 'su-code-alert');
    expect(view.getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'true');
    await vi.advanceTimersByTimeAsync(860_000);
    // The clock runs on during the test: on a busy machine a few seconds have passed by now.
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(/try again in (3\d|40) s\./));
    await vi.advanceTimersByTimeAsync(40_000);
    await vi.waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    await vi.waitFor(() => expect(otp()).toBeEnabled());
    expect(view.getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('returns to the locked token when that is locked while the key is asked for: no lock of the key’s own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atPassword({
      'POST setup/totp': [{ status: 429, body: { error: 'rate_limited', retry_after: 30 } }],
    });
    await type(/^Password$/, 'Safe-enough1');
    await type('Confirm password', 'Safe-enough1');
    await next();
    const input = await view.findByLabelText('Setup token');
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    expect(view.getByRole('alert')).toHaveTextContent('Too many attempts – try again in 30 s.');
  });

  it('asks again for a key that got no answer once the server answers', async () => {
    sessionStorage.setItem('roedy.hub.setup.app', 'iPhone');
    const view = await atPassword({
      'POST setup/totp': [() => Promise.reject(new TypeError('Failed to fetch')), KEY],
      'GET public/config': [{ body: { setup_required: true } }],
    });
    await type(/^Password$/, 'Safe-enough1');
    await type('Confirm password', 'Safe-enough1');
    await next();
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    // The message is there before the step has heard that its request failed; no event comes in between.
    await new Promise((resolve) => setTimeout(resolve));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await vi.waitFor(() => expect(view.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible());
    await vi.waitFor(() => expect(otp()).toHaveFocus());
  });

  it('speaks German', async () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    mockApi({ 'POST setup/token': [{ body: {} }], 'POST setup/totp': [KEY] });
    const view = render(Page);
    await type(DE.token, 'abcd-efgh-jklm');
    await next(DE.next);
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.adminTitle));
    await type(DE.name, 'Anna Becker');
    await type(DE.email, 'anna@example.com');
    await next(DE.next);
    await type(DE.pw, 'Safe-enough1');
    await type(DE.pw2, 'Safe-enough1');
    await next(DE.next);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.mfaTitle);
    expect(view.getByRole('img', { name: germanStep(4) })).toBeInTheDocument();
    expect(guest.title).toBe(germanDoc(DE.authenticator));
    expect(view.getByText(m.setup_mfa_intro({}, german))).toBeInTheDocument();
    await vi.waitFor(() => expect(view.getByRole('img', { name: m.invite_qr_label({}, german) })).toBeVisible());
    expect(view.getByText(m.invite_key_manual({}, german))).toBeInTheDocument();
    expect(view.getByRole('button', { name: m.invite_key_copy({}, german) })).toBeInTheDocument();
    expect(view.getByLabelText(DE.code)).toBeInTheDocument();
    expect(view.getByLabelText(DE.app)).toHaveAttribute('placeholder', m.setup_app_placeholder({}, german));
    // Without a name: its message first, the code stays.
    await next(m.login_confirm({}, german));
    expect(view.getByRole('alert')).toHaveTextContent(m.setup_app_empty({}, german));
    await type(DE.app, 'iPhone');
    await next(m.login_confirm({}, german));
    expect(view.getByRole('alert')).toHaveTextContent(m.invite_otp_short({}, german));
  });

  it('asks for the app’s name first, counts from 50 characters and shows invalid characters at once', async () => {
    const view = await atMfa({ 'POST setup/totp/verify': [VERIFIED] }, '');
    const name = view.getByLabelText('Name');
    // The name field while it is empty.
    await vi.waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute('aria-required', 'true');
    expect(name).toHaveAttribute('placeholder', 'e.g. iPhone');
    // The sixth digit without a name: its message, the shake, the focus back in the name field; the code stays.
    await type('Verification code', '123456');
    expect(view.getByRole('alert')).toHaveTextContent('Please enter a name.');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Please enter a name.');
    await vi.waitFor(() => expect(name).toHaveFocus());
    expect(otp()).toHaveValue('123456');
    await type('Name', 'iPhone (privat)');
    expect(view.getByRole('alert')).toHaveTextContent('Special characters aren’t allowed.');
    // The message follows a switch of the language.
    await fireEvent.click(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' }));
    expect(view.getByRole('alert')).toHaveTextContent('Sonderzeichen sind nicht erlaubt.');
    await fireEvent.click(view.getByRole('button', { name: 'DE Switch to English' }));
    const count = view.container.querySelector('#su-app-count')!;
    expect(count).not.toHaveClass('on');
    await type('Name', 'x'.repeat(50));
    expect(view.queryByRole('alert')).toBeNull();
    expect(count).toHaveClass('on');
    expect(count).toHaveTextContent('50 / 64');
    await type('Name', 'x'.repeat(70));
    expect(name).toHaveValue('x'.repeat(64));
    expect(count).toHaveClass('full');
    await type('Name', 'Annas iPhone 16');
    await next('Confirm');
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
    expect(sessionStorage.getItem('roedy.hub.setup.app')).toBe('Annas iPhone 16');
  });
});

describe('Step 5: recovery codes', () => {
  /** The heading of the step. */
  const heading = () => screen.getByRole('heading', { level: 1 });

  it('shows the ten codes; Copy copies them one per line, Download saves them as a file', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    // jsdom knows no blob URLs and would navigate when clicking the link.
    const blobs: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => {
        blobs.push(blob);
        return 'blob:codes';
      }),
      revokeObjectURL: vi.fn(),
    });
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const view = await atCodes();
    expect(heading()).toHaveTextContent('Recovery codes');
    expect(
      view.getByText(
        'Use these codes to sign in if you can’t access your authenticator app. Each code can only be used once.',
      ),
    ).toBeInTheDocument();
    const list = view.getByRole('list', { name: 'Recovery codes' });
    expect(list.tagName).toBe('OL');
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    // The numbers are not read out.
    expect(list.querySelector('li span')).toHaveAttribute('aria-hidden', 'true');
    // Focus order: Copy → Download → checkbox → Back → Continue.
    const order = [
      ...view.container.querySelectorAll<HTMLElement>('form button, form input:not([hidden]), .bottom button'),
    ]
      .filter((el) => el.tabIndex >= 0)
      .map((el) => el.getAttribute('aria-label') || el.textContent?.trim());
    expect(order).toEqual(['Copy: Recovery codes', 'Download', SAVED, 'Back', 'Continue']);

    await fireEvent.click(view.getByRole('button', { name: 'Copy: Recovery codes' }));
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    const copied = await view.findByRole('button', { name: 'Copied' });
    expect(copied).toHaveTextContent('Copied');

    await fireEvent.click(view.getByRole('button', { name: 'Download' }));
    expect(names).toEqual(['recovery-codes.txt']);
    expect(await blobs[0]?.text()).toBe(`Roedy Hub – Recovery codes\nanna@example.com\n\n${CODES.join('\n')}\n`);
    expect(JSON.stringify(sessionStorage)).not.toContain(CODES[0]);
    click.mockRestore();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  it('shows no “Copied” when copying failed', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    const view = await atCodes();
    await fireEvent.click(view.getByRole('button', { name: 'Copy: Recovery codes' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true }));
    expect(view.queryByRole('button', { name: 'Copied' })).toBeNull();
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('continues with Enter on the step, not on the checkbox; keeps codes and box on the way back', async () => {
    const view = await atCodes();
    const saved = view.getByRole('checkbox', { name: SAVED });
    // Enter on the checkbox is its own (a button): no Continue.
    await fireEvent.keyDown(saved, { key: 'Enter' });
    expect(view.queryByRole('alert')).toBeNull();
    // Enter on the heading continues: unticked, the error and the focus on the checkbox.
    await fireEvent.keyDown(heading(), { key: 'Enter' });
    expect(view.getByRole('alert')).toHaveTextContent('Confirm that you’ve saved the codes.');
    await vi.waitFor(() => expect(saved).toHaveFocus());
    // Unticking clears the error too.
    await fireEvent.click(saved);
    await fireEvent.click(saved);
    expect(view.queryByRole('alert')).toBeNull();
    await fireEvent.click(saved);
    await fireEvent.keyDown(heading(), { key: 'Enter' });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
    // Back from the review: the codes with the box ticked, the heading focused.
    await next('Back');
    expect(heading()).toHaveTextContent('Recovery codes');
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(view.getByRole('checkbox', { name: SAVED })).toHaveAttribute('aria-checked', 'true');
    // Back again: step 4 with the same key.
    await next('Back');
    expect(heading()).toHaveTextContent(MFA_TITLE);
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
  });

  it('speaks German', async () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    sessionStorage.setItem('roedy.hub.setup.app', 'iPhone');
    mockApi({ 'POST setup/token': [{ body: {} }], 'POST setup/totp': [KEY], 'POST setup/totp/verify': [VERIFIED] });
    const view = render(Page);
    await vi.waitFor(() => expect(view.getByLabelText(DE.token)).toHaveFocus());
    await type(DE.token, 'abcd-efgh-jklm');
    await next(DE.next);
    await vi.waitFor(() => expect(heading()).toHaveTextContent(DE.adminTitle));
    await type(DE.name, 'Anna Becker');
    await type(DE.email, 'anna@example.com');
    await next(DE.next);
    await type(DE.pw, 'Safe-enough1');
    await type(DE.pw2, 'Safe-enough1');
    await next(DE.next);
    await vi.waitFor(() => expect(view.getByLabelText(DE.code)).toHaveFocus());
    await type(DE.code, '123456');
    await vi.waitFor(() => expect(heading()).toHaveTextContent(m.setup_codes_title({}, german)));
    expect(view.getByRole('img', { name: germanStep(5) })).toBeInTheDocument();
    expect(guest.title).toBe(germanDoc(DE.codes));
    expect(view.getByText(m.setup_codes_intro({}, german))).toBeInTheDocument();
    expect(view.getByRole('list', { name: m.invite_codes_label({}, german) })).toBeInTheDocument();
    const copy = view.getByRole('button', { name: m.setup_codes_copy_label({}, german) });
    expect(copy).toHaveTextContent(m.invite_codes_copy({}, german));
    expect(view.getByRole('button', { name: m.invite_codes_download({}, german) })).toBeInTheDocument();
    await next(DE.next);
    expect(view.getByRole('alert')).toHaveTextContent(m.invite_saved_required({}, german));
    expect(view.getByRole('checkbox', { name: DE.saved })).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Step 6: review', () => {
  it('locks Back and "Change" while setting up and shows a server error under the summary', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    const view = await atReview();
    const { calls } = mockApi({
      'POST setup/complete': [{ status: 500, body: {} }, () => new Promise((resolve) => (answer = resolve))],
    });
    // The long label is set one step smaller where the pill is narrow.
    expect(view.getByRole('button', { name: 'Finish setup' })).toHaveClass('long');
    await next('Finish setup');
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent('Something went wrong.'));
    expect(view.getByRole('alert')).toHaveClass('plain');
    // Under the summary: no note on what comes next (canvas, 2026-12-10).
    const summary = view.getByRole('list', { name: 'Your details' });
    expect(summary.nextElementSibling).toBe(view.getByRole('alert'));
    expect(view.getByRole('alert')).toHaveAttribute('id', 'su-finish-err');
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?');

    // The next Finish removes the message; while it runs Back and "Change" are locked.
    await next('Finish setup');
    expect(view.queryByRole('alert')).toBeNull();
    const busy = view.getByRole('button', { name: 'Setting up …' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    const back = view.getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(back);
    await fireEvent.click(view.getByRole('button', { name: 'Change Administrator' }));
    expect(view.getByRole('button', { name: 'Change Administrator' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('list', { name: 'Your details' })).toHaveClass('busy');
    await fireEvent.click(busy);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?');
    expect(calls.filter((c) => c.path === 'setup/complete')).toHaveLength(2);
    answer({ status: 201, body: {} });
    // No done screen: "Setting up …" stays.
    await vi.waitFor(() => expect(sessionStorage.getItem('roedy.hub.setup.name')).toBeNull());
    expect(view.getByRole('button', { name: 'Setting up …', hidden: true })).toHaveAttribute('aria-busy', 'true');
  });

  it('leads "Change" on the authenticator app to step 4 with the same key, then on through step 5', async () => {
    const view = await atReview();
    const { calls } = mockApi({ 'POST setup/totp/verify': [VERIFIED] });
    const change = view.getByRole('button', { name: 'Change Authenticator app' });
    expect(change).toHaveAttribute('title', 'Change Authenticator app');
    await fireEvent.click(change);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
    expect(view.getByRole('img', { name: 'Step 4 of 6' })).toBeInTheDocument();
    // Only the name changes there, confirmed with a new code.
    await type('Name', 'Pixel');
    // The same QR code and key, an empty code field with the focus.
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    expect(view.getByLabelText('Verification code')).toHaveValue('');
    await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toHaveFocus());
    await type('Verification code', '654321');
    // Step 5: the same codes, the box as left.
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Recovery codes'));
    expect(view.getByRole('checkbox', { name: SAVED })).toHaveAttribute('aria-checked', 'true');
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('All set?'));
    expect(calls.map((c) => c.path)).toEqual(['setup/totp/verify']);
    expect(calls[0]?.body).toEqual({ code: '654321', name: 'Pixel' });
    expect(view.getByRole('list', { name: 'Your details' })).toHaveTextContent('Authenticator app Pixel');
  });

  it('reloads to the sign-in when the setup was finished meanwhile', async () => {
    const view = await atReview();
    mockApi({
      'POST setup/complete': [{ status: 409, body: { error: 'setup_done' } }],
      'GET public/config': [
        {
          body: {
            setup_required: false,
          },
        },
      ],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    await next('Finish setup');
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(session.setupRequired).toBe(false);
    expect(session.authed).toBe(false);
    expect(guest.setupLeaving).toBe(false);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('signs in once the server answers again after "Finish setup"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atReview();
    const config = {
      body: {
        setup_required: false,
      },
    };
    const configs: { body: unknown }[] = [];
    mockApi({
      'POST setup/complete': [{ status: 201, body: {} }],
      'GET public/config': configs,
      'GET session': Array.from({ length: 3 }, () => ({
        body: sessionOf({ id: '1', email: 'anna@example.com', name: 'Anna Becker', role: 'admin' }),
      })),
      'GET settings': Array.from({ length: 2 }, () => ({ body: { version: 1, settings: {} } })),
    });
    await next('Finish setup');
    // No answer to the sign-in: "No connection" over the review with "Setting up …", no navigation.
    await view.findByRole('alertdialog', { name: 'No connection' });
    expect(nav.goto).not.toHaveBeenCalled();
    expect(view.container.querySelector('h1')).toHaveTextContent('All set?');
    // The server answers again: the sign-in goes on.
    configs.push(...Array.from({ length: 4 }, () => config));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
    expect(session.authed).toBe(true);
  });

  it('tries the home page again when it did not load', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    nav.goto.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'));
    const view = await atReview();
    const config = {
      body: {
        setup_required: false,
      },
    };
    const me = { body: sessionOf({ id: '1', email: 'anna@example.com', name: 'Anna Becker', role: 'admin' }) };
    mockApi({
      'POST setup/complete': [{ status: 201, body: {} }],
      'GET public/config': Array.from({ length: 6 }, () => config),
      'GET session': Array.from({ length: 4 }, () => me),
      'GET settings': Array.from({ length: 3 }, () => ({ body: { version: 1, settings: {} } })),
    });
    await next('Finish setup');
    // The review stays with "Setting up …" (no redirect to the home page), "No connection" offers the next attempt.
    await view.findByRole('alertdialog', { name: 'No connection' });
    expect(guest.setupLeaving).toBe(true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledTimes(2));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start', { replace: true });
  });

  it('does not navigate once the page has gone during the sign-in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await atReview();
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({
      'POST setup/complete': [{ status: 201, body: {} }],
      'GET public/config': [() => new Promise((resolve) => (answer = resolve))],
      'GET session': [{ body: sessionOf({ id: '1', email: 'anna@example.com', name: 'Anna Becker', role: 'admin' }) }],
      'GET settings': [{ body: { version: 1, settings: {} } }],
    });
    await next('Finish setup');
    await vi.waitFor(() => expect(guest.setupLeaving).toBe(true));
    view.unmount();
    expect(guest.setupLeaving).toBe(false);
    // The server answers with the signed-in session after all: the old page no longer navigates.
    answer({
      status: 200,
      body: {
        setup_required: false,
      },
    });
    await vi.waitFor(() => expect(session.authed).toBe(true));
    await vi.advanceTimersByTimeAsync(100);
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('shows "No connection" when Finish gets no answer', async () => {
    const view = await atReview();
    mockApi({});
    await next('Finish setup');
    await vi.waitFor(() => expect(view.getByRole('alertdialog')).toHaveTextContent('No connection'));
    // The step stays behind it as it was, no error under the summary.
    expect(view.container.querySelector('h1')).toHaveTextContent('All set?');
    expect(view.container.querySelector('#su-finish-err')).toBeNull();
  });

  it('speaks German, with the pencil for "Change" on narrow screens', async () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    mockApi({
      'POST setup/token': [{ body: {} }],
      'POST setup/totp': [KEY],
      'POST setup/totp/verify': [VERIFIED],
      'POST setup/complete': [{ status: 500, body: {} }],
    });
    const view = render(Page);
    await vi.waitFor(() => expect(view.getByLabelText(DE.token)).toHaveFocus());
    await type(DE.token, 'abcd-efgh-jklm');
    await next(DE.next);
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.adminTitle));
    await type(DE.name, 'Anna Becker');
    await type(DE.email, 'anna@example.com');
    await next(DE.next);
    await type(DE.pw, 'Safe-enough1');
    await type(DE.pw2, 'Safe-enough1');
    await next(DE.next);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.mfaTitle);
    await vi.waitFor(() => expect(view.getByLabelText(DE.app)).toHaveFocus());
    await type(DE.app, 'iPhone');
    await type(DE.code, '123456');
    await vi.waitFor(() => expect(view.getByRole('img', { name: germanStep(5) })).toBeInTheDocument());
    await fireEvent.click(view.getByRole('checkbox', { name: DE.saved }));
    await next(DE.next);
    await vi.waitFor(() =>
      expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.setup_review_title({}, german)),
    );
    expect(guest.title).toBe(germanDoc(m.setup_step_review({}, german)));
    const rows = within(view.getByRole('list', { name: m.setup_review_summary({}, german) })).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      `${m.setup_review_token({}, german)} ABCD-EFGH-JKLM`,
      `AB ${m.setup_review_admin({}, german)} Anna Becker`,
      `${m.setup_review_email({}, german)} anna@example.com`,
      `${m.setup_review_pw({}, german)} ••••••••••`,
      `${DE.authenticator} iPhone`,
      `${m.setup_review_codes({}, german)} ${m.setup_review_codes_value({}, german)}`,
    ]);
    // `@roedy/ui` words "Change"; it names its entry, for the mouse as well, and is a pencil on the phone.
    const change = within(rows[4]!).getByRole('button');
    expect(change.getAttribute('aria-label')).toContain(DE.authenticator);
    expect(change).toHaveAttribute('title', change.getAttribute('aria-label'));
    expect(change).toHaveTextContent(/^$/);
    await next(m.setup_finish({}, german));
    await vi.waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(m.setup_server_error({}, german)));
  });
});

describe('No connection', () => {
  it('shows the scene with the device, the broken line and the server, and a status panel counting down', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi({ 'GET public/config': [() => new Promise(() => {})] });
    const view = render(Page);
    window.dispatchEvent(new Event('offline'));
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog.querySelector('.pic')).toHaveAttribute('aria-hidden', 'true');
    expect(dialog.querySelector('.pic')).not.toHaveClass('busy');
    expect(within(dialog).getByText('Trying again in 5 seconds')).toBeInTheDocument();
    expect(dialog.querySelector<HTMLElement>('.fill')?.style.width).toBe('100%');
    // An attempt: the line runs, the bar sweeps, the button rests.
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(dialog.querySelector('.pic')).toHaveClass('busy'));
    expect(within(dialog).getByRole('button', { name: 'Checking the connection …' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(dialog.querySelector('.fill')).toHaveClass('sweep');
  });
});

describe('Step 2: administrator', () => {
  it('shows a live preview of the account with the initials', async () => {
    const view = await atAdmin();
    expect(guest.title).toBe('Administrator · Setup');
    await vi.waitFor(() => expect(view.getByLabelText('Your name')).toHaveFocus());
    const preview = view.container.querySelector<HTMLElement>('.acct');
    expect(preview).toHaveAttribute('aria-hidden', 'true');
    // Empty: a person icon and placeholders.
    expect(preview?.querySelector('.avatar-icon')).not.toBeNull();
    expect(preview?.querySelector('.who-name')).toHaveTextContent('Your name');
    expect(preview?.querySelector('.who-email')).toHaveTextContent('name@example.com');
    expect(preview).toHaveTextContent('Administrator');
    expect(preview).toHaveTextContent('Manage users');
    expect(preview).toHaveTextContent('Change settings');
    await type('Your name', 'anna maria becker');
    await type('Email address', 'anna@example.com');
    expect(preview?.querySelector('.avatar')).toHaveTextContent('AB');
    expect(preview?.querySelector('.who-name')).toHaveTextContent('anna maria becker');
    expect(preview?.querySelector('.who-email')).toHaveTextContent('anna@example.com');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('shows the invalid name at once and shakes on Enter', async () => {
    const view = await atAdmin();
    await type('Email address', 'anna@example.com');
    await type('Your name', 'Anna Becker (Admin 1)');
    // One plain line per problem: the digit and the brackets.
    const alert = view.getByRole('alert');
    expect([...alert.querySelectorAll('.plain')].map((l) => l.textContent?.trim())).toEqual([
      'Digits aren’t allowed.',
      'Special characters aren’t allowed.',
    ]);
    // A further problem adds a line: the card refits (its content key names every message).
    await type('Your name', 'Anna Becker 1');
    expect(view.getByRole('alert').querySelectorAll('.plain')).toHaveLength(1);
    await type('Your name', 'Anna Becker (Admin 1)');
    const name = view.getByLabelText('Your name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAttribute('aria-describedby', 'su-name-err');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'true');
    view.getByLabelText('Email address').focus();
    await fireEvent.keyDown(view.getByLabelText('Email address'), { key: 'Enter' });
    await vi.waitFor(() => expect(name).toHaveFocus());
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator');
    await type('Your name', 'Anna Becker');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('counts from 80 characters and stops at 100', async () => {
    const view = await atAdmin();
    const count = view.container.querySelector('#su-name-count');
    await type('Your name', 'a'.repeat(79));
    expect(count).not.toHaveClass('on');
    await type('Your name', 'a'.repeat(85));
    expect(count).toHaveClass('on');
    expect(count).toHaveTextContent('85 / 100');
    expect(count).not.toHaveClass('full');
    await type('Your name', 'a'.repeat(140));
    expect(view.getByLabelText('Your name')).toHaveValue('a'.repeat(100));
    expect(count).toHaveTextContent('100 / 100');
    expect(count).toHaveClass('full');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('shows the message for an invalid name kept from before (reload)', async () => {
    sessionStorage.setItem('roedy.hub.setup.name', 'Anna 1');
    sessionStorage.setItem('roedy.hub.setup.email', 'anna@example.com');
    const view = await atAdmin();
    expect(view.getByLabelText('Your name')).toHaveValue('Anna 1');
    expect(view.getByRole('alert')).toHaveTextContent('Digits aren’t allowed.');
    expect(view.getByLabelText('Your name')).toHaveAttribute('aria-invalid', 'true');
    // Back and forth keeps it too.
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    await next();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Create administrator'));
    expect(view.getByRole('alert')).toHaveTextContent('Digits aren’t allowed.');
  });

  it('moves Enter to an invalid address without a message', async () => {
    const view = await atAdmin();
    await type('Your name', 'Anna Becker');
    await type('Email address', 'anna@example');
    await fireEvent.keyDown(view.getByLabelText('Your name'), { key: 'Enter' });
    await vi.waitFor(() => expect(view.getByLabelText('Email address')).toHaveFocus());
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByLabelText('Email address')).toHaveAttribute('aria-invalid', 'false');
  });

  it('speaks German', async () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    mockApi({ 'POST setup/token': [{ body: {} }] });
    const view = render(Page);
    await vi.waitFor(() => expect(view.getByLabelText(DE.token)).toHaveFocus());
    await type(DE.token, 'abcd-efgh-jklm');
    await next(DE.next);
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.adminTitle));
    expect(guest.title).toBe(germanDoc(m.setup_step_admin({}, german)));
    expect(view.getByLabelText(DE.email)).toHaveAttribute('placeholder', m.setup_email_placeholder({}, german));
    await type(DE.name, 'Anna 1');
    expect(view.getByRole('alert')).toHaveTextContent(m.setup_name_digits({}, german));
  });
});

describe('Step 3: password', () => {
  it('shows the check card with strength and four chips, live while typing', async () => {
    const view = await atPassword();
    expect(guest.title).toBe('Password · Setup');
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Set password');
    const rules = view.getByRole('list', { name: 'Password requirements' });
    expect(
      within(rules)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.trim()),
    ).toEqual([
      'At least 10 characters: not met yet',
      'Upper- and lowercase letters: not met yet',
      'A number or special character: not met yet',
      'Passwords match: not met yet',
    ]);
    expect(view.getByText('Password strength')).toBeInTheDocument();
    const word = view.getByText('Not set yet');
    expect(word).toHaveAttribute('aria-live', 'polite');
    await type(/^Password$/, 'a');
    expect(word).toHaveTextContent('Weak');
    await type(/^Password$/, 'Abcdefghij');
    expect(word).toHaveTextContent('Fair');
    await type(/^Password$/, 'Abcdefghi1');
    expect(word).toHaveTextContent('Good');
    await type(/^Password$/, 'Abcdefghijklm1');
    expect(word).toHaveTextContent('Strong');
    // The match chip does not count towards the strength.
    await type('Confirm password', 'Abcdefghijklm1');
    expect(within(rules).getByText('Passwords match').parentElement).toHaveClass('ok');
    expect(word).toHaveTextContent('Strong');
    expect(view.container.querySelector('#su-pw2-ok')).toHaveTextContent('Passwords match');
  });

  it('has a hidden username field and separate eyes outside the Tab order', async () => {
    const view = await atPassword();
    const user = view.container.querySelector<HTMLInputElement>('input[name="username"]');
    expect(user).toHaveValue('anna@example.com');
    expect(user).toHaveAttribute('autocomplete', 'username');
    expect(user).not.toBeVisible();
    expect(user).toHaveAttribute('tabindex', '-1');
    const pw = view.getByLabelText(/^Password$/);
    const pw2 = view.getByLabelText('Confirm password');
    const eye = view.getByRole('button', { name: 'Show password' });
    const eye2 = view.getByRole('button', { name: 'Show confirmed password' });
    expect([eye.tabIndex, eye2.tabIndex]).toEqual([-1, -1]);
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(eye);
    expect(pw).toHaveAttribute('type', 'text');
    expect(pw2).toHaveAttribute('type', 'password');
    expect(view.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(eye2);
    expect(pw2).toHaveAttribute('type', 'text');
    expect(view.getByRole('button', { name: 'Hide confirmed password' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows "too long" while typing and the mismatch on Enter', async () => {
    const view = await atPassword({ 'POST setup/totp': [KEY] });
    const pw = view.getByLabelText(/^Password$/);
    const pw2 = view.getByLabelText('Confirm password');
    await type(/^Password$/, `Safe-enough1${'ä'.repeat(507)}`);
    expect(view.getByRole('alert')).toHaveTextContent('The password is too long (1024 bytes at most).');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(pw).toHaveAttribute('aria-describedby', 'su-pw-err su-pw-rules su-pw-kbd');
    await type(/^Password$/, 'Safe-enough1');
    expect(view.queryByRole('alert')).toBeNull();
    // Incomplete: Enter moves to the field that is missing something, no message.
    await fireEvent.keyDown(pw, { key: 'Enter' });
    expect(pw2).toHaveFocus();
    expect(view.queryByRole('alert')).toBeNull();
    await type('Confirm password', 'Safe-enough2');
    await fireEvent.keyDown(pw2, { key: 'Enter' });
    expect(view.getByRole('alert')).toHaveTextContent('The passwords don’t match.');
    expect(pw2).toHaveAttribute('aria-invalid', 'true');
    // A new password clears it.
    await type(/^Password$/, 'Safe-enough2');
    expect(view.queryByRole('alert')).toBeNull();
    await fireEvent.keyDown(pw2, { key: 'Enter' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(MFA_TITLE);
    // Passwords live in memory only.
    expect(Object.values(sessionStorage)).not.toContain('Safe-enough2');
  });

  it('keeps "too long" after Back and forward again', async () => {
    const view = await atPassword();
    const long = `Safe-enough1${'ä'.repeat(507)}`;
    await type(/^Password$/, long);
    await type('Confirm password', long);
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    await next();
    expect(view.getByLabelText(/^Password$/)).toHaveValue(long);
    expect(view.getByRole('alert')).toHaveTextContent('The password is too long (1024 bytes at most).');
    expect(view.getByLabelText(/^Password$/)).toHaveAttribute('aria-invalid', 'true');
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows the Caps Lock hint at the focused field and forgets it on leaving', async () => {
    const view = await atPassword();
    const pw = view.getByLabelText(/^Password$/);
    const pw2 = view.getByLabelText('Confirm password');
    const hints = () => [...view.container.querySelectorAll<HTMLElement>('.plain.caps')];
    await fireEvent.keyDown(pw, { key: 'A', modifierCapsLock: true });
    expect(hints()).toHaveLength(1);
    // A plain hint in the accent's deep tone, hidden from screen readers (the status region says it).
    expect(hints()[0]).toHaveTextContent('Caps Lock is on.');
    expect(hints()[0]).toHaveClass('soft');
    expect(hints()[0]).toHaveAttribute('aria-hidden', 'true');
    expect(view.getByRole('status')).toHaveTextContent('Caps Lock is on.');
    await fireEvent.keyDown(pw, { key: 'a' });
    expect(hints()).toHaveLength(0);
    // The Caps Lock key itself toggles the known state.
    await fireEvent.keyDown(pw, { key: 'CapsLock' });
    await fireEvent.keyUp(pw, { key: 'CapsLock' });
    expect(hints()).toHaveLength(1);
    // To the other password field: kept, shown there.
    await fireEvent.blur(pw, { relatedTarget: pw2 });
    await fireEvent.focus(pw2);
    expect(hints()).toHaveLength(1);
    expect(pw2.closest('.fld')).toContainElement(hints()[0]!);
    // Anywhere else: forgotten.
    await fireEvent.blur(pw2, { relatedTarget: null });
    await fireEvent.focus(pw2);
    expect(hints()).toHaveLength(0);
    expect(view.getByRole('status')).toHaveTextContent('');
  });

  it('speaks German', async () => {
    sessionStorage.setItem('roedy.hub.setup.lang', 'de');
    mockApi({ 'POST setup/token': [{ body: {} }] });
    const view = render(Page);
    await vi.waitFor(() => expect(view.getByLabelText(DE.token)).toHaveFocus());
    await type(DE.token, 'abcd-efgh-jklm');
    await next(DE.next);
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(DE.adminTitle));
    await type(DE.name, 'Anna Becker');
    await type(DE.email, 'anna@example.com');
    await next(DE.next);
    expect(guest.title).toBe(germanDoc(m.setup_step_password({}, german)));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.setup_pw_title({}, german));
    expect(view.getByText(m.setup_pw_strength_0({}, german))).toBeInTheDocument();
    expect(view.getByRole('list', { name: m.password_rules({}, german) })).toBeInTheDocument();
    expect(view.getByRole('button', { name: m.setup_pw2_show({}, german) })).toBeInTheDocument();
    expect(view.getByText(m.setup_pw_intro({}, german))).toBeInTheDocument();
  });
});
