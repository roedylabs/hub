// Every state of the password reset's five screens – "Reset password", "Check your inbox", "Set a new password",
// "Password changed" and "Link expired or invalid" – on the desktop and the phone, in English and in German: what the
// page says, what its main button is and where it lies, the way back and the focus. What happens between the states is
// tested in `#lib/components/LoginPage.test.ts`, the flow's rules in `#lib/login.test.ts`.
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import LoginPage from '#lib/components/LoginPage.svelte';
import type { LoginRoute } from '#lib/login.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { setPhone, TEST_CONFIG, TEST_USER } from '#lib/test/signed-in.ts';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));
/** Whether the page is used on a touch screen; set before the pages load, which ask for it once. */
const touch = vi.hoisted(() => {
  const state = { on: false };
  const ask = window.matchMedia.bind(window);
  const value = (query: string) =>
    Object.defineProperty(ask(query), 'matches', { get: () => query === '(pointer: coarse)' && state.on });
  Object.defineProperty(window, 'matchMedia', { value, configurable: true });
  return state;
});

type Routes = Parameters<typeof mockApi>[0];
type Lang = 'en' | 'de';
type Layout = 'desktop' | 'phone';

const FORGOT = 'POST auth/password/forgot';
const CHECK = 'GET auth/password/reset/tok';
const SAVE = 'POST auth/password/reset/tok';
const SENT = { status: 202 };
const VALID = { body: { email: 'alex@example.com' } };
const FAILED = { status: 500, body: { error: 'internal' } };
const lockedFor = (seconds: number) => ({ status: 429, body: { error: 'rate_limited', retry_after: seconds } });
const never = () => new Promise<{ body: unknown }>(() => {});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPhone(false);
  touch.on = false;
  session.config = null;
  session.user = null;
  session.status = 'idle';
  page.url = new URL('http://localhost/');
  localStorage.clear();
  prefs.reset();
  ui.reset();
});

const german = { locale: 'de' } as const;
const app = 'Roedy Hub';

