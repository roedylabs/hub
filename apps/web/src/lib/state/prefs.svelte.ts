/**
 * State module `prefs`: the account's settings with the names and values the
 * server stores (`GET`/`PUT settings`: colour scheme, font size,
 * density, animations, language, region, time zone, formats, confirmations,
 * undo delay, keyboard shortcuts, developer mode, and the delivery of
 * notifications – email digest and quiet hours; `RESET0` holds the
 * defaults, the choices come from `@roedy/ui`'s `prefs.ts`). There is no
 * accent to choose: every area has its fixed colour (`#lib/area.ts`).
 *
 * After sign-in `load()` loads `GET settings`. `set()` changes locally at once
 * and sends only the changed fields with the version via `PUT settings`; at
 * most one request runs, further changes collect until then. On
 * 409 `version_conflict` the own change is applied to the supplied state and
 * goes out again; only the automatic time zone does not when another device
 * has chosen one meanwhile. Guests (without `load()`) change only in the
 * browser.
 *
 * `lang` is also the UI language: Paraglide reads it here
 * (`overwriteGetLocale`); guests start with the device language
 * (`deviceLang()`), a new account takes it over on the first load, together
 * with the region of the browser's language tag. While the time zone is
 * automatic, `load()` reports the device's zone when it differs, so that the
 * hub's mails and the apps' backends use it; when the device changes its zone
 * while the app is open, or the hub still has another one, the settings load
 * again as soon as the tab is shown or the connection is back
 * (`followZone()`). A new region resets the four formats to "Automatic"
 * (`null`), as the server does. Every change also goes to the shared
 * preferences (`#lib/shared-prefs.ts`) that the apps read, and to `@roedy/ui`
 * (`connectSettings`).
 *
 * The hub's other open tabs take over what one of them saves: `onSaved()`
 * tells of every change the server stored, and a tab that hears of one reads
 * the settings again (`follow()`). `account.ts` connects the two. What the
 * hub itself writes – names, notifications, logs – comes in the language that
 * is stored, with `system` in the browser's as the hub last heard of it:
 * `onNewLanguage()` tells once that is another one, wherever it was chosen.
 *
 * What is changed here belongs to the account whose settings these are, and
 * goes out in its name only. If another tab has signed in someone else by
 * then, the hub refuses it (409 `account_mismatch`): it goes back, with all
 * that waits behind it and without an error, while the tab catches up
 * (`account.ts`). `onMismatch()` has the settings and the account read again
 * when they are not the same person's; until they are, nothing goes out
 * (`mismatched`). Settings that load for another account than the one before
 * take its place, with nothing left of that one.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/state/prefs.svelte.ts`) with
 * the hub's settings: Mail's own (list design, swipe gestures, external
 * content, start page, notifications) stay with Mail; without a choice the
 * colour scheme follows the system.
 */
import {
  api,
  type ApiError,
  browserLang,
  connectSettings,
  DATE_FORMATS,
  DEFAULT_PREFS,
  deviceZone,
  effectiveZone,
  isApiError,
  isRecord,
  knownPrefs,
  MODES,
  NUMBER_FORMATS,
  regionOfTag,
  resolveFormats,
  textLang,
  TIME_FORMATS,
  WEEK_STARTS,
  type DateFormat,
  type Density,
  type FontSize,
  type Formats,
  type ModeName,
  type NumberFormat,
  type Region,
  type TimeFormat,
  type UndoDelay,
  type WeekStart,
} from '@roedy/ui';
import { deviceLang, guestPrefs, type Lang } from '#lib/locale.ts';
import { baseLocale, isLocale, overwriteGetLocale } from '#lib/paraglide/runtime.js';
import { sharedPrefsOf, trimSharedPrefs, writeSharedPrefs } from '#lib/shared-prefs.ts';

/** Language setting: a UI language or `system` (follows the browser, `browserLang()`). */
export type LangChoice = Lang | 'system';

