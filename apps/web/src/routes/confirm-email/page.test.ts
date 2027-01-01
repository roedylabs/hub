// Page tests of "Confirm email address"; the flow's rules (phases, lock, races) are in `#lib/email-confirm.test.ts`.
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { setPhone, TEST_CONFIG } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));
const shake = vi.hoisted(() => vi.fn());
vi.mock('@roedy/ui', async (importOriginal) => ({ ...(await importOriginal<typeof import('@roedy/ui')>()), shake }));

type Routes = Parameters<typeof mockApi>[0];

/** The link's answer for a guest and for the signed-in owner. */
const LINK = { email: 'new@example.com', own_session: false };
const GUEST = { ...LINK, state: 'valid' };
const OWNER = { ...GUEST, own_session: true, current_email: 'alex@example.com' };
const FAILED = { status: 500, body: { error: 'internal' } };
const LOCKED = { status: 429, body: { error: 'rate_limited', retry_after: 300 } };
/** The server answers the attempts of "No connection". */
const answers = () => ({ 'GET public/config': [{ body: { setup_required: false } }] });

const lost = () => Promise.reject(new TypeError('Failed to fetch'));
const never = () => new Promise<{ body: unknown }>(() => {});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  shake.mockClear();
  setPhone(false);
  session.config = null;
  page.url = new URL('http://localhost/');
  localStorage.clear();
  prefs.reset();
  ui.reset();
});

type Layout = 'desktop' | 'phone';

/** The page for `token`; the frame lays itself out for its own width, which jsdom does not know (0: a phone). */
function show(routes: Routes, { token = 'tok', layout = 'desktop' }: { token?: string; layout?: Layout } = {}) {
  setPhone(layout === 'phone');
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(layout === 'phone' ? 390 : 1440);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844);
  ui.animations = false;
  session.config = TEST_CONFIG;
  page.url = new URL(`http://localhost/confirm-email?token=${token}`);
  const api = mockApi(routes);
  return { view: render(Page), ...api };
}

const heading = () => screen.getByRole('heading', { level: 1 });
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const paths = (calls: { path: string }[]) => calls.map((c) => c.path);
/** What the page's status region says. */
const said = () => screen.getByRole('status').textContent.trim();
const titled = (text: string) => vi.waitFor(() => expect(heading()).toHaveTextContent(text));
const asked = () => screen.findByText('new@example.com');

/** What a state shows in one language. */
interface Shown {
  title: string;
  /** The sentences and addresses in the card. */
  texts: string[];
  /** The main button. */
  main: string;
  alert?: string;
}
interface State {
  check: Routes[string];
  confirm?: Routes[string];
  /** Presses the main button first ("Confirm email address" or "Try again"). */
  press?: true;
  /** The main button is greyed out, or busy. */
  is?: 'off' | 'busy';
  /** The main button is a link to this page. */
  href?: string;
  back?: true;
  en: Shown;
  de: Shown;
}

// The English words are spelled out, the German ones come from the messages.
const german = { locale: 'de' } as const;
const app = 'Roedy Hub';
const email = 'new@example.com';
const EN = { title: 'Confirm your new email address', main: 'Confirm email address' };
const DE = { title: m.ce_title({}, german), main: m.ce_confirm({}, german) };
const ASK_EN = [
  'Your Roedy Hub account then uses this address for sign-in and notifications. Until then your current address stays valid.',
  'New address',
  'new@example.com',
  'Didn’t request this change? Just close this page – nothing will change.',
];
const ASK_DE = [m.ce_intro({ app }, german), m.ce_new({}, german), email, m.ce_fine({}, german)];
/** The lock's message; `@roedy/ui` words the wait in the page's language only, the browser says it the same. */
const LOCKED_DE = m.ce_locked(
  { t: (5).toLocaleString('de-DE', { style: 'unit', unit: 'minute', unitDisplay: 'long' }) },
  german,
);
/** The sentences under the main button. */
const UNDER: Record<'en' | 'de', string[]> = {
  en: [ASK_EN[3]!, 'Something went wrong. Please try again.'],
  de: [m.ce_fine({}, german), m.ce_error({}, german)],
};

