// Every state of the invitation's pages – the six steps, "Invitation expired", "Request sent", "Invitation invalid" and
// "Invitation not loaded" – on the desktop and the phone, in English and in German: what the page says, what its main
// button is and where it lies, the ways on and back and the focus. What happens between the states is tested in
// `page.test.ts`, the flow's rules in `#lib/invite.test.ts`.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { InviteInfo } from '#lib/invite.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { heading, INVITE_CODES, inviteInfo, inviteRoutes, soon, throughInvite } from '#lib/test/invite.ts';
import { page } from '#lib/test/page.svelte.ts';
import { setPhone, TEST_CONFIG } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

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

const LOAD = 'GET invites/tok';
const KEY = 'POST invites/tok/totp';
const VERIFY = 'POST invites/tok/totp/verify';
const ACCEPT = 'POST invites/tok/accept';
const REQUEST = 'POST invites/tok/request';
const FAILED = { status: 500, body: { error: 'internal' } };
const lockedFor = (seconds: number) => ({ status: 429, body: { error: 'rate_limited', retry_after: seconds } });
const never = () => new Promise<{ body: unknown }>(() => {});

afterEach(() => {
  // The page first: it would start over with the next test's address.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setPhone(false);
  touch.on = false;
  session.config = null;
  session.user = null;
  session.status = 'idle';
  localStorage.clear();
  sessionStorage.clear();
  prefs.reset();
  ui.reset();
});

/** A heading without its soft hyphens. */
const bare = (title: string) => title.replaceAll('\u00ad', '');

const german = { locale: 'de' } as const;
const app = 'Roedy Hub';
const from = 'Alex Example';
const email = 'jordan@example.com';
/** The invitation's last day as the browser writes it: "Thu, December 3". */
const until = (locale: string) =>
  new Date(inviteInfo().expires_at).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' });
/** The document's title of a step, and of a page beside the steps. */
const stepDoc = (step: string) => m.invite_doc_title({ step }, german);
const pageDoc = (screen: string) => m.invite_doc_screen({ screen, app }, german);
/** The still sentence of a lock. `@roedy/ui` words the wait in the page's language only; the browser says it the same. */
const lockedStill = (minutes: number) => {
  const wait = minutes.toLocaleString('de-DE', { style: 'unit', unit: 'minute', unitDisplay: 'long' });
  return `${m.limit_title({}, german)} ${m.limit_text({ wait }, german)}`;
};

