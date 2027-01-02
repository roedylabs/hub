/**
 * The user's own log (Account › Log, "Recent activity" on Security) from
 * `GET auth/log`: what happened in the account in the last 90 days. The
 * texts are built here from the action and its details; filters and counts
 * run in the browser over the loaded entries (at most 1000, `more`).
 *
 * Categories: `in` sign-ins, `sec` security, `prof` profile, `set`
 * settings. "Unusual": a blocked sign-in or a device that never got into the
 * account in that time.
 */
import { api, deviceZone, formatTime, isZone, type IconName } from '@roedy/ui';
import { dayNumber } from '#lib/audit-time.ts';
import type { Lang } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';

export type LogCategory = 'in' | 'sec' | 'prof' | 'set';
export const LOG_CATEGORIES: readonly LogCategory[] = ['in', 'sec', 'prof', 'set'];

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

/** Loads the log; `retry` after a failure, by itself once the connection is back (`reload`). */
export class OwnLog {
  status = $state<LoadStatus>('loading');
  entries = $state<LogEntry[]>([]);
  days = $state(90);
  more = $state(false);
  /** "Try again" is running. */
  retrying = $state(false);
  /** Loading what shows once more has failed. */
  #due = false;
  #seq = 0;

  /** Loads the entries, also once more: what is there stays until the answer, or if none comes. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    this.#due = false;
    try {
      const res = await api<LogResponse>('GET', 'auth/log');
      if (seq !== this.#seq) return;
      this.entries = res.entries;
      this.days = res.days;
      this.more = res.more;
      this.status = 'ready';
    } catch {
      if (seq !== this.#seq) return;
      if (this.status === 'ready') this.#due = true;
      else this.status = 'failed';
    } finally {
      if (seq === this.#seq) this.retrying = false;
    }
  }

  retry(): void {
    if (this.retrying) return;
    this.retrying = true;
    void this.load();
  }

  /** The connection is back (`network.onReturn`): what could not be loaded, or not once more. */
  reload(): void {
    if (this.status === 'failed') this.retry();
    else if (this.#due) void this.load();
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
  if (only === 'mode') return { icon: 'ti-palette', title: m.log_ev_mode() };
  if (only === 'lang') return { icon: 'ti-language', title: m.log_ev_lang() };
  const appearance = ['mode', 'font_size', 'density', 'animations'];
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
    case 'auth.email_change_link':
      return { icon: 'ti-mail-forward', title: m.log_ev_email_link({ email: text(d.email) }) };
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
    case 'auth.export_request':
      return { icon: 'ti-archive', title: m.log_ev_export_request() };
    case 'auth.export_cancel':
      return { icon: 'ti-x', title: m.log_ev_export_cancel() };
    case 'auth.export_download':
      return { icon: 'ti-download', title: m.log_ev_export_download() };
    case 'auth.export_delete':
      return { icon: 'ti-trash', title: m.log_ev_export_delete() };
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
    case 'auth.token_create':
      return { icon: 'ti-terminal-2', title: m.log_ev_token_create({ name: text(d.name) }) };
    case 'auth.token_revoke':
      // An expired token is removed rather than revoked.
      return {
        icon: 'ti-trash',
        title:
          d.expired === true
            ? m.log_ev_token_remove({ name: text(d.name) })
            : m.log_ev_token_revoke({ name: text(d.name) }),
      };
    case 'users.invite_accept':
      return { icon: 'ti-user-check', title: m.log_ev_created() };
    case 'settings.change':
      return settingsTitle(Array.isArray(d.keys) ? d.keys.filter((k): k is string => typeof k === 'string') : []);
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
    case 'users.password_link':
      return { icon: 'ti-key', title: m.log_ev_admin_password_link() };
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

/**
 * The line under an entry: the reason of a blocked sign-in, device (a blocked one from a device not known: "unknown
 * device") and place (or the address), or who did it.
 */
export function shown(e: LogEntry): Shown {
  const { icon, title } = titleOf(e);
  if (e.by_admin) return { icon, title, detail: m.log_by_admin() };
  const where = e.place ?? (e.ip ? `IP ${e.ip}` : '');
  const device = e.device?.label ?? (e.bad && e.unknown ? m.log_device_unknown() : '');
  const detail = [e.bad ? failReason(e.details.reason) : '', device, where].filter(Boolean).join(' · ');
  return { icon, title, detail: detail.charAt(0).toUpperCase() + detail.slice(1) };
}

const DAY = 86_400_000;

const DATES = {
  /** "Nov 28" */
  day: { day: 'numeric', month: 'short' },
  /** "November 2026" */
  month: { month: 'long', year: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, nothing renders it
const formats = new Map<string, Intl.DateTimeFormat>();

/**
 * Formatter per language and time zone, cached: the log writes up to 1000 entries at once. An unknown zone counts as
 * the browser's, as for `formatTime` and `dayNumber`.
 */
function dateFormat(kind: keyof typeof DATES, lang: Lang, tz: string): Intl.DateTimeFormat {
  const key = `${kind}|${lang}|${tz}`;
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(lang, { ...DATES[kind], timeZone: isZone(tz) ? tz : deviceZone() });
    formats.set(key, f);
  }
  return f;
}

/**
 * "Just now", "Today, 9:12 AM", "Yesterday, 6:42 PM", "2 days ago, 7:30 AM", from the fourth day on "Nov 28, 9:12 AM":
 * the day and the clock, both in the time zone that applies (`prefs.timeZone`; while it is automatic, another one may
 * still be stored).
 */
export function logTime(at: number, now: number, tz = prefs.timeZone, lang = prefs.lang): string {
  if (now - at < 60_000) return m.log_now();
  const time = formatTime(at, undefined, tz);
  const days = dayNumber(now, { tz, lang }) - dayNumber(at, { tz, lang });
  if (days <= 0) return m.log_today({ time });
  if (days === 1) return m.log_yesterday({ time });
  if (days < 4) return m.log_days_ago({ n: days, time });
  return m.log_on({ date: dateFormat('day', lang, tz).format(at), time });
}

/**
 * The card an entry belongs to: the last seven days, otherwise its month in the same time zone as `logTime`. The key is
 * the same across languages, so that a card stays when its title is another one.
 */
export function periodOf(
  at: number,
  now: number,
  lang = prefs.lang,
  tz = prefs.timeZone,
): { key: string; title: string } {
  if (now - at < 7 * DAY) return { key: 'w', title: m.log_last_7() };
  return { key: dateFormat('month', 'en', tz).format(at), title: dateFormat('month', lang, tz).format(at) };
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
