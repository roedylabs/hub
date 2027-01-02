import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import {
  howTo,
  intervalText,
  itemState,
  navBadge,
  nextText,
  refreshUpdatesBadge,
  statusOf,
  updateCount,
  UpdatesPage,
  updatesBadge,
  withoutAnswer,
  withUpdate,
  type UpdatesView,
} from '#lib/admin-updates.svelte.ts';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { app, HUB, HUB_BEHIND, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  ui.reset();
  updatesBadge.count = 0;
});

const failed = { status: 500, body: { error: 'internal' } };
const unanswered = () => Promise.reject(new TypeError('Failed to fetch'));
const MAIL_OFF = { ...MAIL_BEHIND, enabled: false };
const NOTES_BEHIND = app('notes', { latest: '2.0.0', available: true });

/** An answer given later. */
function later() {
  let answer: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply = () => new Promise<{ status?: number; body?: unknown }>((resolve) => (answer = resolve));
  return { reply, answer: (r: { status?: number; body?: unknown }) => answer(r) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The page's state once `view` has loaded. */
function pageOf(view: UpdatesView): UpdatesPage {
  const page = new UpdatesPage();
  page.view = view;
  page.status = 'ready';
  return page;
}

describe('admin updates', () => {
  it('names the state of each item', () => {
    expect(itemState(HUB)).toEqual({ kind: 'ok', label: 'Up to date', desc: '' });
    expect(itemState(MAIL_BEHIND)).toMatchObject({ kind: 'avail', label: 'Update to 1.1.0', desc: '' });
    expect(itemState(app('x', { source: null, source_url: null }))).toMatchObject({ kind: 'none', label: 'No source' });
    expect(itemState(app('x', { enabled: false }))).toMatchObject({ kind: 'off', label: 'Switched off' });
    expect(itemState(app('x', { checked_at: null, latest: null }))).toMatchObject({ kind: 'pending' });
    expect(itemState(app('x', { latest: null }))).toMatchObject({ kind: 'no_release', label: 'No release yet' });
    expect(itemState(app('x', { reason: 'blocked' }))).toEqual({
      kind: 'failed',
      label: 'Check failed',
      desc: 'The feed’s address is not allowed: only public https addresses are.',
    });
    // A version found before still holds after a failed check, with the reason below.
    expect(itemState({ ...MAIL_BEHIND, reason: 'rate_limited' })).toMatchObject({
      kind: 'avail',
      desc: 'The source limits requests right now. The next check tries again.',
    });
  });

  it('counts an update only while the check is on and the app switched on', () => {
    const view = updatesView({ items: [HUB_BEHIND, MAIL_OFF, NOTES_BEHIND] });
    // The server counts every newer version it knows.
    expect(view.available).toBe(3);
    expect(updateCount(view)).toBe(2);
    expect(withUpdate(view)).toEqual([HUB_BEHIND, NOTES_BEHIND]);
    const off = { ...view, enabled: false };
    expect(updateCount(off)).toBe(0);
    expect(withUpdate(off)).toEqual([]);
  });

  it('names the sources without an answer: of the apps switched on, while the check is on', () => {
    const silent = app('mail', { reason: 'unreachable' });
    const view = updatesView({
      items: [HUB, silent, { ...NOTES_BEHIND, reason: 'invalid' }, app('x', { enabled: false, reason: 'not_found' })],
    });
    // One found before stays an update, too.
    expect(withoutAnswer(view).map((i) => i.slug)).toEqual(['mail', 'notes']);
    expect(withUpdate(view).map((i) => i.slug)).toEqual(['notes']);
    expect(withoutAnswer({ ...view, enabled: false })).toEqual([]);
  });

  it('sums the state up for the status', () => {
    const of = (items: UpdatesView['items'], patch: Partial<UpdatesView> = {}, busy = false) =>
      statusOf(updatesView({ items, ...patch }), busy);
    expect(of([HUB])).toMatchObject({ kind: 'ok', icon: 'ti-cloud-check', title: 'Everything up to date' });
    expect(of([HUB], {}, true)).toMatchObject({ kind: 'busy', icon: 'ti-refresh', title: 'Checking …' });
    expect(of([HUB, MAIL_BEHIND])).toMatchObject({
      kind: 'avail',
      icon: 'ti-cloud-download',
      title: 'An update is available',
    });
    expect(of([HUB_BEHIND, MAIL_BEHIND]).title).toBe('2 updates are available');
    expect(of([HUB, app('mail', { reason: 'unreachable' })])).toMatchObject({
      kind: 'failed',
      icon: 'ti-alert-circle',
      title: 'Last check incomplete',
    });
    // An update counts for more than a source without an answer, which has a row of its own.
    expect(of([HUB_BEHIND, app('mail', { reason: 'unreachable' })]).kind).toBe('avail');
    // Neither the update nor the failure of an app that is switched off counts.
    expect(of([HUB, MAIL_OFF]).kind).toBe('ok');
    expect(of([HUB, app('mail', { enabled: false, reason: 'unreachable' })]).kind).toBe('ok');
    // Without a source, or without a release there, nobody knows whether an app is up to date.
    const mute = app('x', { source: null, source_url: null, latest: null, checked_at: null });
    const early = app('y', { latest: null });
    for (const item of [mute, early]) {
      expect(of([HUB, item])).toEqual({
        kind: 'ok',
        icon: 'ti-cloud-check',
        title: 'No updates found',
        sub: 'One app can’t be checked. Its page says why.',
      });
    }
    expect(of([HUB, mute, early]).sub).toBe('2 apps can’t be checked. Their pages say why.');
    // The hub is no app: without a release it says so itself.
    const first = { ...HUB, latest: null };
    expect(of([first])).toMatchObject({ title: 'No updates found', sub: 'The hub has no release yet.' });
    expect(of([first, app('mail')]).sub).toBe('The hub has no release yet.');
    expect(of([first, mute]).sub).toBe('The hub has no release yet. One app can’t be checked. Its page says why.');
    expect(of([first, mute, early]).sub).toBe(
      'The hub has no release yet. 2 apps can’t be checked. Their pages say why.',
    );
    expect(of([first, MAIL_BEHIND]).kind).toBe('avail');
    expect(of([HUB_BEHIND, mute]).kind).toBe('avail');
    expect(of([HUB, mute, app('mail', { reason: 'unreachable' })]).kind).toBe('failed');
    expect(of([HUB, { ...mute, enabled: false }]).title).toBe('Everything up to date');
    expect(of([HUB], { checked_at: null })).toMatchObject({ kind: 'never', icon: 'ti-clock' });
    expect(of([HUB, MAIL_BEHIND], { enabled: false }, true)).toMatchObject({
      kind: 'off',
      icon: 'ti-cloud-off',
      title: 'Update check switched off',
    });
  });

  it('says the interval and the next check in words', () => {
    expect([1, 12, 24, 48, 168].map(intervalText)).toEqual([
      'Every hour',
      'Every 12 hours',
      'Every day',
      'Every 2 days',
      'Every 7 days',
    ]);
    const now = Date.parse('2026-11-28T10:00:00Z');
    const next = (at: string | null) => nextText(at, now, (iso) => `at ${iso}`);
    expect(next('2026-11-29T08:00:00Z')).toBe('at 2026-11-29T08:00:00Z');
    expect(next('2026-11-28T10:05:00Z')).toBe('In a few minutes');
    // Past while the page stayed open.
    expect(next('2026-11-28T09:00:00Z')).toBe('In a few minutes');
    expect(next(null)).toBe('In a few minutes');
  });

  it('says how to update by what has an update: the hub, the hub and apps, or apps', () => {
    const hub = howTo([HUB_BEHIND]);
    expect(hub).toMatchObject({ maintenance: true, then: '' });
    expect(hub.desc).toMatch(/in the folder with the hub’s compose file:$/);
    expect(hub.notes).toContain('ROEDY_IMAGE_TAG');
    expect(hub.foot).toMatch(/^The hub applies pending migrations/);

    expect(howTo([HUB_BEHIND, MAIL_BEHIND])).toEqual({
      ...hub,
      then:
        'Mail: back up its data, read its release notes and raise the image’s version if needed, ' +
        'then the same two commands in the folder with the app’s compose file.',
    });
    expect(howTo([HUB_BEHIND, MAIL_BEHIND, NOTES_BEHIND]).then).toBe(
      'Mail and Notes: for each app back up its data, read its release notes and raise the image’s version if needed, ' +
        'then the same two commands in the folder with its compose file.',
    );

    // The hub's backup, tag and migrations have nothing to do with an app's update.
    const one = howTo([MAIL_BEHIND]);
    expect(one).toEqual({
      desc: 'The hub doesn’t install updates by itself. On the server, in the folder with the app’s compose file:',
      backup: 'The app’s data, as its documentation describes.',
      maintenance: false,
      notes: 'Raise the image’s version if needed.',
      then: '',
      foot: '',
    });
    const many = howTo([MAIL_BEHIND, NOTES_BEHIND]);
    expect(many.desc).toMatch(/for each app in the folder with its compose file:$/);
    expect(many.backup).toBe('Each app’s data, as its documentation describes.');
  });

  it('gives the navigation a badge only when something is newer', () => {
    expect(navBadge(0)).toBeUndefined();
    expect(navBadge(1)).toEqual({ count: 1, label: '1 update available' });
    expect(navBadge(3)).toEqual({ count: 3, label: '3 updates available' });
  });

  it('loads the badge’s count and keeps it on a failure', async () => {
    mockApi({
      'GET admin/updates': [
        { body: updatesView({ items: [HUB, MAIL_BEHIND, { ...NOTES_BEHIND, enabled: false }] }) },
        failed,
        { body: updatesView({ items: [HUB, MAIL_BEHIND], enabled: false }) },
      ],
    });
    await refreshUpdatesBadge();
    expect(updatesBadge.count).toBe(1);
    await refreshUpdatesBadge();
    expect(updatesBadge.count).toBe(1);
    await refreshUpdatesBadge();
    expect(updatesBadge.count).toBe(0);
  });
});

describe('"Check now"', () => {
  it('says what it found', async () => {
    const { calls } = mockApi({
      'POST admin/updates/check': [
        { body: updatesView({ items: [HUB, MAIL_BEHIND] }) },
        { body: updatesView({ items: [HUB_BEHIND, MAIL_BEHIND] }) },
        { body: updatesView() },
      ],
    });
    const page = pageOf(updatesView());
    await page.check();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST admin/updates/check']);
    expect(withUpdate(page.view!)).toHaveLength(1);
    expect(updatesBadge.count).toBe(1);
    expect(ui.toast).toMatchObject({ text: '1 update available', icon: 'ti-cloud-download' });
    await page.check();
    expect(ui.toast?.text).toBe('2 updates available');
    await page.check();
    expect(ui.toast).toMatchObject({ text: 'No new updates', icon: 'ti-cloud-check' });
    expect(updatesBadge.count).toBe(0);
  });

  it('says so when a source did not answer, unless there is an update', async () => {
    const silent = app('mail', { reason: 'unreachable' });
    mockApi({
      'POST admin/updates/check': [
        { body: updatesView({ items: [HUB, silent] }) },
        { body: updatesView({ items: [HUB_BEHIND, silent] }) },
      ],
    });
    const page = pageOf(updatesView());
    await page.check();
    expect(ui.toast).toMatchObject({ text: 'Last check incomplete', error: true });
    await page.check();
    expect(ui.toast).toMatchObject({ text: '1 update available', icon: 'ti-cloud-download' });
  });

  it('reloads when the check turned out to be off', async () => {
    mockApi({
      'POST admin/updates/check': [{ status: 409, body: { error: 'updates_off' } }],
      'GET admin/updates': [{ body: updatesView({ enabled: false, next_at: null }) }],
    });
    const page = pageOf(updatesView());
    await page.check();
    expect(ui.toast?.text).toBe('The update check is switched off.');
    await vi.waitFor(() => expect(page.view?.enabled).toBe(false));
  });

  it('keeps what the page shows when it fails, and says why', async () => {
    const view = updatesView();
    const { calls } = mockApi({
      'POST admin/updates/check': [failed, { status: 429, body: { error: 'rate_limited' } }],
      'GET admin/updates': [{ body: view }, { body: view }],
    });
    const page = pageOf(view);
    await page.check();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    await page.check();
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 30 seconds.', error: true });
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect([page.status, page.checking, page.view]).toEqual(['ready', false, view]);
  });

  it('shows what the check found when only its answer got lost', async () => {
    const { calls } = mockApi({
      'POST admin/updates/check': [unanswered],
      [ASKED]: [{ body: {} }],
      'GET admin/updates': [{ body: updatesView({ items: [HUB, MAIL_BEHIND] }) }],
    });
    const page = pageOf(updatesView());
    await page.check();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    await vi.waitFor(() => expect(withUpdate(page.view!)).toHaveLength(1));
    expect(updatesBadge.count).toBe(1);
    await settle();
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET']);
  });

  it.each([
    [
      'how long to wait',
      { status: 429, body: { error: 'rate_limited' } },
      'Too many requests. Try again in 30 seconds.',
    ],
    ['that it is off', { status: 409, body: { error: 'updates_off' } }, 'The update check is switched off.'],
    ['that it failed', unanswered, 'That didn’t work. Please try again.'],
  ])('still says %s when the page does not load again either', async (_, answer, text) => {
    const view = updatesView();
    const { calls } = mockApi({
      'POST admin/updates/check': [answer],
      [ASKED]: [{ body: {} }],
      'GET admin/updates': [failed],
    });
    const page = pageOf(view);
    await page.check();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await settle();
    expect(ui.toast).toMatchObject({ text, error: true });
    expect([page.status, page.view]).toEqual(['ready', view]);
  });

  it('leaves that to the return of a lost connection, and says so once', async () => {
    const { calls } = mockApi({ 'POST admin/updates/check': [unanswered] });
    await pageOf(updatesView()).check();
    const said = ui.toast;
    expect(said).toMatchObject({ text: 'No connection. Please try again.', error: true });
    await settle();
    expect(ui.toast).toBe(said);
    expect(calls.map((c) => c.method)).toEqual(['POST']);
  });

  it('counts for more than a load still on its way', async () => {
    const load = later();
    mockApi({
      'GET admin/updates': [load.reply],
      'POST admin/updates/check': [{ body: updatesView({ items: [HUB, MAIL_BEHIND] }) }],
    });
    const page = pageOf(updatesView());
    page.reload();
    const checking = page.check();
    load.answer({ body: updatesView() });
    await checking;
    expect(withUpdate(page.view!)).toHaveLength(1);
  });

  it('says nothing after the page is left', async () => {
    const { calls } = mockApi({ 'POST admin/updates/check': [{ status: 409, body: { error: 'updates_off' } }] });
    const page = pageOf(updatesView());
    const checking = page.check();
    page.dispose();
    await checking;
    expect(ui.toast).toBeNull();
    expect(calls.map((c) => c.method)).toEqual(['POST']);
  });

  it('does nothing while the check is off', async () => {
    const { calls } = mockApi({});
    await pageOf(updatesView({ enabled: false })).check();
    expect(calls).toEqual([]);
  });
});

describe('loading the updates', () => {
  it('keeps the card of a failed load busy until "Try again" has its answer', async () => {
    const again = later();
    mockApi({ 'GET admin/updates': [failed, again.reply] });
    const page = new UpdatesPage();
    await page.retry();
    expect([page.status, page.failure, page.retrying]).toEqual([
      'failed',
      'That didn’t work. Please try again.',
      false,
    ]);
    const trying = page.retry();
    expect([page.status, page.retrying]).toEqual(['failed', true]);
    again.answer({ body: updatesView({ items: [HUB, MAIL_BEHIND] }) });
    await trying;
    expect([page.status, page.retrying, updatesBadge.count]).toEqual(['ready', false, 1]);
  });

  it('loads again when the connection is back; what it shows stays if that fails', async () => {
    const { calls } = mockApi({
      'GET admin/updates': [{ body: updatesView() }, { body: updatesView({ items: [HUB, MAIL_BEHIND] }) }, failed],
    });
    const page = new UpdatesPage();
    await page.retry();
    page.reload();
    await vi.waitFor(() => expect(withUpdate(page.view!)).toHaveLength(1));
    page.reload();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'The updates could not be loaded', error: true }));
    expect(page.status).toBe('ready');
    expect(withUpdate(page.view!)).toHaveLength(1);
    page.dispose();
    page.reload();
    expect(calls).toHaveLength(3);
  });

  it('tries a failed load again when the connection is back, one on its way once more if it fails', async () => {
    const first = later();
    const { calls } = mockApi({
      'GET admin/updates': [first.reply, failed, { body: updatesView() }],
    });
    const page = new UpdatesPage();
    const loading = page.retry();
    page.reload();
    expect(calls).toHaveLength(1);
    first.answer(failed);
    await loading;
    expect([page.status, calls.length]).toEqual(['failed', 2]);
    page.reload();
    await vi.waitFor(() => expect(page.status).toBe('ready'));
    expect(calls).toHaveLength(3);
  });
});
