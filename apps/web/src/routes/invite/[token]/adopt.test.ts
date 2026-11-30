import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { BRAND0, ui } from '@roedy/ui';
import { inviteInfo, inviteRoutes, throughInvite } from '#lib/test/invite.ts';
import { sessionOf } from '#lib/test/session.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
// The reactive stand-in, so that a new token reaches the mounted page like a navigation.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));
const { page } = await import('#lib/test/page.svelte.ts');

afterEach(() => {
  vi.unstubAllGlobals();
  nav.goto.mockClear();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  prefs.reset();
  ui.reset();
  sessionStorage.clear();
});

/** Answers for an invitation that is accepted. */
function invitation(token: string, email: string) {
  return inviteRoutes(token, inviteInfo(email, { name: 'Jonas Schulz', inviter: null }));
}

/** Through every step to "Activate account". */
async function acceptAll() {
  await throughInvite('done');
}

describe('Invitation page: the accounts of several invitations', () => {
  it('adopts the second account after the first one’s load has failed', async () => {
    let first: (a: { status: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      ...invitation('a', 'a@example.com'),
      ...invitation('b', 'b@example.com'),
      'GET settings': [{ body: { version: 1, settings: {} } }, { body: { version: 1, settings: {} } }],
      'GET session': [
        () => new Promise((resolve) => (first = resolve)),
        { body: sessionOf({ id: 'b', email: 'b@example.com', name: 'Jonas Schulz' }) },
      ],
    });
    session.config = { name: 'Roedy Hub', branding: BRAND0, org: {} as never, setup_required: false };
    page.params = { token: 'a' };
    const view = render(Page);
    await acceptAll();

    // Another invitation in the same page: A's account starts to load, B is accepted meanwhile, then the page goes.
    page.params = { token: 'b' };
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toContain('session'));
    await acceptAll();
    view.unmount();

    // A's load fails: B's adoption follows instead of being lost.
    first({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(session.user?.email).toBe('b@example.com'));
    expect(calls.filter((c) => c.path === 'session')).toHaveLength(2);
  });

  it('keeps a queued account when a third invitation opens before the pending load ends', async () => {
    let first: (a: { status: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      ...invitation('a', 'a@example.com'),
      ...invitation('b', 'b@example.com'),
      ...invitation('c', 'c@example.com'),
      'GET settings': [{ body: { version: 1, settings: {} } }, { body: { version: 1, settings: {} } }],
      'GET session': [
        () => new Promise((resolve) => (first = resolve)),
        { body: sessionOf({ id: 'b', email: 'b@example.com', name: 'Jonas Schulz' }) },
      ],
    });
    session.config = { name: 'Roedy Hub', branding: BRAND0, org: {} as never, setup_required: false };
    page.params = { token: 'a' };
    const view = render(Page);
    await acceptAll();
    page.params = { token: 'b' };
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toContain('session'));
    await acceptAll();

    // Invitation C opens while A's load still runs: B's account stays queued.
    page.params = { token: 'c' };
    await screen.findByRole('button', { name: 'Accept invitation' });
    first({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(session.user?.email).toBe('b@example.com'));
    expect(calls.filter((c) => c.path === 'session')).toHaveLength(2);
    view.unmount();
  });

  it('loads an account accepted while the previous one’s load still runs', async () => {
    let first: (a: { status: number; body: unknown }) => void = () => {};
    let second: (a: { status: number; body: unknown }) => void = () => {};
    const settings = { body: { version: 1, settings: {} } };
    const { calls } = mockApi({
      ...invitation('a', 'a@example.com'),
      ...invitation('b', 'b@example.com'),
      ...invitation('c', 'c@example.com'),
      'GET settings': [settings, settings, settings],
      'GET session': [
        () => new Promise((resolve) => (first = resolve)),
        () => new Promise((resolve) => (second = resolve)),
        { body: sessionOf({ id: 'c', email: 'c@example.com', name: 'Jonas Schulz' }) },
      ],
    });
    session.config = { name: 'Roedy Hub', branding: BRAND0, org: {} as never, setup_required: false };
    page.params = { token: 'a' };
    const view = render(Page);
    await acceptAll();
    page.params = { token: 'b' };
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'session')).toHaveLength(1));
    await acceptAll();
    page.params = { token: 'c' };
    await screen.findByRole('button', { name: 'Accept invitation' });

    // A's load fails: B's load starts. C is accepted while it runs, then the page goes.
    first({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'session')).toHaveLength(2));
    await acceptAll();
    view.unmount();

    // B's load brings B's account, but C came after it started: C's load follows.
    second({ status: 200, body: sessionOf({ id: 'b', email: 'b@example.com', name: 'Jonas Schulz' }) });
    await vi.waitFor(() => expect(session.user?.email).toBe('c@example.com'));
  });

  it('loads the second account after a pending load, so that the older settings do not win', async () => {
    let older: (a: { status: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      ...invitation('a', 'a@example.com'),
      ...invitation('b', 'b@example.com'),
      'GET settings': [
        () => new Promise((resolve) => (older = resolve)),
        { body: { version: 2, settings: { lang: 'en', mode: 'dark', accent: null } } },
        // The account changes from A to B: `account.ts` loads B's settings once more.
        { body: { version: 2, settings: { lang: 'en', mode: 'dark', accent: null } } },
      ],
      'GET session': [
        { body: sessionOf({ id: 'a', email: 'a@example.com', name: 'Jonas Schulz' }) },
        { body: sessionOf({ id: 'b', email: 'b@example.com', name: 'Jonas Schulz' }) },
        { body: sessionOf({ id: 'b', email: 'b@example.com', name: 'Jonas Schulz' }) },
      ],
    });
    session.config = { name: 'Roedy Hub', branding: BRAND0, org: {} as never, setup_required: false };
    page.params = { token: 'a' };
    const view = render(Page);
    await acceptAll();
    // B opens while A's settings are still on their way; B is accepted and signs in.
    page.params = { token: 'b' };
    await acceptAll();
    older({ status: 200, body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } });
    await vi.waitFor(() => expect(session.user?.email).toBe('b@example.com'));
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/', { replace: true }));
    await vi.waitFor(() => expect(prefs.values.mode).toBe('dark'));
    // One load after the other: B's settings are only asked for once A's load has ended.
    const paths = calls.map((c) => c.path).filter((p) => p === 'settings' || p === 'session');
    expect(paths.slice(0, 4)).toEqual(['settings', 'session', 'settings', 'session']);
    view.unmount();
  });
});
