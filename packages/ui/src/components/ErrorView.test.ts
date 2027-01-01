// Taken over from Roedy Mail (`apps/web/src/lib/components/ErrorView.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ErrorCode } from '../errors.ts';
import { BOARD } from '../logos.test.data.ts';
import { connectSettings } from '../settings.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import ErrorView from './ErrorView.svelte';

const nav = vi.hoisted(() => ({ assign: vi.fn(), reload: vi.fn() }));
const DESKTOP = window.innerWidth;
/** Whose error page it is: the logo and the name the app passes in. */
const APP = { logo: BOARD, appName: 'Roedy Hub' };

/** Inside a layout's `main` (`setInMain`, which needs a layout around the page). */
const landmark = vi.hoisted(() => ({ inMain: false }));
vi.mock(import('../landmark.ts'), async (real) => ({
  ...(await real()),
  rootTag: () => () => (landmark.inMain ? 'div' : 'main'),
}));

afterEach(() => {
  landmark.inMain = false;
  phone(false);
  connectSettings({});
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  nav.assign.mockClear();
  nav.reload.mockClear();
  ui.navigated = false;
  ui.reset();
});

/** `location` with recorded `assign` and `reload`. */
function stubLocation() {
  vi.stubGlobal('location', { ...window.location, assign: nav.assign, reload: nav.reload });
}

