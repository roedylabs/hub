/**
 * Values of the section "Delivery" on Account › Notifications: how
 * notifications by email arrive (each on its own or as a digest), the quiet
 * hours, and web push on this device (`#lib/push.svelte.ts`). The digest and
 * the quiet hours are settings of the account (`prefs.set()` at once); push
 * belongs to the browser. Which topics come by email or push the user chooses
 * per topic above.
 *
 * Taken over in part from Roedy Mail (`apps/web/src/lib/notification-settings.ts`:
 * quiet hours, digest, the push states).
 */
import type { SegOption, Toggle } from '#lib/appearance.ts';
import { m } from '#lib/paraglide/messages.js';
import type { PushStatus } from '#lib/push.svelte.ts';
import { segOptions } from '#lib/select.ts';
import { EMAIL_DIGESTS, isClock, type EmailDigest, type Settings } from '#lib/state/prefs.svelte.ts';

/** A button of the push row. */
export interface PushAction {
  label: string;
  onClick: () => void;
  /** The main action (filled) or a secondary one. */
  primary: boolean;
  disabled: boolean;
}

export interface DeliveryValues {
  digestOpts: SegOption<EmailDigest>[];
  tgQuiet: Toggle;
  quietFrom: { value: string; onChange: (value: string) => void };
  quietTo: { value: string; onChange: (value: string) => void };
  /** What push does on this device, by its state. */
  pushDesc: string;
  pushActions: PushAction[];
}

export interface DeliveryInput {
  values: Pick<Settings, 'email_digest' | 'quiet_hours' | 'quiet_from' | 'quiet_to'>;
  push: PushStatus;
  /** The hub's name. */
  appName: string;
}

export interface DeliveryContext {
  set: (patch: Partial<Settings>) => void;
  pushOn: () => void;
  pushOff: () => void;
  pushTest: () => void;
  pushRetry: () => void;
}

const DIGEST_LABELS: Record<EmailDigest, () => string> = {
  instant: () => m.notif_digest_instant(),
  daily: () => m.notif_digest_daily(),
  weekly: () => m.notif_digest_weekly(),
};

function pushRow(
  status: PushStatus,
  appName: string,
  ctx: DeliveryContext,
): Pick<DeliveryValues, 'pushDesc' | 'pushActions'> {
  const action = (label: string, onClick: () => void, primary = false, disabled = false): PushAction => ({
    label,
    onClick,
    primary,
    disabled,
  });
  switch (status) {
    case 'none':
      return { pushDesc: m.notif_push_none(), pushActions: [] };
    case 'ios':
      return { pushDesc: m.notif_push_ios({ app: appName }), pushActions: [] };
    case 'denied':
      return { pushDesc: m.notif_push_denied(), pushActions: [action(m.notif_push_retry(), ctx.pushRetry)] };
    case 'busy':
      return {
        pushDesc: m.notif_push_ask({ app: appName }),
        pushActions: [action(m.notif_push_busy(), () => {}, true, true)],
      };
    case 'active':
      return {
        pushDesc: m.notif_push_active(),
        pushActions: [action(m.notif_push_test(), ctx.pushTest), action(m.notif_push_off(), ctx.pushOff)],
      };
    case 'ask':
      return {
        pushDesc: m.notif_push_ask({ app: appName }),
        pushActions: [action(m.notif_push_on(), ctx.pushOn, true)],
      };
  }
}

export function deliveryValues(input: DeliveryInput, ctx: DeliveryContext): DeliveryValues {
  const { values } = input;
  const time = (key: 'quiet_from' | 'quiet_to') => ({
    value: values[key],
    // A cleared or half-typed field keeps the stored time.
    onChange: (value: string) => {
      if (isClock(value) && value !== values[key]) ctx.set({ [key]: value });
    },
  });
  return {
    digestOpts: segOptions(
      EMAIL_DIGESTS,
      values.email_digest,
      (digest) => DIGEST_LABELS[digest](),
      (digest) => ctx.set({ email_digest: digest }),
    ),
    tgQuiet: { on: values.quiet_hours, onClick: () => ctx.set({ quiet_hours: !values.quiet_hours }) },
    quietFrom: time('quiet_from'),
    quietTo: time('quiet_to'),
    ...pushRow(input.push, input.appName, ctx),
  };
}
