import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubPage } from '#lib/hub-page.svelte.ts';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { updatesView } from '#lib/test/updates.ts';

const DOWN = { status: 500, body: { error: 'internal' } };
const USERS = { body: { users: [{ id: 'u1', name: 'Alex Example', email: 'alex@example.com', role: 'admin' }] } };

beforeEach(() => {
  signIn('admin');
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
});

describe('the state of the hub’s page', () => {
  it('shows once the users and the versions are there', async () => {
    let answer: (reply: { body: unknown }) => void = () => {};
    mockApi({
      'GET users': [USERS],
      'GET admin/updates': [() => new Promise((resolve) => (answer = resolve))],
    });
    const p = new HubPage();
    void p.start();
    await vi.waitFor(() => expect(p.people.status).toBe('ready'));
    expect(p.status).toBe('loading');
    answer({ body: updatesView() });
    await vi.waitFor(() => expect(p.status).toBe('ready'));
  });

  it('shows without what could not be loaded, and loads both again', async () => {
    const { calls } = mockApi({
      'GET users': [DOWN, USERS],
      'GET admin/updates': [DOWN, { body: updatesView() }],
    });
    const p = new HubPage();
    await p.start();
    expect([p.status, p.people.status, p.updates.status]).toEqual(['ready', 'failed', 'failed']);
    p.reload();
    await vi.waitFor(() => expect([p.people.status, p.updates.status]).toEqual(['ready', 'ready']));
    expect(calls).toHaveLength(4);
    p.dispose();
    p.reload();
    expect(calls).toHaveLength(4);
  });

  it('waits for either only so long; its answer still shows when it comes', async () => {
    vi.useFakeTimers();
    let answer: (reply: { body: unknown }) => void = () => {};
    mockApi({
      'GET users': [() => new Promise((resolve) => (answer = resolve))],
      'GET admin/updates': [{ body: updatesView() }],
    });
    const p = new HubPage();
    void p.start();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(p.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect([p.status, p.people.value, p.people.busy]).toEqual(['ready', null, true]);
    answer(USERS);
    await vi.advanceTimersByTimeAsync(0);
    expect(p.people.value).toHaveLength(1);
  });

  it('does not drop the first load when the connection returns meanwhile: it repeats what failed', async () => {
    let answer: (reply: { status?: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET users': [() => new Promise((resolve) => (answer = resolve)), USERS],
      'GET admin/updates': [{ body: updatesView() }],
    });
    const p = new HubPage();
    const started = p.start();
    await vi.waitFor(() => expect(p.updates.status).toBe('ready'));
    p.reload();
    expect(calls).toHaveLength(2);
    answer(DOWN);
    await started;
    expect([p.status, p.people.status, calls.length]).toEqual(['ready', 'ready', 3]);
  });

  it('repeats both, too, when they fail only after the page has shown', async () => {
    vi.useFakeTimers();
    const answers: ((reply: { status: number; body: unknown }) => void)[] = [];
    const slow = () => new Promise<{ status: number; body: unknown }>((resolve) => answers.push(resolve));
    const { calls } = mockApi({
      'GET users': [slow, USERS],
      'GET admin/updates': [slow, { body: updatesView() }],
    });
    const p = new HubPage();
    void p.start();
    await vi.advanceTimersByTimeAsync(1);
    p.reload();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect([p.status, p.people.status, p.updates.status]).toEqual(['ready', 'loading', 'loading']);
    for (const answer of answers) answer(DOWN);
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.updates.status, calls.length]).toEqual(['ready', 'ready', 4]);
  });

  it('does not drop what still waits for its first answer once the page has shown, either', async () => {
    vi.useFakeTimers();
    let answer: (reply: { status?: number; body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET users': [() => new Promise((resolve) => (answer = resolve)), DOWN],
      'GET admin/updates': Array.from({ length: 2 }, () => ({ body: updatesView() })),
    });
    const p = new HubPage();
    void p.start();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect([p.status, p.people.status, p.updates.status]).toEqual(['ready', 'loading', 'ready']);
    p.reload();
    await vi.advanceTimersByTimeAsync(1);
    // Only the versions, which show already, are asked for again.
    expect(calls.map(({ path }) => path)).toEqual(['users', 'admin/updates', 'admin/updates']);
    answer(USERS);
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.people.value?.length]).toEqual(['ready', 1]);
  });

  it('asks at once for what had failed before the connection returned', async () => {
    let answer: (reply: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET users': [DOWN, USERS],
      'GET admin/updates': [() => new Promise((resolve) => (answer = resolve))],
    });
    const p = new HubPage();
    const started = p.start();
    await vi.waitFor(() => expect(p.people.status).toBe('failed'));
    p.reload();
    await vi.waitFor(() => expect(p.people.status).toBe('ready'));
    expect(p.status).toBe('loading');
    answer({ body: updatesView() });
    await started;
    expect([p.status, calls.length]).toEqual(['ready', 3]);
  });

  it('checks the account again when the users are refused', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue();
    mockApi({
      'GET users': [{ status: 403, body: { error: 'forbidden' } }],
      'GET admin/updates': [{ body: updatesView() }],
    });
    await new HubPage().start();
    expect(refresh).toHaveBeenCalled();
  });

  it('stays as it is once its page is gone', async () => {
    mockApi({ 'GET users': [USERS], 'GET admin/updates': [{ body: updatesView() }] });
    const p = new HubPage();
    const started = p.start();
    p.dispose();
    await started;
    expect([p.status, p.people.value]).toEqual(['loading', null]);
  });
});
