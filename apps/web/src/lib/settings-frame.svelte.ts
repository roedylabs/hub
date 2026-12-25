/**
 * What the settings frame (canvas "Settings › Account" and "Administration")
 * shows beyond the page: the sidebar's and the phone's list of settings with
 * what is set right now (`sub`, the phone only) and what needs a look
 * (`hint`, the sidebar; with `warn` also the phone's list) – and the
 * administration's pages with what each is for (`sub`) and a count where one
 * has it (`badge`: the updates available). Multi-factor comes from the server
 * when the settings open (`load`); the rest from the session and the
 * settings – nothing of these when they did not load (`missing`), since the
 * defaults would look like a choice. The same answer keeps
 * `session.systemMail` current for the pages: the configuration is from the
 * start of the web app.
 */
import { api, type SettingsNavBadge, type SettingsNavGroup, type SettingsNavRow } from '@roedy/ui';
import { modeLabel } from '#lib/appearance.ts';
import { langName } from '#lib/language.ts';
import { pauseText } from '#lib/notifications-page.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { panelGroups, pageOf, type PanelSection } from '#lib/settings-nav.ts';
import type { Settings } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { zonePlace } from '#lib/timezone.ts';

/** What `auth/me` says about multi-factor and the system mail. */
interface MeInfo {
  mfa_enabled: boolean;
  mfa_required: boolean;
  recovery_unused: number | null;
  system_mail_configured: boolean;
}

/** Multi-factor, loaded when the settings open. */
export class SettingsFrameData {
  /** An authenticator app is set up; `null` until known. */
  mfa = $state<boolean | null>(null);
  /** The organization requires a second step of this account. */
  mfaRequired = $state(false);
  /** Unused recovery codes; `null` without any or until known. */
  recoveryUnused = $state<number | null>(null);
  /** The last request failed: nothing is known, and nothing is on its way. */
  failed = $state(false);
  #seq = 0;

  /** Loads it; a failure leaves the line and the hint out (the page itself reports its errors). */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    this.failed = false;
    const asked = session.askSystemMail();
    let me: MeInfo | null = null;
    try {
      me = await api<MeInfo>('GET', 'auth/me');
    } catch {
      // The line is left out.
    }
    if (seq !== this.#seq) return;
    this.failed = !me;
    this.mfa = me?.mfa_enabled ?? null;
    this.mfaRequired = me?.mfa_required ?? false;
    this.recoveryUnused = me?.recovery_unused ?? null;
    if (me) session.setSystemMail(me.system_mail_configured, asked);
  }

  /** Signed out or another account: nothing of the previous one stays. */
  reset(): void {
    this.#seq++;
    this.failed = false;
    this.mfa = null;
    this.mfaRequired = false;
    this.recoveryUnused = null;
  }
}

export const settingsFrame = new SettingsFrameData();

/** The pages (`PanelPage.id`) that show the account's settings; the others do without them. */
export const SETTINGS_PAGES: readonly string[] = ['notifications', 'appearance', 'language', 'general'];

export interface SubInput {
  name: string;
  email: string;
  values: Settings;
  /** The account's settings did not load: `values` are the defaults. */
  missing: boolean;
  /** The time zone that applies (`prefs.timeZone`). */
  zone: string;
  mfa: boolean | null;
  /** Whether multi-factor is on could not be loaded. */
  failed: boolean;
  /** Now, for whether a pause is still running. */
  now: number;
}

export interface HintInput {
  values: Settings;
  /** The account's settings did not load: `values` are the defaults, or what was changed while they loaded. */
  missing: boolean;
  /** The time zone that applies (`prefs.timeZone`). */
  zone: string;
  mfa: boolean | null;
  /** The organization requires a second step of this account. */
  mfaRequired: boolean;
  /** Unused recovery codes; `null` without any. */
  recoveryUnused: number | null;
  now: number;
}

/** What needs a look, per setting, and which of it needs attention. */
export interface SettingsHints {
  hints: Record<string, string>;
  warns: Record<string, boolean>;
}

/** From how many unused recovery codes on Security warns. */
export const CODES_LOW = 2;

/** "Paused until …" while a pause runs; otherwise empty. */
function pausedText({ values, zone, now }: Pick<SubInput, 'values' | 'zone' | 'now'>): string {
  const pause = values.pause_until ? Date.parse(values.pause_until) : NaN;
  return pause > now ? m.settings_sub_paused({ t: pauseText(pause, now, zone) }) : '';
}