/** The words of the pages: the English ones spelled out, the German ones from the messages. */
const TEXTS = {
  en: {
    joinTitle: 'Join Roedy Hub',
    joinDoc: 'Invitation · Roedy Hub',
    joinIntro: 'Alex Example has invited you. Review the invitation and accept it to set up your account.',
    joinIntroNobody: 'Your administrator has invited you. Review the invitation and accept it to set up your account.',
    invited: 'invited you to Roedy Hub',
    address: 'Email address',
    role: 'Role',
    until: 'Valid until',
    day: until('en'),
    user: 'User',
    admin: 'Administrator',
    loading: 'Loading the invitation …',
    accept: 'Accept invitation',
    signIn: 'Sign in',
    haveAccount: 'Already have an account?',
    accountTitle: 'Create your account',
    accountDoc: 'Account · Invitation',
    accountIntro: 'Enter your name. Your email address comes from the invitation.',
    accountSr: 'The account gets the email address jordan@example.com and the role User.',
    accountSrAdmin: 'The account gets the email address jordan@example.com and the role Administrator.',
    invitedBy: 'Invited by Alex Example',
    yourName: 'Your name',
    digits: 'Digits aren’t allowed.',
    special: 'Special characters aren’t allowed.',
    full: '100 / 100',
    pwTitle: 'Set password',
    pwDoc: 'Password · Invitation',
    pwIntro: 'Choose a strong password for your account. You’ll use it to sign in.',
    pw: 'Password',
    pw2: 'Confirm password',
    empty: 'Not set yet',
    good: 'Good',
    match: 'Passwords match',
    mismatch: 'The passwords don’t match.',
    tooLong: 'The password is too long (1024 bytes at most).',
    caps: 'Caps Lock is on.',
    mfaTitle: 'Multi-factor authentication',
    mfaDoc: 'Authenticator app · Invitation',
    mfaIntro:
      'Protect your account with a second factor. Scan the QR code with your authenticator app and enter the code it shows.',
    manual: 'Or enter the key manually',
    copyKey: 'Copy key',
    creating: 'Creating the key …',
    keyFailed: 'Something went wrong. The key couldn’t be created. Please try again in a moment.',
    keyLocked: 'Too many attempts – try again in 6 min.',
    keyLockedStill: 'Too many attempts. Try again in 6 minutes.',
    app: 'Name',
    appEmpty: 'Please enter a name.',
    appFull: '64 / 64',
    code: 'Verification code',
    codeShort: 'Please enter all 6 digits.',
    codeWrong: 'Invalid code – 4 attempts left.',
    codeWrongOne: 'Invalid code – 1 attempt left.',
    codeLocked: 'Too many attempts – try again in 15 min.',
    codeLockedStill: 'Too many attempts. Try again in 15 minutes.',
    wrong: 'Something went wrong.',
    confirm: 'Confirm',
    checking: 'Checking …',
    later: 'Set up later',
    codesTitle: 'Recovery codes',
    codesDoc: 'Recovery codes · Invitation',
    codesIntro:
      'Use these codes to sign in if you can’t access your authenticator app. Each code can only be used once.',
    copyCodes: 'Copy: Recovery codes',
    download: 'Download',
    saved: 'I’ve saved the codes in a safe place',
    savedErr: 'Confirm that you’ve saved the codes.',
    reviewTitle: 'All set?',
    reviewDoc: 'Review · Invitation',
    reviewIntro: 'Review the details. After you finish, the invitation is no longer valid.',
    details: 'Your details',
    detailName: 'Name',
    detailPw: 'Password',
    detailApp: 'Authenticator app',
    detailCodes: 'Recovery codes',
    codesKept: '10 codes saved',
    notSetUp: 'Not set up',
    notSetUpSub: 'Later under Account › Security',
    activate: 'Activate account',
    activating: 'Activating …',
    maintenance: 'Maintenance is under way: only administrators can sign in right now. Please try again later.',
    next: 'Continue',
    back: 'Back',
    expiredTitle: 'Invitation expired',
    expiredDoc: 'Invitation expired · Roedy Hub',
    expiredText: `The invitation for jordan@example.com was valid until ${until('en')}. Ask Alex Example for a new one.`,
    expiredTextNobody: `The invitation for jordan@example.com was valid until ${until('en')}. Ask your administrator for a new one.`,
    request: 'Request a new invitation',
    sending: 'Sending …',
    failed: 'Something went wrong. Please try again.',
    requestLocked: 'Too many attempts – try again in 6 min.',
    lockedStill: 'Too many attempts. Entry is locked for a moment.',
    sentTitle: 'Request sent',
    sentText:
      'Your request has been recorded. Once an administrator sends a new invitation, it will arrive at jordan@example.com.',
    sentNoMail:
      'Your request has been recorded. Once an administrator creates a new invitation, they’ll pass the link on to you.',
    badTitle: 'Invitation invalid',
    badDoc: 'Invitation invalid · Roedy Hub',
    badText:
      'This invitation link isn’t valid. The invitation may already have been accepted or withdrawn, or the link is incomplete.',
    failedTitle: 'Invitation not loaded',
    failedDoc: 'Invitation not loaded · Roedy Hub',
    failedText: 'Something went wrong while loading the invitation. Try again in a moment.',
    retry: 'Try again',
    toSignIn: 'Back to sign-in',
    net: 'No connection',
    netText: 'Check your internet connection. You can carry on as soon as you’re back online. Your details are kept.',
  },
  de: {
    joinTitle: m.invite_join_title({ app }, german),
    joinDoc: pageDoc(m.invite_step_invite({}, german)),
    joinIntro: m.invite_join_intro({ from }, german),
    joinIntroNobody: m.invite_join_intro({ from: m.invite_from_fallback_subject({}, german) }, german),
    invited: m.invite_invited_to({ app }, german),
    address: m.invite_email({}, german),
    role: m.invite_role({}, german),
    until: m.invite_until({}, german),
    day: until('de'),
    user: m.invite_role_user({}, german),
    admin: m.invite_role_admin({}, german),
    loading: m.invite_loading({}, german),
    accept: m.invite_accept({}, german),
    signIn: m.invite_login({}, german),
    haveAccount: m.invite_have_account({}, german),
    accountTitle: m.invite_account_title({}, german),
    accountDoc: stepDoc(m.invite_step_account({}, german)),
    accountIntro: m.invite_account_intro({}, german),
    accountSr: m.invite_account_sr({ email, role: m.invite_role_user({}, german) }, german),
    accountSrAdmin: m.invite_account_sr({ email, role: m.invite_role_admin({}, german) }, german),
    invitedBy: m.invite_invited_by({ from }, german),
    yourName: m.setup_name_label({}, german),
    digits: m.setup_name_digits({}, german),
    special: m.setup_name_chars({}, german),
    full: '100 / 100',
    pwTitle: m.setup_pw_title({}, german),
    pwDoc: stepDoc(m.setup_step_password({}, german)),
    pwIntro: m.invite_pw_intro({}, german),
    pw: m.setup_pw_label({}, german),
    pw2: m.setup_pw2_label({}, german),
    empty: m.setup_pw_strength_0({}, german),
    good: m.setup_pw_strength_3({}, german),
    match: m.setup_pw_match({}, german),
    mismatch: m.setup_pw2_mismatch({}, german),
    tooLong: m.setup_pw_too_long({}, german),
    caps: m.setup_caps({}, german),
    mfaTitle: m.setup_mfa_title({}, german),
    mfaDoc: stepDoc(m.setup_review_app({}, german)),
    mfaIntro: m.invite_mfa_intro({}, german),
    manual: m.invite_key_manual({}, german),
    copyKey: m.invite_key_copy({}, german),
    creating: m.setup_mfa_key_loading({}, german),
    keyFailed: `${m.setup_server_error({}, german)} ${m.invite_key_error({}, german)}`,
    keyLocked: m.setup_locked_in({ time: '6 min' }, german),
    keyLockedStill: lockedStill(6),
    app: m.setup_app_label({}, german),
    appEmpty: m.setup_app_empty({}, german),
    appFull: '64 / 64',
    code: m.invite_otp_label({}, german),
    codeShort: m.invite_otp_short({}, german),
    codeWrong: m.setup_code_invalid_left({ n: 4 }, german),
    codeWrongOne: m.setup_code_invalid_one({}, german),
    codeLocked: m.setup_locked_in({ time: '15 min' }, german),
    codeLockedStill: lockedStill(15),
    wrong: m.setup_server_error({}, german),
    confirm: m.login_confirm({}, german),
    checking: m.setup_checking({}, german),
    later: m.invite_mfa_later({}, german),
    codesTitle: bare(m.setup_codes_title({}, german)),
    codesDoc: stepDoc(m.setup_step_codes({}, german)),
    codesIntro: m.setup_codes_intro({}, german),
    copyCodes: m.setup_codes_copy_label({}, german),
    download: m.invite_codes_download({}, german),
    saved: m.invite_saved({}, german),
    savedErr: m.invite_saved_required({}, german),
    reviewTitle: m.setup_review_title({}, german),
    reviewDoc: stepDoc(m.setup_step_review({}, german)),
    reviewIntro: m.invite_review_intro({}, german),
    details: m.setup_review_summary({}, german),
    detailName: m.invite_review_name({}, german),
    detailPw: m.setup_review_pw({}, german),
    detailApp: m.setup_review_app({}, german),
    detailCodes: m.setup_review_codes({}, german),
    codesKept: m.setup_review_codes_value({}, german),
    notSetUp: m.invite_review_app_later({}, german),
    notSetUpSub: m.invite_review_app_later_sub({}, german),
    activate: m.invite_activate({}, german),
    activating: m.invite_activating({}, german),
    maintenance: m.login_maintenance({}, german),
    next: m.setup_next({}, german),
    back: m.setup_back({}, german),
    expiredTitle: m.invite_expired_title({}, german),
    expiredDoc: pageDoc(m.invite_expired_title({}, german)),
    expiredText: m.invite_expired_text({ email, until: until('de'), from }, german),
    expiredTextNobody: m.invite_expired_text_admin({ email, until: until('de') }, german),
    request: m.invite_request({}, german),
    sending: m.invite_requesting({}, german),
    failed: m.login_server_error({}, german),
    requestLocked: m.setup_locked_in({ time: '6 min' }, german),
    lockedStill: m.login_locked_sr({}, german),
    sentTitle: m.invite_requested_title({}, german),
    sentText: m.invite_requested_text({ email }, german),
    sentNoMail: m.invite_requested_no_mail({}, german),
    badTitle: m.invite_invalid_title({}, german),
    badDoc: pageDoc(m.invite_invalid_title({}, german)),
    badText: m.invite_invalid_text({}, german),
    failedTitle: m.invite_load_title({}, german),
    failedDoc: pageDoc(m.invite_load_title({}, german)),
    failedText: m.invite_load_text({}, german),
    retry: m.error_retry({}, german),
    toSignIn: m.login_back({}, german),
    // The title and what is kept: the message's own texts (`@roedy/ui`).
    net: 'Keine Verbindung',
    netText: `${m.net_text_invite({}, german)} Ihre Angaben bleiben erhalten.`,
  },
} satisfies Record<Lang, Record<string, string>>;
type Word = keyof (typeof TEXTS)['en'];
type Words = Record<Word, string>;