/** The phone's width (390 px) or the desktop's. */
function phone(on: boolean) {
  Object.defineProperty(window, 'innerWidth', { value: on ? 390 : DESKTOP, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

interface State {
  code: ErrorCode;
  kicker: [string, string];
  title: [string, string];
  text: [string, string];
  /** The tile in the accent (on purpose) rather than rose (went wrong). */
  acc?: boolean;
  float?: boolean;
  /** "Try again" as the main action, "Go to overview" as the second; otherwise "Go to overview" and "Back". */
  retry?: boolean;
}

/** The states of the boards `fehler-nicht-gefunden` and `fehler-gateway`, in English and German (offline: its own file). */
const STATES: State[] = [
  {
    code: '404',
    kicker: ['Error 404', 'Fehler 404'],
    title: ['Page not found', 'Seite nicht gefunden'],
    text: ['The URL is wrong or the page has moved.', 'Die Adresse ist falsch oder die Seite wurde verschoben.'],
  },
  {
    code: '500',
    kicker: ['Error 500', 'Fehler 500'],
    title: ['Something went wrong', 'Etwas ist schiefgelaufen'],
    text: [
      'An unexpected error occurred. Try again.',
      'Ein unerwarteter Fehler ist aufgetreten. Versuchen Sie es erneut.',
    ],
    retry: true,
  },
  {
    code: 'app',
    kicker: ['Error 403', 'Fehler 403'],
    title: ['No access to this app', 'Kein Zugriff auf diese App'],
    text: [
      'You’re signed in, but you don’t have access to this app. Ask your administrator for access.',
      'Sie sind angemeldet, haben aber keinen Zugriff auf diese App. Bitten Sie Ihre Administration um Zugriff.',
    ],
  },
  {
    code: '403',
    kicker: ['Error 403', 'Fehler 403'],
    title: ['Access denied', 'Kein Zugriff'],
    text: [
      'You don’t have permission to view this page. Contact your administrator.',
      'Ihnen fehlt die Berechtigung für diese Seite. Wenden Sie sich an Ihre Administration.',
    ],
  },
  {
    code: '502',
    kicker: ['Error 502', 'Fehler 502'],
    title: ['App not reachable', 'App nicht erreichbar'],
    text: [
      'The app isn’t responding right now. Try again in a moment.',
      'Die App antwortet gerade nicht. Versuchen Sie es gleich noch einmal.',
    ],
    retry: true,
  },
  {
    code: '503',
    kicker: ['Error 503', 'Fehler 503'],
    title: ['App not ready yet', 'App noch nicht bereit'],
    text: [
      'This app is still being set up. Try again later or contact your administrator.',
      'Diese App wird noch eingerichtet. Versuchen Sie es später erneut oder wenden Sie sich an Ihre Administration.',
    ],
    acc: true,
    float: true,
    retry: true,
  },
  {
    code: 'off',
    kicker: ['Error 503', 'Fehler 503'],
    title: ['App switched off', 'App ausgeschaltet'],
    text: [
      'An administrator has switched this app off. Try again later or contact your administrator.',
      'Die Administration hat diese App ausgeschaltet. Versuchen Sie es später erneut oder wenden Sie sich an Ihre Administration.',
    ],
    acc: true,
    retry: true,
  },
  {
    code: 'maintenance',
    kicker: ['Maintenance', 'Wartung'],
    title: ['Down for maintenance', 'Gerade in Wartung'],
    text: [
      'Maintenance is under way, and only administrators can sign in right now. Please try again later.',
      'Gerade laufen Wartungsarbeiten, und nur Administratoren können sich anmelden. Bitte versuchen Sie es später erneut.',
    ],
    acc: true,
    float: true,
    retry: true,
  },
  {
    code: '504',
    kicker: ['Error 504', 'Fehler 504'],
    title: ['The app took too long', 'Die App braucht zu lange'],
    text: [
      'The app didn’t answer in time. Try again.',
      'Die App hat nicht rechtzeitig geantwortet. Versuchen Sie es erneut.',
    ],
    retry: true,
  },
];

/** The actions: what only acts is a button, "Go to overview" a link. */
const ACTIONS = {
  en: { retry: ['button', 'Try again'], home: ['link', 'Go to overview'], back: ['button', 'Back'] },
  de: { retry: ['button', 'Erneut versuchen'], home: ['link', 'Zur Übersicht'], back: ['button', 'Zurück'] },
} as const;

/** "Go to overview": to the hub's home page with a full page load, as the address may be an app's. */
function expectOverview(el: HTMLElement) {
  expect(el).toHaveAttribute('href', '/hub/start');
  expect(el).toHaveAttribute('data-sveltekit-reload');
}

describe.each([
  ['en', 0],
  ['de', 1],
] as const)('error pages in %s', (lang, i) => {
  it.each(STATES)('shows $code on desktop and phone as on the board', (state) => {
    connectSettings({ lang: () => lang });
    const a = ACTIONS[lang];
    const [main, second] = state.retry ? [a.retry, a.home] : [a.home, a.back];
    for (const mobile of [false, true]) {
      phone(mobile);
      const view = render(ErrorView, { code: state.code, ...APP });
      const card = view.getByRole('main');
      expect(within(card).getByRole('heading', { level: 1, name: state.title[i] })).toBeInTheDocument();
      expect(within(card).getByText(state.text[i])).toBeInTheDocument();
      expect(document.title).toBe(`${state.title[i]} – Roedy Hub`);
      // Brand and kicker: in the card's top row on the desktop, in the bar on top on the phone.
      const top = mobile ? view.getByRole('banner') : card.querySelector<HTMLElement>('.brand-row')!;
      expect(within(top).getByText('Roedy Hub')).toBeInTheDocument();
      expect(within(top).getByText(state.kicker[i])).toBeInTheDocument();
      // The tile: rose for what went wrong, the accent for what is on purpose; a waiting one bobs.
      const tile = card.querySelector('.tile')!;
      expect(tile).toHaveAttribute('aria-hidden', 'true');
      expect(tile.classList.contains('acc')).toBe(!!state.acc);
      expect(!!card.querySelector('.float.on')).toBe(!!state.float);
      // The main action in the card, on the phone in the bar at the bottom (a link there in a landmark of its own); the
      // second one in the card.
      const pill = view.getByRole(main[0], { name: main[1] });
      expect(pill).toHaveClass('pill');
      expect(card.contains(pill)).toBe(!mobile);
      expect(!!pill.closest('nav')).toBe(mobile && !state.retry);
      expect(within(card).getByRole(second[0], { name: second[1] })).toHaveClass('link');
      expectOverview(view.getByRole('link'));
      // The deck behind the card on the desktop only; no buttons for language and theme.
      expect(!!view.container.querySelector('.deck')).toBe(!mobile);
      expect(view.getAllByRole('button')).toHaveLength(1);
      view.unmount();
    }
  });
});

describe('error page', () => {
  it('leads to the overview and back on 404, with the heading focused', async () => {
    stubLocation();
    const view = render(ErrorView, { code: '404', ...APP });
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toHaveFocus();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    expectOverview(view.getByRole('link', { name: 'Go to overview' }));
    // Without history in the hub "Back" leads to the overview as well, otherwise back in the history.
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(nav.assign).toHaveBeenCalledExactlyOnceWith('/hub/start');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    ui.navigated = true;
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledOnce();
    // The Navigation API knows exactly: without a previous page you stay in the hub.
    vi.stubGlobal('navigation', { canGoBack: false });
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.assign).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    'shows "Trying again" while "Try again" runs and the page loads again (phone: %s)',
    async (mobile) => {
      vi.useFakeTimers();
      stubLocation();
      phone(mobile);
      const view = render(ErrorView, { code: '502', ...APP });
      const button = view.getByRole('button', { name: 'Try again' });
      expect(button).toHaveAttribute('aria-disabled', 'false');
      expect(button).toHaveAttribute('aria-busy', 'false');
      await fireEvent.click(button);
      const busy = view.getByRole('button', { name: 'Loading' });
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      expect(busy).toHaveAttribute('aria-busy', 'true');
      expect(busy.querySelector('.spin')).not.toBeNull();
      // Once only, and at least 900 ms.
      await fireEvent.click(busy);
      await vi.advanceTimersByTimeAsync(899);
      expect(nav.reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(nav.reload).toHaveBeenCalledOnce();
      // Until the new page is there.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(view.getByRole('button', { name: 'Loading' })).toHaveAttribute('aria-busy', 'true');
      expect(nav.reload).toHaveBeenCalledOnce();
    },
  );

  it.each([false, true])('hands the focus on across the phone’s width (phone at first: %s)', (mobile) => {
    phone(mobile);
    const view = render(ErrorView, { code: '502', ...APP });
    // The heading has it from entering, then each action; the main one moves between the card and the bottom bar.
    const targets = [
      () => view.getByRole('heading', { level: 1 }),
      () => view.getByRole('button', { name: 'Try again' }),
      () => view.getByRole('link', { name: 'Go to overview' }),
    ];
    for (const target of targets) {
      target().focus();
      for (const now of [!mobile, mobile]) {
        const before = target();
        phone(now);
        flushSync();
        // Built anew, with the focus.
        expect(target()).not.toBe(before);
        expect(target()).toHaveFocus();
      }
    }
  });

  it('takes no focus across the phone’s width that it did not have', () => {
    render(ErrorView, { code: '502', ...APP });
    (document.activeElement as HTMLElement).blur();
    phone(true);
    flushSync();
    expect(document.body).toHaveFocus();
  });

  it('runs its own "Try again" and offers it again afterwards', async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve());
    const view = render(ErrorView, { code: '500', ...APP, retry });
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await vi.advanceTimersByTimeAsync(900);
    expect(retry).toHaveBeenCalledOnce();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Go to overview' })).toBeInTheDocument();
  });

  it('shows the hub’s maintenance page with the administrators’ note and "Sign out"', async () => {
    const signOut = vi.fn();
    const view = render(ErrorView, {
      code: 'maintenance',
      ...APP,
      note: 'New hardware.\nExpected back at about 2:00 PM.',
      signOut,
    });
    expect(view.getByText(/New hardware\./)).toHaveClass('note');
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.queryByRole('link')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it.each([false, true])('shows the logo and the name it gets, and nothing under the card (phone: %s)', (mobile) => {
    phone(mobile);
    const view = render(ErrorView, { code: '404', ...APP });
    const brand = view.container.querySelector<HTMLElement>('.brand')!;
    expect(within(brand).getByText('Roedy Hub')).toBeInTheDocument();
    const logo = brand.querySelector<HTMLElement>('.logo .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'board');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe(BOARD.plate.base);
    expect(view.queryByRole('contentinfo')).toBeNull();
    expect(view.getAllByRole('link')).toEqual([view.getByRole('link', { name: 'Go to overview' })]);
  });

  it('names the second action in German', () => {
    connectSettings({ lang: () => 'de' });
    const view = render(ErrorView, { code: 'maintenance', ...APP, signOut: () => {} });
    expect(view.getByRole('button', { name: 'Abmelden' })).toBeInTheDocument();
  });

  it.each([false, true])('shows only the card’s content inside a layout’s main (phone: %s)', (mobile) => {
    landmark.inMain = true;
    phone(mobile);
    const view = render(ErrorView, { code: '403', ...APP });
    // The frame has its own brand, bars and landmarks.
    expect(view.queryByRole('main')).toBeNull();
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('contentinfo')).toBeNull();
    expect(view.queryByText('Roedy Hub')).toBeNull();
    expect(view.container.querySelector('.deck')).toBeNull();
    // The kicker above the tile; both actions in the content, also on the phone.
    const tile = view.container.querySelector('.tile')!;
    expect(view.getByText('Error 403').compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.getByRole('heading', { level: 1, name: 'Access denied' })).toHaveFocus();
    const home = view.getByRole('link', { name: 'Go to overview' });
    expect(home).toHaveClass('pill');
    expectOverview(home);
    expect(view.getByRole('button', { name: 'Back' })).toHaveClass('link');
    expect(view.getAllByRole('button')).toHaveLength(1);
  });
});