/** The words of the pages: the English ones spelled out, the German ones from the messages. */
const TEXTS = {
  en: {
    address: 'Email address',
    forgotTitle: 'Reset password',
    forgotIntro: 'Enter your email address. We’ll send you a link to set a new password.',
    noMail: 'Password reset by email isn’t set up. Ask your administrator for a reset link.',
    send: 'Send link',
    sending: 'Sending …',
    required: 'Enter your email address.',
    invalid: 'Enter a valid email address.',
    failed: 'Something went wrong. Please try again.',
    locked6: 'Too many attempts – try again in 6 min.',
    locked15: 'Too many attempts – try again in 15 min.',
    lockedStill: 'Too many attempts. Entry is locked for a moment.',
    sentTitle: 'Check your inbox',
    sentDoc: 'Check your inbox',
    sentIntro: 'If an account exists for alex@example.com, you’ll receive an email with a reset link shortly.',
    valid60: 'Valid for 60 minutes',
    once: 'Works only once',
    mail: 'A new password was requested for your Roedy Hub account.',
    mailNote: 'Preview of the email in your inbox',
    noEmail: 'Didn’t get an email?',
    resend: 'Resend',
    resendSoon: 'Resend in 0:30',
    resendLater: 'Resend in 6:00',
    sentAgain: 'Email sent again.',
    other: 'Use a different email',
    back: 'Back',
    toSignIn: 'Back to sign-in',
    toHub: 'Back to Roedy Hub',
    newTitle: 'Set a new password',
    newDoc: 'New password',
    newIntro: 'Choose a new password for your account, then sign in with it.',
    pw: 'New password',
    pw2: 'Confirm password',
    empty: 'Not set yet',
    match: 'Passwords match',
    save: 'Save password',
    saving: 'Saving …',
    caps: 'Caps Lock is on.',
    mismatch: 'The passwords don’t match.',
    tooLong: 'The password is too long.',
    doneTitle: 'Password changed',
    doneText: 'Your new password works right away. Sign in with it now.',
    ended: 'You’ve been signed out on all devices.',
    goSignIn: 'Go to sign-in',
    badTitle: 'Link expired or invalid',
    badDoc: 'Link invalid',
    badText:
      'Reset links are valid for 60 minutes and work only once. If you requested several, only the most recent one works.',
    newLink: 'Request a new link',
    net: 'No connection',
    netText:
      'Check your internet connection. Password reset continues as soon as you’re back online. Your details are kept.',
  },
  de: {
    address: m.login_fg_label({}, german),
    forgotTitle: m.login_forgot_title({}, german),
    forgotIntro: m.login_forgot_intro({}, german),
    noMail: m.login_forgot_no_mail({}, german),
    send: m.login_send({}, german),
    sending: m.login_sending({}, german),
    required: m.login_email_required({}, german),
    invalid: m.login_email_invalid({}, german),
    failed: m.login_server_error({}, german),
    locked6: m.setup_locked_in({ time: '6 min' }, german),
    locked15: m.setup_locked_in({ time: '15 min' }, german),
    lockedStill: m.login_locked_sr({}, german),
    sentTitle: m.login_sent_title({}, german),
    sentDoc: m.login_doc_sent({}, german),
    sentIntro: `${m.login_sent_before({}, german)}alex@example.com${m.login_sent_after({}, german)}`,
    valid60: m.login_link_valid({}, german),
    once: m.login_link_once({}, german),
    mail: m.login_sent_pv_text({ app }, german),
    mailNote: m.login_sent_pv_note({}, german),
    noEmail: m.login_no_mail({}, german),
    resend: m.login_resend({}, german),
    resendSoon: m.login_resend_wait({ time: '0:30' }, german),
    resendLater: m.login_resend_wait({ time: '6:00' }, german),
    sentAgain: m.login_sent_again({}, german),
    other: m.login_other_email({}, german),
    back: m.login_back_short({}, german),
    toSignIn: m.login_back({}, german),
    toHub: m.login_back_app({ app }, german),
    newTitle: m.login_newpw_title({}, german),
    newDoc: m.login_doc_newpw({}, german),
    newIntro: m.login_newpw_intro({}, german),
    pw: m.login_newpw_label({}, german),
    pw2: m.setup_pw2_label({}, german),
    empty: m.setup_pw_strength_0({}, german),
    match: m.setup_pw_match({}, german),
    save: m.login_save({}, german),
    saving: m.login_saving({}, german),
    caps: m.setup_caps({}, german),
    mismatch: m.setup_pw2_mismatch({}, german),
    tooLong: m.password_too_long({}, german),
    doneTitle: m.login_done_title({}, german),
    doneText: m.login_done_text({}, german),
    ended: m.login_done_ended({}, german),
    goSignIn: m.login_to_login({}, german),
    badTitle: m.login_link_bad_title({}, german),
    badDoc: m.login_doc_linkbad({}, german),
    badText: m.login_link_bad_text({}, german),
    newLink: m.login_new_link({}, german),
    // The title and what is kept: the message's own texts (`@roedy/ui`).
    net: 'Keine Verbindung',
    netText: `${m.net_text_reset({}, german)} Ihre Angaben bleiben erhalten.`,
  },
} satisfies Record<Lang, Record<string, string>>;
type Word = keyof (typeof TEXTS)['en'];
type Words = Record<Word, string>;

interface Options {
  layout?: Layout;
  lang?: Lang;
  routes?: Routes;
  config?: Partial<PublicConfig>;
  signedIn?: boolean;
}

/** The page at `route`; the frame lays itself out for its own width, which jsdom does not know (0: a phone). */
function show(route: LoginRoute, { layout = 'desktop', lang = 'en', routes = {}, config, signedIn }: Options = {}) {
  setPhone(layout === 'phone');
  touch.on = layout === 'phone';
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(layout === 'phone' ? 390 : 1440);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844);
  ui.animations = false;
  prefs.set({ lang });
  session.config = { ...TEST_CONFIG, ...config };
  session.status = 'ready';
  session.user = signedIn ? sessionOf({ ...TEST_USER }).user : null;
  page.url = new URL(`http://localhost/login/${route.kind === 'newpw' ? 'reset/tok' : 'forgot'}`);
  const api = mockApi(routes);
  const props = { route, navigate: vi.fn<(to: 'login' | 'forgot') => void>(), home: vi.fn() };
  return { view: render(LoginPage, props), ...api, ...props };
}

