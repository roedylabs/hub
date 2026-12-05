/**
 * What the settings frame (canvas "Settings › Account") shows beyond the
 * page: the sidebar's and the phone's list of settings with what is set
 * right now (`sub`, the phone only). Multi-factor comes from the server when
 * the settings open (`load`); the rest from the session and the settings.
 */
import { api, type SettingsNavGroup, type SettingsNavRow } from '@roedy/ui';
import { accentLabel, modeLabel } from '#lib/appearance.ts';
import { langName } from '#lib/language.ts';
import { pauseText } from '#lib/notifications-page.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { panelGroups, pageOf } from '#lib/settings-nav.ts';
import type { Settings } from '#lib/state/prefs.svelte.ts';
import { zoneLabel } from '#lib/timezone.ts';

/** Multi-factor, loaded when the settings open. */
export class SettingsFrameData {
  /** An authenticator app is set up; `null` until known. */
  mfa = $state<boolean | null>(null);
  #seq = 0;

  /** Loads it; a failure leaves the line out (the page itself reports its errors). */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    let mfa: boolean | null = null;
    try {
      mfa = (await api<{ mfa_enabled: boolean }>('GET', 'auth/me')).mfa_enabled;
    } catch {
      // The line stays empty.
    }
    if (seq !== this.#seq) return;
    this.mfa = mfa;
  }

  /** Signed out or another account: nothing of the previous one stays. */
  reset(): void {
    this.#seq++;
    this.mfa = null;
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
  /** Now, for whether a pause is still running. */
  now: number;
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
  const accent =
    v.accent && !v.accent.startsWith('#') ? accentLabel(v.accent as Parameters<typeof accentLabel>[0]) : '';
  return {
    profile: `${input.name} · ${input.email}`,
    security: input.mfa === null ? '' : input.mfa ? m.settings_sub_mfa_on() : m.settings_sub_mfa_off(),
    notifications,
    log: m.settings_sub_log(),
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
  href: (route: string) => string;
  open: (route: string) => void;
}): SettingsNavGroup[] {
  const current = input.list ? null : pageOf(input.path);
  return panelGroups('account').map((g) => ({
    label: g.label ?? '',
    rows: g.pages.map((p): SettingsNavRow => ({
      id: p.id,
      label: p.label,
      icon: p.icon,
      href: input.href(p.route),
      current: current?.route === p.route,
      sub: input.subs[p.id] ?? '',
      onclick: (event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        input.open(p.route);
      },
    })),
  }));
}
