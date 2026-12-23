/**
 * Values of Account › Language & region: the languages as cards ("System" and
 * the languages, `langChoices`, also the segment of the account menu), and the
 * menus of country, time zone and the four formats with the three tiles above
 * them (`languageValues`). Each format offers "Automatic" first – the region's
 * format, without a region the language's (`resolveFormats` of `@roedy/ui`) –,
 * and a new region resets them to it (`prefs.set`). The examples show the
 * current moment in the time zone that applies.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/language.ts`) with "Not set"
 * for the region, "Automatic" for the formats, the format `dmy` and the
 * number format with an apostrophe.
 */
import {
  DATE_FORMATS,
  formatDate,
  formatNumber,
  formatTime,
  NUMBER_FORMATS,
  REGIONS,
  resolveFormats,
  TIME_FORMATS,
  WEEK_STARTS,
  type DateFormat,
  type IconName,
  type NumberFormat,
  type Region,
  type TimeFormat,
  type WeekStart,
} from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import type { Settings } from '#lib/state/prefs.svelte.ts';
import { ZONES, zoneName } from '#lib/timezone.ts';

interface Lang {
  id: Locale;
  code: string;
  /** Name in the language itself ("Deutsch", "English"). */
  name: () => string;
  /** Name in the UI language ("German" under "Deutsch"). */
  sub: () => string;
}

/** Languages (`LANGS`). */
const LANGS: readonly Lang[] = [
  { id: 'de', code: 'DE', name: m.region_lang_de, sub: m.region_lang_de_sub },
  { id: 'en', code: 'EN', name: m.region_lang_en, sub: m.region_lang_en_sub },
];

/** Name of a language in itself ("Deutsch", "English"). */
export function langName(lang: Locale): string {
  return lang === 'de' ? m.region_lang_de() : m.region_lang_en();
}

/** Language as a card (page) or segment (account menu, `langSeg`). */
export interface LangChoice {
  id: Settings['lang'];
  /** Code on the tile and in the segment ("DE"); empty for "System", which shows `ti-device-desktop`. */
  code: string;
  name: string;
  /** Second line: the name in the UI language ("German"), for "System" the browser's language ("Browser: English"). */
  sub: string;
  /** Name in the account menu: code and name ("EN English"), for "System" with the browser's language. */
  label: string;
  on: boolean;
  onClick: () => void;
}

/**
 * Languages with selection, "System" first (follows the browser, `browser`); a change applies at once
 * (`prefs.set`), without undo. With `system` only "System" is chosen, not the language it resolves to.
 */
export function langChoices(
  lang: Settings['lang'],
  browser: Locale,
  set: (patch: Partial<Settings>) => void,
): LangChoice[] {
  const pick = (id: Settings['lang']) => () => {
    if (id !== lang) set({ lang: id });
  };
  const browserName = langName(browser);
  return [
    {
      id: 'system',
      code: '',
      name: m.region_lang_system(),
      sub: m.region_lang_system_sub({ lang: browserName }),
      label: m.account_language_system({ lang: browserName }),
      on: lang === 'system',
      onClick: pick('system'),
    },
    ...LANGS.map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name(),
      sub: l.sub(),
      label: `${l.code} ${l.name()}`,
      on: l.id === lang,
      onClick: pick(l.id),
    })),
  ];
}

const REGION_LABELS: Record<Region, () => string> = {
  DE: m.region_country_de,
  AT: m.region_country_at,
  CH: m.region_country_ch,
  FR: m.region_country_fr,
  IT: m.region_country_it,
  NL: m.region_country_nl,
  ES: m.region_country_es,
  GB: m.region_country_gb,
  US: m.region_country_us,
};

const TIME_LABELS: Record<TimeFormat, () => string> = { '24h': m.region_time_24, '12h': m.region_time_12 };

const WEEK_LABELS: Record<WeekStart, () => string> = {
  monday: m.region_week_monday,
  sunday: m.region_week_sunday,
  saturday: m.region_week_saturday,
};

/**
 * What a date format is under its example: the two with slashes look alike on the first twelve days of a month, and
 * the same when day and month are equal.
 */
const DATE_SUBS: Partial<Record<DateFormat, () => string>> = {
  iso: m.region_date_iso,
  dmy: m.region_date_dmy,
  us: m.region_date_us,
};

/** Example number of the number formats ("12,345.67"). */
const EXAMPLE = 12_345.67;

/** Value of "Automatic" in the menus of the formats (the setting is `null`). */
export const AUTO = 'auto';

/** Value of "Not set" in the menu of the country (the setting is `null`). */
export const NO_REGION = '';

/** A choice of a menu (`SettingsSelect`). */
export interface MenuOption {
  value: string;
  label: string;
  sub?: string | undefined;
}

export interface LanguageValues {
  regions: MenuOption[];
  zones: MenuOption[];
  dates: MenuOption[];
  times: MenuOption[];
  weeks: MenuOption[];
  numbers: MenuOption[];
  /** The tiles above the formats: how a date, a time and a number look now. */
  preview: { icon: IconName; label: string; value: string }[];
}

export interface LanguageInput {
  values: Pick<Settings, 'region' | 'date_format' | 'time_format' | 'number_format'>;
  /** Language of the interface (`prefs.lang`): "Automatic" without a region follows it. */
  lang: Locale;
  /** The time zone that applies. */
  tz: string;
  now: number;
}

/** Choices of a format: "Automatic (example)" first, then the formats with their example. */
function formatOptions<T extends string>(
  formats: readonly T[],
  auto: T,
  example: (format: T) => string,
  sub: (format: T) => string | undefined = () => undefined,
): MenuOption[] {
  return [
    { value: AUTO, label: m.region_fmt_auto_sub({ value: example(auto) }) },
    ...formats.map((value) => ({ value, label: example(value), sub: sub(value) })),
  ];
}

export function languageValues({ values, lang, tz, now }: LanguageInput): LanguageValues {
  const auto = resolveFormats(values.region, lang);
  const date = (format: DateFormat) => formatDate(now, format, tz);
  const time = (format: TimeFormat) => formatTime(now, format, tz);
  const number = (format: NumberFormat) => formatNumber(EXAMPLE, { minimumFractionDigits: 2 }, format);
  // The zone that applies comes first if it is not among the choices.
  const zones = ZONES.includes(tz) ? ZONES : [tz, ...ZONES];
  return {
    regions: [
      { value: NO_REGION, label: m.region_country_none() },
      ...REGIONS.map((value) => ({ value, label: REGION_LABELS[value]() })),
    ],
    zones: zones.map((value) => ({ value, label: zoneName(value, now) })),
    dates: formatOptions(DATE_FORMATS, auto.date_format, date, (format) => DATE_SUBS[format]?.()),
    times: formatOptions(TIME_FORMATS, auto.time_format, (format) => `${TIME_LABELS[format]()} · ${time(format)}`),
    weeks: formatOptions(WEEK_STARTS, auto.week_start, (format) => WEEK_LABELS[format]()),
    numbers: formatOptions(NUMBER_FORMATS, auto.number_format, number),
    preview: [
      { icon: 'ti-calendar', label: m.region_preview_date(), value: date(values.date_format ?? auto.date_format) },
      { icon: 'ti-clock', label: m.region_preview_time(), value: time(values.time_format ?? auto.time_format) },
      {
        icon: 'ti-list-details',
        label: m.region_preview_number(),
        value: number(values.number_format ?? auto.number_format),
      },
    ],
  };
}