function codesText(n: number): string {
  if (n === 0) return m.settings_hint_codes_none();
  if (n === 1) return m.settings_hint_codes_one();
  return m.settings_hint_codes({ n });
}

/**
 * What needs a look (canvas "Settings › Account", sidebar): Security in the error colour with a mark when the
 * organization requires a second step and none is set up, or {@link CODES_LOW} or fewer recovery codes are left;
 * Notifications quietly while paused or with the bell off, as long as the settings did not fail to load.
 */
export function settingsHints(input: HintInput): SettingsHints {
  const mfaMissing = input.mfaRequired && input.mfa === false;
  const codesLow = input.mfa === true && input.recoveryUnused !== null && input.recoveryUnused <= CODES_LOW;
  const security = mfaMissing ? m.settings_hint_mfa_required() : codesLow ? codesText(input.recoveryUnused ?? 0) : '';
  const notifications = pausedText(input) || (!input.values.bell ? m.settings_sub_bell_off() : '');
  return {
    hints: { security, notifications: input.missing ? '' : notifications },
    warns: { security: mfaMissing || codesLow },
  };
}

/** What is set right now, per setting (the phone's list); `null` until it is known, empty when it could not be loaded. */
export function settingsSubs(input: SubInput): Record<string, string | null> {
  const v = input.values;
  const notifications =
    pausedText(input) ||
    (!v.bell
      ? m.settings_sub_bell_off()
      : v.quiet_hours
        ? `${m.settings_sub_bell_on()} · ${m.settings_sub_quiet()}`
        : m.settings_sub_bell_on());
  const security = input.mfa === null ? null : input.mfa ? m.settings_sub_mfa_on() : m.settings_sub_mfa_off();
  const subs = {
    profile: `${input.name} · ${input.email}`,
    security: input.failed ? '' : security,
    notifications,
    log: m.settings_sub_log(),
    appearance: modeLabel(v.mode ?? 'system'),
    language: `${v.lang === 'system' ? m.appearance_mode_system() : langName(v.lang)} · ${zonePlace(input.zone)}`,
    general: m.settings_sub_undo({ s: v.undo_delay }),
  };
  return input.missing ? { ...subs, ...Object.fromEntries(SETTINGS_PAGES.map((id) => [id, ''])) } : subs;
}

/**
 * The groups of an area for the sidebar and the phone's list: the settings' with what is set and what needs a look,
 * the administration's with what each page is for and its count. A sub-page marks the page it belongs to.
 */
export function settingsGroups(input: {
  /** The area; the settings without it. */
  section?: PanelSection | undefined;
  path: string;
  /** The phone's list: no row is current. */
  list: boolean;
  /** What is set right now, per setting; without it the administration's pages say what they are for. */
  subs?: Record<string, string | null> | undefined;
  /** What needs a look; a warning also takes the place of the phone's line. */
  hints?: SettingsHints | undefined;
  /** Counts by page id (the updates available next to "Updates"). */
  badges?: Readonly<Record<string, SettingsNavBadge | undefined>> | undefined;
  href: (route: string) => string;
  open: (route: string) => void;
}): SettingsNavGroup[] {
  const section = input.section ?? 'account';
  const current = input.list ? null : pageOf(input.path);
  return panelGroups(section).map((g) => ({
    ...(g.label ? { label: g.label } : {}),
    ...(g.tight ? { tight: true } : {}),
    rows: g.pages.map((p): SettingsNavRow => {
      const badge = input.badges?.[p.id];
      const hint = input.hints?.hints[p.id] ?? '';
      const warn = !!input.hints?.warns[p.id] && !!hint;
      const sub = input.subs?.[p.id];
      return {
        id: p.id,
        label: p.label,
        icon: p.icon,
        href: input.href(p.route),
        current: current?.route === p.route,
        sub: warn ? hint : sub !== undefined ? sub : section === 'admin' ? p.desc : '',
        // What a page is for is a sentence, what is set a value.
        ...(section === 'admin' ? { wrap: true } : {}),
        hint,
        warn,
        ...(badge ? { badge } : {}),
        onclick: (event: MouseEvent) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          input.open(p.route);
        },
      };
    }),
  }));
}
