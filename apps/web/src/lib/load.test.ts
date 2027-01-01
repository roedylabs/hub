import { afterEach, describe, expect, it, vi } from 'vitest';
import { network } from '@roedy/ui';
import { AppPage, AppsPage } from '#lib/admin-apps.svelte.ts';
import { BannerPage } from '#lib/admin-banner.svelte.ts';
import { MaintenancePage } from '#lib/admin-maintenance.svelte.ts';
import { AdminSecurity } from '#lib/admin-security.svelte.ts';
import { UpdatesPage } from '#lib/admin-updates.svelte.ts';
import { AuditPage } from '#lib/audit.svelte.ts';
import { HomePage } from '#lib/home.svelte.ts';
import { Aside, ASIDE_WAIT_MS, Failure, Retry, retryOnReturn } from '#lib/load.svelte.ts';
import { NotificationSettings } from '#lib/notification-settings.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { ProfilePage } from '#lib/profile.svelte.ts';
import { SecurityPage } from '#lib/security.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { SystemMailPage } from '#lib/system-mail.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { UsersPage } from '#lib/users.svelte.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  network.forget();
  resetSignedIn();
});

/** Promises to settle by hand, one per call. */
function calls<T>() {
  const open: { resolve: (value: T) => void; reject: (error: Error) => void }[] = [];
  const request = vi.fn(() => new Promise<T>((resolve, reject) => open.push({ resolve, reject })));
  return { request, at: (i: number) => open[i]! };
}