/** How notifications by email arrive: each on its own, or as a digest daily or on Mondays at 07:00. */
export type EmailDigest = 'instant' | 'daily' | 'weekly';
export const EMAIL_DIGESTS: readonly EmailDigest[] = ['instant', 'daily', 'weekly'];

export interface Settings {
  /** `null`: no choice yet, the system's color scheme applies. */
  mode: ModeName | null;
  font_size: FontSize;
  density: Density;
  animations: boolean;
  lang: LangChoice;
  /** `null`: not set (the formats follow the language). */
  region: Region | null;
  time_zone_auto: boolean;
  /** IANA name; while `time_zone_auto` the device's, as last reported. */
  time_zone: string;
  /** `null`: automatic (the region's, without one the language's; `resolveFormats`). */
  date_format: DateFormat | null;
  time_format: TimeFormat | null;
  week_start: WeekStart | null;
  number_format: NumberFormat | null;
  confirm_delete: boolean;
  undo_delay: UndoDelay;
  shortcuts: boolean;
  developer: boolean;
  /** Notifications by email (Account › Notifications). */
  email_digest: EmailDigest;
  /** No email and push (but security) from `quiet_from` to `quiet_to` in the account's time zone. */
  quiet_hours: boolean;
  /** `HH:MM`; the notifications page offers `QUIET_FROM` and `QUIET_TO`. */
  quiet_from: string;
  quiet_to: string;
  /** On weekends quiet only at night or the whole day. */
  quiet_weekend: QuietWeekend;
  /** The bell on: off, nothing shows there (security notices neither). */
  bell: boolean;
  /** Paused until then (RFC 3339): no email or push but security; `null`: not paused. */
  pause_until: string | null;
}

/** Quiet hours on weekends. */
export type QuietWeekend = 'night' | 'day';
/** The starts and ends of the quiet hours to choose from. */
export const QUIET_FROM = ['20:00', '21:00', '22:00', '23:00'] as const;
export const QUIET_TO = ['06:00', '07:00', '08:00', '09:00'] as const;
/** A time of day as the server stores it (`HH:MM`). */
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The four formats; `null` in `Settings` means automatic. */
export const FORMAT_KEYS = [
  'date_format',
  'time_format',
  'week_start',
  'number_format',
] as const satisfies readonly (keyof Formats)[];

/** Defaults like the server without a stored row. */
export const RESET0: Readonly<Settings> = Object.freeze({
  mode: null,
  font_size: DEFAULT_PREFS.font_size,
  density: DEFAULT_PREFS.density,
  animations: DEFAULT_PREFS.animations,
  lang: 'en',
  region: null,
  time_zone_auto: DEFAULT_PREFS.time_zone_auto,
  time_zone: DEFAULT_PREFS.time_zone,
  date_format: null,
  time_format: null,
  week_start: null,
  number_format: null,
  confirm_delete: DEFAULT_PREFS.confirm_delete,
  undo_delay: DEFAULT_PREFS.undo_delay,
  shortcuts: DEFAULT_PREFS.shortcuts,
  developer: DEFAULT_PREFS.developer,
  email_digest: 'daily',
  quiet_hours: false,
  quiet_from: '22:00',
  quiet_to: '07:00',
  quiet_weekend: 'night',
  bell: true,
  pause_until: null,
});

/** Choices of the formats, for `knownSettings`. */
const FORMAT_CHOICES: Readonly<Record<(typeof FORMAT_KEYS)[number], readonly string[]>> = {
  date_format: DATE_FORMATS,
  time_format: TIME_FORMATS,
  week_start: WEEK_STARTS,
  number_format: NUMBER_FORMATS,
};

