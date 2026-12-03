/**
 * What the settings frame (canvas "Settings › Account") shows beyond the
 * page: the sidebar's and the phone's list of settings with what is set
 * right now (`sub`, the phone only) and the badge of email accounts that need
 * a sign-in. Multi-factor and the email accounts come from the server when
 * the settings open (`load`); the rest from the session and the settings.
 */
import { api, type SettingsNavGroup, type SettingsNavRow, type StalwartAccount } from '@roedy/ui';
import { accentLabel, modeLabel } from '#lib/appearance.ts';
import { langName } from '#lib/language.ts';
import { pauseText } from '#lib/notifications-page.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { panelGroups, pageOf } from '#lib/settings-nav.ts';
import type { Settings } from '#lib/state/prefs.svelte.ts';
import { zoneLabel } from '#lib/timezone.ts';

/** Multi-factor and the email accounts, loaded when the settings open. */
export class SettingsFrameData {
  /** An authenticator app is set up; `null` until known. */
  mfa = $state<boolean | null>(null);
  accounts = $state<StalwartAccount[] | null>(null);
  #seq = 0;

  /** Loads both; a failure leaves the line out (the page itself reports its errors). */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const [me, accounts] = await Promise.allSettled([
      api<{ mfa_enabled: boolean }>('GET', 'auth/me'),
      api<{ accounts: StalwartAccount[] }>('GET', 'stalwart/accounts'),
    ]);
    if (seq !== this.#seq) return;
    this.mfa = me.status === 'fulfilled' ? me.value.mfa_enabled : null;
    this.accounts = accounts.status === 'fulfilled' ? accounts.value.accounts : null;
  }

  /** Signed out or another account: nothing of the previous one stays. */
  reset(): void {
    this.#seq++;
    this.mfa = null;
    this.accounts = null;
  }
}

export const settingsFrame = new SettingsFrameData();

export interface SubInput {
  name: string;
  email: string;
  values: Settings;
  /** The language the interface speaks (for "System"). */
  lang: 'en' | 'de';
  mfa: boolean | null;
  accounts: StalwartAccount[] | null;
  /** Now, for whether a pause is still running. */
  now: number;
}

/** Email accounts that need a new sign-in. */
export function signInsNeeded(accounts: StalwartAccount[] | null): number {
  return accounts?.filter((a) => a.state === 'needs_sign_in').length ?? 0;
}

/** What is set right now, per setting (the phone's list). */
export function settingsSubs(input: SubInput): Record<string, string> {
  const v = input.values;
  const pause = v.pause_until ? Date.parse(v.pause_until) : NaN;
  const notifications =
    pause > input.now
      ? m.settings_sub_paused({ t: pauseText(pause, input.now, v.time_zone) })
      : !v.bell
        ? m.settings_sub_bell_off()
        : v.quiet_hours
          ? `${m.settings_sub_bell_on()} · ${m.settings_sub_quiet()}`
          : m.settings_sub_bell_on();
  const n = input.accounts?.length ?? null;
  const needs = signInsNeeded(input.accounts);
  const accounts =
    n === null
      ? ''
      : (n === 0
          ? m.settings_sub_accounts_none()
          : n === 1
            ? m.settings_sub_accounts_one()
            : m.settings_sub_accounts_many({ n })) + (needs ? ` · ${m.settings_sub_sign_in({ n: needs })}` : '');
  const accent =
    v.accent && !v.accent.startsWith('#') ? accentLabel(v.accent as Parameters<typeof accentLabel>[0]) : '';
  return {
    profile: `${input.name} · ${input.email}`,
    security: input.mfa === null ? '' : input.mfa ? m.settings_sub_mfa_on() : m.settings_sub_mfa_off(),
    notifications,
    log: m.settings_sub_log(),
    accounts,
    appearance: [modeLabel(v.mode ?? 'system'), accent].filter(Boolean).join(' · '),
    language: `${v.lang === 'system' ? m.appearance_mode_system() : langName(v.lang)} · ${zoneLabel(v.time_zone)}`,
    general: m.settings_sub_undo({ s: v.undo_delay }),
  };
}

/** The settings' groups for the sidebar and the phone's list. */
export function settingsGroups(input: {
  path: string;
  /** The phone's list: no row is current. */
  list: boolean;
  subs: Record<string, string>;
  signIns: number;
  href: (route: string) => string;
  open: (route: string) => void;
}): SettingsNavGroup[] {
  const current = input.list ? null : pageOf(input.path);
  return panelGroups('account').map((g) => ({
    label: g.label ?? '',
    rows: g.pages.map((p): SettingsNavRow => {
      const badge = p.id === 'accounts' && input.signIns > 0 ? String(input.signIns) : undefined;
      return {
        id: p.id,
        label: p.label,
        icon: p.icon,
        href: input.href(p.route),
        current: current?.route === p.route,
        sub: input.subs[p.id] ?? '',
        ...(badge
          ? {
              badge,
              badgeLabel:
                input.signIns === 1
                  ? m.settings_badge_sign_in_one()
                  : m.settings_badge_sign_in_many({ n: input.signIns }),
            }
          : {}),
        onclick: (event: MouseEvent) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          input.open(p.route);
        },
      };
    }),
  }));
}