/** Every state of the page. */
const STATES: Record<string, () => State> = {
  valid: () => ({
    check: [{ body: OWNER }],
    en: { ...EN, texts: [...ASK_EN, 'Current address', 'alex@example.com'] },
    de: { ...DE, texts: [...ASK_DE, m.ce_old({}, german), 'alex@example.com'] },
  }),
  'valid, not signed in': () => ({
    check: [{ body: GUEST }],
    en: { ...EN, texts: ASK_EN },
    de: { ...DE, texts: ASK_DE },
  }),
  confirming: () => ({
    check: [{ body: OWNER }],
    confirm: [never],
    press: true,
    is: 'busy',
    en: { ...EN, texts: ASK_EN, main: 'Confirming …' },
    de: { ...DE, texts: ASK_DE, main: m.ce_confirming({}, german) },
  }),
  'confirming failed': () => ({
    check: [{ body: OWNER }],
    confirm: [FAILED],
    press: true,
    en: { ...EN, texts: ASK_EN, alert: 'Something went wrong. Please try again.' },
    de: { ...DE, texts: ASK_DE, alert: m.ce_error({}, german) },
  }),
  confirmed: () => ({
    check: [{ body: GUEST }],
    confirm: [{ body: { ...LINK, state: 'confirmed' } }],
    press: true,
    href: '/hub/start',
    en: {
      title: 'Email address confirmed',
      texts: ['Your account now uses new@example.com. Sign in with it from now on.'],
      main: 'Continue to Roedy Hub',
    },
    de: {
      title: m.ce_ok_title({}, german),
      texts: [m.ce_ok_text({ email }, german)],
      main: m.ce_continue({ app }, german),
    },
  }),
  'already confirmed': () => ({
    check: [{ body: { ...LINK, state: 'already_confirmed' } }],
    href: '/hub/start',
    en: {
      title: 'Already confirmed',
      texts: ['new@example.com is already your account’s address. There’s nothing more to do.'],
      main: 'Continue to Roedy Hub',
    },
    de: {
      title: m.ce_already_title({}, german),
      texts: [m.ce_already_text({ email }, german)],
      main: m.ce_continue({ app }, german),
    },
  }),
  'address taken': () => ({
    check: [{ body: { ...LINK, state: 'taken' } }],
    href: '/hub/account/profile',
    back: true,
    en: {
      title: 'Address already in use',
      texts: [
        'new@example.com now belongs to another account. Your current address stays valid – choose another one in your profile.',
      ],
      main: 'Open profile',
    },
    de: {
      title: m.ce_taken_title({}, german),
      texts: [m.ce_taken_text({ email }, german)],
      main: m.ce_profile({}, german),
    },
  }),
  'link invalid': () => ({
    check: [{ body: { state: 'invalid', own_session: false } }],
    href: '/hub/account/profile',
    back: true,
    en: {
      title: 'Link invalid or expired',
      texts: [
        'The link is older than 24 hours, was already used, or was replaced by a newer one. Request the change again in your profile.',
      ],
      main: 'Open profile',
    },
    de: {
      title: m.ce_bad_title({}, german),
      texts: [m.ce_bad_text({}, german)],
      main: m.ce_profile({}, german),
    },
  }),
  checking: () => ({
    check: [never],
    is: 'off',
    en: { ...EN, texts: ['Checking …'] },
    de: { ...DE, texts: [m.ce_checking({}, german)] },
  }),
  'check failed': () => ({
    check: [FAILED],
    en: { ...EN, texts: [], main: 'Try again', alert: 'Couldn’t check the link. Please try again.' },
    de: { ...DE, texts: [], main: m.ce_retry({}, german), alert: m.ce_check_failed({}, german) },
  }),
  'check failed, trying again': () => ({
    check: [FAILED, never],
    press: true,
    is: 'busy',
    en: { ...EN, texts: [], main: 'Checking …', alert: 'Couldn’t check the link. Please try again.' },
    de: { ...DE, texts: [], main: m.ce_checking({}, german), alert: m.ce_check_failed({}, german) },
  }),
  locked: () => ({
    check: [LOCKED],
    is: 'off',
    en: { ...EN, texts: [], alert: 'Too many attempts – try again in 5 minutes.' },
    de: { ...DE, texts: [], alert: LOCKED_DE },
  }),
  'locked at the button': () => ({
    check: [{ body: OWNER }],
    confirm: [LOCKED],
    press: true,
    is: 'off',
    en: { ...EN, texts: [], alert: 'Too many attempts – try again in 5 minutes.' },
    de: { ...DE, texts: [], alert: LOCKED_DE },
  }),
};

