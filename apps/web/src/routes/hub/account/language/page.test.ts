// Account › Language & region on the frame's cards: the languages as three cards, Region and Formats as rows, every
// choice saved through `PUT settings`, "Saved" once the server saved anything but the language.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REGION_FORMATS, REGIONS, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setLargePhone, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

// Fixed device time zone, independent of the test run's environment.
const device = vi.hoisted((): { tz: string | undefined } => ({ tz: 'Europe/Berlin' }));
vi.mock('@roedy/ui', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@roedy/ui')>();
  return { ...mod, deviceZone: () => device.tz };
});

const german = { locale: 'de' } as const;
const NBSP = '\u00a0';
/** November 1, 2026, 10:00 UTC – 11:00 CET in Berlin. */
const NOW = Date.UTC(2026, 10, 1, 10, 0);

const STORED: { version: number; settings: Partial<Settings> } = {
  version: 3,
  settings: { lang: 'en', mode: null, region: null, time_zone_auto: true, time_zone: 'Europe/Berlin' },
};
const saved = (version: number, settings: Partial<Settings>) => ({
  body: { version, settings: { ...STORED.settings, ...settings } },
});
const FAILS = { status: 500, body: { error: 'internal' } };

/** An answer that waits until `answer()`. */
function waiting<T>(value: T) {
  let resolve = (): void => {};
  const route = () => new Promise<T>((done) => (resolve = () => done(value)));
  return { route, answer: () => resolve() };
}

/** The page with the account's stored settings loaded, as after sign-in. */
async function loaded(api: ApiRoutes = {}, settings: Partial<Settings> = {}) {
  const body = { ...STORED, settings: { ...STORED.settings, ...settings } };
  const view = renderSignedIn(Page, { role: 'user', api: { 'GET settings': [{ body }], ...api } });
  await prefs.load();
  await tick();
  return view;
}

/** The answers of a server that stores the changes `patches`, one after the other. */
function storing(...patches: Partial<Settings>[]): ApiRoutes {
  let state: Partial<Settings> = {};
  return { 'PUT settings': patches.map((patch, i) => saved(4 + i, (state = { ...state, ...patch }))) };
}

const puts = (view: { calls: { method: string; body?: unknown }[] }) =>
  view.calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { settings: Partial<Settings> }).settings);

const languages = (name = 'Language') => within(screen.getByRole('radiogroup', { name })).getAllByRole('radio');
const chosen = (name = 'Language') =>
  within(screen.getByRole('radiogroup', { name })).getByRole('radio', { checked: true });
