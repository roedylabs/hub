import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstDayOfWeek, formatDate, settings, ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { knownSettings, prefs, RESET0 } from '#lib/state/prefs.svelte.ts';

const KEY = 'roedy.hub.prefs';

function stored(json: Record<string, unknown> = {}, version = 1) {
  return { version, settings: { ...RESET0, ...json } };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  prefs.reset();
});

describe('prefs', () => {
  it('drops values the hub does not offer', () => {
    expect(
      knownSettings({
        font_size: 'huge',
        density: 'compact',
        region: 'BR',
        time_zone: 'Asia/Tokyo',
        date_format: null,
        time_format: '13h',
        week_start: 'friday',
        number_format: '1’234.56',
        undo_delay: 5,
        developer: 'yes',
      }),
    ).toEqual({
      density: 'compact',
      time_zone: 'Asia/Tokyo',
      date_format: null,
      number_format: '1’234.56',
      undo_delay: 5,
    });
  });

  it('gives a new account the browser’s region together with its language', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-AT', 'de']);
    const { calls } = mockApi({
      'GET settings': [{ body: stored({}, 0) }],
      'PUT settings': [({ body }) => ({ body: stored((body as { settings: Record<string, unknown> }).settings) })],
    });
    prefs.set({ lang: 'de' });
    await prefs.load();
    await prefs.settled();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      {
        version: 0,
        settings: {
          lang: 'de',
          region: 'AT',
          date_format: null,
          time_format: null,
          week_start: null,
          number_format: null,
        },
      },
    ]);
    expect(prefs.formats).toEqual({
      date_format: 'de',
      time_format: '24h',
      week_start: 'monday',
      number_format: '1.234,56',
    });
  });

  it('keeps the theme a new account chose before signing in (an accepted invitation)', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en']);
    const { calls } = mockApi({
      'GET settings': [{ body: stored({}, 0) }],
      'PUT settings': [({ body }) => ({ body: stored((body as { settings: Record<string, unknown> }).settings) })],
    });
    prefs.set({ mode: 'light' });
    await prefs.load();
    await prefs.settled();
    expect(prefs.values.mode).toBe('light');
    expect(calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { settings: object }).settings)).toEqual([
      expect.objectContaining({ mode: 'light' }),
    ]);
  });

  it('keeps a theme chosen while the settings of a new account load', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en']);
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({
      'GET settings': [() => new Promise((resolve) => (answer = resolve))],
      'PUT settings': [({ body }) => ({ body: stored((body as { settings: Record<string, unknown> }).settings) })],
    });
    prefs.set({ mode: 'light' });
    const loading = prefs.load();
    prefs.set({ mode: 'dark' });
    answer({ body: stored({}, 0) });
    await loading;
    await prefs.settled();
    expect(prefs.values.mode).toBe('dark');
  });

  it('leaves the region of a stored account alone and reports a new device zone', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: 'Asia/Tokyo',
    } as Intl.ResolvedDateTimeFormatOptions);
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [{ body: stored({ time_zone: 'Asia/Tokyo' }, 2) }],
    });
    await prefs.load();
    await prefs.settled();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 1, settings: { time_zone: 'Asia/Tokyo' } },
    ]);
    expect(prefs.values.region).toBeNull();
    expect(prefs.timeZone).toBe('Asia/Tokyo');
  });

  it('shares a newer state from another tab that a conflict brings', async () => {
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        { status: 409, body: { error: 'version_conflict', ...stored({ region: 'US' }, 2) } },
        { body: stored({ region: 'US', font_size: 'large' }, 3) },
      ],
    });
    await prefs.load();
    prefs.set({ font_size: 'large' });
    await prefs.settled();
    const copy = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    expect(copy).toMatchObject({ region: 'US', font_size: 'large', date_format: 'us', week_start: 'sunday' });
  });

  it('tells a page whether the server stored its change', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        { body: stored({ font_size: 'large' }, 2) },
        { status: 500, body: { error: 'internal' } },
        { body: stored({ font_size: 'small' }, 3) },
      ],
    });
    await prefs.load();
    expect(await prefs.save({ font_size: 'large' })).toBe(true);
    expect(await prefs.save({ font_size: 'medium' })).toBe(false);
    expect(prefs.values.font_size).toBe('large');
    // A failure from before does not count against the next one.
    expect(await prefs.save({ font_size: 'small' })).toBe(true);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(3);
  });

  it('tells none of several changes that it is saved when one of them failed, whichever it was', async () => {
    const failed = { status: 500, body: { error: 'internal' } };
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        failed,
        { body: stored({ density: 'compact' }, 2) },
        { body: stored({ density: 'compact', font_size: 'large' }, 3) },
        failed,
      ],
    });
    await prefs.load();
    // The first one fails, the one waiting behind it is stored and clears the error.
    expect(await Promise.all([prefs.save({ font_size: 'large' }), prefs.save({ density: 'compact' })])).toEqual([
      false,
      false,
    ]);
    expect(prefs.error).toBeNull();
    expect(prefs.values).toMatchObject({ font_size: 'medium', density: 'compact' });
    // The other way round.
    expect(await Promise.all([prefs.save({ font_size: 'large' }), prefs.save({ density: 'normal' })])).toEqual([
      false,
      false,
    ]);
    expect(prefs.values).toMatchObject({ font_size: 'large', density: 'compact' });
  });

  it('tells a page that a value changed again is saved once the newer one is, although the first save failed', async () => {
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [{ status: 500, body: { error: 'internal' } }, { body: stored({ density: 'comfortable' }, 2) }],
    });
    await prefs.load();
    expect(await Promise.all([prefs.save({ density: 'compact' }), prefs.save({ density: 'comfortable' })])).toEqual([
      true,
      true,
    ]);
    expect(prefs.values.density).toBe('comfortable');
  });

  it('tells a page that nothing is saved without the account’s settings and after a sign-out', async () => {
    const answers: (() => void)[] = [];
    const later = () =>
      new Promise<{ body: unknown }>((resolve) =>
        answers.push(() => resolve({ body: stored({ font_size: 'large' }, 2) })),
      );
    const { calls } = mockApi({
      'GET settings': [{ status: 500, body: { error: 'internal' } }, { body: stored() }, { body: stored() }],
      'PUT settings': [later, later],
    });
    await expect(prefs.load()).rejects.toThrow();
    expect(await prefs.save({ font_size: 'large' })).toBe(false);
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([]);
    prefs.reset();
    await prefs.load();
    const saved = prefs.save({ font_size: 'large' });
    prefs.reset();
    await prefs.load();
    const next = prefs.save({ font_size: 'large' });
    // It does not wait for what the next account saves.
    answers[0]!();
    expect(await saved).toBe(false);
    answers[1]!();
    expect(await next).toBe(true);
  });

  it('keeps a change made while the settings load, sends it after them and tells the page then', async () => {
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored({ font_size: 'small', density: 'compact' }, 3) });
          }),
      ],
      'PUT settings': [{ body: stored({ font_size: 'large', density: 'compact' }, 4) }],
    });
    const loading = prefs.load();
    const saved = prefs.save({ font_size: 'large' });
    expect(prefs.values.font_size).toBe('large');
    answer();
    await loading;
    expect(prefs.values).toMatchObject({ font_size: 'large', density: 'compact' });
    expect(await saved).toBe(true);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 3, settings: { font_size: 'large' } },
    ]);
    expect(prefs.values).toMatchObject({ font_size: 'large', density: 'compact' });
  });

  it('sends a change made while the settings load to no account when they do not load or it signs out', async () => {
    let answer: (a: { status?: number; body: unknown }) => void = () => {};
    const later = () => new Promise<{ status?: number; body: unknown }>((resolve) => (answer = resolve));
    const { calls } = mockApi({ 'GET settings': [later, { body: stored() }, later, { body: stored() }] });
    const failing = prefs.load();
    const unsaved = prefs.save({ font_size: 'large' });
    answer({ status: 500, body: { error: 'internal' } });
    await expect(failing).rejects.toThrow();
    expect(await unsaved).toBe(false);
    // It stays in this browser until the account's settings are there.
    expect(prefs.values.font_size).toBe('large');
    await prefs.load();
    expect(prefs.values.font_size).toBe('medium');
    // Signed out while they load, without waiting for them: neither that change nor one on the sign-in page reaches the
    // next account.
    prefs.reset();
    const old = prefs.load();
    const dropped = prefs.save({ font_size: 'large' });
    await prefs.settled();
    prefs.reset();
    // The page hears of it at once, not only when the load answers.
    expect(await dropped).toBe(false);
    prefs.set({ mode: 'dark' });
    answer({ body: stored() });
    await old;
    await prefs.load();
    await prefs.settled();
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([]);
    expect(prefs.values).toMatchObject({ font_size: 'medium', mode: null });
  });

  it('keeps a format chosen while the settings of a new account load beside the browser’s region', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored({}, 0) });
          }),
      ],
      'PUT settings': [({ body }) => ({ body: stored((body as { settings: Record<string, unknown> }).settings) })],
    });
    const loading = prefs.load();
    const saved = prefs.save({ time_format: '24h' });
    answer();
    await loading;
    expect(await saved).toBe(true);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      {
        version: 0,
        settings: { region: 'US', date_format: null, time_format: '24h', week_start: null, number_format: null },
      },
    ]);
    expect(prefs.formats).toMatchObject({ date_format: 'us', time_format: '24h' });
  });

  it('keeps a format that is being saved for a new account when the settings load again meanwhile', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [{ body: stored({}, 0) }, { body: stored({}, 0) }],
      'PUT settings': [
        { status: 500, body: { error: 'internal' } },
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored({ week_start: 'saturday' }) });
          }),
      ],
    });
    await prefs.load();
    await prefs.settled();
    const saved = prefs.save({ week_start: 'saturday' });
    await prefs.load();
    answer();
    expect(await saved).toBe(true);
    expect(prefs.values.week_start).toBe('saturday');
    // The browser's region would have reset it.
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 0, settings: expect.objectContaining({ region: 'US' }) as unknown },
      { version: 0, settings: { week_start: 'saturday' } },
    ]);
  });

  it('lets only the newest of two loads count, whichever answers first', async () => {
    const answers: ((a: { body: unknown }) => void)[] = [];
    const later = () => new Promise<{ body: unknown }>((resolve) => answers.push(resolve));
    const { calls } = mockApi({
      'GET settings': [later, later, later, later],
      'PUT settings': [{ body: stored({ font_size: 'large' }, 4) }, { body: stored({ font_size: 'large' }, 4) }],
    });
    // Between the two a restored backup took the server back from version 7 to 3.
    const before = { body: stored({ density: 'compact' }, 7) };
    const after = { body: stored({}, 3) };
    const first = prefs.load();
    const large = prefs.save({ font_size: 'large' });
    const second = prefs.load();
    answers[1]!(after);
    await second;
    // The page hears of it while the older one still hangs, and its late answer changes nothing.
    expect(await large).toBe(true);
    answers[0]!(before);
    await first;
    expect(prefs.values).toMatchObject({ font_size: 'large', density: 'normal' });
    prefs.reset();
    const third = prefs.load();
    const again = prefs.save({ font_size: 'large' });
    const fourth = prefs.load();
    answers[2]!(before);
    await third;
    expect(prefs.remote).toBe(false);
    answers[3]!(after);
    await fourth;
    expect(await again).toBe(true);
    expect(prefs.values).toMatchObject({ font_size: 'large', density: 'normal' });
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 3, settings: { font_size: 'large' } },
      { version: 3, settings: { font_size: 'large' } },
    ]);
  });

  it('tells a page that nothing is saved when the newest of two loads fails, although the older one answered', async () => {
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored() });
          }),
        { status: 500, body: { error: 'internal' } },
      ],
    });
    const older = prefs.load();
    const saved = prefs.save({ font_size: 'large' });
    await expect(prefs.load()).rejects.toThrow();
    expect(await saved).toBe(false);
    answer();
    await older;
    expect(prefs.remote).toBe(false);
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });

  it('keeps a saved change when a load sent before its answer still brings the state from before', async () => {
    let answer = (): void => {};
    mockApi({
      'GET settings': [
        { body: stored() },
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored() });
          }),
      ],
      'PUT settings': [{ body: stored({ font_size: 'large' }, 2) }],
    });
    await prefs.load();
    const saved = prefs.save({ font_size: 'large' });
    const again = prefs.load();
    expect(await saved).toBe(true);
    answer();
    await again;
    expect(prefs.values.font_size).toBe('large');
    expect(prefs.version).toBe(2);
  });

  it('takes over an older version when the server has gone back to it (a restored backup)', async () => {
    mockApi({
      'GET settings': [{ body: stored({ density: 'compact' }, 7) }, { body: stored({ font_size: 'large' }, 3) }],
    });
    await prefs.load();
    await prefs.load();
    expect(prefs.values).toMatchObject({ density: 'normal', font_size: 'large' });
    expect(prefs.version).toBe(3);
  });

  it('saves Saturday as the first day of the week and shares it with the apps', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored({ region: 'US', time_zone_auto: false }) }],
      'PUT settings': [
        ({ body }) => ({
          body: stored(
            { region: 'US', time_zone_auto: false, ...(body as { settings: Record<string, unknown> }).settings },
            2,
          ),
        }),
      ],
    });
    await prefs.load();
    expect(firstDayOfWeek()).toBe(0);
    prefs.set({ week_start: 'saturday' });
    await prefs.settled();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 1, settings: { week_start: 'saturday' } },
    ]);
    // The server's answer keeps it, instead of the region's Sunday.
    expect(prefs.version).toBe(2);
    expect(prefs.formats.week_start).toBe('saturday');
    expect(firstDayOfWeek()).toBe(6);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toMatchObject({ region: 'US', week_start: 'saturday' });
  });

  it('reports no zone while the zone is chosen', async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: 'Asia/Tokyo',
    } as Intl.ResolvedDateTimeFormatOptions);
    const { calls } = mockApi({
      'GET settings': [{ body: stored({ time_zone_auto: false, time_zone: 'America/New_York' }) }],
    });
    await prefs.load();
    await prefs.settled();
    expect(calls.map((c) => c.method)).toEqual(['GET']);
    expect(prefs.timeZone).toBe('America/New_York');
  });

  it('resets the formats with a new region, not with the same one', () => {
    prefs.set({ region: 'DE', date_format: 'iso', time_format: '12h' });
    expect(prefs.values).toMatchObject({ region: 'DE', date_format: 'iso', time_format: '12h' });
    prefs.set({ region: 'DE' });
    expect(prefs.values.date_format).toBe('iso');
    prefs.set({ region: 'US' });
    expect(prefs.values).toMatchObject({ date_format: null, time_format: null, week_start: null, number_format: null });
    expect(prefs.formats.date_format).toBe('us');
    prefs.set({ region: 'GB', number_format: '1.234,56' });
    expect(prefs.values.number_format).toBe('1.234,56');
  });

  it('connects every setting to `@roedy/ui` and shares it with the apps', () => {
    prefs.set({
      region: 'US',
      animations: false,
      undo_delay: 3,
      confirm_delete: false,
      shortcuts: false,
      developer: true,
      time_zone_auto: false,
      time_zone: 'Asia/Tokyo',
    });
    expect(settings().dateFormat()).toBe('us');
    expect(settings().timeZone()).toBe('Asia/Tokyo');
    expect(formatDate(Date.UTC(2026, 10, 1, 20, 0))).toBe('11/02/2026');
    expect([ui.undoMs, ui.motion, ui.confirmDelete, ui.shortcuts, ui.developer]).toEqual([
      3000,
      false,
      false,
      false,
      true,
    ]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toMatchObject({
      region: 'US',
      date_format: 'us',
      time_format: '12h',
      week_start: 'sunday',
      undo_delay: 3,
      developer: true,
    });
  });

  it('keeps colour scheme, language, font size and animations for the pages without sign-in', () => {
    prefs.set({ mode: 'dark', lang: 'de', font_size: 'large', animations: false, developer: true });
    prefs.reset();
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual({
      theme: 'dark',
      language: 'de',
      font_size: 'large',
      animations: false,
    });
    expect(prefs.values).toMatchObject({
      mode: 'dark',
      lang: 'de',
      font_size: 'large',
      animations: false,
      developer: false,
    });
  });
});