describe.each([
  ['desktop', 'en'],
  ['desktop', 'de'],
  ['phone', 'en'],
  ['phone', 'de'],
] as const)('every state (%s, %s)', (layout, lang) => {
  it.each(Object.entries(STATES))('%s', async (name, make) => {
    const state = make();
    const shown = state[lang];
    prefs.set({ lang });
    const { view, calls } = show(
      { 'POST auth/email/check': state.check, 'POST auth/email/confirm': state.confirm ?? [] },
      { layout },
    );
    if (state.press) {
      const first = state.confirm ? { en: EN.main, de: DE.main } : { en: 'Try again', de: m.ce_retry({}, german) };
      await vi.waitFor(() => expect(button(first[lang])).not.toHaveAttribute('aria-disabled'));
      await press(first[lang]);
    }
    const main = await view.findByRole(state.href ? 'link' : 'button', { name: shown.main });
    if (shown.alert) expect(await view.findByRole('alert')).toHaveTextContent(shown.alert);
    else expect(view.queryByRole('alert')).toBeNull();
    for (const text of shown.texts) expect((await view.findAllByText(text)).length).toBeGreaterThan(0);
    expect(heading()).toHaveTextContent(shown.title);
    // The layout sets the page's title from here.
    expect(guest.title).toBe(lang === 'en' ? 'Confirm email address · Roedy Hub' : m.ce_doc_title({ app }, german));

    expect(main.getAttribute('aria-disabled')).toBe(state.is ? 'true' : null);
    expect(main.getAttribute('aria-busy')).toBe(state.is === 'busy' ? 'true' : null);
    // On the phone the main button lies in the bottom bar; the sentences under it stay in the card.
    const card = view.container.querySelector('.card')!;
    expect([card.contains(main), !!main.closest('.bottom')]).toEqual([layout === 'desktop', layout === 'phone']);
    for (const text of view.queryAllByText((words) => UNDER[lang].includes(words))) expect(card).toContainElement(text);
    // A link in the bottom bar lies outside the main part: in a landmark of its own.
    if (state.href) expect(main.closest(layout === 'phone' ? 'nav' : 'main')).not.toBeNull();
    // The links: the main button of a result, and the way back to sign-in from a dead link.
    const links = view.queryAllByRole('link').map((a) => [a.textContent.trim(), a.getAttribute('href')]);
    const next = state.href ? [[shown.main, state.href]] : [];
    const back = state.back ? [[lang === 'en' ? 'Back to sign-in' : m.ce_to_sign_in({}, german), '/login']] : [];
    expect(links).toEqual(layout === 'desktop' ? [...next, ...back] : [...back, ...next]);
    // The current address only for its owner, struck through.
    const current = view.queryByText('alex@example.com');
    expect(current?.tagName).toBe(name === 'valid' || name.startsWith('confirming') ? 'S' : undefined);
    // Opening only checks; nothing is confirmed without the button.
    expect(paths(calls).includes('auth/email/confirm')).toBe(!!state.confirm);
    // The heading has the focus, on entering and on a result.
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    view.unmount();
  });
});

