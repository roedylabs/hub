/**
 * The user's own log (Settings › Log, "Recent activity" on Security) from
 * `GET auth/log`: what happened in the account in the last 90 days. The
 * texts are built here from the action and its details; filters and counts
 * run in the browser over the loaded entries (at most 1000, `more`).
 *
 * Categories: `in` sign-ins, `sec` security, `prof` profile, `acc` email
 * accounts, `set` settings. "Unusual": a blocked sign-in or a device that
 * never got into the account in that time.
 */
import { api, formatTime, type IconName } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';

export type LogCategory = 'in' | 'sec' | 'prof' | 'acc' | 'set';
export const LOG_CATEGORIES: readonly LogCategory[] = ['in', 'sec', 'prof', 'acc', 'set'];

export interface LogDevice {
  /** The same across languages: browser, system and kind. */
  key: string;
  label: string;
  kind: 'desktop' | 'mobile' | 'tablet';
}

/** An entry as the server sends it. */
export interface LogEntry {
  id: number;
  at: string;
  action: string;
  cat: LogCategory;
  details: Record<string, unknown>;
  device: LogDevice | null;
  place: string | null;
  ip: string | null;
  by_admin: boolean;
  bad: boolean;
  unknown: boolean;
}

export interface LogResponse {
  days: number;
  more: boolean;
  entries: LogEntry[];
}

export type LoadStatus = 'loading' | 'ready' | 'failed';

