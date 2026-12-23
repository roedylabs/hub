import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { ZONES, zoneAbbr, zoneLabel, zoneName, zonePlace } from '#lib/timezone.ts';

const WINTER = Date.UTC(2026, 11, 23, 12);
const SUMMER = Date.UTC(2026, 6, 1, 12);

afterEach(() => {
  vi.restoreAllMocks();
  prefs.reset();
});

describe('the time zones of Language & region', () => {
  it('names each with its abbreviation, in winter and in summer', () => {
    prefs.set({ lang: 'en' });
    expect(ZONES.map((tz) => zoneName(tz, WINTER))).toEqual([
      'Berlin, Vienna, Zurich (CET)',
      'London, Dublin (GMT)',
      'Athens, Helsinki, Kyiv (EET)',
      'New York, Toronto (EST)',
      'Los Angeles, Seattle (PST)',
      'Tokyo (JST)',
      'UTC',
    ]);
    expect(ZONES.map((tz) => zoneAbbr(tz, SUMMER))).toEqual(['CEST', 'GMT+1', 'EEST', 'EDT', 'PDT', 'JST', 'UTC']);
  });

  it('names them in German, with the German abbreviations where there are some', () => {
    prefs.set({ lang: 'de' });
    expect(ZONES.map((tz) => zoneName(tz, WINTER))).toEqual([
      'Berlin, Wien, Zürich (MEZ)',
      'London, Dublin (GMT)',
      'Athen, Helsinki, Kiew (OEZ)',
      'New York, Toronto (EST)',
      'Los Angeles, Seattle (PST)',
      'Tokio (JST)',
      'UTC',
    ]);
    expect(ZONES.map((tz) => zoneAbbr(tz, SUMMER))).toEqual(['MESZ', 'GMT+1', 'OESZ', 'EDT', 'PDT', 'JST', 'UTC']);
  });

  it('takes any other zone’s place from its name, with the offset', () => {
    prefs.set({ lang: 'en' });
    expect(zoneName('Asia/Kolkata', WINTER)).toBe('Kolkata (GMT+5:30)');
    expect(zoneName('America/Argentina/Buenos_Aires', WINTER)).toBe('Buenos Aires (GMT-3)');
    // The device in Vienna: its own place, not Berlin's.
    expect(zoneName('Europe/Vienna', WINTER)).toBe('Vienna (CET)');
  });

  // Node writes London's winter as "GMT" in English; Chromium 160 as "GMT+0", like both do for Iceland in German.
  it('calls Greenwich’s time "GMT" wherever it is an offset', () => {
    prefs.set({ lang: 'de' });
    expect(zoneName('Atlantic/Reykjavik', WINTER)).toBe('Reykjavik (GMT)');
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([
      { type: 'timeZoneName', value: 'GMT+0' },
    ]);
    expect(zoneName('Europe/London', WINTER)).toBe('London, Dublin (GMT)');
  });

  it('leaves the abbreviation out for a zone the browser does not know', () => {
    expect(zoneAbbr('Mars/Olympus_Mons', WINTER)).toBe('');
    expect(zoneName('Mars/Olympus_Mons', WINTER)).toBe('Olympus Mons');
    // Names every object has are no zones.
    expect(zoneLabel('constructor')).toBe('constructor');
  });

  it('shortens a name to its first place', () => {
    prefs.set({ lang: 'en' });
    expect(ZONES.map(zonePlace)).toEqual(['Berlin', 'London', 'Athens', 'New York', 'Los Angeles', 'Tokyo', 'UTC']);
    expect(zonePlace('Asia/Kolkata')).toBe('Kolkata');
  });

  // A name stands for several cities: whoever lives in one of them gets the right time all year, and no abbreviation
  // that is only another's. Seattle has no zone of its own; Vancouver has, and left Los Angeles's time in 2026.
  it('names only cities that keep the same time all year, with an abbreviation that fits each', () => {
    prefs.set({ lang: 'en' });
    // With each city the English that has its own abbreviations: in Ireland's, Dublin's summer is "IST".
    const cities: Record<string, [city: string, locale: string][]> = {
      'Europe/Berlin': [
        ['Europe/Vienna', 'en-GB'],
        ['Europe/Zurich', 'en-GB'],
      ],
      'Europe/London': [['Europe/Dublin', 'en-IE']],
      'Europe/Athens': [
        ['Europe/Helsinki', 'en-GB'],
        ['Europe/Kiev', 'en-GB'],
      ],
      'America/New_York': [['America/Toronto', 'en-CA']],
    };
    const clock = (timeZone: string, at: number) =>
      new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(at);
    const abbr = (timeZone: string, locale: string, at: number) =>
      new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value;
    for (const [tz, others] of Object.entries(cities)) {
      for (let month = 0; month < 24; month++) {
        const at = Date.UTC(2026, month, 15, 12);
        const shown = zoneAbbr(tz, at);
        for (const [city, locale] of others) {
          expect(clock(city, at), `${city}, month ${month}`).toBe(clock(tz, at));
          // An offset fits every city with the same time, a name has to be the city's own.
          if (!shown.startsWith('GMT')) expect(abbr(city, locale, at), `${city}, month ${month}`).toBe(shown);
        }
      }
    }
  });
});