const heading = () => screen.getByRole('heading', { level: 1 });
const field = (label: string) => screen.getByLabelText(label, { selector: 'input' });
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const root = () => document.querySelector<HTMLElement>('.root')!;
/** The card has measured itself, in both languages: until then its texts may be those of the other one. */
const measured = () => vi.waitFor(() => expect(root()).not.toHaveAttribute('data-fitting'));

/** "Send link" for `address`. */
async function send(t: Words, address = 'alex@example.com') {
  if (address) await type(t.address, address);
  await press(t.send);
}
/** "Resend", once its first 30 seconds are over. */
async function sendAgain(t: Words) {
  await send(t);
  await screen.findByRole('button', { name: t.resendSoon });
  vi.advanceTimersByTime(30_000);
  await screen.findByRole('button', { name: t.resend });
  await press(t.resend);
}
/** Both passwords and "Save password". */
async function save(t: Words, confirm = 'New-password-1') {
  await type(t.pw, 'New-password-1');
  await type(t.pw2, confirm);
  await press(t.save);
}

interface State {
  at: 'forgot' | 'newpw';
  routes?: Routes;
  config?: Partial<PublicConfig>;
  signedIn?: true;
  /** "Resend" counts down first. */
  clock?: true;
  /** What happens on the page until it shows the state. */
  go?: (t: Words) => Promise<unknown>;
  title: Word;
  /** The document's title before "· Roedy Hub". */
  doc: Word;
  /** The sentences of the page, without the message. */
  texts: Word[];
  /** The message, and the still sentence screen readers hear in place of a ticking lock. */
  alert?: Word;
  sr?: Word;
  /** The main button; a result's is a link (`href`). */
  main: Word;
  href?: string;
  /** The main button is greyed out, or busy. */
  is?: 'off' | 'busy';
  /** "Back" on the desktop too (beside the main button); on the phone it lies in the top bar. */
  back?: 'both' | 'phone';
  /** On the phone the content sits in the middle of the panel. */
  mid?: true;
  /** Quiet buttons in the card. */
  quiet?: Word[];
  /** What has the focus on the desktop: a field, or the heading. On the phone entering a screen focuses the heading. */
  focus: Word;
  phoneFocus?: Word;
}

const forgot = {
  at: 'forgot',
  title: 'forgotTitle',
  doc: 'forgotTitle',
  texts: ['forgotIntro'],
  main: 'send',
  back: 'both',
  focus: 'address',
  phoneFocus: 'forgotTitle',
} satisfies State;
const inbox = {
  at: 'forgot',
  title: 'sentTitle',
  doc: 'sentDoc',
  texts: ['sentIntro', 'valid60', 'once', 'mail', 'mailNote', 'noEmail'],
  main: 'toSignIn',
  href: '/login',
  back: 'phone',
  quiet: ['resendSoon', 'other'],
  focus: 'sentTitle',
} satisfies State;
const newPassword = {
  at: 'newpw',
  title: 'newTitle',
  doc: 'newDoc',
  texts: ['newIntro', 'match'],
  main: 'save',
  focus: 'pw',
  phoneFocus: 'newTitle',
} satisfies State;

