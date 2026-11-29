import { describe, expect, it, vi } from 'vitest';
import { deliveryValues, type DeliveryContext } from '#lib/notification-delivery.ts';
import type { PushStatus } from '#lib/push.svelte.ts';
import { RESET0 } from '#lib/state/prefs.svelte.ts';

function context() {
  return {
    set: vi.fn<DeliveryContext['set']>(),
    pushOn: vi.fn<() => void>(),
    pushOff: vi.fn<() => void>(),
    pushTest: vi.fn<() => void>(),
    pushRetry: vi.fn<() => void>(),
  };
}

const values = (push: PushStatus, over: Partial<typeof RESET0> = {}) => ({
  values: { ...RESET0, ...over },
  push,
  appName: 'Roedy Hub',
});

describe('delivery', () => {
  it('chooses the digest and switches the quiet hours', () => {
    const ctx = context();
    const v = deliveryValues(values('ask'), ctx);
    expect(v.digestOpts.map((o) => [o.label, o.on])).toEqual([
      ['Each', false],
      ['Daily', true],
      ['Weekly', false],
    ]);
    v.digestOpts[2]!.onClick();
    expect(ctx.set).toHaveBeenCalledWith({ email_digest: 'weekly' });
    expect(v.tgQuiet.on).toBe(false);
    v.tgQuiet.onClick();
    expect(ctx.set).toHaveBeenLastCalledWith({ quiet_hours: true });
  });

  it('takes whole times only and leaves unchanged ones alone', () => {
    const ctx = context();
    const v = deliveryValues(values('ask', { quiet_hours: true }), ctx);
    expect([v.quietFrom.value, v.quietTo.value]).toEqual(['22:00', '07:00']);
    v.quietFrom.onChange('23:15');
    expect(ctx.set).toHaveBeenCalledWith({ quiet_from: '23:15' });
    v.quietTo.onChange('');
    v.quietTo.onChange('7:5');
    v.quietTo.onChange('07:00');
    expect(ctx.set).toHaveBeenCalledTimes(1);
  });

  it('offers what push on this device can do', () => {
    const ctx = context();
    const row = (status: PushStatus) => {
      const v = deliveryValues(values(status), ctx);
      return [v.pushDesc, v.pushActions.map((a) => [a.label, a.primary, a.disabled])];
    };
    expect(row('none')).toEqual(['This browser can’t show push notifications.', []]);
    expect(row('ios')[0]).toContain('add Roedy Hub to the home screen');
    expect(row('denied')[1]).toEqual([['Check again', false, false]]);
    expect(row('ask')).toEqual([
      'Notifications on this device, even while Roedy Hub is closed.',
      [['Turn on', true, false]],
    ]);
    expect(row('busy')[1]).toEqual([['Turning on…', true, true]]);
    expect(row('active')).toEqual([
      'On for this browser.',
      [
        ['Send a test', false, false],
        ['Turn off', false, false],
      ],
    ]);
    const active = deliveryValues(values('active'), ctx);
    active.pushActions[0]!.onClick();
    active.pushActions[1]!.onClick();
    deliveryValues(values('ask'), ctx).pushActions[0]!.onClick();
    expect([ctx.pushTest, ctx.pushOff, ctx.pushOn].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