/** Drops values the hub does not offer (they keep the default). */
export function knownSettings(settings: Partial<Record<keyof Settings, unknown>>): Partial<Settings> {
  const { mode, lang } = settings;
  // The fields with the same names and values as the shared settings of the apps.
  const shared = knownPrefs(settings);
  const known: Partial<Settings> = {};
  for (const key of [
    'font_size',
    'density',
    'animations',
    'region',
    'time_zone_auto',
    'time_zone',
    'confirm_delete',
    'undo_delay',
    'shortcuts',
    'developer',
  ] as const) {
    if (key in shared) (known as Record<string, unknown>)[key] = shared[key];
  }
  for (const key of FORMAT_KEYS) {
    const value = settings[key];
    if (value === null || (typeof value === 'string' && FORMAT_CHOICES[key].includes(value))) {
      (known as Record<string, unknown>)[key] = value;
    }
  }
  if (mode === null || MODES.includes(mode as ModeName)) known.mode = mode as ModeName | null;
  if (lang === 'system' || (typeof lang === 'string' && isLocale(lang))) known.lang = lang;
  const { email_digest, quiet_hours, quiet_from, quiet_to, quiet_weekend, bell, pause_until } = settings;
  if (EMAIL_DIGESTS.includes(email_digest as EmailDigest)) known.email_digest = email_digest as EmailDigest;
  if (typeof quiet_hours === 'boolean') known.quiet_hours = quiet_hours;
  // A stored time outside the choices (from before they were fixed) stays, so the page shows what applies; new
  // choices are among `QUIET_FROM` and `QUIET_TO`.
  if (typeof quiet_from === 'string' && CLOCK.test(quiet_from)) known.quiet_from = quiet_from;
  if (typeof quiet_to === 'string' && CLOCK.test(quiet_to)) known.quiet_to = quiet_to;
  if (quiet_weekend === 'night' || quiet_weekend === 'day') known.quiet_weekend = quiet_weekend;
  if (typeof bell === 'boolean') known.bell = bell;
  if (pause_until === null || (typeof pause_until === 'string' && !Number.isNaN(Date.parse(pause_until))))
    known.pause_until = pause_until;
  return known;
}

/** Response of `GET`/`PUT settings`; the body of 409 `version_conflict` has the same without `id`. */
export interface StoredSettings {
  /** The account they belong to. */
  id: string;
  version: number;
  settings: Settings;
}

/** Attempts per change on consecutive conflicts (afterwards it counts as failed). */
const MAX_CONFLICTS = 3;

/**
 * Defaults with the device language and what the shared preferences keep for the pages without sign-in (colour
 * scheme, font size, animations): guests, before loading, after sign-out.
 */
function fresh(): Settings {
  return { ...RESET0, ...guestPrefs(), lang: deviceLang() };
}

/** The browser's preferred language tag (`de-AT`). */
function browserTag(): string | undefined {
  if (!('navigator' in globalThis)) return undefined;
  return navigator.languages?.[0] ?? navigator.language;
}

export class Prefs {
  values = $state<Settings>(fresh());
  version = $state(0);
  /** Account settings loaded; before that (and for guests) only local. */
  remote = $state(false);
  /** Loading the account finished, also failed (then without `remote`): from here on the values apply. */
  loaded = $state(false);
  /** The newest `load()` runs: what is changed meanwhile waits in `#pending` for the account's settings. */
  loading = $state(false);
  /** Language of the browser for `system`; follows its changes (`languagechange`). */
  #browserLang = $state<Lang>(browserLang());

  /** Language of the browser (what `system` shows), e.g. for "Browser: English". */
  get browserLang(): Lang {
    return this.#browserLang;
  }