const field = (label: string) => screen.getByLabelText(label, { selector: 'input' });
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
/** The app's name and a code; the sixth digit sends them. */
async function check(t: Words, code = '123456') {
  await type(t.app, 'iPhone');
  await type(t.code, code);
}

interface State {
  /** What differs in the invitation the server sends. */
  info?: Partial<InviteInfo>;
  /** Other answers than those of an invitation that goes through. */
  routes?: Routes;
  config?: Partial<PublicConfig>;
  /** The step the person has got to; without one the page as it opens. */
  step?: 2 | 3 | 4 | 5 | 6;
  /** "Set up later" on step 4. */
  later?: true;
  /** What happens there until the page shows the state. */
  go?: (t: Words) => Promise<unknown>;
  title: Word;
  /** The document's title. */
  doc: Word;
  /** What else the card says, without the messages. */
  texts: Word[];
  /** What the fields hold. */
  values?: Partial<Record<Word, string>>;
  /** The message, and the still sentence screen readers hear in place of a ticking lock. */
  alert?: Word[];
  sr?: Word;
  /** The main button; "Request sent" and "Invitation invalid" have none. */
  main?: Word;
  /** The main button is greyed out, or busy. */
  is?: 'off' | 'busy';
  /** Other buttons in the card; `off` ones are greyed out. */
  quiet?: Word[];
  off?: Word[];
  /** The link to the sign-in; steps 2 to 6 have "Back" instead. */
  link?: Word;
  /** The symbol over the heading and its tone, on the pages beside the steps. */
  tile?: [string, 'bad' | 'ok'];
  /** What has the focus: a field or button, or a heading (`…Title`). On the phone entering a step focuses the heading. */
  focus: Word;
  phoneFocus?: Word;
}

