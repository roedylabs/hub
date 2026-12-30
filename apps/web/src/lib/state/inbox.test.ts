// What the notifications' list tells `network`: the bell, which the apps get from the frame, fetches it without.
import { network } from '@roedy/ui';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { inbox } from '#lib/state/inbox.svelte.ts';
import { inboxBody, sent } from '#lib/test/inbox.ts';
import { notifications } from '../../frame/notifications.ts';

afterEach(() => {
  inbox.reset();
  vi.unstubAllGlobals();
  network.forget();
});

/** The hub counts as lost; how often it is back from then on. */
function lost() {
  network.record(location.origin, false);
  const returned = vi.fn();
  onTestFinished(network.onReturn(returned));
  return returned;
}

const LIST = 'GET notifications?limit=30';
const FAILED = { status: 500, body: { error: 'internal' } };
const SIGNED_OUT = { status: 401, body: { error: 'unauthorized' } };
const silent = () => Promise.reject(new TypeError('Failed to fetch'));

describe('the list of the notifications, whoever shows it', () => {
  it.each([
    ['the list', { body: inboxBody([]) }],
    ['an error of the hub', FAILED],
    ['that nobody is signed in', SIGNED_OUT],
  ])('says with every answer that the hub is there: %s', async (_, answer) => {
    mockApi({ [LIST]: [answer] });
    const returned = lost();
    await notifications.refresh();
    expect(network.offline).toBe(false);
    expect(returned).toHaveBeenCalledOnce();
  });

  it('says so again after a list without an answer, also when it is refused as before', async () => {
    mockApi({ [LIST]: [FAILED, silent, FAILED] });
    await notifications.refresh();
    const returned = lost();
    await notifications.refresh();
    expect([network.offline, returned.mock.calls.length]).toEqual([true, 0]);
    await notifications.refresh();
    expect([network.offline, returned.mock.calls.length]).toEqual([false, 1]);
  });

  it('says so again with every answer that nobody is signed in, but not by what goes back here after one', async () => {
    let fail = () => {};
    const unanswered = () => new Promise<never>((_, reject) => (fail = () => reject(new TypeError('Failed to fetch'))));
    mockApi({
      [LIST]: [{ body: inboxBody([sent('N1', 1)]) }, SIGNED_OUT, SIGNED_OUT, silent],
      'POST notifications/read': [unanswered],
    });
    await notifications.refresh();
    inbox.markRead('N1');
    await notifications.refresh();
    expect(inbox.view.kind).toBe('signed-out');
    const returned = lost();
    await notifications.refresh();
    expect([network.offline, returned.mock.calls.length]).toEqual([false, 1]);
    network.record(location.origin, false);
    // Unread again here, and the list is asked for once more: neither is an answer.
    const changed = vi.fn();
    onTestFinished(notifications.listen(changed));
    fail();
    await vi.waitFor(() => expect(inbox.view.kind).toBe('failed'));
    expect(changed.mock.calls.length).toBeGreaterThan(1);
    expect([network.offline, returned.mock.calls.length]).toEqual([true, 1]);
  });

  it('says nothing by what has only changed here', async () => {
    mockApi({
      [LIST]: [{ body: inboxBody([sent('N1', 1)]) }],
      'POST notifications/read': [() => new Promise(() => {})],
    });
    await notifications.refresh();
    const returned = lost();
    inbox.markRead('N1');
    expect(inbox.unread).toBe(0);
    expect([network.offline, returned.mock.calls.length]).toEqual([true, 0]);
  });
});
