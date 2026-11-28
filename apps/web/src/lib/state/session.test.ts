import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND0 } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { Session, type PublicConfig } from '#lib/state/session.svelte.ts';

const ORG = {
  name: null,
  website: null,
  help: null,
  email: null,
  imprint: null,
  privacy: null,
  terms: null,
  source: null,
};
const config = (name: string): PublicConfig => ({ name, branding: BRAND0, org: ORG, setup_required: false });

afterEach(() => vi.unstubAllGlobals());

describe('session', () => {
  it('applies only the newest answer of overlapping configuration refreshes', async () => {
    let releaseOld: () => void = () => {};
    mockApi({
      'GET public/config': [
        () => new Promise((done) => (releaseOld = () => done({ body: config('Old') }))),
        { body: config('New') },
      ],
    });
    const session = new Session();
    session.status = 'ready';
    session.config = config('Start');
    const older = session.refreshConfig();
    await session.refreshConfig();
    expect(session.config.name).toBe('New');
    releaseOld();
    await older;
    expect(session.config.name).toBe('New');
  });

  it('keeps the configuration when a refresh fails', async () => {
    mockApi({ 'GET public/config': [{ status: 500, body: { error: 'internal' } }] });
    const session = new Session();
    session.status = 'ready';
    session.config = config('Start');
    await session.refreshConfig();
    expect(session.config.name).toBe('Start');
  });
});
