import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { Session, type PublicConfig } from '#lib/state/session.svelte.ts';

/** A configuration told apart by its support address. */
const config = (support: string): PublicConfig => ({ org: { email: support, privacy: null }, setup_required: false });

afterEach(() => vi.unstubAllGlobals());

describe('session', () => {
  it('applies only the newest answer of overlapping configuration refreshes', async () => {
    let releaseOld: () => void = () => {};
    mockApi({
      'GET public/config': [
        () => new Promise((done) => (releaseOld = () => done({ body: config('old@example.com') }))),
        { body: config('new@example.com') },
      ],
    });
    const session = new Session();
    session.status = 'ready';
    session.config = config('start@example.com');
    const older = session.refreshConfig();
    await session.refreshConfig();
    expect(session.support).toBe('new@example.com');
    releaseOld();
    await older;
    expect(session.support).toBe('new@example.com');
  });

  it('keeps the configuration when a refresh fails', async () => {
    mockApi({ 'GET public/config': [{ status: 500, body: { error: 'internal' } }] });
    const session = new Session();
    session.status = 'ready';
    session.config = config('start@example.com');
    await session.refreshConfig();
    expect(session.support).toBe('start@example.com');
  });

  it('names the hub "Roedy Hub" whatever the server sends, and checks the organization’s addresses', () => {
    const session = new Session();
    expect(session.appName).toBe('Roedy Hub');
    // The server also sends a name and a branding, which the pages leave aside.
    session.config = {
      ...config('support@example.com'),
      name: 'Example Org',
      branding: { color: 'rose' },
    } as PublicConfig;
    expect(session.appName).toBe('Roedy Hub');
    expect(session.support).toBe('support@example.com');
    expect(session.privacy).toBeNull();
    // The privacy policy only as an http(s) address; no support address without one.
    session.config = { org: { email: '', privacy: 'example.com/privacy' }, setup_required: false };
    expect(session.support).toBeNull();
    expect(session.privacy).toBe('https://example.com/privacy');
    session.config = { org: { email: null, privacy: 'ftp://example.com/privacy' }, setup_required: false };
    expect(session.privacy).toBeNull();
  });
});