describe('from one state to the next', () => {
  it('only checks the link on opening, with grey placeholders in the meantime', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view, calls } = show({ 'POST auth/email/check': [() => new Promise((resolve) => (answer = resolve))] });
    expect(view.container.querySelectorAll('.sk, .skbox')).toHaveLength(2);
    expect(calls.map((c) => [c.path, c.body])).toEqual([['auth/email/check', { token: 'tok' }]]);
    answer({ body: OWNER });
    await asked();
    expect(view.container.querySelectorAll('.sk, .skbox')).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('confirms once, however often the button is pressed, and moves the focus to the result', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view, calls } = show({
      'POST auth/email/check': [{ body: GUEST }],
      'POST auth/email/confirm': [() => new Promise((resolve) => (answer = resolve))],
    });
    await asked();
    const [frame, tile] = [heading(), view.container.querySelector('.tile')!];
    button(EN.main).focus();
    await press(EN.main);
    await press('Confirming …');
    answer({ body: { ...LINK, state: 'confirmed' } });
    await titled('Email address confirmed');
    expect(paths(calls)).toEqual(['auth/email/check', 'auth/email/confirm']);
    // The frame stays, so it does not come in again; its tile turns sage.
    expect(heading()).toBe(frame);
    expect(view.container.querySelector('.tile')).toBe(tile);
    expect(tile).toHaveClass('ok');
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    // The focus says it: the status region stays quiet.
    expect(said()).toBe('');
  });

  it('says a result that comes by itself, the focus stays where it is', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    show({ 'POST auth/email/check': [() => new Promise((resolve) => (answer = resolve))] });
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    const theme = button('Dark theme');
    theme.focus();
    answer({ body: GUEST });
    await asked();
    await vi.waitFor(() => expect(said()).toBe('New address: new@example.com'));
    expect(theme).toHaveFocus();
  });

  it('says a dead link on the heading, which has the focus already', async () => {
    show({ 'POST auth/email/check': [{ body: { state: 'invalid', own_session: false } }] });
    await titled('Link invalid or expired');
    await vi.waitFor(() => expect(said()).toBe('Link invalid or expired'));
    expect(heading()).toHaveFocus();
  });

  it('keeps the button after a failed confirmation; the sentence goes with the next attempt', async () => {
    const { view } = show({
      'POST auth/email/check': [{ body: OWNER }],
      'POST auth/email/confirm': [FAILED, never],
    });
    await asked();
    button(EN.main).focus();
    await press(EN.main);
    await view.findByRole('alert');
    expect(button(EN.main)).toHaveFocus();
    await press(EN.main);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('"Try again": failing again shakes the card and is said, an answer moves the focus to the heading', async () => {
    const { view } = show({ 'POST auth/email/check': [FAILED, FAILED, { body: OWNER }] });
    await view.findByRole('alert');
    expect(shake).not.toHaveBeenCalled();
    button('Try again').focus();
    await press('Try again');
    await vi.waitFor(() => expect(said()).toBe('Couldn’t check the link. Please try again.'));
    // The tile wobbles around its tilt.
    const [card, tile] = [view.container.querySelector('.card'), view.container.querySelector('.tile')];
    expect(shake.mock.calls).toEqual([[card, tile, [-6, -15, 2, -10, -6]]]);
    expect(button('Try again')).toHaveFocus();
    await press('Try again');
    // Said anew when it fails once more.
    expect(said()).toBe('');
    await asked();
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(view.queryByRole('alert')).toBeNull();
    expect(shake).toHaveBeenCalledOnce();
  });

  it('a lock: a sentence that stands still for screen readers; the page checks again when it ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { view, calls } = show({
      'POST auth/email/check': [
        { status: 429, body: { error: 'rate_limited', retry_after: 3 } },
        { body: { state: 'taken', ...LINK } },
      ],
    });
    const alert = await view.findByRole('alert');
    const [ticking, still] = [
      view.getByText(/^Too many attempts – try again in/),
      view.getByText(/^Too many attempts\./),
    ];
    expect(alert).toContainElement(ticking);
    expect(ticking).toHaveAttribute('aria-hidden', 'true');
    expect(alert).toContainElement(still);
    expect(still).toHaveTextContent('Too many attempts. Entry is locked for a moment.');
    // Nothing is being checked now.
    expect(view.queryByText('Checking …')).toBeNull();
    await vi.advanceTimersByTimeAsync(3300);
    await titled('Address already in use');
    expect(view.queryByRole('alert')).toBeNull();
    expect(said()).toBe('Address already in use');
    expect(paths(calls)).toEqual(['auth/email/check', 'auth/email/check']);
    view.unmount();
  });

  it('a lock met by the button: placeholders and the sentence, the focus stays; then the link is there again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { view, calls } = show({
      'POST auth/email/check': [{ body: OWNER }, { body: OWNER }],
      'POST auth/email/confirm': [{ status: 429, body: { error: 'rate_limited', retry_after: 3 } }],
    });
    await asked();
    const main = button(EN.main);
    main.focus();
    await press(EN.main);
    expect(await view.findByRole('alert')).toHaveTextContent('Too many attempts – try again in');
    expect(view.container.querySelectorAll('.sk, .skbox')).toHaveLength(2);
    expect(view.queryByText('new@example.com')).toBeNull();
    expect(main).toHaveFocus();
    expect(main).toHaveAttribute('aria-disabled', 'true');
    await press(EN.main);
    expect(paths(calls)).toEqual(['auth/email/check', 'auth/email/confirm']);
    await vi.advanceTimersByTimeAsync(3300);
    await asked();
    expect(view.queryByRole('alert')).toBeNull();
    // It comes by itself: said, the focus stays on the button, which works again.
    await vi.waitFor(() => expect(said()).toBe('New address: new@example.com'));
    expect(main).toHaveFocus();
    expect(main).not.toHaveAttribute('aria-disabled');
    expect(paths(calls)).toEqual(['auth/email/check', 'auth/email/confirm', 'auth/email/check']);
    view.unmount();
  });

  it('checks a new link when the address changes', async () => {
    const { calls } = show({
      'POST auth/email/check': [{ body: { state: 'invalid', own_session: false } }, { body: OWNER }],
    });
    await titled('Link invalid or expired');
    page.url = new URL('http://localhost/confirm-email?token=next');
    await asked();
    expect(calls.map((c) => c.body)).toEqual([{ token: 'tok' }, { token: 'next' }]);
  });
});