const button = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label} `) });
const auto = () => screen.getByRole('switch', { name: 'Set time zone automatically' });

interface View {
  container: HTMLElement;
}
/** The tiles above the formats: name and example. */
const tiles = (view: View) =>
  [...view.container.querySelectorAll('.preview > div')].map((tile) => [
    tile.querySelector('dt')?.textContent.trim(),
    tile.querySelector('dd')?.textContent,
  ]);
const examples = (view: View) => tiles(view).map(([, example]) => example);

/** Opens the menu of a row; its options. */
async function open(label: string) {
  await fireEvent.click(button(label));
  return within(screen.getByRole('listbox', { name: label })).getAllByRole('option');
}
const close = (label: string) => fireEvent.click(button(label));
const lineOf = (option: HTMLElement) => option.querySelector('.olbl')?.textContent;
/** Picks an option of a row's menu by its first line. */
async function pick(label: string, option: string) {
  const found = (await open(label)).find((o) => lineOf(o) === option);
  expect(found, `${label}: ${option}`).toBeDefined();
  await fireEvent.click(found!);
}
async function saysSaved() {
  await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Saved', error: false }));
  ui.toasts.dismiss();
}

/** Sets the browser's languages and reports the change like the browser does. */
function browserLanguages(langs: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(langs);
  window.dispatchEvent(new Event('languagechange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  device.tz = 'Europe/Berlin';
  browserLanguages(['en-US']);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event('languagechange'));
  resetSignedIn();
});

describe('Language & region page', () => {
  it('shows its heading and three cards: language, region, formats', async () => {
    const view = await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Language & region');
    expect(view.getByText('Language, time zone and formats.')).toBeInTheDocument();
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Language',
      'Region',
      'Formats',
    ]);
    expect(view.getByRole('region', { name: 'Language' })).toHaveTextContent('Language of the interface.');
    expect(view.getByRole('region', { name: 'Region' })).toHaveTextContent('Country and time zone.');
    const formats = view.getByRole('region', { name: 'Formats' });
    expect(formats).toHaveTextContent('How dates, times and numbers are shown.');
    expect(formats.querySelector('.foot')).toHaveTextContent(m.region_formats_auto_note());
    // Nothing of the earlier page: no tabs to jump, no column of its own.
    expect(view.queryByRole('button', { name: 'Formats' })).toBeNull();
    expect(view.container.querySelector('[data-sec]')).toBeNull();
  });

  it('starts with everything automatic: the device’s zone, the formats of the language', async () => {
    const view = await loaded();
    expect(button('Country or region')).toHaveTextContent('Not set');
    expect(auto()).toHaveAttribute('aria-checked', 'true');
    expect(auto()).toHaveAccessibleDescription('From your device’s settings');
    expect(button('Time zone')).toHaveTextContent('Berlin, Vienna, Zurich (CET)');
    expect(button('Date format')).toHaveTextContent('Automatic (2026-11-01)');
    expect(button('Time format')).toHaveTextContent('Automatic (24-hour · 11:00)');
    expect(button('Week starts on')).toHaveTextContent('Automatic (Monday)');
    expect(button('Number format')).toHaveTextContent('Automatic (12,345.67)');
    expect(tiles(view)).toEqual([
      ['Date', '2026-11-01'],
      ['Time', '11:00'],
      ['Number', '12,345.67'],
    ]);
    for (const icon of ['calendar', 'clock', 'list-details']) {
      expect(view.container.querySelector(`.preview dt .tabler-icon-${icon}`), icon).not.toBeNull();
    }
    expect(puts(view)).toEqual([]);
  });

  it('shows the stored choices of the account', async () => {
    const view = await loaded(
      {},
      {
        region: 'US',
        time_zone_auto: false,
        time_zone: 'America/New_York',
        date_format: 'dmy',
        week_start: 'saturday',
      },
    );
    expect(button('Country or region')).toHaveTextContent('United States');
    expect(auto()).toHaveAttribute('aria-checked', 'false');
    expect(button('Time zone')).toHaveTextContent('New York, Toronto (EST)');
    // The button shows the example alone, without the line that explains it in the menu.
    expect(button('Date format')).toHaveAccessibleName('Date format 01/11/2026');
    expect(button('Time format')).toHaveTextContent('Automatic (12-hour · 5:00 AM)');
    expect(button('Week starts on')).toHaveTextContent('Saturday');
    expect(examples(view)).toEqual(['01/11/2026', '5:00 AM', '12,345.67']);
  });

  it('says it in German', async () => {
    const view = await loaded({}, { lang: 'de' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.nav_language({}, german));
    expect(view.getByText(m.nav_language_desc({}, german))).toBeInTheDocument();
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      m.region_tab_lang({}, german),
      m.region_tab_region({}, german),
      m.region_tab_formats({}, german),
    ]);
    expect(button(m.region_week_start({}, german))).toHaveTextContent(m.region_week_monday({}, german));
    expect(tiles(view)).toEqual([
      [m.region_preview_date({}, german), '01.11.2026'],
      [m.region_preview_time({}, german), '11:00'],
      [m.region_preview_number({}, german), '12.345,67'],
    ]);
    expect(view.getByText(m.region_formats_auto_note({}, german))).toBeInTheDocument();
  });

  it('has one menu open at a time, which a click beside it closes', async () => {
    const view = await loaded();
    await open('Country or region');
    await open('Date format');
    expect(view.getAllByRole('listbox')).toEqual([view.getByRole('listbox', { name: 'Date format' })]);
    await fireEvent.click(view.getByRole('heading', { level: 1 }));
    expect(view.queryByRole('listbox')).toBeNull();
    expect(puts(view)).toEqual([]);
  });
});

describe('The languages', () => {
  it('are three cards: System with the browser’s language, then each by its own name', async () => {
    await loaded();
    expect(languages().map((r) => r.textContent.trim().replace(/\s+/g, ' '))).toEqual([
      'System Browser: English',
      'DE Deutsch German',
      'EN English English',
    ]);
    // The code on the tile is decoration.
    expect(chosen()).toHaveAccessibleName('English English');
    // One tab stop: the chosen card.
    expect(languages().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
    // Read in their own language; "System" is a word of the interface.
    expect(languages().map((r) => r.querySelector('.name')?.getAttribute('lang') ?? null)).toEqual([null, 'de', 'en']);
    expect(languages()[0]?.querySelector('.tile .tabler-icon-device-desktop')).not.toBeNull();
  });

  it('change the page at once, saved without "Saved"', async () => {
    const view = await loaded(storing({ lang: 'de' }, { lang: 'en' }));
    await fireEvent.click(languages()[1]!);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.nav_language({}, german));
    const group = m.region_tab_lang({}, german);
    expect(chosen(group)).toHaveTextContent('Deutsch');
    // "Automatic" follows the language, the tiles with it.
    expect(examples(view)[0]).toBe('01.11.2026');
    await prefs.settled();
    await fireEvent.click(languages(group)[2]!);
    await prefs.settled();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Language & region');
    expect(puts(view)).toEqual([{ lang: 'de' }, { lang: 'en' }]);
    expect(ui.toast).toBeNull();
  });

  it('do nothing when the chosen one is clicked again', async () => {
    const view = await loaded();
    await fireEvent.click(chosen());
    await prefs.settled();
    expect(puts(view)).toEqual([]);
  });

  it('follow the browser with "System", also when its language changes meanwhile', async () => {
    const view = await loaded(storing({ lang: 'system' }));
    await fireEvent.click(languages()[0]!);
    await prefs.settled();
    expect(puts(view)).toEqual([{ lang: 'system' }]);
    expect(chosen()).toHaveAccessibleName('System Browser: English');
    browserLanguages(['de-DE']);
    await vi.waitFor(() =>
      expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.nav_language({}, german)),
    );
    const cards = languages(m.region_tab_lang({}, german));
    expect(cards[0]).toHaveAttribute('aria-checked', 'true');
    expect(cards[0]).toHaveTextContent(m.region_lang_system_sub({ lang: 'Deutsch' }, german));
  });

  it('move with the arrow keys without choosing', async () => {
    await loaded();
    const [system, de, en] = languages() as [HTMLElement, HTMLElement, HTMLElement];
    en.focus();
    await fireEvent.keyDown(en, { key: 'ArrowRight' });
    expect(system).toHaveFocus();
    await fireEvent.keyDown(system, { key: 'ArrowDown' });
    expect(de).toHaveFocus();
    expect(prefs.values.lang).toBe('en');
  });

  it('go back to the saved one when saving fails', async () => {
    const view = await loaded({ 'PUT settings': [FAILS] });
    await fireEvent.click(languages()[1]!);
    expect(prefs.lang).toBe('de');
    await prefs.settled();
    // The layout shows the error for `prefs.error`.
    expect(prefs.error).not.toBeNull();
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Language & region'));
    expect(chosen()).toHaveAccessibleName('English English');
  });
});

describe('Region', () => {
  it('offers "Not set" and nine countries; each brings its formats and says "Saved"', async () => {
    const all = [...REGIONS, null];
    const view = await loaded(storing(...all.map((region) => ({ region }))));
    const options = await open('Country or region');
    expect(options.map(lineOf)).toEqual([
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
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await close('Country or region');
    for (const [i, region] of all.entries()) {
      await fireEvent.click((await open('Country or region'))[region ? i + 1 : 0]!);
      await saysSaved();
      expect(prefs.values.region).toBe(region);
      if (region) expect(prefs.formats).toEqual(REGION_FORMATS[region]);
    }
    expect(button('Country or region')).toHaveTextContent('Not set');
    // Each also sets the formats back to automatic.
    const automatic = { date_format: null, time_format: null, week_start: null, number_format: null };
    expect(puts(view)).toEqual(all.map((region) => ({ region, ...automatic })));
  });

  it('sets own formats back with another country and leaves a chosen time zone alone', async () => {
    const own = { time_zone_auto: false, time_zone: 'America/Los_Angeles' } as const;
    const view = await loaded(storing({ ...own, region: 'US' }), {
      ...own,
      region: 'DE',
      date_format: 'iso',
      number_format: '1’234.56',
    });
    expect(examples(view)).toEqual(['2026-11-01', '02:00', '12’345.67']);
    await pick('Country or region', 'United States');
    await saysSaved();
    expect(examples(view)).toEqual(['11/01/2026', '2:00 AM', '12,345.67']);
    expect(button('Date format')).toHaveTextContent('Automatic (11/01/2026)');
    expect(button('Week starts on')).toHaveTextContent('Automatic (Sunday)');
    expect(button('Time zone')).toHaveTextContent('Los Angeles, Seattle (PST)');
    expect(puts(view)[0]).not.toHaveProperty('time_zone');
  });

  it('locks the time zone while it is automatic, still saying which one applies', async () => {
    device.tz = 'America/New_York';
    await loaded({}, { time_zone: 'America/New_York' });
    const zone = button('Time zone');
    expect(zone).toHaveAttribute('aria-disabled', 'true');
    expect(zone).toHaveTextContent('New York, Toronto (EST)');
    // Not dimmed as a whole: the row's words and the zone stay legible.
    expect(zone.closest('.row')).not.toHaveClass('off');
    await fireEvent.click(zone);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps the device’s zone when switched off, offers the others, and reports it when switched on', async () => {
    const berlin = { time_zone: 'Europe/Berlin' };
    const tokyo = { time_zone: 'Asia/Tokyo' };
    const off = { time_zone_auto: false, ...berlin };
    const view = await loaded(storing(off, tokyo, { time_zone_auto: true, ...berlin }));
    await fireEvent.click(auto());
    expect(auto()).toHaveAttribute('aria-checked', 'false');
    await saysSaved();
    expect(button('Time zone')).not.toHaveAttribute('aria-disabled');
    expect(button('Time zone')).toHaveTextContent('Berlin, Vienna, Zurich (CET)');

    expect((await open('Time zone')).map(lineOf)).toEqual([
      'Berlin, Vienna, Zurich (CET)',
      'London, Dublin (GMT)',
      'Athens, Helsinki, Kyiv (EET)',
      'New York, Toronto (EST)',
      'Los Angeles, Seattle (PST)',
      'Tokyo (JST)',
      'UTC',
    ]);
    await close('Time zone');
    await pick('Time zone', 'Tokyo (JST)');
    await saysSaved();
    // The examples show the time there.
    expect(examples(view)[1]).toBe('19:00');
    expect(button('Time format')).toHaveTextContent('Automatic (24-hour · 19:00)');

    // On again: the device's zone, which it reports.
    await fireEvent.click(auto());
    await saysSaved();
    expect(button('Time zone')).toHaveTextContent('Berlin, Vienna, Zurich (CET)');
    expect(puts(view)).toEqual([off, tokyo, { time_zone_auto: true, ...berlin }]);
  });

  it('puts a zone that is none of the choices first', async () => {
    const view = await loaded({}, { time_zone_auto: false, time_zone: 'America/Argentina/Buenos_Aires' });
    expect(button('Time zone')).toHaveTextContent('Buenos Aires (GMT-3)');
    const options = await open('Time zone');
    expect(options).toHaveLength(8);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(examples(view)[1]).toBe('07:00');
  });

  it('keeps working with a stored zone this browser does not know, and while the device reports none', async () => {
    device.tz = undefined;
    const off = { time_zone_auto: false, time_zone: 'Europe/Berlin' };
    const view = await loaded(storing(off), { time_zone: 'Mars/Olympus_Mons' });
    // The settings leave out what the browser cannot show: the default applies.
    expect(button('Time zone')).toHaveTextContent('Berlin, Vienna, Zurich (CET)');
    expect(examples(view)[1]).toBe('11:00');
    await fireEvent.click(auto());
    await saysSaved();
    expect(puts(view)).toEqual([off]);
  });
});

describe('Formats', () => {
  it('offers each format with an example of now, those with slashes explained', async () => {
    await loaded();
    const menu = async (label: string) => {
      const lines = (await open(label)).map((o) => [...o.querySelectorAll('.olbl, .osub')].map((l) => l.textContent));
      await close(label);
      return lines;
    };
    expect(await menu('Date format')).toEqual([
      ['Automatic (2026-11-01)'],
      ['2026-11-01', 'ISO 8601'],
      ['01.11.2026'],
      ['01/11/2026', 'Day/month/year'],
      ['11/01/2026', 'Month/day/year'],
    ]);
    expect(await menu('Time format')).toEqual([
      ['Automatic (24-hour · 11:00)'],
      ['24-hour · 11:00'],
      ['12-hour · 11:00 AM'],
    ]);
    expect(await menu('Week starts on')).toEqual([['Automatic (Monday)'], ['Monday'], ['Sunday'], ['Saturday']]);
    expect(await menu('Number format')).toEqual([
      ['Automatic (12,345.67)'],
      ['12,345.67'],
      ['12.345,67'],
      [`12${NBSP}345,67`],
      ['12’345.67'],
    ]);
  });

  it.each([
    ['Date format', 'date_format', ['iso', 'de', 'dmy', 'us', null], 0],
    ['Time format', 'time_format', ['24h', '12h', null], 1],
    ['Week starts on', 'week_start', ['monday', 'sunday', 'saturday', null], null],
    ['Number format', 'number_format', ['1,234.56', '1.234,56', `1${NBSP}234,56`, '1’234.56', null], 2],
  ] as const)('saves every choice of "%s" with "Saved", "Automatic" again too', async (label, key, choices, tile) => {
    const patches = choices.map((choice) => ({ [key]: choice }));
    const view = await loaded(storing(...patches));
    for (const [i, choice] of choices.entries()) {
      // The options in the menu's order, "Automatic" (the first) at the end.
      const option = (await open(label))[(i + 1) % choices.length]!;
      const example = lineOf(option) ?? '';
      await fireEvent.click(option);
      expect(prefs.values[key]).toBe(choice);
      await saysSaved();
      expect(button(label).querySelector('.val')?.textContent).toBe(example);
      // The tile shows it as the menu does.
      if (tile !== null && choice !== null) expect(example.endsWith(examples(view)[tile] ?? '-')).toBe(true);
    }
    expect(puts(view)).toEqual(patches);
  });
});

describe('Saving', () => {
  it('says "Saved" only once the server answered', async () => {
    const put = waiting(saved(4, { week_start: 'saturday' }));
    await loaded({ 'PUT settings': [put.route] });
    await pick('Week starts on', 'Saturday');
    expect(button('Week starts on')).toHaveTextContent('Saturday');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ui.toast).toBeNull();
    put.answer();
    await saysSaved();
  });

  it('keeps the last choice when it changes again while the first is being saved', async () => {
    const first = waiting(saved(4, { date_format: 'us' }));
    const second = waiting(saved(5, { date_format: 'dmy' }));
    const view = await loaded({ 'PUT settings': [first.route, second.route] });
    await pick('Date format', '11/01/2026');
    await pick('Date format', '01/11/2026');
    first.answer();
    // The first answer is taken over once the second change goes out: it does not bring the earlier choice back, not
    // even until the second answer, and nothing is "Saved" yet.
    await vi.waitFor(() => expect(puts(view)).toHaveLength(2));
    await tick();
    expect(button('Date format')).toHaveTextContent('01/11/2026');
    expect(ui.toast).toBeNull();
    second.answer();
    await saysSaved();
    expect(button('Date format')).toHaveTextContent('01/11/2026');
    expect(puts(view)).toEqual([{ date_format: 'us' }, { date_format: 'dmy' }]);
  });

  it('takes a newer state over on a version conflict and sends the own choice on top of it', async () => {
    const newer = { ...STORED.settings, region: 'CH' as const };
    const view = await loaded({
      'PUT settings': [
        { status: 409, body: { error: 'version_conflict', version: 7, settings: newer } },
        { body: { version: 8, settings: { ...newer, time_format: '12h' } } },
      ],
    });
    await pick('Time format', '12-hour · 11:00 AM');
    await prefs.settled();
    // First on the state it knew, then the same choice alone on the newer one.
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 3, settings: { time_format: '12h' } },
      { version: 7, settings: { time_format: '12h' } },
    ]);
    // The other device's country shows up too.
    expect(button('Country or region')).toHaveTextContent('Switzerland');
    expect(examples(view)).toEqual(['01.11.2026', '11:00 AM', '12’345.67']);
    await saysSaved();
  });

  it('goes back to the saved choices when saving fails, without "Saved"', async () => {
    const view = await loaded({ 'PUT settings': [FAILS, FAILS, FAILS] }, { region: 'DE', number_format: '1,234.56' });
    await pick('Country or region', 'France');
    expect(examples(view)).toEqual(['01/11/2026', '11:00', `12${NBSP}345,67`]);
    await prefs.settled();
    // The layout shows the error for `prefs.error`.
    expect(prefs.error).not.toBeNull();
    await vi.waitFor(() => expect(button('Country or region')).toHaveTextContent('Germany'));
    // With it the format the country had set back.
    expect(examples(view)).toEqual(['01.11.2026', '11:00', '12,345.67']);
    await fireEvent.click(auto());
    await prefs.settled();
    await vi.waitFor(() => expect(auto()).toHaveAttribute('aria-checked', 'true'));
    expect(button('Time zone')).toHaveAttribute('aria-disabled', 'true');
    await pick('Week starts on', 'Sunday');
    await prefs.settled();
    await vi.waitFor(() => expect(button('Week starts on')).toHaveTextContent('Automatic (Monday)'));
    expect(ui.toast).toBeNull();
  });

  it('closes the zone’s menu when switching automatic off fails under it', async () => {
    const put = waiting(FAILS);
    await loaded({ 'PUT settings': [put.route] });
    await fireEvent.click(auto());
    const options = await open('Time zone');
    await vi.waitFor(() => expect(options[0]).toHaveFocus());
    put.answer();
    await prefs.settled();
    // Locked again: the list goes, the focus stays on the row.
    await vi.waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(button('Time zone')).toHaveFocus();
  });

  it('keeps a choice made while the account’s settings still load, and says "Saved" once it is stored', async () => {
    const stored = { region: 'GB', time_format: '12h' } as const;
    const get = waiting(saved(3, stored));
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET settings': [get.route], 'PUT settings': [saved(4, { ...stored, week_start: 'sunday' })] },
    });
    const loading = prefs.load();
    // Usable meanwhile, with the defaults.
    expect(button('Country or region')).toHaveTextContent('Not set');
    await pick('Week starts on', 'Sunday');
    expect(ui.toast).toBeNull();
    get.answer();
    await loading;
    await saysSaved();
    expect(button('Country or region')).toHaveTextContent('United Kingdom');
    expect(button('Week starts on')).toHaveTextContent('Sunday');
    expect(examples(view)).toEqual(['01/11/2026', '11:00 AM', '12,345.67']);
    expect(puts(view)).toEqual([{ week_start: 'sunday' }]);
  });

  it('does not say "Saved" when the account’s settings did not load: the choice stays in this browser', async () => {
    const view = renderSignedIn(Page, { role: 'user', api: { 'GET settings': [FAILS] } });
    await expect(prefs.load()).rejects.toThrow();
    await pick('Country or region', 'Austria');
    expect(examples(view)[0]).toBe('01.11.2026');
    await prefs.settled();
    await new Promise((resolve) => setTimeout(resolve));
    expect(puts(view)).toEqual([]);
    expect(ui.toast).toBeNull();
  });
});

describe('The clock', () => {
  const start = (at: number) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(at);
    return renderSignedIn(Page, { role: 'user' });
  };

  it('moves the examples on with every full minute, across the day', async () => {
    prefs.set({ region: 'DE' });
    // 23:58:50 in Berlin.
    const view = start(Date.UTC(2026, 10, 1, 22, 58, 50));
    expect(examples(view)).toEqual(['01.11.2026', '23:58', '12.345,67']);
    vi.advanceTimersByTime(10_000);
    await tick();
    expect(examples(view)[1]).toBe('23:59');
    vi.advanceTimersByTime(60_000);
    await tick();
    expect(examples(view)).toEqual(['02.11.2026', '00:00', '12.345,67']);
    expect(button('Date format')).toHaveTextContent('Automatic (02.11.2026)');
  });

  it('catches up when the tab shows again, with the zone the device is in now', async () => {
    const view = start(NOW);
    expect(examples(view)[1]).toBe('11:00');
    // Asleep on a journey: no timer ran, the device has another zone.
    vi.setSystemTime(NOW + 3 * 60 * 60_000);
    device.tz = 'Asia/Tokyo';
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(examples(view)[1]).toBe('22:00');
    expect(button('Time zone')).toHaveTextContent('Tokyo (JST)');
  });

  it('stops with the page', () => {
    const view = start(NOW);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    // jsdom's next frame is a timer too.
    vi.advanceTimersByTime(16);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('On the phone', () => {
  it('puts the menus across their rows and the tiles in three lines', async () => {
    setPhone(true);
    const view = await loaded(storing({ region: 'AT' }));
    // The bar above names the page: the heading is for screen readers.
    expect(view.getByRole('heading', { level: 1 })).toHaveClass('sr-only');
    expect(view.container.querySelector('.langs')).toHaveClass('mob');
    expect(view.container.querySelector('.preview')).toHaveClass('mob', 'small');
    for (const label of ['Country or region', 'Time zone', 'Date format', 'Number format']) {
      expect(button(label).closest('.row'), label).toHaveClass('stack', 'wide');
      expect(button(label).closest('.pick'), label).toHaveClass('wide');
    }
    // The switch stays beside its words.
    expect(auto().closest('.row')).not.toHaveClass('stack');
    // The list opens under its button, no sheet.
    await pick('Country or region', 'Austria');
    await saysSaved();
    expect(ui.menu).toBeNull();
    expect(button('Country or region')).toHaveTextContent('Austria');
  });

  it('keeps the three tiles side by side on a larger phone', async () => {
    setLargePhone(true);
    const view = await loaded();
    expect(view.container.querySelector('.preview')).toHaveClass('mob');
    expect(view.container.querySelector('.preview')).not.toHaveClass('small');
  });
});