const join = {
  title: 'joinTitle',
  doc: 'joinDoc',
  texts: ['joinIntro', 'invited', 'address', 'role', 'user', 'until', 'day', 'haveAccount'],
  main: 'accept',
  link: 'signIn',
  focus: 'joinTitle',
} satisfies State;
const account = {
  step: 2,
  info: { name: null },
  title: 'accountTitle',
  doc: 'accountDoc',
  texts: ['accountIntro', 'accountSr', 'user', 'invitedBy'],
  main: 'next',
  focus: 'yourName',
  phoneFocus: 'accountTitle',
} satisfies State;
const password = {
  step: 3,
  title: 'pwTitle',
  doc: 'pwDoc',
  texts: ['pwIntro', 'match'],
  main: 'next',
  focus: 'pw',
  phoneFocus: 'pwTitle',
} satisfies State;
const mfa = {
  step: 4,
  title: 'mfaTitle',
  doc: 'mfaDoc',
  texts: ['mfaIntro', 'manual'],
  main: 'confirm',
  quiet: ['copyKey'],
  focus: 'app',
  phoneFocus: 'mfaTitle',
} satisfies State;
/** Step 4 while its key is not there: nothing to type a code for. */
const noKey = {
  ...mfa,
  step: 3,
  go: (t: Words) => press(t.next),
  texts: ['mfaIntro'],
  quiet: [],
  is: 'off',
} satisfies State;
const codes = {
  step: 5,
  title: 'codesTitle',
  doc: 'codesDoc',
  texts: ['codesIntro', 'saved'],
  main: 'next',
  quiet: ['copyCodes', 'download'],
  focus: 'codesTitle',
} satisfies State;
const review = {
  step: 6,
  title: 'reviewTitle',
  doc: 'reviewDoc',
  texts: ['reviewIntro', 'codesKept'],
  main: 'activate',
  focus: 'reviewTitle',
} satisfies State;
const expired = {
  info: { expired: true },
  title: 'expiredTitle',
  doc: 'expiredDoc',
  texts: ['expiredText'],
  main: 'request',
  link: 'toSignIn',
  tile: ['calendar-time', 'bad'],
  focus: 'expiredTitle',
} satisfies State;
const sent = {
  info: { expired: true },
  go: (t: Words) => press(t.request),
  title: 'sentTitle',
  doc: 'expiredDoc',
  texts: ['sentText'],
  link: 'toSignIn',
  tile: ['check', 'ok'],
  focus: 'sentTitle',
} satisfies State;
const notLoaded = {
  title: 'failedTitle',
  doc: 'failedDoc',
  texts: ['failedText'],
  main: 'retry',
  link: 'toSignIn',
  tile: ['alert-circle', 'bad'],
  focus: 'failedTitle',
} satisfies State;

