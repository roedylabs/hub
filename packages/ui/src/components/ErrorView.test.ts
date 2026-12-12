// Taken over from Roedy Mail (`apps/web/src/lib/components/ErrorView.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND0 } from '../branding.ts';
import type { ErrorCode } from '../errors.ts';
import { mkLogo } from '../logo.ts';
import { connectSettings } from '../settings.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import ErrorView from './ErrorView.svelte';

const nav = vi.hoisted(() => ({ assign: vi.fn(), reload: vi.fn() }));
const DESKTOP = window.innerWidth;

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

/** The organization's links as the hub passes them: checked addresses, the terms of use not set. */
const LEGAL = {
  help: 'https://help.example.com/',
  imprint: 'https://example.com/legal-notice',
  privacy: 'https://example.com/privacy',
  terms: null,
};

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

/** The states of the boards `fehler-nicht-gefunden` and `fehler-gateway` and the offline state, in English and German. */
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
  {
    code: 'offline',
    kicker: ['Offline', 'Offline'],
    title: ['No connection', 'Keine Verbindung'],
    text: [
      'Check your internet connection and try again.',
      'Prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.',
    ],
    retry: true,
  },
];

const ACTIONS = {
  en: { retry: 'Try again', home: 'Go to overview', back: 'Back' },
  de: { retry: 'Erneut versuchen', home: 'Zur Übersicht', back: 'Zurück' },
};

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
      const view = render(ErrorView, { code: state.code, appName: 'Example Org' });
      const card = view.getByRole('main');
      expect(within(card).getByRole('heading', { level: 1, name: state.title[i] })).toBeInTheDocument();
      expect(within(card).getByText(state.text[i])).toBeInTheDocument();
      expect(document.title).toBe(`${state.title[i]} – Example Org`);
      // Brand and kicker: in the card's top row on the desktop, in the bar on top on the phone.
      const top = mobile ? view.getByRole('banner') : card.querySelector<HTMLElement>('.brand-row')!;
      expect(within(top).getByText('Example Org')).toBeInTheDocument();
      expect(within(top).getByText(state.kicker[i])).toBeInTheDocument();
      // The tile: rose for what went wrong, the accent for what is on purpose; a waiting one bobs.
      const tile = card.querySelector('.tile')!;
      expect(tile).toHaveAttribute('aria-hidden', 'true');
      expect(tile.classList.contains('acc')).toBe(!!state.acc);
      expect(!!card.querySelector('.float.on')).toBe(!!state.float);
      // The main action in the card, on the phone in the bar at the bottom; the second one in the card.
      const pill = view.getByRole('button', { name: main });
      expect(pill).toHaveClass('pill');
      expect(card.contains(pill)).toBe(!mobile);
      expect(within(card).getByRole('button', { name: second })).toHaveClass('link');
      // The deck behind the card on the desktop only; no buttons for language and theme.
      expect(!!view.container.querySelector('.deck')).toBe(!mobile);
      expect(view.getAllByRole('button')).toHaveLength(2);
      view.unmount();
    }
  });
});

