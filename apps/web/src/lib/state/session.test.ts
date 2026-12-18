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

/**
 * A session in use that knows the system mail as `known`, and its configuration being loaded again by `via`: the
 * answer (`answer` about the system mail, another notice) comes with `arrive`. `before` is an older request's number.
 */
function reloading(via: 'refreshConfig' | 'load', known: boolean, answer: boolean) {
  const late = Promise.withResolvers<{ body: PublicConfig }>();
  mockApi({
    'GET public/config': [() => late.promise],
    'GET session': [{ status: 401, body: { error: 'unauthenticated' } }],
  });
  const session = new Session();
  session.status = 'ready';
  session.config = { ...config('start'), system_mail_configured: known };
  const before = session.askSystemMail();
  const done = session[via]();
  const arrive = async () => {
    late.resolve({ body: { ...config('new'), system_mail_configured: answer } });
    await done;
  };
  return { session, before, arrive };
}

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

  it('keeps what a later request said about the system mail, and applies the rest of an older configuration', async () => {
    for (const via of ['refreshConfig', 'load'] as const) {
      // Also if it only said what was known already.
      for (const known of [false, true]) {
        const { session, arrive } = reloading(via, known, false);
        session.setSystemMail(true);
        await arrive();
        expect([via, known, session.systemMail, notice(session)]).toEqual([via, known, true, 'new']);
      }
    }
  });

  it('takes the system mail from a configuration asked for later, whichever answer arrives first', async () => {
    for (const via of ['refreshConfig', 'load'] as const) {
      const first = reloading(via, true, true);
      first.session.setSystemMail(false, first.before);
      expect(first.session.systemMail).toBe(false);
      await first.arrive();
      const last = reloading(via, false, true);
      await last.arrive();
      last.session.setSystemMail(false, last.before);
      expect([via, first.session.systemMail, last.session.systemMail]).toEqual([via, true, true]);
    }
  });

  it('names the hub "Roedy Hub"', () => {
    expect(new Session().appName).toBe('Roedy Hub');
  });
});