describe('Enter', () => {
  const ask = (check: Routes[string] = [{ body: GUEST }]) => {
    const shown = show({
      'POST auth/email/check': check,
      'POST auth/email/confirm': [{ body: { ...LINK, state: 'confirmed' } }],
      ...answers(),
    });
    const confirmed = () => paths(shown.calls).includes('auth/email/confirm');
    return { ...shown, confirmed };
  };

  it('confirms from the heading and from an empty space', async () => {
    for (const target of [heading, () => document.body]) {
      const { view, confirmed } = ask();
      await asked();
      await fireEvent.keyDown(target(), { key: 'Enter' });
      expect(confirmed()).toBe(true);
      await titled('Email address confirmed');
      view.unmount();
    }
  });

  it.each([
    ['held down', { repeat: true }],
    ['of an input method', { isComposing: true }],
    ['with Shift', { shiftKey: true }],
    ['with Ctrl', { ctrlKey: true }],
    ['with Alt', { altKey: true }],
    ['with Meta', { metaKey: true }],
  ])('does nothing %s', async (_name, how) => {
    const { confirmed } = ask();
    await asked();
    await fireEvent.keyDown(heading(), { key: 'Enter', ...how });
    expect(confirmed()).toBe(false);
  });

  it('stays with a button', async () => {
    const { confirmed } = ask();
    await asked();
    await fireEvent.keyDown(button('Dark theme'), { key: 'Enter' });
    expect(confirmed()).toBe(false);
  });

  it('does nothing before the link is checked, after a failed check and under "No connection"', async () => {
    const checking = ask([never]);
    await fireEvent.keyDown(heading(), { key: 'Enter' });
    checking.view.unmount();
    const failed = ask([FAILED]);
    await failed.view.findByRole('alert');
    await fireEvent.keyDown(heading(), { key: 'Enter' });
    expect(paths(failed.calls)).toEqual(['auth/email/check']);
    failed.view.unmount();
    const offline = ask();
    await asked();
    await fireEvent(window, new Event('offline'));
    await screen.findByRole('alertdialog');
    await fireEvent.keyDown(document.body, { key: 'Enter' });
    expect([checking.confirmed(), failed.confirmed(), offline.confirmed()]).toEqual([false, false, false]);
  });
});

