import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectAccount, firstDayOfWeek, formatDate, settings, ui } from '@roedy/ui';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { knownSettings, prefs, RESET0, type Settings } from '#lib/state/prefs.svelte.ts';

const KEY = 'roedy.hub.prefs';

function stored(json: Record<string, unknown> = {}, version = 1) {
  return { version, settings: { ...RESET0, ...json } };
}

/** The device is in this time zone from now on; no event tells of it. */
function moveTo(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone,
  } as Intl.ResolvedDateTimeFormatOptions);
}

/** The tab is shown again; what it asks for, and what follows from it, has its answer unless that hangs. */
async function showTab() {
  document.dispatchEvent(new Event('visibilitychange'));
  await new Promise((resolve) => setTimeout(resolve, 5));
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

  it('follows the device to another time zone when the tab is shown again, and reports it once', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored({ font_size: 'large' }) }, { body: stored({ font_size: 'large' }) }],
      'PUT settings': [{ body: stored({ font_size: 'large', time_zone: 'Asia/Tokyo' }, 2) }],
    });
    await prefs.load();
    expect(prefs.timeZone).toBe('Europe/Berlin');
    moveTo('Asia/Tokyo');
    const showing = showTab();
    // The times do not wait for the server.
    expect(prefs.timeZone).toBe('Asia/Tokyo');
    await showing;
    // The server has it now: the next time asks for nothing.
    await showTab();
    expect(calls.map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['GET', undefined],
      ['PUT', { version: 1, settings: { time_zone: 'Asia/Tokyo' } }],
    ]);
    expect(prefs.values).toMatchObject({ font_size: 'large', time_zone: 'Asia/Tokyo', time_zone_auto: true });
  });

  it.each([
    ['the device is still in the same time zone', {}, 'Europe/Berlin'],
    ['the time zone is chosen', { time_zone_auto: false }, 'Asia/Tokyo'],
    ['the browser names none', {}, ''],
  ])('asks for nothing when the tab is shown again and %s', async (_, json, device) => {
    const { calls } = mockApi({ 'GET settings': [{ body: stored(json) }] });
    await prefs.load();
    moveTo(device);
    await showTab();
    expect(calls).toHaveLength(1);
    expect(prefs.timeZone).toBe('Europe/Berlin');
  });

  it.each<[string, Parameters<typeof prefs.save>[0]]>([
    ['another change', { font_size: 'large' }],
    ['"automatic" switched off', { time_zone_auto: false, time_zone: 'Asia/Tokyo' }],
  ])('asks for nothing when the tab is shown again after %s was not saved', async (_, change) => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [{ body: stored({ time_zone: 'Asia/Tokyo' }, 2) }, { status: 500, body: { error: 'internal' } }],
    });
    // The device's time zone is stored.
    moveTo('Asia/Tokyo');
    await prefs.load();
    expect(await prefs.save(change)).toBe(false);
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'PUT']);
  });

  it('asks for nothing when the tab is hidden', async () => {
    const { calls } = mockApi({ 'GET settings': [{ body: stored() }] });
    await prefs.load();
    moveTo('Asia/Tokyo');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await showTab();
    expect(calls).toHaveLength(1);
  });

  it('follows the device without the account’s settings too, but asks for nothing then', async () => {
    const { calls } = mockApi({ 'GET settings': [{ status: 500, body: { error: 'internal' } }] });
    // A guest.
    moveTo('Asia/Tokyo');
    await showTab();
    expect(prefs.timeZone).toBe('Asia/Tokyo');
    expect(calls).toEqual([]);
    await expect(prefs.load()).rejects.toThrow();
    moveTo('America/New_York');
    await showTab();
    expect(prefs.timeZone).toBe('America/New_York');
    expect(calls).toHaveLength(1);
  });

  it('leaves the new time zone to a load that runs when the tab is shown again', async () => {
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [
        { body: stored() },
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored() });
          }),
      ],
      'PUT settings': [{ body: stored({ time_zone: 'Asia/Tokyo' }, 2) }],
    });
    await prefs.load();
    const again = prefs.load();
    moveTo('Asia/Tokyo');
    const showing = showTab();
    answer();
    await again;
    await showing;
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PUT']);
  });

  it('stays silent when the settings do not load again for the new time zone, and tries the next time', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { status: 500, body: { error: 'internal' } }, { body: stored() }],
      'PUT settings': [{ body: stored({ time_zone: 'Asia/Tokyo' }, 2) }],
    });
    await prefs.load();
    moveTo('Asia/Tokyo');
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    expect([prefs.error, prefs.remote, prefs.timeZone]).toEqual([null, true, 'Asia/Tokyo']);
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'GET', 'PUT']);
    expect(prefs.values.time_zone).toBe('Asia/Tokyo');
  });

  it('keeps a time zone chosen on another device meanwhile instead of reporting this one’s', async () => {
    const { calls } = mockApi({
      'GET settings': [
        { body: stored() },
        { body: stored({ time_zone_auto: false, time_zone: 'America/New_York' }, 2) },
      ],
    });
    await prefs.load();
    moveTo('Asia/Tokyo');
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    expect(prefs.timeZone).toBe('America/New_York');
  });

  const fails = { status: 500, body: { error: 'internal' } };
  it('reports the time zone again when the tab is shown after saving it failed, also at the start', async () => {
    const { calls } = mockApi({
      'GET settings': Array.from({ length: 3 }, () => ({ body: stored() })),
      'PUT settings': [fails, fails, { body: stored({ time_zone: 'Asia/Tokyo' }, 2) }],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    await prefs.settled();
    // It says so, as for every change that was not saved.
    expect([prefs.error, prefs.values.time_zone]).toEqual([expect.any(Error), 'Europe/Berlin']);
    await showTab();
    await showTab();
    // The server has it now: the next time asks for nothing.
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET', 'PUT', 'GET', 'PUT']);
    expect([prefs.error, prefs.values.time_zone]).toEqual([null, 'Asia/Tokyo']);
  });

  /** The connection is back; what that asks for has its answer. */
  async function connectionBack() {
    await prefs.followZone();
    await prefs.settled();
  }
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  const every = <T>(answer: T) => Array.from({ length: 20 }, () => answer);
  const settingsOf = (call: Call) => (call.body as { settings: Partial<Settings> }).settings;

  it.each([
    ['gets no answer', lost],
    ['fails', fails],
  ])('repeats a report of the time zone that %s once with the connection until the tab is shown', async (_, answer) => {
    const { calls } = mockApi({ 'GET settings': every({ body: stored() }), 'PUT settings': every(answer) });
    /** The zones reported since the last look, while the connection comes back again and again. */
    async function reported() {
      for (let i = 0; i < 4; i++) await connectionBack();
      return calls.splice(0).flatMap((c) => (c.method === 'PUT' ? [settingsOf(c).time_zone] : []));
    }
    moveTo('Asia/Tokyo');
    await prefs.load();
    expect(await reported()).toEqual(['Asia/Tokyo', 'Asia/Tokyo']);
    await showTab();
    expect(await reported()).toEqual(['Asia/Tokyo', 'Asia/Tokyo']);
    // Another zone starts anew too.
    moveTo('America/New_York');
    expect(await reported()).toEqual(['America/New_York', 'America/New_York']);
  });

  it('counts them from the start again once the hub has stored one', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored() }, ...every({ body: stored({}, 4) })],
      'PUT settings': [
        lost,
        { body: stored({ time_zone: 'Asia/Tokyo' }, 2) },
        // Another device has reported its own meanwhile.
        { status: 409, body: { error: 'version_conflict', ...stored({}, 3) } },
        { body: stored({ density: 'compact' }, 4) },
        ...every(lost),
      ],
    });
    const reports = () => calls.filter((c) => c.method === 'PUT' && 'time_zone' in settingsOf(c)).length;
    moveTo('Asia/Tokyo');
    await prefs.load();
    for (let i = 0; i < 3; i++) await connectionBack();
    // Failed once, then stored.
    expect([reports(), prefs.values.time_zone]).toEqual([2, 'Asia/Tokyo']);
    expect(await prefs.save({ density: 'compact' })).toBe(true);
    expect(prefs.values.time_zone).toBe('Europe/Berlin');
    for (let i = 0; i < 4; i++) await connectionBack();
    expect(reports()).toBe(4);
  });

  it('repeats it with the next return when the settings did not load with this one', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, fails, lost, { body: stored() }],
      'PUT settings': [lost, { body: stored({ time_zone: 'Asia/Tokyo' }, 2) }],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    await prefs.settled();
    for (let i = 0; i < 4; i++) await connectionBack();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET', 'GET', 'GET', 'PUT']);
    expect(prefs.values.time_zone).toBe('Asia/Tokyo');
  });

  it('repeats the next account’s report too when the previous one’s was repeated', async () => {
    const { calls } = mockApi({ 'GET settings': every({ body: stored() }), 'PUT settings': every(lost) });
    moveTo('Asia/Tokyo');
    for (const reports of [2, 4]) {
      await prefs.load();
      await prefs.settled();
      for (let i = 0; i < 2; i++) await connectionBack();
      expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(reports);
      prefs.reset();
    }
  });

  type Change = Parameters<typeof prefs.set>[0];
  const large: Change = { font_size: 'large' };
  const athens: Change = { time_zone_auto: false, time_zone: 'Europe/Athens' };
  const cairo: Change = { time_zone: 'Africa/Cairo' };
  /** Another device has chosen a time zone meanwhile: the answer to a save that does not know it yet. */
  const chosen = { time_zone_auto: false, time_zone: 'America/New_York' };
  const conflict = (json: Record<string, unknown>, version: number) => ({
    status: 409,
    body: { error: 'version_conflict', ...stored(json, version) },
  });

  const tokyo: Change = { time_zone: 'Asia/Tokyo' };
  it.each<[string, () => Promise<unknown>]>([
    ['the settings loaded', () => prefs.load()],
    ['a change was saved', () => prefs.save(large)],
  ])('shows the device’s time zone as soon as the tab is shown, also after %s in another one', async (_, meanwhile) => {
    mockApi({
      'GET settings': [{ body: stored() }, { body: stored(tokyo, 2) }, fails],
      'PUT settings': [{ body: stored(large, 2) }],
    });
    await prefs.load();
    await showTab();
    // No event tells of this one.
    moveTo('Asia/Tokyo');
    await meanwhile();
    expect(prefs.timeZone).toBe('Asia/Tokyo');
    moveTo('Europe/Berlin');
    const showing = showTab();
    expect(prefs.timeZone).toBe('Europe/Berlin');
    await showing;
    expect(prefs.timeZone).toBe('Europe/Berlin');
  });

  interface Late {
    /** Only answered once the device is back, by default with an error. */
    late: 'GET settings' | 'PUT settings';
    reply?: { body: unknown };
    /** On its way before the device moves. */
    running?: Change;
    /** Saved while the settings load. */
    meanwhile?: Change;
  }
  it.each<[string, Late]>([
    ['a save failed', { late: 'PUT settings', running: large }],
    ['the settings did not load', { late: 'GET settings' }],
    ['a save came before the settings', { late: 'GET settings', reply: { body: stored() }, meanwhile: large }],
    ['the one in between was not saved', { late: 'PUT settings' }],
  ])(
    'shows the device’s time zone once it is back in it, also when %s',
    async (_, { late, reply = fails, running, meanwhile }) => {
      const { promise: back, resolve: answer } = Promise.withResolvers<void>();
      const waits = vi.fn(() => back.then(() => reply));
      mockApi({
        'GET settings': [{ body: stored() }, late === 'GET settings' ? waits : { body: stored() }],
        'PUT settings': [late === 'PUT settings' ? waits : { body: stored(large, 2) }],
      });
      await prefs.load();
      if (running) prefs.set(running);
      moveTo('Asia/Tokyo');
      const following = prefs.followZone();
      await vi.waitFor(() => expect(waits).toHaveBeenCalled());
      if (meanwhile) await prefs.save(meanwhile);
      expect(prefs.timeZone).toBe('Asia/Tokyo');
      moveTo('Europe/Berlin');
      answer();
      await following;
      await prefs.settled();
      expect(prefs.timeZone).toBe('Europe/Berlin');
    },
  );

  interface Unsaved {
    /** Changed before the settings load in the new time zone, and on its way meanwhile. */
    running?: Change;
    /** To the save that runs then, and to what follows it. */
    answers: { status?: number; body: unknown }[];
    /** What the hub has in the end. */
    kept: Change;
    version: number;
  }
  it.each<[string, Unsaved]>([
    [
      'the report met a conflict',
      { answers: [conflict({ font_size: 'small' }, 2), fails], kept: { font_size: 'small' }, version: 2 },
    ],
    [
      'the report waited behind another save',
      { running: large, answers: [{ body: stored(large, 2) }, fails], kept: large, version: 2 },
    ],
    [
      'the settings loaded while the choice was on its way',
      { running: athens, answers: [fails], kept: {}, version: 1 },
    ],
  ])(
    'reports the time zone when the tab is shown after one chosen here took its place and was not saved: %s',
    async (_, { running, answers, kept, version }) => {
      const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
      const { calls } = mockApi({
        'GET settings': [{ body: stored() }, { body: stored() }, { body: stored(kept, version) }],
        'PUT settings': [
          () => answered.then(() => answers[0]!),
          ...answers.slice(1),
          { body: stored({ ...kept, ...tokyo }, version + 1) },
        ],
      });
      await prefs.load();
      if (running) prefs.set(running);
      moveTo('Asia/Tokyo');
      await prefs.load();
      if (running !== athens) prefs.set(athens);
      answer();
      await prefs.settled();
      // It is automatic again, and the hub has the one of before.
      expect(prefs.error).toBeInstanceOf(Error);
      expect(prefs.values).toMatchObject({ ...kept, time_zone_auto: true, time_zone: 'Europe/Berlin' });
      const before = calls.length;
      await showTab();
      // The server has it now: the next time asks for nothing.
      await showTab();
      expect(calls.slice(before).map((c) => [c.method, c.body])).toEqual([
        ['GET', undefined],
        ['PUT', { version, settings: tokyo }],
      ]);
    },
  );

  it('reports the time zone of before when the hub stored the one in between, but its answer got lost', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored(tokyo, 2) }],
      'PUT settings': [() => Promise.reject(new TypeError('Failed to fetch')), { body: stored({}, 3) }],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    await prefs.settled();
    moveTo('Europe/Berlin');
    await showTab();
    expect(calls.slice(2).map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['PUT', { version: 2, settings: { time_zone: 'Europe/Berlin' } }],
    ]);
  });

  it('reports the time zone again when the tab is shown after another device has reported its own', async () => {
    const london = { time_zone: 'Europe/London' };
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored({ ...large, ...london }, 3) }],
      'PUT settings': [conflict(london, 2), { body: stored({ ...large, ...london }, 3) }, { body: stored(large, 4) }],
    });
    await prefs.load();
    // The conflict tells of it.
    expect(await prefs.save(large)).toBe(true);
    await showTab();
    await showTab();
    expect(calls.slice(3).map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['PUT', { version: 3, settings: { time_zone: 'Europe/Berlin' } }],
    ]);
  });

  it('leaves a report of the time zone alone that is on its way when the tab is shown', async () => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [() => answered.then(() => ({ body: stored(tokyo, 2) }))],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    const showing = showTab();
    answer();
    await showing;
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  });

  it('asks for nothing when the device is back in its time zone once the save that runs is done', async () => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [() => answered.then(() => ({ body: stored(large, 2) }))],
    });
    await prefs.load();
    prefs.set(large);
    moveTo('Asia/Tokyo');
    const showing = showTab();
    moveTo('Europe/Berlin');
    answer();
    await showing;
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  });

  it.each([
    ['', 1],
    [', also when the settings load once more meanwhile', 2],
  ])('leaves a time zone alone that is chosen on another device while this one’s is on its way%s', async (_, loads) => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored() }],
      'PUT settings': [() => answered.then(() => conflict(chosen, 2))],
    });
    moveTo('Asia/Tokyo');
    for (let i = 0; i < loads; i++) await prefs.load();
    expect(prefs.values.time_zone).toBe('Asia/Tokyo');
    answer();
    await prefs.settled();
    // It goes out no more, and that is no failure. The apps read the chosen one too.
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    expect(prefs.values).toMatchObject(chosen);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject(chosen);
    expect([prefs.timeZone, prefs.version, prefs.error]).toEqual(['America/New_York', 2, null]);
  });

  it.each([
    ['together', false, { time_zone: 'Asia/Tokyo', font_size: 'large' }],
    ['one after the other', true, { font_size: 'large' }],
  ])('sends only a change again, not the time zone, when they go out %s', async (_, loaded, first) => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored() }],
      'PUT settings': [
        () => answered.then(() => conflict(chosen, 2)),
        { body: stored({ ...chosen, font_size: 'large' }, 3) },
      ],
    });
    if (loaded) await prefs.load();
    moveTo('Asia/Tokyo');
    const loading = prefs.load();
    // It waits for the account's settings only when they are not there yet.
    prefs.set({ font_size: 'large' });
    await loading;
    answer();
    await prefs.settled();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 1, settings: first },
      { version: 2, settings: { font_size: 'large' } },
    ]);
    expect(prefs.values).toMatchObject({ ...chosen, font_size: 'large' });
  });

  it.each<[string, Change, Record<string, unknown>]>([
    ['the time zone chosen here', athens, chosen],
    ['the time zone chosen here, also when something else changed there', athens, { font_size: 'small' }],
    ['"automatic", switched off and on again', { time_zone_auto: true, time_zone: 'Africa/Cairo' }, chosen],
  ])('sends only %s, not the device’s again that was on its way before', async (_, change, other) => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    let shown: Change = {};
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        () => answered.then(() => conflict(other, 2)),
        () => {
          shown = { ...prefs.values };
          return { body: stored({ ...other, ...change }, 3) };
        },
      ],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    prefs.set(athens);
    const saved = prefs.save(change);
    answer();
    expect(await saved).toBe(true);
    // Neither the device's nor the other one appears in between.
    expect(shown).toMatchObject(change);
    expect(calls.slice(1).map((c) => c.body)).toEqual([
      { version: 1, settings: { time_zone: 'Asia/Tokyo' } },
      { version: 2, settings: change },
    ]);
    expect(prefs.values).toMatchObject(change);
  });

  const berlin: Change = { time_zone_auto: true, time_zone: 'Europe/Berlin' };
  it.each<[string, { status?: number; body: unknown }[], Change[], Change]>([
    [
      'follows "automatic", which goes out again with its own time zone',
      [conflict(chosen, 2), { body: stored(berlin, 3) }, { body: stored({ ...berlin, ...tokyo }, 4) }],
      [berlin, berlin, tokyo],
      { time_zone_auto: true, ...tokyo },
    ],
    ['stays away when switching to "automatic" was not saved', [fails], [berlin], chosen],
  ])('the device’s time zone %s', async (_, [first, ...answers], sent, expected) => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored(chosen) }, { body: stored(chosen) }],
      'PUT settings': [() => answered.then(() => first!), ...answers],
    });
    await prefs.load();
    const saved = prefs.save(berlin);
    moveTo('Asia/Tokyo');
    await prefs.load();
    answer();
    expect(await saved).toBe(sent.length > 1);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { settings: Change }).settings)).toEqual(sent);
    expect(prefs.values).toMatchObject(expected);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject(expected);
  });

  interface Waiting {
    /** What the settings are when they load, first with the time zone of before, then with another one. */
    loads: Record<string, unknown>[];
    /** Chosen here while the save runs, before or after they load again. */
    before?: Change;
    after?: Change;
    /** To the save and to what follows it. */
    answers: { status?: number; body: unknown }[];
    sent: Change[];
  }
  it.each<[string, Waiting]>([
    [
      'the device’s, which gives way once it is sent',
      {
        loads: [{}, {}],
        answers: [{ body: stored(large, 2) }, conflict({ ...large, ...chosen }, 3)],
        sent: [large, tokyo],
      },
    ],
    [
      'the device’s, which gives way also after a third load',
      {
        loads: [{}, {}, {}],
        answers: [conflict(chosen, 2), { body: stored({ ...chosen, ...large }, 3) }],
        sent: [large, large],
      },
    ],
    [
      'one chosen here after that load, which stays',
      {
        loads: [{}, {}],
        after: athens,
        answers: [conflict(chosen, 2), { body: stored({ ...chosen, ...large }, 3) }, { body: stored(athens, 4) }],
        sent: [large, large, athens],
      },
    ],
    [
      'one chosen here before that load, which stays although the zone is automatic by then',
      {
        loads: [chosen, {}],
        before: cairo,
        answers: [
          conflict(chosen, 2),
          { body: stored({ ...chosen, ...large }, 3) },
          { body: stored({ ...chosen, ...cairo }, 4) },
        ],
        sent: [large, large, cairo],
      },
    ],
  ])(
    'takes a time zone that waits behind a save for what it is: %s',
    async (_, { loads, before, after, answers, sent }) => {
      const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
      const { calls } = mockApi({
        'GET settings': loads.map((json) => ({ body: stored(json) })),
        'PUT settings': [() => answered.then(() => answers[0]!), ...answers.slice(1)],
      });
      await prefs.load();
      prefs.set(large);
      if (before) prefs.set(before);
      moveTo('Asia/Tokyo');
      for (let i = 1; i < loads.length; i++) await prefs.load();
      if (after) prefs.set(after);
      answer();
      await prefs.settled();
      expect(calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { settings: Change }).settings)).toEqual(
        sent,
      );
      expect(prefs.values).toMatchObject({ ...chosen, ...before, ...after });
      expect(prefs.error).toBeNull();
    },
  );

  /** The time zone everywhere it shows: in the hub, on its settings page and for the apps. */
  const zones = () => [
    prefs.timeZone,
    prefs.values.time_zone,
    (JSON.parse(localStorage.getItem(KEY)!) as { time_zone: string }).time_zone,
  ];
  const elsewhere = Array(3).fill(chosen.time_zone);

  it('shows a time zone chosen on another device at once when the save the device’s waits behind tells of it', async () => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    let shown: string[] = [];
    mockApi({
      'GET settings': [{ body: stored() }, { body: stored() }],
      'PUT settings': [
        () => answered.then(() => conflict(chosen, 2)),
        () => {
          shown = zones();
          return { body: stored({ ...chosen, ...large }, 3) };
        },
      ],
    });
    await prefs.load();
    prefs.set(large);
    moveTo('Asia/Tokyo');
    await prefs.load();
    expect(prefs.timeZone).toBe('Asia/Tokyo');
    answer();
    await prefs.settled();
    expect(shown).toEqual(elsewhere);
    expect(prefs.values).toMatchObject({ ...chosen, ...large });
  });

  it.each([
    ['waits behind a save', large, [large, large]],
    ['is on its way', null, [tokyo]],
  ])('does so when the settings load while the device’s %s', async (_, change, sent) => {
    const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, ...(change ? [{ body: stored() }] : []), { body: stored(chosen, 2) }],
      'PUT settings': [() => answered.then(() => conflict(chosen, 2)), { body: stored({ ...chosen, ...change }, 3) }],
    });
    if (change) {
      await prefs.load();
      prefs.set(change);
    }
    moveTo('Asia/Tokyo');
    await prefs.load();
    expect(prefs.timeZone).toBe('Asia/Tokyo');
    await prefs.load();
    expect(zones()).toEqual(elsewhere);
    answer();
    await prefs.settled();
    expect(zones()).toEqual(elsewhere);
    expect(calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { settings: Change }).settings)).toEqual(sent);
  });

  it('reports the time zone again when another device has only changed something else meanwhile', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        conflict({ font_size: 'small' }, 2),
        { body: stored({ font_size: 'small', time_zone: 'Asia/Tokyo' }, 3) },
      ],
    });
    moveTo('Asia/Tokyo');
    await prefs.load();
    await prefs.settled();
    expect(calls.slice(1).map((c) => c.body)).toEqual([
      { version: 1, settings: { time_zone: 'Asia/Tokyo' } },
      { version: 2, settings: { time_zone: 'Asia/Tokyo' } },
    ]);
    expect(prefs.values).toMatchObject({ font_size: 'small', time_zone: 'Asia/Tokyo' });
  });

  it('sends a time zone again that is chosen here, whatever was chosen on another device meanwhile', async () => {
    const changes = [
      { time_zone_auto: false, time_zone: 'Asia/Tokyo' },
      { time_zone: 'Europe/Athens' },
      { time_zone_auto: true, time_zone: 'Asia/Tokyo' },
    ];
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        { body: stored({ time_zone: 'Asia/Tokyo' }, 2) },
        ...changes.flatMap((change, i) => [
          conflict({ time_zone: 'Europe/London' }, 3 * i + 3),
          conflict(chosen, 3 * i + 4),
          { body: stored({ ...chosen, ...change }, 3 * i + 5) },
        ]),
      ],
    });
    // The device's was reported before.
    moveTo('Asia/Tokyo');
    await prefs.load();
    await prefs.settled();
    for (const change of changes) {
      expect(await prefs.save(change)).toBe(true);
      expect(prefs.values).toMatchObject(change);
    }
    expect(calls.slice(2).map((c) => c.body)).toEqual(
      changes.flatMap((settings, i) => [2, 3, 4].map((version) => ({ version: 3 * i + version, settings }))),
    );
  });

  it('waits for a save that runs before it loads the settings for the new time zone', async () => {
    let answer = (): void => {};
    const large = { font_size: 'large' };
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored(large, 2) }],
      'PUT settings': [
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored(large, 2) });
          }),
        { body: stored({ ...large, time_zone: 'America/New_York' }, 3) },
      ],
    });
    await prefs.load();
    prefs.set({ font_size: 'large' });
    moveTo('Asia/Tokyo');
    await showTab();
    // Further on already: that one counts.
    moveTo('America/New_York');
    await showTab();
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
    answer();
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    await prefs.settled();
    expect(calls.slice(2).map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['PUT', { version: 2, settings: { time_zone: 'America/New_York' } }],
    ]);
    expect(prefs.values).toMatchObject({ ...large, time_zone: 'America/New_York' });
  });

  it.each([
    ['reports the new time zone too', { font_size: 'large' }, [{ version: 2, settings: { time_zone: 'Asia/Tokyo' } }]],
    ['reports none once another one is chosen', { time_zone_auto: false, time_zone: 'Europe/Athens' }, []],
  ])('%s when a save meanwhile counts over the settings that load for it', async (_, change, reports) => {
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [
        { body: stored() },
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored() });
          }),
      ],
      'PUT settings': [{ body: stored(change, 2) }, { body: stored({ ...change, time_zone: 'Asia/Tokyo' }, 3) }],
    });
    await prefs.load();
    moveTo('Asia/Tokyo');
    await showTab();
    expect(await prefs.save(change as Partial<Settings>)).toBe(true);
    answer();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PUT', ...reports.map(() => 'PUT')]);
    expect(calls.slice(3).map((c) => c.body)).toEqual(reports);
    expect(prefs.values).toMatchObject({ time_zone: 'Asia/Tokyo', ...change });
  });

  it('asks for nothing for the next account when a sign-out came while it waited for a save', async () => {
    let answer = (): void => {};
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored({ time_zone: 'America/New_York' }, 7) }],
      'PUT settings': [
        () =>
          new Promise<{ body: unknown }>((resolve) => {
            answer = () => resolve({ body: stored({ font_size: 'large' }, 2) });
          }),
      ],
    });
    await prefs.load();
    prefs.set({ font_size: 'large' });
    moveTo('Asia/Tokyo');
    await showTab();
    prefs.reset();
    moveTo('America/New_York');
    await prefs.load();
    // Further on already: that is for the next time the tab is shown.
    moveTo('Asia/Tokyo');
    answer();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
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

  it('keeps a value changed again when the answer to the save before it arrives', async () => {
    const answers: (() => void)[] = [];
    const later = (json: Record<string, unknown>, version: number) => () =>
      new Promise<{ body: unknown }>((resolve) => answers.push(() => resolve({ body: stored(json, version) })));
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [later({ font_size: 'large' }, 2), later({ font_size: 'small' }, 3)],
    });
    await prefs.load();
    prefs.set({ font_size: 'large' });
    prefs.set({ font_size: 'small' });
    answers[0]!();
    // The first one is stored, the second on its way: the page shows the second all along.
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(prefs.version).toBe(2);
    expect(prefs.values.font_size).toBe('small');
    answers[1]!();
    await prefs.settled();
    expect(prefs.values.font_size).toBe('small');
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