/** Every state of the pages; the answers are made anew for each case. */
const STATES: Record<string, () => State> = {
  'reset password': () => forgot,
  'reset password: address missing': () => ({
    ...forgot,
    go: (t) => send(t, ''),
    alert: 'required',
    phoneFocus: 'address',
  }),
  'reset password: address invalid': () => ({
    ...forgot,
    go: (t) => send(t, 'alex'),
    alert: 'invalid',
    phoneFocus: 'address',
  }),
  'reset password: sending': () => ({
    ...forgot,
    routes: { [FORGOT]: [never] },
    go: send,
    main: 'sending',
    is: 'busy',
  }),
  'reset password: server error': () => ({ ...forgot, routes: { [FORGOT]: [FAILED] }, go: send, alert: 'failed' }),
  'reset password: locked': () => ({
    ...forgot,
    routes: { [FORGOT]: [lockedFor(360)] },
    go: send,
    alert: 'locked6',
    sr: 'lockedStill',
    is: 'off',
  }),
  'reset password: without a system mail': () => ({
    ...forgot,
    config: { system_mail_configured: false },
    texts: ['noMail'],
    is: 'off',
  }),
  'reset password: signed in': () => ({ ...forgot, signedIn: true }),
  'check your inbox': () => ({ ...inbox, routes: { [FORGOT]: [SENT] }, go: send }),
  'check your inbox: can resend': () => ({
    ...inbox,
    clock: true,
    routes: { [FORGOT]: [SENT] },
    go: async (t) => {
      await send(t);
      await screen.findByRole('button', { name: t.resendSoon });
      vi.advanceTimersByTime(30_000);
    },
    quiet: ['resend', 'other'],
  }),
  'check your inbox: sending again': () => ({
    ...inbox,
    clock: true,
    routes: { [FORGOT]: [SENT, never] },
    go: sendAgain,
    quiet: ['sending', 'other'],
  }),
  'check your inbox: sent again': () => ({
    ...inbox,
    clock: true,
    routes: { [FORGOT]: [SENT, SENT] },
    go: sendAgain,
    texts: [...inbox.texts, 'sentAgain'],
  }),
  'check your inbox: locked': () => ({
    ...inbox,
    clock: true,
    routes: { [FORGOT]: [SENT, lockedFor(360)] },
    go: sendAgain,
    alert: 'locked6',
    sr: 'lockedStill',
    quiet: ['resendLater', 'other'],
  }),
  'check your inbox: server error': () => ({
    ...inbox,
    clock: true,
    routes: { [FORGOT]: [SENT, FAILED] },
    go: sendAgain,
    alert: 'failed',
    quiet: ['resend', 'other'],
  }),
  'check your inbox: signed in': () => ({
    ...inbox,
    signedIn: true,
    routes: { [FORGOT]: [SENT] },
    go: send,
    main: 'toHub',
    href: '/hub/start',
  }),
  'set a new password': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID] },
    texts: [...newPassword.texts, 'empty'],
    is: 'off',
  }),
  'set a new password: checking the link': () => ({ ...newPassword, routes: { [CHECK]: [never] }, is: 'off' }),
  'set a new password: too long': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID] },
    go: (t) => type(t.pw, `Aa1${'ü'.repeat(511)}`),
    alert: 'tooLong',
    is: 'off',
  }),
  'set a new password: mismatch': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID] },
    go: (t) => save(t, 'New-password-2'),
    alert: 'mismatch',
    is: 'off',
    focus: 'pw2',
    phoneFocus: 'pw2',
  }),
  'set a new password: saving': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID], [SAVE]: [never] },
    go: save,
    main: 'saving',
    is: 'busy',
  }),
  'set a new password: server error': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID], [SAVE]: [FAILED] },
    go: save,
    alert: 'failed',
  }),
  'set a new password: locked': () => ({
    ...newPassword,
    routes: { [CHECK]: [VALID], [SAVE]: [lockedFor(900)] },
    go: save,
    alert: 'locked15',
    sr: 'lockedStill',
    is: 'off',
  }),
  'password changed': () => ({
    at: 'newpw',
    routes: { [CHECK]: [VALID], [SAVE]: [{ body: { status: 'ok', sessions_ended: 2 } }] },
    go: save,
    title: 'doneTitle',
    doc: 'doneTitle',
    texts: ['doneText', 'ended'],
    main: 'goSignIn',
    href: '/login',
    mid: true,
    focus: 'doneTitle',
  }),
  'link expired or invalid': () => ({
    at: 'newpw',
    routes: { [CHECK]: [{ status: 422, body: { error: 'invalid_token' } }] },
    title: 'badTitle',
    doc: 'badDoc',
    texts: ['badText'],
    main: 'newLink',
    href: '/login/forgot',
    mid: true,
    quiet: ['toSignIn'],
    focus: 'badTitle',
  }),
};