describe('No connection', () => {
  /** The message is over the page, which screen readers do not see behind it. */
  async function message(view: { container: Element }) {
    const dialog = await screen.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog).toHaveAccessibleDescription(
      'Check your internet connection. You can carry on as soon as you’re back online. Your details are kept.',
    );
    expect(view.container.querySelector('.root')).toHaveAttribute('aria-hidden', 'true');
    return dialog;
  }
  const gone = () => vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

  it('covers a lost check, which runs again by itself once the server answers', async () => {
    const { view, calls } = show({ 'POST auth/email/check': [lost, { body: GUEST }], ...answers() });
    await message(view);
    // Not "Couldn’t check the link": there was no answer.
    expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
    await press('Try now');
    await gone();
    await asked();
    expect(paths(calls)).toEqual(['auth/email/check', 'public/config', 'auth/email/check']);
    expect(view.container.querySelector('.root')).not.toHaveAttribute('aria-hidden');
    await vi.waitFor(() => expect(said()).toBe('New address: new@example.com'));
  });

  it('covers a lost confirmation, which waits for the button', async () => {
    const { view, calls } = show({
      'POST auth/email/check': [{ body: GUEST }],
      'POST auth/email/confirm': [lost, { body: { ...LINK, state: 'already_confirmed' } }],
      // A server error is an answer, too.
      'GET public/config': [FAILED],
    });
    await asked();
    button(EN.main).focus();
    await press(EN.main);
    await message(view);
    await press('Try now');
    await gone();
    expect(paths(calls)).toEqual(['auth/email/check', 'auth/email/confirm', 'public/config']);
    expect(screen.queryByRole('alert')).toBeNull();
    // The focus goes back to the button; the first attempt went through after all.
    await vi.waitFor(() => expect(button(EN.main)).toHaveFocus());
    await press(EN.main);
    await titled('Already confirmed');
  });

  it('comes and goes with the browser’s own connection', async () => {
    const { view, calls } = show({ 'POST auth/email/check': [{ body: GUEST }], ...answers() });
    await asked();
    await fireEvent(window, new Event('offline'));
    await message(view);
    await fireEvent(window, new Event('online'));
    await gone();
    expect(paths(calls)).toEqual(['auth/email/check', 'public/config']);
    expect(button(EN.main)).toBeInTheDocument();
  });

  it('comes when a request beside the page gets no answer', async () => {
    const { view, calls } = show({ 'POST auth/email/check': [{ body: GUEST }], ...answers() });
    await asked();
    network.record(location.origin, false);
    await message(view);
    await press('Try now');
    await gone();
    expect(paths(calls)).toEqual(['auth/email/check', 'public/config']);
  });

  it('leaves with the page', async () => {
    const { view } = show({ 'POST auth/email/check': [lost] });
    await message(view);
    view.unmount();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