describe('settings that another tab saved', () => {
  const tokyo = { time_zone: 'Asia/Tokyo' };
  const large = { font_size: 'large' };
  const dark = { mode: 'dark' };
  const fails = { status: 500, body: { error: 'internal' } };

  /** An answer that the test gives when it likes. */
  function later() {
    const { promise, resolve: answer } = Promise.withResolvers<{ body: unknown }>();
    return { reply: () => promise, answer };
  }
  /** What has its answer has taken effect; what hangs still does. */
  const rest = () => new Promise((resolve) => setTimeout(resolve, 5));
  const methods = (calls: Call[]) => calls.map((c) => c.method);

  afterEach(() => prefs.onSaved(() => {}));

  it('are told of once each, when the server has stored them, and nothing else is', async () => {
    const saved = vi.fn();
    prefs.onSaved(saved);
    const last = later();
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [
        { body: stored(large, 2) },
        { status: 409, body: { error: 'version_conflict', ...stored({ ...large, ...dark }, 3) } },
        { body: stored({ ...large, ...dark, density: 'compact' }, 4) },
        fails,
        last.reply,
      ],
    });
    // A guest's stay in the browser, and loading them is no change.
    prefs.set({ density: 'comfortable' });
    prefs.reset();
    await prefs.load();
    expect(saved).not.toHaveBeenCalled();
    await prefs.save({ font_size: 'large' });
    expect(saved).toHaveBeenCalledTimes(1);
    // The first attempt met a newer state.
    await prefs.save({ density: 'compact' });
    expect(saved).toHaveBeenCalledTimes(2);
    expect(await prefs.save({ density: 'normal' })).toBe(false);
    expect(saved).toHaveBeenCalledTimes(2);
    // Signed out before the answer.
    prefs.set({ undo_delay: 10 });
    prefs.reset();
    last.answer({ body: stored({ undo_delay: 10 }, 5) });
    await rest();
    expect(saved).toHaveBeenCalledTimes(2);
  });

  it('are not told of when nothing is left to save after a newer state', async () => {
    const saved = vi.fn();
    prefs.onSaved(saved);
    moveTo('Asia/Tokyo');
    const chosen = stored({ time_zone_auto: false, time_zone: 'America/New_York' }, 2);
    mockApi({
      'GET settings': [{ body: stored() }],
      'PUT settings': [{ status: 409, body: { error: 'version_conflict', ...chosen } }],
    });
    await prefs.load();
    await prefs.settled();
    expect([prefs.timeZone, prefs.version, saved.mock.calls]).toEqual(['America/New_York', 2, []]);
  });

  it('show here like changed ones, without a word', async () => {
    const theirs = { ...dark, ...large, lang: 'de', region: 'DE', number_format: "1'234.56" };
    const known = stored(theirs, 2);
    mockApi({ 'GET settings': [{ body: stored() }, { body: known }] });
    await prefs.load();
    await prefs.follow();
    expect(prefs.values).toEqual({ ...RESET0, ...knownSettings(known.settings) });
    expect([prefs.lang, prefs.formats.date_format, prefs.formats.time_format]).toEqual(['de', 'de', '24h']);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toMatchObject({ theme: 'dark', language: 'de', region: 'DE' });
    expect([prefs.error, ui.toast]).toEqual([null, null]);
  });

  it('are only read here, and the time zone goes out as ever when the tab is shown', async () => {
    const { calls } = mockApi({
      // Never saved (a restored backup): the first load would send the browser's region too.
      'GET settings': [{ body: stored() }, { body: stored(tokyo, 0) }, { body: stored(tokyo, 2) }],
      'PUT settings': [{ body: stored({}, 3) }],
    });
    await prefs.load();
    await prefs.follow();
    await rest();
    expect(methods(calls)).toEqual(['GET', 'GET']);
    expect([prefs.values.time_zone, prefs.timeZone, prefs.values.region]).toEqual([
      'Asia/Tokyo',
      'Europe/Berlin',
      null,
    ]);
    await showTab();
    expect(calls.slice(2).map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['PUT', { version: 2, settings: { time_zone: 'Europe/Berlin' } }],
    ]);
  });

  it.each([
    ['they are read', false],
    ['they wait for a save', true],
  ])('are read once and followed by the time zone when the tab is shown while %s', async (_, saving) => {
    const [save, read] = [later(), later()];
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, read.reply],
      'PUT settings': [...(saving ? [save.reply] : []), { body: stored(dark, 4) }],
    });
    await prefs.load();
    if (saving) prefs.set({ font_size: 'large' });
    // With the save the tab looks at the zone first, and as far as that answer tells the hub has the right one.
    const both = saving ? [showTab(), prefs.follow()] : [prefs.follow(), showTab()];
    await rest();
    save.answer({ body: stored(large, 2) });
    await rest();
    read.answer({ body: stored({ ...dark, ...tokyo }, 3) });
    await Promise.all(both);
    await prefs.settled();
    expect(calls.slice(saving ? 2 : 1).map((c) => [c.method, c.body])).toEqual([
      ['GET', undefined],
      ['PUT', { version: 3, settings: { time_zone: 'Europe/Berlin' } }],
    ]);
    expect(prefs.values.mode).toBe('dark');
  });

  it.each([
    ['are followed by the time zone too when the tab is shown', true],
    ['are only read when it is not', false],
  ])('%s and a save here counts over what was read', async (_, shown) => {
    const theirs = { ...dark, ...tokyo };
    const read = later();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, read.reply],
      'PUT settings': [
        { status: 409, body: { error: 'version_conflict', ...stored(theirs, 2) } },
        { body: stored({ ...theirs, ...large }, 3) },
        { body: stored({ ...dark, ...large }, 4) },
      ],
    });
    await prefs.load();
    const following = prefs.follow();
    await rest();
    expect(await prefs.save({ font_size: 'large' })).toBe(true);
    if (shown) await showTab();
    read.answer({ body: stored(theirs, 2) });
    await following;
    await prefs.settled();
    expect(calls.slice(2).map((c) => [c.method, c.body])).toEqual([
      ['PUT', { version: 1, settings: large }],
      ['PUT', { version: 2, settings: large }],
      ...(shown ? [['PUT', { version: 3, settings: { time_zone: 'Europe/Berlin' } }]] : []),
    ]);
    expect(prefs.values).toMatchObject({ ...theirs, ...large, ...(shown ? { time_zone: 'Europe/Berlin' } : {}) });
  });

  it('wait for a save that runs: its answer may be from before', async () => {
    const save = later();
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, { body: stored({ ...large, ...dark }, 3) }],
      'PUT settings': [save.reply],
    });
    await prefs.load();
    const saved = prefs.save({ font_size: 'large' });
    const following = prefs.follow();
    await rest();
    expect(methods(calls)).toEqual(['GET', 'PUT']);
    save.answer({ body: stored(large, 2) });
    expect(await saved).toBe(true);
    await following;
    expect(methods(calls)).toEqual(['GET', 'PUT', 'GET']);
    expect(prefs.values).toMatchObject({ ...large, ...dark });
    expect(prefs.version).toBe(3);
  });

  it('wait for a load that runs and what it reports: its answer may be from before too', async () => {
    const first = later();
    moveTo('Asia/Tokyo');
    const { calls } = mockApi({
      'GET settings': [first.reply, { body: stored({ ...tokyo, ...dark }, 3) }],
      'PUT settings': [{ body: stored(tokyo, 2) }],
    });
    const loading = prefs.load();
    const following = prefs.follow();
    first.answer({ body: stored() });
    await loading;
    await following;
    expect(methods(calls)).toEqual(['GET', 'PUT', 'GET']);
    expect(prefs.values).toMatchObject({ ...tokyo, ...dark });
  });

  it('are read once for all of them, and once more for those told of meanwhile', async () => {
    const [first, second] = [later(), later()];
    const { calls } = mockApi({ 'GET settings': [{ body: stored() }, first.reply, second.reply] });
    await prefs.load();
    const told = [prefs.follow(), prefs.follow()];
    await rest();
    told.push(prefs.follow());
    await rest();
    told.push(prefs.follow());
    await rest();
    expect(calls).toHaveLength(2);
    first.answer({ body: stored(dark, 2) });
    await rest();
    expect([calls.length, prefs.values.mode]).toEqual([3, 'dark']);
    second.answer({ body: stored({ mode: 'light' }, 3) });
    await Promise.all(told);
    expect([calls.length, prefs.values.mode]).toEqual([3, 'light']);
  });

  it.each([
    ['the settings', false],
    ['the save', true],
  ])('leave a change made here meanwhile, which goes out at once: %s answered first', async (_, saveFirst) => {
    const [read, save] = [later(), later()];
    const { calls } = mockApi({
      'GET settings': [{ body: stored() }, read.reply],
      'PUT settings': [save.reply],
    });
    await prefs.load();
    const following = prefs.follow();
    await rest();
    const saved = prefs.save({ font_size: 'large' });
    const answers = [
      () => read.answer({ body: stored(dark, 2) }),
      () => save.answer({ body: stored({ ...dark, ...large }, 3) }),
    ];
    for (const answer of saveFirst ? answers.reverse() : answers) {
      answer();
      await rest();
      expect(prefs.values).toMatchObject({ ...dark, ...large });
    }
    await following;
    expect([await saved, prefs.version]).toEqual([true, 3]);
    expect(calls.slice(2).map((c) => c.body)).toEqual([{ version: 1, settings: large }]);
  });

  it('are not read for the next account when a sign-out came first, and that one follows its own at once', async () => {
    const [save, read] = [later(), later()];
    const { calls } = mockApi({
      'GET settings': [
        { body: stored() },
        { body: stored({}, 7) },
        { body: stored(dark, 8) },
        read.reply,
        { body: stored({}, 1) },
      ],
      'PUT settings': [save.reply],
    });
    await prefs.load();
    prefs.set({ font_size: 'large' });
    const waiting = prefs.follow();
    await rest();
    prefs.reset();
    await prefs.load();
    // The save of the account before still hangs.
    await prefs.follow();
    expect([methods(calls), prefs.values.mode]).toEqual([['GET', 'PUT', 'GET', 'GET'], 'dark']);
    save.answer({ body: stored(large, 2) });
    await waiting;
    expect(calls).toHaveLength(4);
    // Signed out while they are read: the answer changes nothing any more.
    const reading = prefs.follow();
    await rest();
    prefs.reset();
    await prefs.load();
    read.answer({ body: stored({ density: 'compact' }, 9) });
    await reading;
    expect([calls.length, prefs.version, prefs.values.density]).toEqual([6, 1, 'normal']);
  });

  it('are not read for guests or without the account’s settings', async () => {
    const { calls } = mockApi({ 'GET settings': [fails] });
    await prefs.follow();
    await expect(prefs.load()).rejects.toThrow();
    await prefs.follow();
    expect(calls).toHaveLength(1);
  });

  it('leave everything as it is when they do not load, and are read the next time', async () => {
    mockApi({ 'GET settings': [{ body: stored(large) }, fails, { body: stored({ ...large, ...dark }, 2) }] });
    await prefs.load();
    // Everyone who waits for them hears of it.
    expect(await Promise.all([prefs.follow(), prefs.follow()])).toEqual([false, false]);
    expect([prefs.remote, prefs.values.font_size, prefs.error, ui.toast]).toEqual([true, 'large', null, null]);
    expect(await prefs.follow()).toBe(true);
    expect(prefs.values).toMatchObject({ ...large, ...dark });
  });
});