/** Opens the page and leads it to the state. */
async function reach(state: State, layout: Layout, lang: Lang) {
  if (state.clock) vi.useFakeTimers({ shouldAdvanceTime: true });
  const t: Words = TEXTS[lang];
  const { at, routes = {}, config, signedIn, go } = state;
  const route: LoginRoute = at === 'newpw' ? { kind: 'newpw', token: 'tok' } : { kind: 'forgot' };
  const shown = show(route, { layout, lang, routes, ...(config ? { config } : {}), ...(signedIn ? { signedIn } : {}) });
  // The first focus comes a moment after the page; what follows moves it on.
  await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body));
  await go?.(t);
  await vi.waitFor(() => expect(heading()).toHaveTextContent(t[state.title]));
  return { ...shown, t };
}

describe.each([
  ['desktop', 'en'],
  ['desktop', 'de'],
  ['phone', 'en'],
  ['phone', 'de'],
] as const)('every state (%s, %s)', (layout, lang) => {
  it.each(Object.entries(STATES))('%s', async (_name, make) => {
    const state = make();
    const { view, t } = await reach(state, layout, lang);
    const main = await view.findByRole(state.href ? 'link' : 'button', { name: t[state.main] });

    // What it says.
    if (state.alert) {
      const alert = await view.findByRole('alert');
      await measured();
      expect(alert).toHaveTextContent(t[state.alert]);
      if (state.sr) {
        // The ticking time is not read out; a still sentence is.
        expect(view.getByText(t[state.alert])).toHaveAttribute('aria-hidden', 'true');
        expect(alert).toContainElement(view.getByText(t[state.sr]));
      }
    } else {
      expect(view.queryByRole('alert')).toBeNull();
    }
    const card = view.container.querySelector('.card')!;
    for (const text of state.texts) await vi.waitFor(() => expect(card).toHaveTextContent(t[text]));
    expect(card.classList.contains('mid')).toBe(layout === 'phone' && !!state.mid);
    // The layout sets the page's title from here.
    expect(guest.title).toBe(`${t[state.doc]} · Roedy Hub`);

    // The main button: in the card, on the phone in the bottom bar; a link there gets a landmark of its own.
    if (state.is) expect(main).toHaveAttribute('aria-disabled', 'true');
    else expect(main).not.toHaveAttribute('aria-disabled', 'true');
    if (state.is === 'busy') expect(main).toHaveAttribute('aria-busy', 'true');
    else expect(main).not.toHaveAttribute('aria-busy', 'true');
    expect([card.contains(main), !!main.closest('.bottom')]).toEqual([layout === 'desktop', layout === 'phone']);
    if (state.href) expect(main.closest(layout === 'phone' ? 'nav' : 'main')).not.toBeNull();
    expect(view.queryAllByRole('link').map((a) => [a.textContent.trim(), a.getAttribute('href')])).toEqual(
      state.href ? [[t[state.main], state.href]] : [],
    );

    // The ways back.
    const back = view.queryByRole('button', { name: t.back });
    if (state.back === 'both' || (state.back === 'phone' && layout === 'phone')) {
      expect([card.contains(back), !!back!.closest('header')]).toEqual([layout === 'desktop', layout === 'phone']);
    } else {
      expect(back).toBeNull();
    }
    for (const quiet of state.quiet ?? []) expect(card).toContainElement(view.getByRole('button', { name: t[quiet] }));

    const at = (layout === 'phone' ? state.phoneFocus : undefined) ?? state.focus;
    await vi.waitFor(() => expect(at.endsWith('Title') ? heading() : field(t[at])).toHaveFocus());
    view.unmount();
  });

  // A phone's on-screen keyboard has no Caps Lock; its shift key shows the state itself.
  it(`set a new password: ${layout === 'desktop' ? 'says' : 'keeps quiet about'} Caps Lock`, async () => {
    const { view, t } = await reach({ ...newPassword, routes: { [CHECK]: [VALID] } }, layout, lang);
    for (const label of [t.pw, t.pw2]) {
      field(label).focus();
      await fireEvent.keyDown(field(label), { key: 'A', modifierCapsLock: true });
      await measured();
      const hints = [...view.container.querySelectorAll('.plain.caps')];
      expect(hints.map((hint) => hint.textContent.trim())).toEqual(layout === 'desktop' ? [t.caps] : []);
      // Under the field that has the focus, and said once.
      for (const hint of hints) expect(field(label).closest('.fld')).toContainElement(hint as HTMLElement);
      expect(view.queryAllByText(t.caps, { selector: '[role=status]' })).toHaveLength(hints.length);
    }
    view.unmount();
  });

  it.each(['reset password', 'check your inbox', 'set a new password', 'password changed', 'link expired or invalid'])(
    '"No connection" over %s says how the reset goes on',
    async (name) => {
      const { view, t } = await reach(STATES[name]!(), layout, lang);
      await fireEvent(window, new Event('offline'));
      const dialog = await view.findByRole('alertdialog', { name: t.net });
      expect(dialog).toHaveAccessibleDescription(t.netText);
      // The scene shows the device at hand.
      expect(
        dialog.querySelector(`.here .tabler-icon-device-${layout === 'phone' ? 'mobile' : 'desktop'}`),
      ).not.toBeNull();
      // Screen readers do not see the page behind it.
      expect(view.container.querySelector('.root')).toHaveAttribute('aria-hidden', 'true');
      view.unmount();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    },
  );
});