/** Loads the log; `retry` after a failure. */
export class OwnLog {
  status = $state<LoadStatus>('loading');
  entries = $state<LogEntry[]>([]);
  days = $state(90);
  more = $state(false);
  /** "Try again" is running. */
  retrying = $state(false);
  #seq = 0;

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const res = await api<LogResponse>('GET', 'auth/log');
      if (seq !== this.#seq) return;
      this.entries = res.entries;
      this.days = res.days;
      this.more = res.more;
      this.status = 'ready';
    } catch {
      if (seq === this.#seq) this.status = 'failed';
    } finally {
      if (seq === this.#seq) this.retrying = false;
    }
  }

  retry(): void {
    if (this.retrying) return;
    this.retrying = true;
    void this.load();
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What happened, its symbol and the line under it (device and place, or who). */
export interface Shown {
  icon: IconName;
  title: string;
  detail: string;
}

function settingsTitle(keys: string[]): { icon: IconName; title: string } {
  const only = keys.length === 1 ? keys[0] : null;
  if (only === 'accent') return { icon: 'ti-palette', title: m.log_ev_accent() };
  if (only === 'mode') return { icon: 'ti-palette', title: m.log_ev_mode() };
  if (only === 'lang') return { icon: 'ti-language', title: m.log_ev_lang() };
  const appearance = ['mode', 'accent', 'font_size', 'density', 'animations'];
  const notifications = [
    'email_digest',
    'quiet_hours',
    'quiet_from',
    'quiet_to',
    'quiet_weekend',
    'bell',
    'pause_until',
  ];
  if (keys.length && keys.every((k) => appearance.includes(k)))
    return { icon: 'ti-palette', title: m.log_ev_appearance() };
  if (keys.length && keys.every((k) => notifications.includes(k)))
    return { icon: 'ti-bell', title: m.log_ev_notifications() };
  return { icon: 'ti-settings', title: m.log_ev_settings() };
}

/** Title and symbol of an entry. */
function titleOf(e: LogEntry): { icon: IconName; title: string } {
  const d = e.details;
  switch (e.action) {
    case 'auth.login':
      if (d.method === 'passkey') return { icon: 'ti-fingerprint', title: m.log_ev_sign_in_passkey() };
      return d.method === 'recovery'
        ? { icon: 'ti-lifebuoy', title: m.log_ev_code_used() }
        : { icon: 'ti-login-2', title: m.log_ev_sign_in() };
    case 'auth.reauth':
      return d.method === 'passkey'
        ? { icon: 'ti-fingerprint', title: m.log_ev_reauth_passkey() }
        : { icon: 'ti-shield-check', title: m.log_ev_reauth() };
    case 'auth.login_failed':
      return { icon: 'ti-lock-x', title: m.log_ev_failed() };
    case 'auth.password_change':
    case 'auth.password_reset':
      return { icon: 'ti-key', title: m.log_ev_password() };
    case 'auth.password_forgot':
      return { icon: 'ti-key', title: m.log_ev_password_forgot() };
    case 'auth.email_change_request':
      return { icon: 'ti-mail-forward', title: m.log_ev_email_request({ email: text(d.email) }) };
    case 'auth.email_change_resend':
      return { icon: 'ti-send', title: m.log_ev_email_resend({ email: text(d.email) }) };
    case 'auth.email_change_confirm':
      return { icon: 'ti-mail-check', title: m.log_ev_email_confirm({ email: text(d.email) }) };
    case 'auth.email_change_discard':
      return { icon: 'ti-mail-off', title: m.log_ev_email_discard() };
    case 'auth.profile_change':
      return Array.isArray(d.fields) && d.fields.includes('avatar_color')
        ? { icon: 'ti-palette', title: m.log_ev_avatar_color() }
        : { icon: 'ti-user-edit', title: m.log_ev_name() };
    case 'auth.avatar_change':
      return { icon: 'ti-photo', title: m.log_ev_avatar() };
    case 'auth.avatar_remove':
      return { icon: 'ti-photo-off', title: m.log_ev_avatar_remove() };
    case 'auth.recovery_codes':
      return { icon: 'ti-lifebuoy', title: m.log_ev_codes() };
    case 'auth.session_revoke':
      return { icon: 'ti-logout', title: m.log_ev_session_revoke() };
    case 'auth.sessions_revoke':
      return { icon: 'ti-logout', title: m.log_ev_sessions_revoke() };
    case 'auth.totp_add':
      return { icon: 'ti-shield-plus', title: m.log_ev_app_add({ name: text(d.name) }) };
    case 'auth.totp_remove':
      return { icon: 'ti-shield-minus', title: m.log_ev_app_remove({ name: text(d.name) }) };
    case 'auth.passkey_add':
      return { icon: 'ti-lock-check', title: m.log_ev_passkey_add({ name: text(d.name) }) };
    case 'auth.passkey_remove':
      return { icon: 'ti-trash', title: m.log_ev_passkey_remove({ name: text(d.name) }) };
    case 'users.invite_accept':
      return { icon: 'ti-user-check', title: m.log_ev_created() };
    case 'settings.change':
      return settingsTitle(Array.isArray(d.keys) ? d.keys.filter((k): k is string => typeof k === 'string') : []);
    case 'stalwart.account_add':
      return { icon: 'ti-mail-plus', title: m.log_ev_account_add({ address: text(d.address) }) };
    case 'stalwart.account_remove':
      return { icon: 'ti-mail-off', title: m.log_ev_account_remove({ address: text(d.address) }) };
    case 'stalwart.account_sign_in':
      return { icon: 'ti-login', title: m.log_ev_account_sign_in({ address: text(d.address) }) };
    case 'stalwart.account_needs_sign_in':
      return { icon: 'ti-plug-connected-x', title: m.log_ev_account_needs({ address: text(d.address) }) };
    case 'users.role':
      return {
        icon: 'ti-shield',
        title: d.role === 'admin' ? m.log_ev_admin_role_admin() : m.log_ev_admin_role_user(),
      };
    case 'users.lock':
      return { icon: 'ti-lock', title: m.log_ev_admin_lock() };
    case 'users.unlock':
      return { icon: 'ti-lock-open', title: m.log_ev_admin_unlock() };
    case 'users.mfa_reset':
      return { icon: 'ti-shield-off', title: m.log_ev_admin_mfa_reset() };
    default:
      return { icon: 'ti-circle-dashed', title: e.action };
  }
}

function failReason(reason: unknown): string {
  switch (reason) {
    case 'password':
      return m.log_fail_password();
    case 'totp':
      return m.log_fail_totp();
    case 'recovery':
      return m.log_fail_recovery();
    case 'passkey':
      return m.log_fail_passkey();
    case 'locked':
      return m.log_fail_locked();
    default:
      return '';
  }
}

/** The line under an entry: the reason of a blocked sign-in, device and place (or the address), or who did it. */
export function shown(e: LogEntry): Shown {
  const { icon, title } = titleOf(e);
  if (e.by_admin) return { icon, title, detail: m.log_by_admin() };
  if (e.action === 'stalwart.account_needs_sign_in') return { icon, title, detail: m.log_account_rejected() };
  const where = e.place ?? (e.ip ? `IP ${e.ip}` : '');
  const parts = [e.bad ? failReason(e.details.reason) : '', e.device?.label ?? '', where].filter(Boolean);
  if (e.bad && e.unknown && !e.device) parts.push(m.log_device_unknown());
  return { icon, title, detail: parts.join(' · ') };
}

const DAY = 86_400_000;

/** The calendar day (in the account's time zone) as a number, for "today" and "yesterday". */
function dayOf(t: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(t)
    .split('-')
    .map(Number);
  return Date.UTC(parts[0] ?? 1970, (parts[1] ?? 1) - 1, parts[2] ?? 1) / DAY;
}

/** "Just now", "Today, 9:12", "Yesterday, 18:42", "2 days ago, 07:30", "28 Nov, 09:12". */
export function logTime(at: number, now: number, tz = prefs.values.time_zone, lang = prefs.lang): string {
  if (now - at < 60_000) return m.log_now();
  const time = formatTime(at);
  let zone = tz;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  const days = dayOf(now, zone) - dayOf(at, zone);
  if (days <= 0) return m.log_today({ time });
  if (days === 1) return m.log_yesterday({ time });
  if (days < 7) return m.log_days_ago({ n: days, time });
  const date = new Intl.DateTimeFormat(lang, { timeZone: zone, day: 'numeric', month: 'short' }).format(at);
  return m.log_on({ date, time });
}

/** The card an entry belongs to: the last seven days, otherwise its month. */
export function periodOf(
  at: number,
  now: number,
  lang = prefs.lang,
  tz = prefs.values.time_zone,
): { key: string; title: string } {
  if (now - at < 7 * DAY) return { key: 'w', title: m.log_last_7() };
  let zone = tz;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  const title = new Intl.DateTimeFormat(lang, { timeZone: zone, month: 'long', year: 'numeric' }).format(at);
  return { key: title, title };
}

/** The filters of the log page. */
export interface LogFilter {
  cats: LogCategory[];
  /** Days back: 7, 30 or 90. */
  days: number;
  /** A device's key, `unknown` or `all`. */
  device: string;
  odd: boolean;
  q: string;
}

export const NO_FILTER: LogFilter = { cats: [], days: 90, device: 'all', odd: false, q: '' };

/** Entries in the period, of the device, unusual and found – before the categories (their chips count these). */
export function baseOf(entries: LogEntry[], f: LogFilter, now: number): LogEntry[] {
  const q = f.q.trim().toLowerCase();
  return entries.filter((e) => {
    const at = Date.parse(e.at);
    if (now - at > f.days * DAY) return false;
    if (f.device === 'unknown' ? !e.unknown : f.device !== 'all' && e.device?.key !== f.device) return false;
    if (f.odd && !(e.bad || e.unknown)) return false;
    if (q) {
      const s = shown(e);
      if (!`${s.title} ${s.detail}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

/** The devices the entries name, newest first, once each. */
export function devicesOf(entries: LogEntry[]): LogDevice[] {
  const seen: LogDevice[] = [];
  for (const e of entries) if (e.device && !seen.some((d) => d.key === e.device?.key)) seen.push(e.device);
  return seen;
}

export function isFiltered(f: LogFilter): boolean {
  return f.cats.length > 0 || f.days !== 90 || f.device !== 'all' || f.odd || f.q.trim() !== '';
}