describe('the account that settings belong to', () => {
  const large = { font_size: 'large' };
  const mismatch = { status: 409, body: { error: 'account_mismatch' } };
  /** `GET settings` of an account, as the hub answers it. */
  const of = (id: string, json: Record<string, unknown> = {}, version = 1) => ({ id, ...stored(json, version) });
  /** An answer that the test gives when it likes. */
  function later() {
    const { promise, resolve: answer } = Promise.withResolvers<{ status?: number; body: unknown }>();
    return { reply: () => promise, answer };
  }
  const rest = () => new Promise((resolve) => setTimeout(resolve, 5));
  /** What was sent, and in whose name. */
  const asked = (calls: Call[]) => calls.map((c) => (c.body ? [c.method, c.account, c.body] : [c.method, c.account]));

  /** Whose account the page shows, once it knows. */
  let shown: string | undefined;
  /** The settings and the page are not the same person's. */
  const mismatched = vi.fn();
  /** The hub has refused a request in the name of the account the page shows. */
  const refused = vi.fn();
  beforeEach(() => {
    shown = 'alex';
    mismatched.mockReset();
    refused.mockReset();
    prefs.onMismatch(() => shown, mismatched);
    connectAccount({ id: () => shown, refused });
  });
  afterEach(() => {
    prefs.onMismatch(
      () => undefined,
      () => {},
    );
    connectAccount(null);
  });

  it('is named with every change, also again and before the page knows whose it shows', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: of('robin', { lang: 'de' }) }, { body: of('alex') }],
      'PUT settings': [
        { status: 409, body: { error: 'version_conflict', ...stored(large, 2) } },
        { body: of('alex', { ...large, mode: 'dark' }, 3) },
      ],
    });
    // Someone else was signed in here before, and has signed out.
    shown = 'robin';
    await prefs.load();
    prefs.reset();
    calls.length = 0;
    shown = undefined;
    const loading = prefs.load();
    // Chosen at the sign-in while the settings load: it is for whoever signs in there.
    const saved = prefs.save({ mode: 'dark' });
    await loading;
    expect(await saved).toBe(true);
    // Reading asks for whoever is signed in: the answer says who that is.
    expect(asked(calls)).toEqual([
      ['GET', null],
      ['PUT', 'alex', { version: 1, settings: { mode: 'dark' } }],
      ['PUT', 'alex', { version: 2, settings: { mode: 'dark' } }],
    ]);
    expect([mismatched.mock.calls, refused.mock.calls]).toEqual([[], []]);
  });

  it.each<[string, { status?: number; body: unknown }[], Record<string, unknown>]>([
    ['at once', [mismatch], {}],
    ['after a conflict', [{ status: 409, body: { error: 'version_conflict', ...stored(large, 2) } }, mismatch], large],
  ])('has a change refused %s once it is not signed in any more, with all that waits', async (_, answers, before) => {
    const first = later();
    const { calls } = mockApi({
      'GET settings': [{ body: of('alex') }],
      'PUT settings': [first.reply, ...answers.slice(1)],
    });
    await prefs.load();
    const saves = [prefs.save({ mode: 'dark' }), prefs.save({ density: 'compact' }), prefs.save({ mode: 'light' })];
    first.answer(answers[0]!);
    expect(await Promise.all(saves)).toEqual([false, false, false]);
    await rest();
    expect(
      asked(calls)
        .slice(1)
        .map(([method]) => method),
    ).toEqual(answers.map(() => 'PUT'));
    // As before it, and nobody is told that it failed: whoever looks at the page next is someone else.
    expect(prefs.values).toEqual({ ...RESET0, ...before });
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toMatchObject({ theme: 'system', density: 'normal' });
    expect([prefs.error, ui.toast]).toEqual([null, null]);
    // The page hears of it once, from the request.
    expect([mismatched.mock.calls.length, refused.mock.calls.length]).toEqual([0, 1]);
  });

  it('has the time zone refused too that this device reports by itself', async () => {
    moveTo('Asia/Tokyo');
    const { calls } = mockApi({ 'GET settings': [{ body: of('alex') }], 'PUT settings': [mismatch] });
    await prefs.load();
    await prefs.settled();
    expect(asked(calls).slice(1)).toEqual([['PUT', 'alex', { version: 1, settings: { time_zone: 'Asia/Tokyo' } }]]);
    expect([prefs.values.time_zone, prefs.error]).toEqual([RESET0.time_zone, null]);
    expect([mismatched.mock.calls.length, refused.mock.calls.length]).toEqual([0, 1]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['load again', () => prefs.load()],
    ['are read for another tab', () => prefs.follow()],
    [
      'load for the new time zone of the device',
      () => {
        moveTo('Asia/Tokyo');
        return showTab();
      },
    ],
  ])('takes its changes along when someone else’s settings %s', async (_, read) => {
    const saved = vi.fn();
    prefs.onSaved(saved);
    const [theirs, save] = [later(), later()];
    const robins = { lang: 'de', time_zone_auto: false, time_zone: 'America/New_York' };
    const { calls } = mockApi({
      'GET settings': [{ body: of('alex', large) }, theirs.reply],
      'PUT settings': [save.reply, { body: of('robin', { ...robins, density: 'compact' }, 2) }],
    });
    await prefs.load();
    const reading = read();
    await rest();
    // One on its way, one behind it.
    const saves = [prefs.save({ mode: 'dark' }), prefs.save({ undo_delay: 10 })];
    shown = 'robin';
    theirs.answer({ body: of('robin', robins) });
    await reading;
    await rest();
    expect(prefs.values).toEqual({ ...RESET0, ...robins });
    // Stored before Robin signed in; the answer says nothing about their settings.
    save.answer({ body: of('alex', { ...large, mode: 'dark' }, 2) });
    expect(await Promise.all(saves)).toEqual([false, false]);
    await rest();
    expect([prefs.values, prefs.version, prefs.error]).toEqual([{ ...RESET0, ...robins }, 1, null]);
    expect(calls).toHaveLength(3);
    expect(saved).not.toHaveBeenCalled();
    // From now on Robin's.
    expect(await prefs.save({ density: 'compact' })).toBe(true);
    expect(asked(calls).at(-1)).toEqual(['PUT', 'robin', { version: 1, settings: { density: 'compact' } }]);
    prefs.onSaved(() => {});
  });

  it('counts before a save that was confirmed meanwhile', async () => {
    const theirs = later();
    mockApi({
      'GET settings': [{ body: of('alex') }, theirs.reply],
      'PUT settings': [{ body: of('alex', { mode: 'dark' }, 2) }],
    });
    await prefs.load();
    const reading = prefs.follow();
    await rest();
    expect(await prefs.save({ mode: 'dark' })).toBe(true);
    shown = 'robin';
    theirs.answer({ body: of('robin', large, 5) });
    await reading;
    expect([prefs.values, prefs.version]).toEqual([{ ...RESET0, ...large }, 5]);
  });

  it('keeps everything here until the page shows the same one', async () => {
    const { calls } = mockApi({
      'GET settings': [{ body: of('alex', large) }, { body: of('robin') }],
      'PUT settings': [{ body: of('robin', { mode: 'dark' }, 2) }],
    });
    // Robin has signed in between the two answers.
    shown = 'robin';
    const early = prefs.load();
    const chosen = prefs.save({ mode: 'dark' });
    await early;
    expect([await chosen, prefs.values.mode, mismatched.mock.calls.length]).toEqual([false, null, 1]);
    expect(await prefs.save({ mode: 'dark' })).toBe(false);
    expect([prefs.values.mode, prefs.error, mismatched.mock.calls.length]).toEqual([null, null, 2]);
    expect(asked(calls)).toEqual([['GET', null]]);
    await prefs.follow();
    expect([prefs.values.font_size, prefs.mismatched]).toEqual([RESET0.font_size, false]);
    expect(await prefs.save({ mode: 'dark' })).toBe(true);
    expect(asked(calls).slice(1)).toEqual([
      ['GET', null],
      ['PUT', 'robin', { version: 1, settings: { mode: 'dark' } }],
    ]);
    expect(refused).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ['in whose place they load', () => {}],
    ['who was signed in before', () => prefs.reset(false)],
  ])('does not take over, when it is new, the language and theme of someone %s', async (_, leave) => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-GB']);
    const { calls } = mockApi({
      'GET settings': [{ body: of('alex', { mode: 'dark', lang: 'de' }) }, { body: of('robin', {}, 0) }],
      'PUT settings': [{ body: of('robin', { region: 'GB' }) }],
    });
    await prefs.load();
    shown = 'robin';
    leave();
    await prefs.load();
    await prefs.settled();
    const formats = { date_format: null, time_format: null, week_start: null, number_format: null };
    expect(asked(calls).slice(2)).toEqual([['PUT', 'robin', { version: 0, settings: { ...formats, region: 'GB' } }]]);
    expect([prefs.values.mode, prefs.values.lang]).toEqual([null, RESET0.lang]);
  });

  it('is still read for another tab when it takes the place of someone else meanwhile', async () => {
    const theirs = later();
    const { calls } = mockApi({
      'GET settings': [
        { body: of('alex') },
        theirs.reply,
        { body: of('robin', large, 2) },
        { body: of('robin', {}, 3) },
      ],
    });
    await prefs.load();
    const loading = prefs.load();
    const following = prefs.follow();
    shown = 'robin';
    theirs.answer({ body: of('robin') });
    await Promise.all([loading, following]);
    expect([calls.length, prefs.values.font_size]).toEqual([3, 'large']);
    // And so is the next one.
    await prefs.follow();
    expect([calls.length, prefs.version]).toEqual([4, 3]);
  });
});