describe('error page', () => {
  it('leads to the overview and back on 404, with the heading focused', async () => {
    stubLocation();
    const view = render(ErrorView, { code: '404', appName: 'Roedy Hub' });
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toHaveFocus();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    // A full page load: the address may belong to an app behind the gateway.
    await fireEvent.click(view.getByRole('button', { name: 'Go to overview' }));
    expect(nav.assign).toHaveBeenLastCalledWith('/');
    // Without history in the hub "Back" leads to the overview, otherwise back in the history.
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(nav.assign).toHaveBeenCalledTimes(2);
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    ui.navigated = true;
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledOnce();
    // The Navigation API knows exactly: without a previous page you stay in the hub.
    vi.stubGlobal('navigation', { canGoBack: false });
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.assign).toHaveBeenCalledTimes(3);
  });

  it.each([false, true])(
    'shows "Trying again" while "Try again" runs and the page loads again (phone: %s)',
    async (mobile) => {
      vi.useFakeTimers();
      stubLocation();
      phone(mobile);
      const view = render(ErrorView, { code: '502', appName: 'Roedy Hub' });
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
    const view = render(ErrorView, { code: '502', appName: 'Example Org', support: 'support@example.com' });
    // The heading has it from entering, then each action; the main one moves between the card and the bottom bar.
    const targets = [
      () => view.getByRole('heading', { level: 1 }),
      () => view.getByRole('button', { name: 'Try again' }),
      () => view.getByRole('button', { name: 'Go to overview' }),
      () => view.getByRole('link', { name: 'Contact support' }),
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
    render(ErrorView, { code: '502', appName: 'Example Org' });
    (document.activeElement as HTMLElement).blur();
    phone(true);
    flushSync();
    expect(document.body).toHaveFocus();
  });

  it('runs its own "Try again" and offers it again afterwards', async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve());
    const view = render(ErrorView, { code: '500', appName: 'Roedy Hub', retry });
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await vi.advanceTimersByTimeAsync(900);
    expect(retry).toHaveBeenCalledOnce();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Go to overview' })).toBeInTheDocument();
  });

  it('shows the hub’s maintenance page with the administrators’ note and "Sign out"', async () => {
    const signOut = vi.fn();
    const view = render(ErrorView, {
      code: 'maintenance',
      appName: 'Roedy Hub',
      note: 'New hardware.\nExpected back at about 2:00 PM.',
      signOut,
    });
    expect(view.getByText(/New hardware\./)).toHaveClass('note');
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Go to overview' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it('offers support only with an organization address', () => {
    const view = render(ErrorView, { code: '502', appName: 'Example Org', support: 'support@example.com' });
    expect(view.getByText(/Still having trouble\?/)).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Contact support' })).toHaveAttribute(
      'href',
      'mailto:support@example.com?subject=Error%20502%20in%20Example%20Org',
    );
    view.unmount();
    const plain = render(ErrorView, { code: '502', appName: 'Example Org' });
    expect(plain.queryByText(/Still having trouble\?/)).toBeNull();
  });

  it.each([false, true])('puts the organization’s links into the footer, those given (phone: %s)', (mobile) => {
    phone(mobile);
    const view = render(ErrorView, { code: '404', appName: 'Example Org', legal: LEGAL });
    const footer = view.getByRole('contentinfo');
    const links = within(footer).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Help', 'https://help.example.com/'],
      ['Legal notice', 'https://example.com/legal-notice'],
      ['Privacy', 'https://example.com/privacy'],
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    view.unmount();
    // Without any: no footer.
    const plain = render(ErrorView, { code: '404', appName: 'Example Org', legal: { privacy: null } });
    expect(plain.queryByRole('contentinfo')).toBeNull();
  });

  it('names the links, support and the second actions in German', () => {
    connectSettings({ lang: () => 'de' });
    const view = render(ErrorView, {
      code: 'maintenance',
      appName: 'Beispiel GmbH',
      support: 'support@beispiel.example',
      legal: { ...LEGAL, terms: 'https://example.com/terms' },
      signOut: () => {},
    });
    expect(
      within(view.getByRole('contentinfo'))
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['Hilfe', 'Impressum', 'Datenschutz', 'Nutzungsbedingungen']);
    expect(view.getByText(/Besteht das Problem weiter\?/)).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Support kontaktieren' })).toHaveAttribute(
      'href',
      'mailto:support@beispiel.example?subject=Wartung%20in%20Beispiel%20GmbH',
    );
    expect(view.getByRole('button', { name: 'Abmelden' })).toBeInTheDocument();
  });

  it.each([false, true])('shows only the card’s content inside a layout’s main (phone: %s)', (mobile) => {
    landmark.inMain = true;
    phone(mobile);
    const view = render(ErrorView, {
      code: '403',
      appName: 'Example Org',
      support: 'support@example.com',
      legal: LEGAL,
    });
    // The frame has its own brand, bars and landmarks.
    expect(view.queryByRole('main')).toBeNull();
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('contentinfo')).toBeNull();
    expect(view.queryByText('Example Org')).toBeNull();
    expect(view.container.querySelector('.deck')).toBeNull();
    // The kicker above the tile; both actions in the content, also on the phone.
    const tile = view.container.querySelector('.tile')!;
    expect(view.getByText('Error 403').compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.getByRole('heading', { level: 1, name: 'Access denied' })).toHaveFocus();
    expect(view.getByRole('button', { name: 'Go to overview' })).toHaveClass('pill');
    expect(view.getByRole('button', { name: 'Back' })).toHaveClass('link');
    expect(view.getByRole('link', { name: 'Contact support' })).toBeInTheDocument();
    expect(view.getAllByRole('button')).toHaveLength(2);
  });

  it('shows the brand’s logo, the Roedy mark without one', () => {
    const view = render(ErrorView, { code: '404', appName: 'Roedy Hub' });
    expect(view.container.querySelector('.brand .logo svg')).not.toBeNull();
    view.unmount();
    const own = render(ErrorView, {
      code: '404',
      appName: 'Example Org',
      logo: mkLogo({ ...BRAND0, kind: 'initial' }, 'Example Org'),
    });
    expect(own.container.querySelector('.brand .logo')).toHaveTextContent('E');
  });
});
