// "No connection" on the pages without the hub's frame, once the browser is back online: an attempt that still runs
// began without the connection and may hang for up to ten seconds. A new one takes its place at once. What each page
// asks for again then is in its own tests.
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { NET_PROBE_MS, ui } from '@roedy/ui';
import LoginPage from '#lib/components/LoginPage.svelte';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { inviteRoutes } from '#lib/test/invite.ts';
import { page } from '#lib/test/page.svelte.ts';
import ConfirmEmail from './confirm-email/+page.svelte';
import Invitation from './invite/[token]/+page.svelte';
import Setup from './setup/+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

afterEach(() => {
  // The page first: its language and theme would otherwise go to the next test's session.
  cleanup();
  vi.unstubAllGlobals();
  session.config = null;
  session.status = 'idle';
  session.failure = null;
  page.url = new URL('http://localhost/');
  page.params = {};
  localStorage.clear();
  sessionStorage.clear();
  guest.reset();
  prefs.reset();
  ui.reset();
});

/** The public configuration; `loads` the session's status, with which the wizard may have opened. */
const config = (setup_required: boolean) => ({ body: { setup_required } });
const never = () => new Promise<{ body: unknown }>(() => {});

describe('No connection, with an attempt on its way as the browser is back online', () => {
  it.each([
    ['the sign-in', () => render(LoginPage, { route: { kind: 'login' }, navigate: () => {}, home: () => {} }), false],
    ['the invitation', () => render(Invitation), false],
    ['"Confirm your new email address"', () => render(ConfirmEmail), false],
    ['the setup', () => render(Setup), true],
    ['the setup, whose status could not be loaded', () => render(Setup), true],
  ])('goes with the answer to a new one: %s', async (name, open, setup) => {
    const { calls } = mockApi({
      ...inviteRoutes('tok'),
      'POST auth/email/check': [{ body: { state: 'valid', email: 'new@example.com', own_session: false } }],
      'GET public/config': [never, config(setup)],
    });
    page.url = new URL('http://localhost/?token=tok');
    page.params = { token: 'tok' };
    session.config = config(setup).body;
    const cold = name.endsWith('could not be loaded');
    session.status = cold ? 'error' : 'ready';
    session.failure = cold ? 'offline' : null;
    open();
    if (!cold) await fireEvent(window, new Event('offline'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Try now' }));
    expect(screen.getByRole('button', { name: 'Checking the connection …' })).toHaveAttribute('aria-busy', 'true');
    await fireEvent(window, new Event('online'));
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls.filter(({ path }) => path === 'public/config')).toHaveLength(2);
    expect(session.status).toBe('ready');
  });

  describe('that loads the session, as the setup is done by now', () => {
    /** The setup, its first attempt waiting for the session, and what the hub says to the next `public/config`. */
    async function waiting(next: () => Promise<{ body: unknown }>) {
      const { calls } = mockApi({
        'GET public/config': [config(false), config(false), next, config(false)],
        'GET session': [never, { status: 401, body: { error: 'unauthorized' } }],
      });
      // A request that is ended early fails, as in a browser.
      const send = globalThis.fetch;
      vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
        const ended = new Promise<never>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error));
        });
        return Promise.race([send(input, init), ended]);
      });
      session.config = config(true).body;
      session.status = 'ready';
      render(Setup);
      await fireEvent(window, new Event('offline'));
      await fireEvent.click(await screen.findByRole('button', { name: 'Try now' }));
      const asked = (path: string) => calls.filter((call) => call.path === path).length;
      await vi.waitFor(() => expect(asked('session')).toBe(1));
      return asked;
    }

    it('leaves the session alone, or the frame would take the setup and the new attempt away', async () => {
      let answer = () => {};
      const asked = await waiting(() => new Promise((resolve) => (answer = () => resolve(config(false)))));
      await fireEvent(window, new Event('online'));
      await vi.waitFor(() => expect(asked('public/config')).toBe(3));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect([session.status, session.failure, session.setupRequired]).toEqual(['ready', null, true]);
      answer();
      await vi.waitFor(() => expect(session.setupRequired).toBe(false));
      expect(session.status).toBe('ready');
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('counts as offline at its deadline', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => void vi.useRealTimers());
      await waiting(never);
      await vi.advanceTimersByTimeAsync(NET_PROBE_MS);
      await vi.waitFor(() => expect([session.status, session.failure]).toEqual(['error', 'offline']));
    });
  });
});