describe('in a low window', () => {
  /** The card has settled at the level. */
  const settled = async (level: number) => {
    await measured();
    await vi.waitFor(() => expect(root()).toHaveAttribute('data-level', String(level)));
  };
  /** How high the page is at a level, in a window of 844 px. */
  function heights(of: (level: number) => number) {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this === root() ? of(Number(this.dataset.level)) : 0;
    });
  }

  it.each(['check your inbox', 'set a new password'])('%s gets denser, as far as it has to', async (name) => {
    heights((level) => 1000 - 60 * level);
    const { view } = await reach(STATES[name]!(), 'desktop', 'en');
    await settled(3);
    // The second level has less room around the card only; from the third on what it holds gets smaller.
    expect(view.container.querySelector<HTMLElement>('.body')!.style.getPropertyValue('--f-tight')).toBe('2');
    view.unmount();
    // Lower than the densest level is high: it stays there, and the page scrolls.
    heights(() => 1000);
    await reach(STATES[name]!(), 'desktop', 'en');
    await settled(5);
  });

  it.each(['check your inbox', 'set a new password'])('%s keeps its look where there is room', async (name) => {
    heights(() => 844);
    const { view } = await reach(STATES[name]!(), 'desktop', 'en');
    await settled(0);
    expect(view.container.querySelector<HTMLElement>('.body')!.style.getPropertyValue('--f-tight')).toBe('0');
  });

  it.each([
    ['desktop', 'reset password'],
    ['desktop', 'password changed'],
    ['desktop', 'link expired or invalid'],
    ['phone', 'check your inbox'],
    ['phone', 'set a new password'],
  ] as const)('one look at every height (%s, %s)', async (layout, name) => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    await reach(STATES[name]!(), layout, 'en');
    await settled(0);
  });

  it('makes room for a message and takes it back', async () => {
    // With a message the first level that is low enough is another one.
    heights((level) => (document.querySelector('#si-np2-err') ? 940 : 880) - 40 * level);
    const { t } = await reach({ ...newPassword, routes: { [CHECK]: [VALID] } }, 'desktop', 'en');
    await settled(1);
    await save(t, 'New-password-2');
    await screen.findByRole('alert');
    await settled(3);
    await type(t.pw2, 'New-password-1');
    await settled(1);
  });

  it('makes room for what a new email says', async () => {
    const height = vi.fn((level: number) => (document.querySelector('#si-sent') ? 940 : 880) - 40 * level);
    heights(height);
    const state = STATES['check your inbox: server error']!();
    const { t } = await reach({ ...state, go: send }, 'desktop', 'en');
    await settled(1);
    await screen.findByRole('button', { name: t.resendSoon });
    const asked = height.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    await screen.findByRole('button', { name: t.resend });
    // The running time does not have the card measured again.
    expect(height).toHaveBeenCalledTimes(asked);
    await press(t.resend);
    await screen.findByRole('alert');
    await settled(3);
  });
});