/** Every state of the pages; the answers are made anew for each case. */
const STATES: Record<string, () => State> = {
  invitation: () => join,
  'invitation: administrator': () => ({
    ...join,
    info: { role: 'admin' },
    texts: ['joinIntro', 'invited', 'role', 'admin'],
  }),
  'invitation: without an inviter': () => ({
    ...join,
    info: { inviter: null },
    texts: ['joinIntroNobody', 'invited', 'user'],
  }),

  account: () => ({ ...account, values: { yourName: '' }, is: 'off' }),
  'account: name typed': () => ({
    ...account,
    go: (t) => type(t.yourName, 'Jordan Hale'),
    values: { yourName: 'Jordan Hale' },
  }),
  'account: name invalid': () => ({
    ...account,
    go: (t) => type(t.yourName, 'Jordan (2)'),
    alert: ['digits', 'special'],
    is: 'off',
  }),
  'account: name at the limit': () => ({
    ...account,
    go: (t) => type(t.yourName, 'a'.repeat(120)),
    texts: [...account.texts, 'full'],
    values: { yourName: 'a'.repeat(100) },
  }),
  'account: administrator': () => ({
    ...account,
    info: { name: null, role: 'admin' },
    texts: ['accountSrAdmin', 'admin', 'invitedBy'],
    is: 'off',
  }),
  'account: name from the invitation': () => ({ ...account, info: {}, values: { yourName: 'Jordan Hale' } }),

  // `throughInvite` types both passwords on its way.
  password: () => ({
    ...password,
    go: async (t) => {
      await type(t.pw, '');
      await type(t.pw2, '');
    },
    texts: [...password.texts, 'empty'],
    is: 'off',
  }),
  'password: typed and repeated': () => ({ ...password, texts: [...password.texts, 'good'] }),
  'password: mismatch': () => ({
    ...password,
    go: async (t) => {
      await type(t.pw2, 'Safe-enough2');
      await press(t.next);
    },
    alert: ['mismatch'],
    is: 'off',
    focus: 'pw2',
    phoneFocus: 'pw2',
  }),
  'password: too long': () => ({
    ...password,
    go: (t) => type(t.pw, `Aa1${'x'.repeat(1022)}`),
    alert: ['tooLong'],
    is: 'off',
  }),

  'authenticator app': () => mfa,
  'authenticator app: optional': () => ({ ...mfa, info: { mfa_required: false }, quiet: ['copyKey', 'later'] }),
  'authenticator app: checking': () => ({
    ...mfa,
    routes: { [VERIFY]: [never] },
    go: check,
    main: 'checking',
    is: 'busy',
  }),
  'authenticator app: checking, optional': () => ({
    ...mfa,
    info: { mfa_required: false },
    routes: { [VERIFY]: [never] },
    go: check,
    main: 'checking',
    is: 'busy',
    off: ['later'],
  }),
  'authenticator app: code invalid': () => ({
    ...mfa,
    routes: { [VERIFY]: [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }] },
    go: check,
    values: { app: 'iPhone', code: '' },
    alert: ['codeWrong'],
    focus: 'code',
    phoneFocus: 'code',
  }),
  'authenticator app: one attempt left': () => ({
    ...mfa,
    routes: { [VERIFY]: [{ status: 422, body: { error: 'invalid_code', remaining: 1 } }] },
    go: check,
    alert: ['codeWrongOne'],
    focus: 'code',
    phoneFocus: 'code',
  }),
  'authenticator app: too many incorrect codes': () => ({
    ...mfa,
    routes: { [VERIFY]: [lockedFor(900)] },
    go: check,
    values: { code: '' },
    alert: ['codeLocked'],
    sr: 'codeLockedStill',
    is: 'off',
  }),
  'authenticator app: server error': () => ({
    ...mfa,
    routes: { [VERIFY]: [FAILED] },
    go: check,
    values: { code: '123456' },
    alert: ['wrong'],
    focus: 'code',
    phoneFocus: 'code',
  }),
  'authenticator app: code incomplete': () => ({
    ...mfa,
    go: async (t) => {
      await check(t, '123');
      await press(t.confirm);
    },
    alert: ['codeShort'],
    focus: 'code',
    phoneFocus: 'code',
  }),
  'authenticator app: name missing': () => ({
    ...mfa,
    go: (t) => press(t.confirm),
    alert: ['appEmpty'],
    phoneFocus: 'app',
  }),
  'authenticator app: name invalid': () => ({
    ...mfa,
    go: (t) => type(t.app, 'iPhone (work)'),
    alert: ['special'],
  }),
  'authenticator app: name at the limit': () => ({
    ...mfa,
    go: (t) => type(t.app, 'a'.repeat(70)),
    texts: [...mfa.texts, 'appFull'],
    values: { app: 'a'.repeat(64) },
  }),
  'authenticator app: key loading': () => ({
    ...noKey,
    routes: { [KEY]: [never] },
    texts: ['mfaIntro', 'creating'],
  }),
  'authenticator app: key failed': () => ({
    ...noKey,
    routes: { [KEY]: [FAILED] },
    alert: ['keyFailed'],
    quiet: ['retry'],
  }),
  'authenticator app: key locked': () => ({
    ...noKey,
    routes: { [KEY]: [lockedFor(360)] },
    alert: ['keyLocked'],
    sr: 'keyLockedStill',
    off: ['retry'],
  }),

  'recovery codes': () => codes,
  'recovery codes: not confirmed': () => ({
    ...codes,
    go: (t) => press(t.next),
    alert: ['savedErr'],
    focus: 'saved',
  }),

  review: () => review,
  'review: administrator': () => ({ ...review, info: { role: 'admin' } }),
  'review: set up later': () => ({
    ...review,
    info: { mfa_required: false },
    later: true,
    texts: ['reviewIntro', 'notSetUp', 'notSetUpSub'],
  }),
  'review: activating': () => ({
    ...review,
    routes: { [ACCEPT]: [never] },
    go: (t) => press(t.activate),
    main: 'activating',
    is: 'busy',
  }),
  'review: server error': () => ({
    ...review,
    routes: { [ACCEPT]: [FAILED] },
    go: (t) => press(t.activate),
    alert: ['wrong'],
  }),
  'review: maintenance': () => ({
    ...review,
    routes: { [ACCEPT]: [{ status: 503, body: { error: 'maintenance' } }] },
    go: (t) => press(t.activate),
    alert: ['maintenance'],
  }),

  'invitation expired': () => expired,
  'invitation expired: without an inviter': () => ({
    ...expired,
    info: { expired: true, inviter: null },
    texts: ['expiredTextNobody'],
  }),
  'invitation expired: without a system mail': () => ({ ...expired, config: { system_mail_configured: false } }),
  'invitation expired: sending': () => ({
    ...expired,
    routes: { [REQUEST]: [never] },
    go: (t) => press(t.request),
    main: 'sending',
    is: 'busy',
  }),
  'invitation expired: locked': () => ({
    ...expired,
    routes: { [REQUEST]: [lockedFor(360)] },
    go: (t) => press(t.request),
    alert: ['requestLocked'],
    sr: 'lockedStill',
    is: 'off',
  }),
  'invitation expired: server error': () => ({
    ...expired,
    routes: { [REQUEST]: [FAILED] },
    go: (t) => press(t.request),
    alert: ['failed'],
  }),
  'request sent': () => ({ ...sent, routes: { [REQUEST]: [{ status: 202 }] } }),
  'request sent: without a system mail': () => ({
    ...sent,
    routes: { [REQUEST]: [{ status: 202 }] },
    config: { system_mail_configured: false },
    texts: ['sentNoMail'],
  }),
  'invitation invalid': () => ({
    routes: { [LOAD]: [{ status: 404, body: { error: 'not_found' } }] },
    title: 'badTitle',
    doc: 'badDoc',
    texts: ['badText'],
    link: 'toSignIn',
    tile: ['link-off', 'bad'],
    focus: 'badTitle',
  }),
  'invitation not loaded': () => ({ ...notLoaded, routes: { [LOAD]: [FAILED] } }),
  'invitation not loaded: checking': () => ({
    ...notLoaded,
    routes: { [LOAD]: [FAILED, never] },
    go: (t) => press(t.retry),
    main: 'checking',
    is: 'busy',
  }),
};

