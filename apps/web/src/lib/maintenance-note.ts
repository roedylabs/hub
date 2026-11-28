/**
 * Maintenance mode as `GET public/config` names it (`maintenance`, docs/app-contract.md › `GET /api/v1/notices`),
 * and the note the maintenance page shows below its text: the administrators' notice and the expected end.
 */
import { intlLocale, type Lang } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';

export interface MaintenanceInfo {
  /** The administrators' notice in both languages; `null`: the page's own text only. */
  message: { en: string; de: string } | null;
  /** Expected end (RFC 3339), `null` without one or once it has passed. */
  until: string | null;
  /** For administrators: where it is managed. */
  manage: string | null;
}

/** The expected end as a time, with the date when it is not today. */
export function endText(at: number, now: number, lang: Lang): string {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(
    intlLocale(lang),
    sameDay ? { hour: '2-digit', minute: '2-digit' } : { dateStyle: 'medium', timeStyle: 'short' },
  ).format(at);
}

/** Notice and expected end, one per line; `null` with neither. */
export function maintenanceNote(info: MaintenanceInfo | null | undefined, lang: Lang, now = Date.now()): string | null {
  if (!info) return null;
  const until = info.until ? Date.parse(info.until) : Number.NaN;
  const lines = [
    info.message?.[lang] ?? '',
    Number.isFinite(until) && until > now
      ? m.maintenance_back({ time: endText(until, now, lang) }, { locale: lang })
      : '',
  ].filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}
