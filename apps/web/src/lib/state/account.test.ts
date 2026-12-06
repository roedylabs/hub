// Loading the account after a new session (`#lib/state/account.ts`): the wait for a check of the required setup in
// another tab (`#lib/codes-pending.ts`) and a session that ends during it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { whileChecking } from '#lib/codes-pending.ts';
import { loadSession } from '#lib/state/account.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { dropLocks, fakeLocks } from '#lib/test/locks.ts';
import { sessionOf } from '#lib/test/session.ts';

const SESSION = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example' });

afterEach(() => {
  dropLocks();
  vi.unstubAllGlobals();
  session.forget();
  localStorage.clear();
});

describe('loadSession', () => {
  it('reports the session as ended when it ends while another tab’s check holds the lock', async () => {
    fakeLocks();
    mockApi({
      'GET settings': [{ status: 500, body: { error: 'internal' } }],
      'GET session': [{ body: SESSION }],
    });
    const check = Promise.withResolvers<undefined>();
    const running = whileChecking(() => check.promise);
    const loading = loadSession();
    await vi.waitFor(() => expect(session.authed).toBe(true));
    // Another tab signs out meanwhile: this tab learns of it and forgets the account.
    session.forget();
    check.resolve(undefined);
    await running;
    expect(await loading).toBe('out');
  });
});
