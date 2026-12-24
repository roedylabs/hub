/**
 * Time zones of Account › Language & region: the choices with their names
 * ("Berlin, Vienna, Zurich") and abbreviations ("CET", "EST", "GMT+5:30").
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/timezone.ts`) with the names
 * and abbreviations only; the device's zone comes from `deviceZone()` of
 * `@roedy/ui`.
 */
import { intlLocale } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';

/**
 * Time zones of Language & region with their names. The cities of a name keep the same time all year: Vancouver, which
 * no longer changes its clocks, does not stand beside Los Angeles.
 */
const ZONE_NAMES: Record<string, () => string> = {
  'Europe/Berlin': m.region_tz_berlin,
  'Europe/London': m.region_tz_london,
  'Europe/Athens': m.region_tz_athens,
  'America/New_York': m.region_tz_new_york,
  'America/Los_Angeles': m.region_tz_los_angeles,
  'Asia/Tokyo': m.region_tz_tokyo,
  UTC: m.region_tz_utc,
};

/** The time zones of the selection in Language & region, in their order. */
export const ZONES: readonly string[] = Object.keys(ZONE_NAMES);

/**
 * The language whose `Intl` has the abbreviation for all cities of a zone's name: "EST" is American English, "JST"
 * Japanese; any other language has only the offset there ("GMT-5"). London keeps the offset, "GMT+1" in summer: the
 * "BST" of British English is not Dublin's name for it. The other zones take the interface's ("CET", in German "MEZ").
 */
const ABBR_LOCALES: Record<string, string> = {
  'Europe/London': 'en-US',
  'America/New_York': 'en-US',
  'America/Los_Angeles': 'en-US',
  'Asia/Tokyo': 'ja-JP',
};

/** Place of a time zone: "New York, Toronto"; without its own name the place from the IANA name. */
export function zoneLabel(tz: string): string {
  const own = Object.hasOwn(ZONE_NAMES, tz) ? ZONE_NAMES[tz] : undefined;
  return own?.() ?? (tz.split('/').pop() ?? tz).replace(/_/g, ' ');
}

/** The first place of a time zone's name alone, where a line is short (the phone's list of settings): "New York". */
export function zonePlace(tz: string): string {
  return zoneLabel(tz).split(',', 1)[0] ?? tz;
}

const abbrFormats = new Map<string, Intl.DateTimeFormat | null>();

/** Abbreviation of a time zone at time `now`: "CET", "EDT" or "GMT+5:30"; empty if the browser does not know the zone. */
export function zoneAbbr(tz: string, now: number): string {
  const locale = (Object.hasOwn(ABBR_LOCALES, tz) ? ABBR_LOCALES[tz] : undefined) ?? intlLocale();
  const key = `${locale}|${tz}`;
  let f = abbrFormats.get(key);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: 'short' });
    } catch {
      // Unknown time zone: no abbreviation.
      f = null;
    }
    abbrFormats.set(key, f);
  }
  const name = f?.formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
  // Greenwich's own time: newer browsers (and German) write it as an offset, "GMT+0".
  return name === 'GMT+0' ? 'GMT' : name;
}

/** A time zone as its menu names it: "Berlin, Vienna, Zurich (CET)"; "UTC" stands alone. */
export function zoneName(tz: string, now: number): string {
  const label = zoneLabel(tz);
  const abbr = zoneAbbr(tz, now);
  return abbr && abbr !== label ? `${label} (${abbr})` : label;
}
