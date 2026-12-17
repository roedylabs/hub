import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { Session, type PublicConfig } from '#lib/state/session.svelte.ts';

/** A configuration told apart by its maintenance notice. */
const config = (notice: string): PublicConfig => ({
  setup_required: false,
  maintenance: { message: { en: notice, de: notice }, until: null, manage: null },
});
/** The maintenance notice of the configuration that applies. */
const notice = (session: Session) => session.maintenance?.message?.en;

afterEach(() => vi.unstubAllGlobals());

describe('session', () => {
  it('applies only the newest answer of overlapping configuration refreshes', async () => {
    let releaseOld: () => void = () => {};
    mockApi({
      'GET public/config': [
        () => new Promise((done) => (releaseOld = () => done({ body: config('old') }))),
        { body: config('new') },
      ],
    });
    const session = new Session();
    session.status = 'ready';
    session.config = config('start');
    const older = session.refreshConfig();
    await session.refreshConfig();
    expect(notice(session)).toBe('new');
    releaseOld();
    await older;
    expect(notice(session)).toBe('new');
  });

  it('keeps the configuration when a refresh fails', async () => {
    mockApi({ 'GET public/config': [{ status: 500, body: { error: 'internal' } }] });
    const session = new Session();
    session.status = 'ready';
    session.config = config('start');
    await session.refreshConfig();
    expect(notice(session)).toBe('start');
  });

  it('knows whether the system mail is set up: yes until known, and from a newer answer than the configuration’s', () => {
    const session = new Session();
    expect(session.systemMail).toBe(true);
    // Without a configuration there is nothing to update.
    session.setSystemMail(false);
    expect([session.config, session.systemMail]).toEqual([null, true]);
    session.config = { ...config('start'), system_mail_configured: false };
    expect(session.systemMail).toBe(false);
    session.setSystemMail(true);
    expect([session.systemMail, notice(session)]).toEqual([true, 'start']);
  });

  it('names the hub "Roedy Hub"', () => {
    expect(new Session().appName).toBe('Roedy Hub');
  });
});
