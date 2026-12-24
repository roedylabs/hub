import { afterEach, describe, expect, it, vi } from 'vitest';
import { REGIONS } from '@roedy/ui';
import { AUTO, langChoices, languageValues, NO_REGION, type LanguageInput } from '#lib/language.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';

const NBSP = '\u00a0';

afterEach(() => prefs.reset());

describe('langChoices', () => {
  it('offers "System" with the browser’s language first, then the languages by their own names', () => {
    prefs.set({ lang: 'en' });
    const choices = langChoices('de', 'en', () => {});
    expect(choices.map((c) => [c.id, c.code, c.name, c.sub, c.label, c.on])).toEqual([
      ['system', '', 'System', 'Browser: English', 'System – Browser: English', false],
      ['de', 'DE', 'Deutsch', 'German', 'DE Deutsch', true],
      ['en', 'EN', 'English', 'English', 'EN English', false],
    ]);
  });

  it('names them in German in the second line', () => {
    prefs.set({ lang: 'de' });
    expect(langChoices('de', 'de', () => {}).map((c) => [c.name, c.sub])).toEqual([
      ['System', 'Browser: Deutsch'],
      ['Deutsch', 'Deutsch'],
      ['English', 'Englisch'],
    ]);
  });

  it('selects only "System" while it follows the browser', () => {
    expect(
      langChoices('system', 'de', () => {})
        .filter((c) => c.on)
        .map((c) => c.id),
    ).toEqual(['system']);
  });

  it('saves a different language at once and leaves the chosen one alone', () => {
    const set = vi.fn();
    const [system, de, en] = langChoices('en', 'en', set);
    en!.onClick();
    expect(set).not.toHaveBeenCalled();
    de!.onClick();
    system!.onClick();
    expect(set.mock.calls).toEqual([[{ lang: 'de' }], [{ lang: 'system' }]]);
  });
});

describe('languageValues', () => {
  /** 1 November 2026, 10:00 UTC – 11:00 in Berlin. */
  const NOW = Date.UTC(2026, 10, 1, 10, 0);

  function setup(values: Partial<LanguageInput['values']> = {}, input: Partial<Omit<LanguageInput, 'values'>> = {}) {
    prefs.set({ lang: input.lang ?? 'en' });
    return languageValues({
      values: { region: null, date_format: null, time_format: null, number_format: null, ...values },
      lang: 'en',
      tz: 'Europe/Berlin',
      now: NOW,
      ...input,
    });
  }
  const labels = (options: { label: string }[]) => options.map((o) => o.label);
  const preview = (v: ReturnType<typeof languageValues>) => v.preview.map((p) => p.value);

  it('offers "Not set" and the nine countries', () => {
    const { regions } = setup();
    expect(regions.map((o) => o.value)).toEqual([NO_REGION, ...REGIONS]);
    expect(labels(regions)).toEqual([
      'Not set',
      'Germany',
      'Austria',
      'Switzerland',
      'France',
      'Italy',
      'Netherlands',
      'Spain',
      'United Kingdom',
      'United States',
    ]);
  });

  it('offers the time zones, one that is none of them first', () => {
    expect(setup().zones[0]).toEqual({ value: 'Europe/Berlin', label: 'Berlin, Vienna, Zurich (CET)' });
    expect(setup().zones).toHaveLength(7);
    const { zones } = setup({}, { tz: 'Asia/Kolkata' });
    expect(zones).toHaveLength(8);
    expect(zones[0]).toEqual({ value: 'Asia/Kolkata', label: 'Kolkata (GMT+5:30)' });
    expect(zones[1]?.value).toBe('Europe/Berlin');
  });

  it('shows the current moment in every format, "Automatic" first', () => {
    const v = setup();
    expect(v.dates).toEqual([
      { value: AUTO, label: 'Automatic (2026-11-01)' },
      { value: 'iso', label: '2026-11-01', sub: 'ISO 8601' },
      { value: 'de', label: '01.11.2026', sub: undefined },
      { value: 'dmy', label: '01/11/2026', sub: 'Day/month/year' },
      { value: 'us', label: '11/01/2026', sub: 'Month/day/year' },
    ]);
    expect(labels(v.times)).toEqual(['Automatic (24-hour · 11:00)', '24-hour · 11:00', '12-hour · 11:00 AM']);
    expect(labels(v.weeks)).toEqual(['Automatic (Monday)', 'Monday', 'Sunday', 'Saturday']);
    expect(labels(v.numbers)).toEqual([
      'Automatic (12,345.67)',
      '12,345.67',
      '12.345,67',
      `12${NBSP}345,67`,
      '12’345.67',
    ]);
    // In the zone that applies: the same moment in Tokyo.
    expect(preview(setup({}, { tz: 'Asia/Tokyo' }))).toEqual(['2026-11-01', '19:00', '12,345.67']);
  });

  it('tells the two formats with slashes apart where day and month are equal', () => {
    const { dates } = setup({}, { now: Date.UTC(2026, 11, 12, 10) });
    const [dmy, us] = [dates[3]!, dates[4]!];
    expect(dmy.label).toBe(us.label);
    expect(dmy.sub).not.toBe(us.sub);
  });

  it.each([
    ['DE', '01.11.2026', '11:00', 'Monday', '12.345,67'],
    ['AT', '01.11.2026', '11:00', 'Monday', '12.345,67'],
    ['CH', '01.11.2026', '11:00', 'Monday', '12’345.67'],
    ['FR', '01/11/2026', '11:00', 'Monday', `12${NBSP}345,67`],
    ['IT', '01/11/2026', '11:00', 'Monday', '12.345,67'],
    ['NL', '01/11/2026', '11:00', 'Monday', '12.345,67'],
    ['ES', '01/11/2026', '11:00', 'Monday', '12.345,67'],
    ['GB', '01/11/2026', '11:00', 'Monday', '12,345.67'],
    ['US', '11/01/2026', '11:00 AM', 'Sunday', '12,345.67'],
  ] as const)('resolves "Automatic" with the country (%s)', (region, date, time, week, number) => {
    const v = setup({ region });
    expect(preview(v)).toEqual([date, time, number]);
    expect(v.dates[0]?.label).toBe(`Automatic (${date})`);
    expect(v.times[0]?.label).toContain(`· ${time})`);
    expect(v.weeks[0]?.label).toBe(`Automatic (${week})`);
    expect(v.numbers[0]?.label).toBe(`Automatic (${number})`);
  });

  it('resolves "Automatic" with the language without a country, and shows a chosen format instead', () => {
    expect(preview(setup({}, { lang: 'de' }))).toEqual(['01.11.2026', '11:00', '12.345,67']);
    const own = setup({ region: 'US', date_format: 'iso', number_format: '1.234,56' });
    expect(preview(own)).toEqual(['2026-11-01', '11:00 AM', '12.345,67']);
    // "Automatic" still says what the country's would be.
    expect(own.dates[0]?.label).toBe('Automatic (11/01/2026)');
  });
});
