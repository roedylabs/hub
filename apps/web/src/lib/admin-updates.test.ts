import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import {
  intervalText,
  itemState,
  navBadge,
  nextText,
  refreshUpdatesBadge,
  statusOf,
  UpdatesPage,
  updatesBadge,
} from '#lib/admin-updates.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { app, HUB, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  ui.reset();
  updatesBadge.count = 0;
});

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

  it('sums the state up for the status card', () => {
    expect(statusOf(updatesView(), false)).toMatchObject({ kind: 'ok', title: 'Everything up to date' });
    expect(statusOf(updatesView(), true)).toMatchObject({ kind: 'busy', title: 'Checking …' });
    expect(statusOf(updatesView({ items: [HUB, MAIL_BEHIND] }), false)).toMatchObject({
      kind: 'avail',
      title: 'An update is available',
    });
    expect(
      statusOf(updatesView({ items: [{ ...HUB, available: true, latest: '9.0.0' }, MAIL_BEHIND] }), false).title,
    ).toBe('2 updates are available');
    expect(statusOf(updatesView({ items: [HUB, app('mail', { reason: 'unreachable' })] }), false).kind).toBe('failed');
    // A switched-off app's old failure does not count.
    expect(
      statusOf(updatesView({ items: [HUB, app('mail', { enabled: false, reason: 'unreachable' })] }), false).kind,
    ).toBe('ok');
    expect(statusOf(updatesView({ checked_at: null }), false).kind).toBe('never');
    expect(statusOf(updatesView({ enabled: false, items: [HUB, MAIL_BEHIND] }), false)).toMatchObject({
      kind: 'off',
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
    const when = (iso: string) => `at ${iso}`;
    expect(nextText(updatesView({ next_at: '2026-11-28T10:05:00Z' }), now, when)).toBe('In a few minutes');
    expect(nextText(updatesView({ next_at: '2026-11-29T08:00:00Z' }), now, when)).toBe('at 2026-11-29T08:00:00Z');
    expect(nextText(updatesView({ enabled: false, next_at: null }), now, when)).toBe('Switched off');
  });

  it('gives the navigation a badge only when something is newer', () => {
    expect(navBadge(0)).toBeUndefined();
    expect(navBadge(1)).toEqual({ text: '1', label: '1 update available' });
    expect(navBadge(3)).toEqual({ text: '3', label: '3 updates available' });
  });

  it('loads the badge’s count and keeps it on a failure', async () => {
    mockApi({
      'GET admin/updates': [
        { body: updatesView({ items: [HUB, MAIL_BEHIND] }) },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    await refreshUpdatesBadge();
    expect(updatesBadge.count).toBe(1);
    await refreshUpdatesBadge();
    expect(updatesBadge.count).toBe(1);
  });

  it('checks now and says what it found', async () => {
    const { calls } = mockApi({
      'POST admin/updates/check': [{ body: updatesView({ items: [HUB, MAIL_BEHIND] }) }, { body: updatesView() }],
    });
    const page = new UpdatesPage();
    page.view = updatesView();
    await page.check();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST admin/updates/check']);
    expect(page.view.available).toBe(1);
    expect(updatesBadge.count).toBe(1);
    expect(ui.toast?.text).toBe('An update is available');
    await page.check();
    expect(ui.toast?.text).toBe('No new updates');
    expect(updatesBadge.count).toBe(0);
  });

  it('reloads when the check turned out to be off', async () => {
    mockApi({
      'POST admin/updates/check': [{ status: 409, body: { error: 'updates_off' } }],
      'GET admin/updates': [{ body: updatesView({ enabled: false, next_at: null }) }],
    });
    const page = new UpdatesPage();
    page.view = updatesView();
    await page.check();
    expect(ui.toast?.text).toBe('The update check is switched off.');
    await vi.waitFor(() => expect(page.view?.enabled).toBe(false));
  });

  it('says nothing after the page is left', async () => {
    const { calls } = mockApi({ 'POST admin/updates/check': [{ status: 409, body: { error: 'updates_off' } }] });
    const page = new UpdatesPage();
    page.view = updatesView();
    const checking = page.check();
    page.dispose();
    await checking;
    expect(ui.toast).toBeNull();
    expect(calls.map((c) => c.method)).toEqual(['POST']);
  });

  it('does not check while switched off', async () => {
    const { calls } = mockApi({});
    const page = new UpdatesPage();
    page.view = updatesView({ enabled: false });
    await page.check();
    expect(calls).toEqual([]);
  });
});
