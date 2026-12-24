/**
 * Maintenance mode as `GET public/config` names it (`maintenance`, docs/app-contract.md › `GET /api/v1/notices`),
 * and the note the maintenance page shows below its text: the administrators' notice and the expected end.
 */
import type { Lang } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { endText, timeFormat } from '../frame/time.ts';

export interface MaintenanceInfo {
  /** The administrators' notice in both languages; `null`: the page's own text only. */
  message: { en: string; de: string } | null;
  /** Expected end (RFC 3339), `null` without one or once it has passed. */
  until: string | null;
  /** For administrators: where it is managed. */
  manage: string | null;
}

/**
 * Notice and expected end (written as in the notice bar), one per line; `null` with neither. Until the account's
 * settings are there, and on the gateway's page, which does not load them, the time format is the one this browser has
 * stored.
 */
export function maintenanceNote(info: MaintenanceInfo | null | undefined, lang: Lang, now = Date.now()): string | null {
  if (!info) return null;
  const until = info.until ? Date.parse(info.until) : Number.NaN;
  const format = prefs.remote ? prefs.formats.time_format : timeFormat();
  const lines = [
    info.message?.[lang] ?? '',
    Number.isFinite(until) && until > now
      ? m.maintenance_back({ time: endText(until, now, lang, format) }, { locale: lang })
      : '',
  ].filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}