/** Lays the page out for the desktop or the phone (jsdom has no widths: 0 is a phone) and opens it. */
function open(state: Pick<State, 'info' | 'routes' | 'config'>, layout: Layout, lang: Lang) {
  setPhone(layout === 'phone');
  touch.on = layout === 'phone';
  // As high as it takes for the full intros.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(layout === 'phone' ? 427 : 1440);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(952);
  ui.animations = false;
  prefs.set({ lang });
  session.config = { ...TEST_CONFIG, ...state.config };
  page.params = { token: 'tok' };
  const { calls } = mockApi({ ...inviteRoutes('tok', inviteInfo(undefined, state.info)), ...state.routes });
  return { view: render(Page), calls, t: TEXTS[lang] };
}

const headed = (title: string) => soon(() => expect(bare(heading().textContent)).toBe(title));

/** Opens the page and leads it to the state. */
async function reach(state: State, layout: Layout, lang: Lang) {
  const shown = open(state, layout, lang);
  const { t } = shown;
  // The first focus comes once the invitation is there; what follows moves it on.
  await soon(() => expect(heading()).toHaveFocus());
  if (state.step) await throughInvite(state.step, { later: !!state.later });
  await state.go?.(t);
  await headed(t[state.title]);
  return shown;
}

/** The element with the focus in a state. */
function target(word: Word, t: Words): HTMLElement {
  if (word.endsWith('Title')) return heading();
  if (word === 'retry') return screen.getByRole('button', { name: t[word] });
  if (word === 'saved') return screen.getByRole('checkbox', { name: t[word] });
  return field(t[word]);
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
    const card = view.container.querySelector<HTMLElement>('.card')!;

    // What it says; in the other language for a moment, while the frame measures its height.
    if (state.alert) {
      for (const text of state.alert) {
        await soon(() => expect(view.getByRole('alert')).toHaveTextContent(t[text]));
      }
      if (state.sr) {
        // The ticking time is not read out; a still sentence is.
        expect(view.getByText(t[state.alert[0]!])).toHaveAttribute('aria-hidden', 'true');
        expect(view.getByRole('alert')).toContainElement(view.getByText(t[state.sr]));
      }
    }
    for (const text of state.texts) await soon(() => expect(card).toHaveTextContent(t[text]));
    if (!state.alert) expect(view.queryByRole('alert')).toBeNull();
    for (const [label, value] of Object.entries(state.values ?? {})) expect(field(t[label as Word])).toHaveValue(value);
    if (state.tile) {
      const [symbol, tone] = state.tile;
      expect(card.querySelector(`.tile.${tone} svg`)).toHaveClass(`tabler-icon-${symbol}`);
    }
    // The layout sets the page's title from here.
    expect(guest.title).toBe(t[state.doc]);

    // The main button: in the card, on the phone in the bottom bar.
    if (state.main) {
      const main = view.getByRole('button', { name: t[state.main] });
      if (state.is) expect(main).toHaveAttribute('aria-disabled', 'true');
      else expect(main).not.toHaveAttribute('aria-disabled', 'true');
      if (state.is === 'busy') expect(main).toHaveAttribute('aria-busy', 'true');
      else expect(main).not.toHaveAttribute('aria-busy', 'true');
      expect([card.contains(main), !!main.closest('.bottom')]).toEqual([layout === 'desktop', layout === 'phone']);
    } else {
      expect(view.container.querySelector('.primary, .bottom')).toBeNull();
    }

    // The ways on and back.
    for (const quiet of state.quiet ?? []) {
      const button = within(card).getByRole('button', { name: t[quiet] });
      expect(button).not.toHaveAttribute('aria-disabled', 'true');
    }
    for (const off of state.off ?? []) {
      expect(within(card).getByRole('button', { name: t[off] })).toHaveAttribute('aria-disabled', 'true');
    }
    const offered = [...(state.quiet ?? []), ...(state.off ?? [])].includes('later');
    expect(!!view.queryByRole('button', { name: t.later })).toBe(offered);
    expect(view.queryAllByRole('link').map((a) => [a.textContent.trim(), a.getAttribute('href')])).toEqual(
      state.link ? [[t[state.link], '/login']] : [],
    );
    const back = view.queryByRole('button', { name: t.back });
    expect(!!back).toBe(!state.link);
    if (back) {
      expect([card.contains(back), !!back.closest('.bottom')]).toEqual([layout === 'desktop', layout === 'phone']);
      expect(back.getAttribute('aria-disabled') === 'true').toBe(state.is === 'busy');
    }

    const at = (layout === 'phone' ? state.phoneFocus : undefined) ?? state.focus;
    await soon(() => expect(target(at, t)).toHaveFocus());
  });

  it('invitation: loading', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view, t } = open({ routes: { [LOAD]: [() => new Promise((r) => (answer = r))] } }, layout, lang);
    await headed(t.joinTitle);
    const card = view.container.querySelector<HTMLElement>('.card')!;
    expect(guest.title).toBe(t.joinDoc);
    // Screen readers hear that it loads; the grey bars are for the eyes. The label stands on the desktop only.
    expect(within(card).getByText(t.loading)).toHaveClass('sr-only');
    const details = card.querySelector('.inv');
    expect(details).toHaveAttribute('aria-busy', 'true');
    expect(card.querySelectorAll('.ph')).toHaveLength(10);
    expect([...card.querySelectorAll('.chip')].map((chip) => chip.className.split(' ')[1])).toEqual(
      layout === 'desktop' ? ['top'] : [],
    );
    const accept = view.getByRole('button', { name: t.accept });
    expect(accept).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(accept);
    expect(heading()).toHaveTextContent(t.joinTitle);
    expect(view.getByRole('link', { name: t.signIn })).toHaveAttribute('href', '/login');

    // The invitation fills in where its placeholders were: the frame does not come in again.
    answer({ body: inviteInfo() });
    await soon(() => expect(card).toHaveTextContent(t.joinIntro));
    expect(view.container.querySelector('.card')).toBe(card);
    expect(card.querySelector('.ph')).toBeNull();
    expect(details).not.toHaveAttribute('aria-busy');
    expect(card.querySelectorAll('.chip')).toHaveLength(1);
    expect(view.queryByText(t.loading)).toBeNull();
    expect(accept).toHaveAttribute('aria-disabled', 'false');
    await soon(() => expect(heading()).toHaveFocus());
  });

  it('review: every detail with its "Change"', async () => {
    const { view, t } = await reach({ ...review, info: { role: 'admin' } }, layout, lang);
    const rows = within(view.getByRole('list', { name: t.details }));
    expect(
      rows.getAllByRole('listitem').map((row) => {
        const button = within(row).queryByRole('button');
        const label = row.querySelector('.label')!.textContent;
        // `@roedy/ui` words "Change"; it names its entry, for the mouse as well.
        if (button) {
          expect(button.getAttribute('aria-label')).toContain(label);
          expect(button).toHaveAttribute('title', button.getAttribute('aria-label'));
        }
        return [
          row.querySelector('.value')!.textContent.trim(),
          button && label,
          // A pencil on the phone, where the values need the width.
          !!button?.querySelector('svg'),
        ];
      }),
    ).toEqual([
      ['Alex Example', null, false],
      ['Jordan Hale', t.detailName, layout === 'phone'],
      ['jordan@example.com', null, false],
      ['••••••••••', t.detailPw, layout === 'phone'],
      ['iPhone', t.detailApp, layout === 'phone'],
      [t.codesKept, t.detailCodes, layout === 'phone'],
    ]);
  });

  it('recovery codes: all ten, numbered', async () => {
    const { view, t } = await reach(codes, layout, lang);
    const list = view.getByRole('list', { name: t.codesTitle });
    const shown = within(list).getAllByRole('listitem');
    expect(shown.map((code) => code.textContent.replace(/\s+/g, ''))).toEqual(
      INVITE_CODES.map((code, i) => `${String(i + 1)}${code}`),
    );
  });

  // A phone's on-screen keyboard has no Caps Lock; its shift key shows the state itself.
  it(`password: ${layout === 'desktop' ? 'says' : 'keeps quiet about'} Caps Lock`, async () => {
    const { view, t } = await reach(password, layout, lang);
    for (const label of [t.pw, t.pw2]) {
      field(label).focus();
      await fireEvent.keyDown(field(label), { key: 'A', modifierCapsLock: true });
      const said = () => [...view.container.querySelectorAll('.plain.caps')].map((hint) => hint.textContent.trim());
      await soon(() => expect(said()).toEqual(layout === 'desktop' ? [t.caps] : []));
      const hints = [...view.container.querySelectorAll('.plain.caps')];
      // Under the field that has the focus, and said once.
      for (const hint of hints) expect(field(label).closest('.fld')).toContainElement(hint as HTMLElement);
      expect(view.queryAllByText(t.caps, { selector: '[role=status]' })).toHaveLength(hints.length);
    }
  });

  it.each([
    'invitation',
    'account',
    'password',
    'authenticator app',
    'recovery codes',
    'review',
    'invitation expired',
    'request sent',
    'invitation invalid',
    'invitation not loaded',
  ])('"No connection" over %s says how it goes on', async (name) => {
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
  });
});