describe('"Try again"', () => {
  it('is busy until the load settles, and takes one click', async () => {
    const { request, at } = calls<void>();
    const retry = new Retry();
    const run = retry.run(request, () => false);
    await retry.run(request, () => false);
    expect(retry.running).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    at(0).resolve();
    await run;
    expect(retry.running).toBe(false);
  });

  it('loads once more if it failed and the connection returned meanwhile, and only then', async () => {
    const { request, at } = calls<void>();
    const retry = new Retry();
    let failed = true;
    const run = retry.run(request, () => failed);
    retry.again();
    at(0).resolve();
    await tick();
    expect(request).toHaveBeenCalledTimes(2);
    expect(retry.running).toBe(true);
    // The second try fails without another return of the connection: the card is back.
    at(1).resolve();
    await run;
    expect(request).toHaveBeenCalledTimes(2);
    // A try that works is not repeated.
    failed = false;
    const good = retry.run(request, () => failed);
    retry.again();
    at(2).resolve();
    await good;
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('is free again after a load that throws', async () => {
    const retry = new Retry();
    await expect(
      retry.run(
        () => Promise.reject(new Error('bug')),
        () => true,
      ),
    ).rejects.toThrow('bug');
    expect(retry.running).toBe(false);
  });
});

describe('why a load failed', () => {
  it('is nothing until it has', () => {
    const failure = new Failure();
    expect(failure.text).toBe('');
    failure.error = new Error('down');
    expect(failure.text).toBe('That didn’t work. Please try again.');
    failure.error = null;
    expect(failure.text).toBe('');
  });

  it.each<[string, () => { load(): unknown; dispose(): void; failure?: string; loadError?: string; error?: unknown }]>([
    ['the list of the apps', () => new AppsPage()],
    ['an app', () => new AppPage('mail', { leave: () => {} })],
    ['the banner', () => new BannerPage({ scrollTo: () => {} })],
    ['maintenance', () => new MaintenancePage()],
    ['who must use multi-factor', () => new AdminSecurity()],
    ['updates', () => new UpdatesPage()],
    ['the audit log', () => new AuditPage()],
    ['start', () => new HomePage()],
    ['notifications', () => new NotificationSettings()],
    ['the profile', () => new ProfilePage()],
    ['security', () => new SecurityPage()],
    ['email', () => new SystemMailPage()],
    ['the users', () => new UsersPage()],
  ])('is said in the language there is by now, which may come only after it: %s', async (_page, open) => {
    signIn('admin');
    mockApi({});
    const page = open();
    const text = () => page.failure ?? page.loadError ?? page.error;
    page.load();
    await vi.waitFor(() => expect(text()).toBe(m.prof_load_failed_text({}, { locale: 'en' })));
    prefs.set({ lang: 'de' });
    expect(text()).toBe(m.prof_load_failed_text({}, { locale: 'de' }));
    page.dispose();
  });
});

describe('a page once the connection is back', () => {
  it('loads again if it had failed to, until it is left', () => {
    const page = { status: 'loading', retry: vi.fn() };
    const back = () => {
      network.record(location.origin, false);
      network.record(location.origin, true);
    };
    const leave = retryOnReturn(page);
    back();
    page.status = 'ready';
    back();
    expect(page.retry).not.toHaveBeenCalled();
    page.status = 'failed';
    back();
    expect(page.retry).toHaveBeenCalledOnce();
    leave();
    back();
    expect(page.retry).toHaveBeenCalledOnce();
  });
});

describe('what loads beside the main contents', () => {
  it('is loading, then there; a load again keeps it until the answer', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    expect([aside.status, aside.value, aside.busy]).toEqual(['loading', null, false]);
    const first = aside.load();
    expect(aside.busy).toBe(true);
    at(0).resolve('one');
    await first;
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'one', false]);
    const second = aside.load();
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'one', true]);
    at(1).resolve('two');
    await second;
    expect(aside.value).toBe('two');
  });

  it('is unknown again after a failure, not as it was, and never rejects', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    at(0).resolve('one');
    await first;
    const second = aside.load();
    at(1).reject(new Error('down'));
    await second;
    expect([aside.status, aside.value, aside.busy]).toEqual(['failed', null, false]);
  });

  it('keeps apart what came last: a failure leaves it, an answer that no longer counts does not change it', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    expect(aside.last).toBeNull();
    const first = aside.load();
    at(0).resolve('one');
    await first;
    const second = aside.load();
    at(1).reject(new Error('down'));
    await second;
    expect([aside.value, aside.last]).toEqual([null, 'one']);
    const older = aside.load();
    const newest = aside.load();
    at(3).resolve('three');
    await newest;
    at(2).resolve('two');
    await older;
    expect([aside.value, aside.last]).toEqual(['three', 'three']);
  });

  it('goes by the newest load, whatever an older one answers later', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    const second = aside.load();
    at(1).resolve('new');
    await second;
    at(0).reject(new Error('late'));
    await first;
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'new', false]);
  });

  it('keeps no one waiting for longer than its limit; a late answer still counts', async () => {
    vi.useFakeTimers();
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const waited = vi.fn();
    void aside.load().then(waited);
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(waited).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(waited).toHaveBeenCalled();
    // The request runs on: nothing has failed.
    expect([aside.status, aside.value, aside.busy]).toEqual(['loading', null, true]);
    at(0).resolve('late');
    await vi.advanceTimersByTimeAsync(0);
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'late', false]);
    const again = aside.load();
    at(1).resolve('in time');
    await again;
    expect([aside.value, vi.getTimerCount()]).toEqual(['in time', 0]);
  });

  it('is waited for as long as each likes, from then on', async () => {
    vi.useFakeTimers();
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    void aside.load();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    const [short, long] = [vi.fn(), vi.fn()];
    void aside.settled(300).then(short);
    void aside.settled().then(long);
    await vi.advanceTimersByTimeAsync(299);
    expect(short).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(short).toHaveBeenCalled();
    expect(long).not.toHaveBeenCalled();
    at(0).resolve('there');
    await vi.advanceTimersByTimeAsync(0);
    expect(long).toHaveBeenCalled();
    // What has settled keeps no one waiting.
    const later = vi.fn();
    void aside.settled().then(later);
    await vi.advanceTimersByTimeAsync(0);
    expect(later).toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('is forgotten altogether where even what came last no longer holds, until an answer comes', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    at(0).resolve('one');
    await first;
    const second = aside.load();
    aside.forget();
    expect([aside.value, aside.last, aside.busy]).toEqual([null, null, true]);
    at(1).resolve('two');
    await second;
    expect([aside.value, aside.last]).toEqual(['two', 'two']);
  });

  it('is sent once more if it fails after the connection returned; who waits for it waits for that, too', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const waited = vi.fn();
    const first = aside.load().then(waited);
    aside.again();
    expect(request).toHaveBeenCalledTimes(1);
    at(0).reject(new Error('down'));
    await tick();
    expect(request).toHaveBeenCalledTimes(2);
    expect([aside.status, aside.busy, waited.mock.calls.length]).toEqual(['loading', true, 0]);
    at(1).resolve('there');
    await first;
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'there', false]);
  });

  it('is sent once more only once, also when it fails long after anyone waited for it', async () => {
    vi.useFakeTimers();
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    void aside.load();
    aside.again();
    await vi.advanceTimersByTimeAsync(2 * ASIDE_WAIT_MS);
    at(0).reject(new Error('down'));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
    at(1).reject(new Error('still down'));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
    expect([aside.status, aside.value, aside.busy]).toEqual(['failed', null, false]);
  });

  it('does not repeat a request sent after the connection returned', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    void aside.load();
    aside.again();
    const newer = aside.load();
    at(1).reject(new Error('down'));
    await newer;
    expect(aside.status).toBe('failed');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('is sent at once when it had failed before the connection returned, and not when it is there', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    at(0).reject(new Error('down'));
    await first;
    aside.again();
    expect([aside.status, aside.busy]).toEqual(['failed', true]);
    at(1).resolve('there');
    await tick();
    aside.again();
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'there', false]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('goes on while it has nothing to show, if it may: who waits for it waits for the one on its way', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    void aside.load();
    const waited = vi.fn();
    const back = aside.load(true).then(waited);
    await tick();
    expect([request.mock.calls.length, waited.mock.calls.length]).toEqual([1, 0]);
    // It fails after all: once more.
    at(0).reject(new Error('down'));
    await tick();
    expect([request.mock.calls.length, waited.mock.calls.length]).toEqual([2, 0]);
    at(1).resolve('there');
    await back;
    expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'there', false]);
  });

  it('goes on as well when it is "Try again" that is on its way', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    at(0).reject(new Error('down'));
    await first;
    void aside.load();
    const back = aside.load(true);
    expect([request.mock.calls.length, aside.status, aside.busy]).toEqual([2, 'failed', true]);
    at(1).resolve('there');
    await back;
    expect([aside.status, aside.value]).toEqual(['ready', 'there']);
  });

  it('is replaced by a new one when it only refreshes a value: what fails never leaves the old one standing', async () => {
    const ways = [(aside: Aside<string>) => aside.again(), (aside: Aside<string>) => void aside.load(true)];
    for (const back of ways) {
      const { request, at } = calls<string>();
      const aside = new Aside(request);
      const first = aside.load();
      at(0).resolve('old');
      await first;
      void aside.load();
      back(aside);
      expect(request).toHaveBeenCalledTimes(3);
      // The one before it no longer counts.
      at(1).reject(new Error('down'));
      await tick();
      expect([request.mock.calls.length, aside.value, aside.busy]).toEqual([3, 'old', true]);
      at(2).reject(new Error('still down'));
      await tick();
      expect([aside.status, aside.value, aside.busy]).toEqual(['failed', null, false]);
    }
  });

  it('goes on when it only refreshes a value, if that is to count, and is sent once more only if it fails', async () => {
    for (const fails of [false, true]) {
      const { request, at } = calls<string>();
      const aside = new Aside(request);
      const first = aside.load();
      at(0).resolve('old');
      await first;
      // What is there, with nothing on its way, is not asked for again.
      aside.again(true);
      expect([request.mock.calls.length, aside.busy]).toEqual([1, false]);
      void aside.load();
      aside.again(true);
      if (fails) at(1).reject(new Error('down'));
      else at(1).resolve('new');
      await tick();
      expect([request.mock.calls.length, aside.status, aside.busy]).toEqual(
        fails ? [3, 'ready', true] : [2, 'ready', false],
      );
      if (fails) at(2).resolve('new');
      await tick();
      expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'new', false]);
    }
  });

  it('is asked for anew after a change: what was on its way before no longer counts, nor is it repeated', async () => {
    const answers = [
      (at: { resolve(v: string): void }) => at.resolve('old'),
      (at: { reject(e: Error): void }) => at.reject(new Error('down')),
    ];
    for (const before of answers) {
      const { request, at } = calls<string>();
      const aside = new Aside(request);
      void aside.load();
      aside.again();
      aside.drop();
      expect([aside.status, aside.busy]).toEqual(['loading', false]);
      const newer = aside.load(true);
      before(at(0));
      await tick();
      expect([request.mock.calls.length, aside.status, aside.value, aside.busy]).toEqual([2, 'loading', null, true]);
      at(1).resolve('new');
      await newer;
      expect([aside.status, aside.value, aside.busy]).toEqual(['ready', 'new', false]);
    }
  });

  it('writes nothing once its page is gone', async () => {
    const { request, at } = calls<string>();
    const aside = new Aside(request);
    const first = aside.load();
    aside.dispose();
    at(0).resolve('late');
    await first;
    expect([aside.status, aside.value]).toEqual(['loading', null]);
    await aside.load();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('sends nothing again once its page is gone', async () => {
    const { request, at } = calls<string>();
    const asides = [new Aside(request), new Aside(request)];
    const loads = asides.map((aside) => aside.load());
    at(0).reject(new Error('down'));
    await loads[0];
    asides[1]!.again();
    for (const aside of asides) aside.dispose();
    asides[0]!.again();
    at(1).reject(new Error('down'));
    await loads[1];
    expect(request).toHaveBeenCalledTimes(2);
    expect(asides.map(({ status }) => status)).toEqual(['failed', 'loading']);
  });
});