  /**
   * UI language: own `$derived` so that texts are only recreated on a change, not on every new state of `values`;
   * `system` is the browser's, an unknown value counts as the base language.
   */
  readonly lang: Lang = $derived(
    this.values.lang === 'system' ? this.#browserLang : isLocale(this.values.lang) ? this.values.lang : baseLocale,
  );
  /** The formats that apply: the chosen ones, "Automatic" resolved (region, without one the UI language). */
  readonly formats: Formats = $derived.by(() => {
    const auto = resolveFormats(this.values.region, this.lang);
    return {
      date_format: this.values.date_format ?? auto.date_format,
      time_format: this.values.time_format ?? auto.time_format,
      week_start: this.values.week_start ?? auto.week_start,
      number_format: this.values.number_format ?? auto.number_format,
    };
  });
  /**
   * The browser reports no change of its time zone. Counting up has `timeZone` ask it again: with each `followZone()` and
   * at the end of every load and save, also of one that failed (only an answer taken over replaces `values`).
   */
  #zoneChecks = $state(0);
  /** The time zone that applies: while automatic the device's. */
  readonly timeZone: string = $derived.by(() => {
    void this.#zoneChecks;
    return effectiveZone(this.values);
  });
  /** Last error on save; the affected fields are then reset. */
  error = $state<ApiError | Error | null>(null);
  constructor() {
    globalThis.addEventListener?.('languagechange', () => {
      this.#browserLang = browserLang();
      this.#hear();
    });
    globalThis.document?.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      this.#zoneFailures = 0;
      void this.followZone();
    });
  }

  /** Last state confirmed by the server. */
  #confirmed: Settings = fresh();
  /** Whose that is, as the server named the account with it. */
  #account: string | undefined;
  /** Changed, but not sent yet. */
  #pending: Partial<Settings> = {};
  /** Currently in flight. */
  #inflight: Partial<Settings> | null = null;
  #idle: Promise<void> = Promise.resolve();
  /** Counts the accounts (`#leave`); responses from an earlier generation (e.g. before sign-out) expire. */
  #generation = 0;
  /** Counts `load()` and `reset()`: only the newest load counts, the answer of an earlier one may be older. */
  #loads = 0;
  /** The `save()`s and the `follow()` that wait for the newest load. */
  #waiting: (() => void)[] = [];
  /**
   * The load that runs or is about to also tells the server what this device knows: its time zone and, for a new
   * account, language, theme and region (`#load`). One for another tab only reads (`follow`), unless this tab is shown
   * meanwhile (`followZone`).
   */
  #reports = false;
  /** The `follow()` that waits for its turn: it reads for those that come meanwhile too, and tells them all (`read`). */
  #following: { read?: Promise<boolean> } | null = null;
  #saved: (() => void) | null = null;
  /** The account the page shows, once there is one, and what to do when these settings are not its (`onMismatch`). */
  #shown: () => string | undefined = () => undefined;
  #mismatch: (() => void) | null = null;
  /**
   * Language and theme here are those of the pages without sign-in, which a new account takes over (`#load`). Not once
   * an account's settings were there, nor when another tab has signed in the next account (`reset`).
   */
  #guest = true;
  /**
   * The device's time zone when the settings last loaded, not only for another tab: while the zone is automatic, `#load`
   * reported it then.
   */
  #loadedZone: string | undefined;
  /** How often saving that report failed in a row, since the tab was last shown. */
  #zoneFailures = 0;
  /** The time zone in `#pending`, or without one there in `#inflight`, is the device's (`#report`), not chosen here. */
  #zoneReported = false;
  /** Counts the values that went back because saving them failed; `error` only lasts until the next save (`save()`). */
  #reverts = 0;
  /** The language the hub writes in for this account, as far as it is known here; `null` until its settings are there. */
  #hubLang: Lang | null = null;
  /** That is another one by now, and nobody has been told (`onNewLanguage`). */
  #reworded = false;
  #newLanguage: (() => void) | null = null;

  /**
   * Loads the settings of the signed-in account. `signal` ends the request early (the setup's sign-in does not wait
   * longer than its deadline for settings it can do without). A change made meanwhile counts and goes out afterwards.
   * Called again while one runs, the newest counts, also when it fails.
   */
  load(signal?: AbortSignal): Promise<void> {
    return this.#start(true, signal);
  }

  async #start(reports: boolean, signal?: AbortSignal): Promise<void> {
    const run = ++this.#loads;
    this.loading = true;
    this.#reports = reports;
    try {
      await this.#load(run, signal);
    } finally {
      this.#zoneChecks++;
      if (run === this.#loads) {
        this.loaded = true;
        // Without the account's settings such a change stays in this browser; a later load does not send it.
        if (!this.remote) this.#pending = {};
        this.#endLoading();
      }
    }
  }

  async #load(run: number, signal?: AbortSignal): Promise<void> {
    const confirmed = this.#confirmed;
    const lang = this.#browserLang;
    // Of whoever is signed in: the answer says who that is.
    const stored = await api<StoredSettings>('GET', 'settings', undefined, {
      account: null,
      ...(signal ? { signal } : {}),
    });
    // Replaced by a newer load or a sign-out.
    if (run !== this.#loads) return;
    if (this.#account !== undefined && stored.id !== this.#account) {
      // Someone else has signed in since: what is on its way or waits is for the account before. This one gets what the
      // device knows as at the start, also when the settings were only read for another tab.
      this.#leave();
      this.#reports = true;
    } else if (this.#confirmed !== confirmed) {
      // A save was confirmed since this was sent and brought the whole state: this answer may be from before. Its version
      // does not tell: a restored backup takes the server back to an older one. What is to be reported goes by that state.
      if (this.#reports) this.#report();
      return;
    }
    // The language and theme as of now: one chosen while the settings loaded counts, not the one before.
    const guest = this.#guest ? { lang: this.values.lang, mode: this.values.mode } : null;
    // Changes queued behind a running save or made while this loaded stay: `#accept` lays them over the loaded state
    // and they still go out.
    this.#accept(stored, lang);
    this.#account = stored.id;
    this.#guest = false;
    this.remote = true;
    // Not those of the account the page shows, and what was changed while they loaded was changed under that one.
    if (this.mismatched) {
      this.#refuse();
      return;
    }
    this.#hear();
    // Only read, for another tab (`follow`). What was changed here meanwhile went out by itself: `remote` was set.
    if (!this.#reports) return;
    const patch: Partial<Settings> = {};
    // Not while a change is being saved: the region would reset a format in it.
    if (stored.version === 0 && !this.#inflight) {
      // Never saved (new account, such as an accepted invitation): it keeps the language and the theme it signed in
      // with and gets the browser's region.
      if (guest && guest.lang !== this.values.lang) patch.lang = guest.lang;
      if (guest && guest.mode !== this.values.mode) patch.mode = guest.mode;
      const region = regionOfTag(browserTag());
      if (region && this.values.region === null) patch.region = region;
    }
    this.#report(patch);
  }

  /** The end of a load that reports: sends `patch` and, while it is automatic, the time zone. */
  #report(patch: Partial<Settings> = {}): void {
    // The device's, so that mails and the apps' backends use it too.
    const zone = deviceZone();
    if (zone !== this.#loadedZone) this.#zoneFailures = 0;
    this.#loadedZone = zone;
    if (this.values.time_zone_auto && zone && zone !== this.values.time_zone) patch.time_zone = zone;
    // Also with nothing of its own: what was changed while this loaded goes out now. It stays on top: the browser's
    // region resets the formats, but not one chosen meanwhile. Neither does the device's time zone replace a chosen one.
    this.set({ ...patch, ...this.#pending }, !('time_zone' in this.#pending) || this.#zoneReported);
  }

  /**
   * The device may be in another time zone by now: called when the tab is shown again and when the connection is back.
   * The times follow at once (`timeZone`). While the zone is automatic the settings load again, and `#load` reports the
   * new one as at the start – not when "automatic" was switched off on another device meanwhile, which the fresh
   * settings tell. What is being saved comes first: the report would wait behind it and could be out of date by then. If
   * they do not load, nothing says so and the next call tries again.
   *
   * A report that failed goes out again too, with the connection only once: it may be the report itself that takes the
   * hub away for a moment, and each return would send the next. After that it waits for the tab.
   */
  async followZone(): Promise<void> {
    const generation = this.#generation;
    this.#zoneChecks++;
    await this.settled();
    if (generation !== this.#generation || !this.remote || !this.values.time_zone_auto) return;
    const zone = deviceZone();
    const reported = zone === this.#loadedZone;
    if (!zone || (reported && this.#zoneFailures > 1)) return;
    // Settings on their way show what the hub has: the report follows them, also when they are read for another tab.
    if (this.loading || this.#following) {
      this.#reports = true;
      return;
    }
    // The last load reported it, and the hub has it. It may have another one all the same: saving it failed, one chosen
    // here took its place and was not saved, or another device or tab reported its own.
    if (reported && zone === this.#confirmed.time_zone) return;
    await this.load().catch(() => {});
  }

  /**
   * Another tab of this browser saved settings: reads them again, and only reads. If it reported the device's time zone
   * too, that tab would hear of it in turn, and two tabs that see the device in different zones (a browser need not tell
   * the older one of a move) would take turns without end. This one reports its own when it is shown (`followZone`), and
   * then the other one only reads.
   *
   * What runs comes first. The answer to a save counts over this one's, although it may be from before the other tab's
   * change; a load may be from before it too, and has reports of its own to make. Called again before its turn, one read
   * is enough for all. If the settings do not load, nothing says so and what is there stays; the answer is `false` then.
   */
  follow(): Promise<boolean> {
    const turn = (this.#following ??= {});
    return (turn.read ??= this.#follow(turn));
  }

  async #follow(turn: object): Promise<boolean> {
    // Its turn stays when the load it waits for brings another account, but not after a sign-out.
    do {
      if (this.loading) await new Promise<void>((go) => this.#waiting.push(go));
      await this.settled();
    } while (turn === this.#following && (this.loading || this.#inflight));
    if (turn !== this.#following) return true;
    this.#following = null;
    if (!this.remote) return true;
    return this.#start(this.#reports).then(
      () => true,
      () => false,
    );
  }

  /** Callback after every change the server stored, not after a load: the time to tell the other tabs (`follow`). */
  onSaved(handler: () => void): void {
    this.#saved = handler;
  }

  /**
   * Callback once the hub writes in another language than before, by the settings it has: after a choice made here, not
   * before it is stored, when another tab or device has made one that shows here now, and with `system` when the browser
   * prefers another one, not before the hub has heard of it. Not for the first language of an account, nor for any other
   * setting.
   */
  onNewLanguage(handler: () => void): void {
    this.#newLanguage = handler;
  }

  /** The hub may write in another language than before, or has to hear of the one the browser prefers now. */
  #hear(): void {
    if (!this.remote) return;
    // With the settings it does.
    if (this.#confirmed.lang === 'system' && this.#hubLang !== this.#browserLang) void this.follow();
    // That is still on its way, or one chosen here: it tells once the hub has it, or not.
    if (!this.#reworded || this.#hubLang !== this.lang) return;
    this.#reworded = false;
    this.#newLanguage?.();
  }

  /**
   * `shown` names the account the page shows, once there is one. `handler` runs when these settings are another one's:
   * the time to read both again.
   */
  onMismatch(shown: () => string | undefined, handler: () => void): void {
    this.#shown = shown;
    this.#mismatch = handler;
  }

  /** These settings and the account the page shows are not the same person's: one of them is out of date. */
  get mismatched(): boolean {
    const shown = this.#shown();
    return shown !== undefined && this.#account !== undefined && shown !== this.#account;
  }

  /**
   * What was changed here is not for the account that is signed in now: it goes back, also what still waits, and nothing
   * of it is an error. Who is signed in and with which settings is read again; where the hub refused it, by the tab.
   */
  #refuse(): void {
    this.#pending = {};
    this.values = { ...this.#confirmed };
    this.#reverts++;
    this.share();
    if (this.mismatched) this.#mismatch?.();
  }

  /** The newest load is over, or a sign-out ended it. */
  #endLoading(): void {
    this.loading = false;
    this.#reports = false;
    for (const go of this.#waiting.splice(0)) go();
  }

  /** The account before is gone: nothing it changed goes out any more, and what is on its way for it does not count. */
  #leave(): void {
    this.#generation++;
    this.#inflight = null;
    this.#idle = Promise.resolve();
    this.#pending = {};
    this.#zoneFailures = 0;
    this.#hubLang = null;
    this.#reworded = false;
    this.error = null;
  }

  /**
   * Back to the defaults without server (e.g. after sign-out). `guest`: pages without sign-in follow, and a new account
   * that signs in there takes over their language and theme. Not when another tab has signed in the next account
   * already: here they are still those of the account before.
   */
  reset(guest = true): void {
    this.#leave();
    this.#loads++;
    this.values = fresh();
    this.version = 0;
    this.remote = false;
    this.loaded = false;
    this.#confirmed = fresh();
    this.#account = undefined;
    this.#guest = guest;
    this.#following = null;
    this.#endLoading();
    // The pages without sign-in keep only what they use (colour scheme, language, font size, animations).
    trimSharedPrefs();
  }

  /**
   * Changes settings; for signed-in accounts also on the server. A new region resets the formats to automatic.
   * `reported` is for `#report`: a time zone among them is the device's.
   */
  set(change: Partial<Settings>, reported = false): void {
    const patch: Partial<Settings> =
      'region' in change && change.region !== this.values.region
        ? { ...Object.fromEntries(FORMAT_KEYS.map((key) => [key, null])), ...change }
        : change;
    Object.assign(this.values, patch);
    this.share();
    if ('time_zone' in patch) this.#zoneReported = reported;
    if (!this.remote && !this.loading) return;
    this.#pending = { ...this.#pending, ...patch };
    // A running request then takes along what was added in the meantime, a running `load()` sends it at its end.
    if (this.remote && !this.#inflight) this.#idle = this.#flush();
  }

  /**
   * `set()` for a page that says "Saved": once every change made so far is sent (one made while the settings load,
   * after them) and answered, whether the server stored them all. `false` when a value went back meanwhile, this
   * change's or another one's; when the account's settings did not load, so that the change stays in this browser; and
   * after a sign-out in between, or once someone else is signed in.
   */
  async save(change: Partial<Settings>): Promise<boolean> {
    const generation = this.#generation;
    const reverts = this.#reverts;
    this.set(change);
    if (!this.remote && this.loading) await new Promise<void>((go) => this.#waiting.push(go));
    await this.settled();
    return this.remote && generation === this.#generation && reverts === this.#reverts;
  }

  /**
   * Waits until all changes are sent (for tests and before sign-out). Not for one that waits for the account's settings:
   * a load that hangs does not hold the sign-out. Nor, after a sign-out, for what the next account changes.
   */
  async settled(): Promise<void> {
    const generation = this.#generation;
    let idle: Promise<void>;
    do {
      idle = this.#idle;
      await idle;
    } while (idle !== this.#idle && generation === this.#generation);
  }

  /** The shared preferences for the apps and the pages without sign-in (`roedy.hub.prefs`). */
  share(): void {
    writeSharedPrefs(sharedPrefsOf(this.values, this.lang));
  }

  async #flush(): Promise<void> {
    if (this.#inflight || Object.keys(this.#pending).length === 0) return;
    const generation = this.#generation;
    const patch = this.#pending;
    const reported = 'time_zone' in patch && this.#zoneReported;
    let saved = false;
    let refused = false;
    this.#inflight = patch;
    this.#pending = {};
    try {
      for (let attempt = 1; ; attempt++) {
        // The device's time zone goes out, also again, only while the zone is automatic and no newer one waits: one that
        // was chosen on another device meanwhile stays.
        if (reported && (!this.#confirmed.time_zone_auto || 'time_zone' in this.#pending)) {
          delete patch.time_zone;
          this.#assign('time_zone', this.#pending.time_zone ?? this.#confirmed.time_zone);
          this.share();
        }
        if (Object.keys(patch).length === 0) break;
        // The page shows someone else: it is not for them to change these settings.
        refused = this.mismatched;
        if (refused) break;
        let stored: StoredSettings;
        const lang = this.#browserLang;
        try {
          const change = { version: this.version, settings: patch };
          stored = await api<StoredSettings>('PUT', 'settings', change, { account: this.#account });
        } catch (error) {
          if (generation !== this.#generation) return;
          refused = isApiError(error, 409, 'account_mismatch');
          if (refused) break;
          const conflict = conflictOf(error);
          if (!conflict) throw error;
          // Newer state (other tab or device): take it over and send the own change on top of it again.
          this.#accept(conflict, lang);
          if (attempt >= MAX_CONFLICTS) throw error;
          continue;
        }
        if (generation !== this.#generation) return;
        this.#accept(stored, lang);
        this.error = null;
        saved = true;
        break;
      }
    } catch (error) {
      for (const key of Object.keys(patch) as (keyof Settings)[]) {
        // Changed again meanwhile: the newer value goes out next.
        if (key in this.#pending) continue;
        this.#assign(key, this.#confirmed[key]);
        this.#reverts++;
      }
      if (reported && patch.time_zone === this.#loadedZone) this.#zoneFailures++;
      // The apps and the pages without sign-in follow the rollback too.
      this.share();
      this.error = error instanceof Error ? error : new Error(String(error));
    } finally {
      this.#zoneChecks++;
      if (generation === this.#generation) this.#inflight = null;
    }
    // Not before: an error in the handler would take back in this tab what the server has stored.
    if (saved) this.#saved?.();
    if (refused) this.#refuse();
    this.#hear();
    if (generation === this.#generation && Object.keys(this.#pending).length > 0) await this.#flush();
  }

  /**
   * Takes over a server state; own changes not yet confirmed stay visible. The device's time zone does not once another
   * one was chosen on another device: the server does not get it either (`#flush`). Unless "automatic" was switched on
   * here meanwhile, which it follows. `lang` is what the browser preferred when this was asked for, which told the hub.
   */
  #accept(stored: Omit<StoredSettings, 'id'>, lang: Lang): void {
    this.#confirmed = { ...fresh(), ...knownSettings(stored.settings) };
    const hubLang = this.#confirmed.lang === 'system' ? lang : this.#confirmed.lang;
    this.#reworded ||= this.#hubLang !== null && this.#hubLang !== hubLang;
    this.#hubLang = hubLang;
    if (this.#confirmed.time_zone === this.#loadedZone) this.#zoneFailures = 0;
    this.version = stored.version;
    const own = { ...this.#inflight, ...this.#pending };
    if (this.#zoneReported && !this.#confirmed.time_zone_auto && !own.time_zone_auto) {
      delete own.time_zone;
      delete this.#pending.time_zone;
    }
    this.values = { ...this.#confirmed, ...own };
    // A newer state from the server (another tab or device) reaches the apps' copy too.
    this.share();
  }

  #assign<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.values[key] = value;
  }
}

function conflictOf(error: unknown): Omit<StoredSettings, 'id'> | null {
  if (!isApiError(error, 409, 'version_conflict')) return null;
  const { version, settings } = error.body;
  return typeof version === 'number' && isRecord(settings)
    ? { version, settings: settings as unknown as Settings }
    : null;
}

export const prefs = new Prefs();

// UI language from the settings; via `$state` templates and `$derived` follow a change. `@roedy/ui` follows the
// same language and the other settings: its dark theme, motion, undo delay, formats and time zone. The hub's own
// texts are in the language of the package's, also while a guest page is measured in the other one.
overwriteGetLocale(textLang);
connectSettings({
  lang: () => prefs.lang,
  mode: () => prefs.values.mode,
  fontSize: () => prefs.values.font_size,
  density: () => prefs.values.density,
  animations: () => prefs.values.animations,
  region: () => prefs.values.region,
  timeZone: () => prefs.timeZone,
  dateFormat: () => prefs.formats.date_format,
  timeFormat: () => prefs.formats.time_format,
  weekStart: () => prefs.formats.week_start,
  numberFormat: () => prefs.formats.number_format,
  confirmDelete: () => prefs.values.confirm_delete,
  undoDelay: () => prefs.values.undo_delay,
  shortcuts: () => prefs.values.shortcuts,
  developer: () => prefs.values.developer,
});
