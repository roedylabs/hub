/**
 * The account behind `<roedy-account-menu>` (`account-menu.ts`): who is signed in, the user's settings that the menu
 * changes – colour scheme and language –, and the sign-out. Without the menu's DOM.
 *
 * Who hears of a change (docs/app-contract.md › Namespaces in the browser): the app in this tab from the menu's event
 * `change` and the rest of the frame from `setTimeFormat`, the apps in other tabs from the copy of the settings
 * (`storage` events), and the hub's tabs, like the menus in the others, on the hub's own channel. Those read the
 * account again, and only read: reading never tells anyone, or two tabs would tell each other without end.
 *
 * What is sent names the account the menu shows. Once someone else is signed in, the hub refuses it, and the menu reads
 * who that is – as it does when another part of the frame finds out (`onReplaced`), which hears of it from here, too.
 * The other parts also hear from here that the hub writes in another language by now (`newLanguage`): after a choice of
 * this menu, or of another tab or device, and with `system` once the browser prefers another one.
 */
import { AVATAR_DEFAULT, PALETTE, type PaletteName } from '@roedy/tokens';
import { initialsOf } from '#lib/initials.ts';
import {
  AccountMismatch,
  localPath,
  newLanguage,
  onReplaced,
  replaced,
  request,
  SESSION_URL,
  STALE_MS,
} from './base.ts';
import { BACKOFF_MS } from './live.ts';
import { PREFS_KEY, setTimeFormat } from './time.ts';

export const SETTINGS_URL = '/api/v1/settings';
export const LOGOUT_URL = '/api/v1/auth/logout';

/**
 * The channel on which the hub's tabs tell each other of a sign-in, a sign-out, saved settings and a changed profile
 * (its `TAB_CHANNEL`). A message is the id of the account that is signed in now, or `null`.
 */
export const TAB_CHANNEL = 'roedy.hub.session';

/** The settings that stay in the copy after a sign-out, for the pages without one (contract § 3.6). */
const GUEST_KEYS = ['theme', 'language', 'font_size', 'animations'];

/** So often a choice is sent when others keep changing the settings meanwhile, as in the hub (`prefs`). */
const MAX_CONFLICTS = 3;

export type Theme = 'light' | 'dark';
export type Language = 'en' | 'de';

/** A choice in the menu, by the settings' names (`PUT /api/v1/settings`). */
export interface Choice {
  mode?: Theme;
  lang?: Language;
}

/** What became of a choice at the hub: `refused` as someone else is signed in by now. */
type Outcome = 'stored' | 'lost' | 'refused';

/** What became of a sign-out: with `switched` someone else is signed in by now, and stays so. */
export type SignOut = 'out' | 'failed' | 'switched';

export interface Account {
  id: string;
  /** The person's name; the address where there is none. */
  name: string;
  email: string;
  initials: string;
  photo: string | null;
  /** The avatar's colour; the tokens' own until one is picked, and for one this version does not know. */
  color: PaletteName;
  theme: Theme | 'system';
  language: Language | 'system';
  /** The hub's pages behind the menu, the administration only for administrators. */
  links: { account: string; admin: string | null };
}

export type View = { kind: 'loading' | 'failed' | 'signed-out' } | { kind: 'ready'; account: Account };

type Json = Record<string, unknown>;

const record = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const one = <T extends string>(value: unknown, ...of: T[]): T | 'system' =>
  of.find((known) => known === value) ?? 'system';

/** The account of a `GET /api/v1/session` body; `null` for anything else. */
export function parseAccount(body: unknown): Account | null {
  const { user, prefs, hub } = record(body);
  const { id, name, email, avatar } = record(user);
  if (typeof id !== 'string') return null;
  const { color, photo } = record(avatar);
  const { theme, language } = record(prefs);
  const { account, admin } = record(hub);
  return {
    id,
    name: text(name) || text(email),
    email: text(email),
    initials: initialsOf(text(name)),
    photo: localPath(photo),
    color: typeof color === 'string' && Object.hasOwn(PALETTE, color) ? (color as PaletteName) : AVATAR_DEFAULT,
    theme: one(theme, 'light', 'dark'),
    language: one(language, 'en', 'de'),
    links: { account: localPath(account) ?? '/hub/account', admin: localPath(admin) },
  };
}

/** The account with a choice made. */
const chosen = (account: Account, { mode, lang }: Choice): Account => ({
  ...account,
  theme: mode ?? account.theme,
  language: lang ?? account.language,
});

export class AccountState {
  readonly #changed: () => void;
  readonly #saved: (prefs: Json) => void;
  #kind: 'loading' | 'failed' | 'signed-out' = 'loading';
  /** As the server has it. */
  #account: Account | null = null;
  /** The language the hub writes in for them (`user.locale`): with `system` the settings do not tell. */
  #locale: unknown;
  #loadedAt = 0;
  #loading: Promise<void> | null = null;
  /** Asked for while it is being read: it is read once more afterwards. */
  #again = false;
  /** So many reads in a row have failed: the next one waits for the connection, or for the page to be shown again. */
  #missed = 0;
  /** Unless everyone is still to hear of a choice: then it waits for this as well. */
  #pause: ReturnType<typeof setTimeout> | undefined;
  /** What is chosen and not yet stored: on its way, and what waits behind it. */
  #sent: Choice = {};
  #next: Choice = {};
  /** The settings whose last choice is lost, of those that are stored one after the other. */
  readonly #lost = new Set<string>();
  #saving: Promise<boolean> | null = null;
  /** The request of the choice on its way: until the hub has answered it, the sign-out waits. */
  #sending: Promise<Outcome> | null = null;
  /** The version of the settings that a change names. */
  #version: number | null = null;
  /** How many choices the server has stored, and how many of them everyone was told about. */
  #stored = 0;
  #told = 0;
  /** One of them is still to be told of on the hub's channel. */
  #unsaid = false;
  /** How many sessions were ended here. An answer to a request from before then no longer counts. */
  #ended = 0;
  /** Open while the menu is in the page. */
  #channel: BroadcastChannel | null = null;

  /** `changed` runs when the view is another one, `saved` with all the shared settings once a choice is among them. */
  constructor(changed: () => void, saved: (prefs: Json) => void) {
    this.#changed = changed;
    this.#saved = saved;
  }

  /** What the menu shows: a choice at once, before the server has it. */
  get view(): View {
    if (!this.#account) return { kind: this.#kind };
    return { kind: 'ready', account: chosen(chosen(this.#account, this.#sent), this.#next) };
  }

  /** Who is signed in, as far as this menu knows: a choice is theirs alone. */
  get #who(): string | null {
    return this.#account?.id ?? null;
  }

  /** While the menu is in the page: reads the account, and again when another tab names one. Returns the end of it. */
  connect(): () => void {
    const channel = openChannel();
    channel?.addEventListener('message', this.#read);
    this.#channel = channel;
    const retry = () => {
      if (this.#missed && !document.hidden) this.#read();
    };
    addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    // With `system` the hub goes by the browser, and hears of its new language with this request.
    addEventListener('languagechange', this.#read);
    // Also when it shows nobody: someone is signed in, after all.
    const stop = onReplaced((id) => {
      if (this.#who === null || id === this.#who) this.#read();
    });
    // Also when it is back in the page: outside, it heard of no other tab, and an answer from then may be out of date.
    this.#read();
    return () => {
      channel?.close();
      this.#channel = null;
      removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
      removeEventListener('languagechange', this.#read);
      stop();
    };
  }

  /** Reads the account again if what is there is no longer new. */
  freshen(): void {
    if (Date.now() - this.#loadedAt > STALE_MS && !this.#loading) this.#read();
  }

  readonly #read = () => void this.load();

  /** Reads the account again. What is there stays until the answer; only a new try after a failure shows itself. */
  load(): Promise<void> {
    this.#again = true;
    if (this.#loading) return this.#loading;
    if (!this.#account && this.#kind === 'failed') {
      this.#kind = 'loading';
      this.#changed();
    }
    return (this.#loading = this.#fetch());
  }

  async #fetch(): Promise<void> {
    while (this.#again) {
      this.#again = false;
      const stored = this.#stored;
      const ended = this.#ended;
      let status = 0;
      let body: unknown;
      try {
        const response = await request(SESSION_URL);
        status = response.status;
        if (response.ok) body = await response.json();
      } catch {
        // No answer, or none that can be read.
      }
      // From before a choice that the server has by now: what applies is read again.
      if (stored !== this.#stored) this.#again = true;
      if (this.#again) continue;
      // From before the sign-out: there is nothing left to show or to tell.
      if (ended !== this.#ended) break;
      const account = parseAccount(body);
      const before = this.#who;
      const { locale } = record(record(body).user);
      const reworded = account !== null && account.id === before && locale !== this.#locale;
      this.#missed = account || status === 401 ? 0 : this.#missed + 1;
      if (account) {
        // What someone else chose before them is not theirs, nor is it for them to hear that it is lost.
        if (account.id !== before) this.#drop();
        this.#account = account;
        this.#locale = locale;
        this.#loadedAt = Date.now();
      } else if (status === 401) this.#end();
      else this.#kind = 'failed';
      this.#changed();
      if (account && before !== null && account.id !== before) replaced(before);
      if (account && this.#told !== stored) {
        this.#told = stored;
        this.#tell(record(record(body).prefs));
      }
      if (reworded) newLanguage();
      clearTimeout(this.#pause);
      if (this.#missed && this.#told !== stored) {
        this.#pause = setTimeout(this.#read, BACKOFF_MS[Math.min(this.#missed, BACKOFF_MS.length) - 1]);
      }
    }
    this.#loading = null;
  }

  /** What is chosen and not yet stored is nobody's any more: it does not go out, and nothing is said of it. */
  #drop(): void {
    this.#sent = {};
    this.#next = {};
    this.#lost.clear();
    this.#version = null;
  }

  /** Nobody is signed in any more. */
  #end(): void {
    this.#account = null;
    this.#kind = 'signed-out';
    this.#loadedAt = Date.now();
    this.#next = {};
  }

  /** A choice of this menu is among the shared settings: the other tabs' copy of them, and this page. */
  #tell(prefs: Json): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Refused: the other tabs read the settings the next time they load.
    }
    setTimeFormat(prefs.time_format === '12h' ? '12h' : '24h');
    this.#saved(prefs);
  }

  /**
   * Stores a choice for the user, and tells everyone. The view shows it at once, and what applied before again if the
   * server does not take it or is out of reach: then the answer is `false`. One choice after the other: what is chosen
   * while another is on its way follows it, and all of them are told together. For each setting the last choice counts.
   */
  choose(choice: Choice): Promise<boolean> {
    this.#next = { ...this.#next, ...choice };
    this.#changed();
    return (this.#saving ??= this.#save());
  }

  async #save(): Promise<boolean> {
    this.#lost.clear();
    while (this.#next.mode ?? this.#next.lang) {
      this.#sent = this.#next;
      this.#next = {};
      const outcome = await (this.#sending = this.#put(this.#sent));
      this.#sending = null;
      // First who is signed in now, which is being read: if it is someone else, nothing of this is theirs. Only the
      // sign-out does not wait.
      if (outcome === 'refused') await this.#loading;
      const taken = outcome === 'stored';
      if (taken) {
        this.#stored++;
        this.#unsaid = true;
        if (this.#account) this.#account = chosen(this.#account, this.#sent);
      }
      for (const setting of Object.keys(this.#sent)) {
        if (taken) this.#lost.delete(setting);
        else this.#lost.add(setting);
      }
      this.#sent = {};
      this.#changed();
    }
    this.#saving = null;
    if (this.#unsaid && this.#account) {
      this.#unsaid = false;
      this.#announce(this.#account.id);
      this.#read();
    }
    return !this.#lost.size;
  }

  /**
   * Names the account that is signed in now, or nobody, to the hub's tabs and the menus in the others. An app may have
   * taken the menu out of the page by then, while a choice was on its way or to ask before the sign-out: then a channel
   * is opened for this message alone.
   */
  #announce(id: string | null): void {
    const own = this.#channel;
    const channel = own ?? openChannel();
    channel?.postMessage(id);
    if (!own) channel?.close();
  }

  /**
   * Sends a choice in the name of the account the menu shows; where the settings are newer than their version here, on
   * top of what they are now. The request outlives a navigation that follows (`keepalive`).
   */
  async #put(settings: Choice): Promise<Outcome> {
    const who = this.#who;
    if (who === null) return 'lost';
    try {
      for (let attempt = 1; attempt <= MAX_CONFLICTS; attempt++) {
        this.#version ??= await this.#fetchVersion(who);
        if (this.#version === null || this.#who !== who) return 'lost';
        const body = JSON.stringify({ version: this.#version, settings });
        const response = await this.#settings(who, { method: 'PUT', body, keepalive: true });
        if (!response.ok && response.status !== 409) return 'lost';
        this.#version = versionOf(await response.json());
        if (response.ok) return 'stored';
      }
    } catch (error) {
      if (error instanceof AccountMismatch) return 'refused';
      // Else out of reach.
    }
    return 'lost';
  }

  async #fetchVersion(who: string): Promise<number | null> {
    const response = await this.#settings(who);
    return response.ok ? versionOf(await response.json()) : null;
  }

  /**
   * A request about the settings of `who`. If it finds nobody signed in, who is signed in is read again: an answer on its
   * way may be from before that, and this one from before a new sign-in. Of someone else, who is known to be signed in by
   * now, it says nothing.
   */
  async #settings(who: string, init?: RequestInit): Promise<Response> {
    const response = await request(SETTINGS_URL, init, who);
    if (response.status === 401 && this.#who === who) {
      this.#end();
      this.#read();
    }
    return response;
  }

  /**
   * Ends the session at the server, after a choice that is on its way, whether that is stored or not: nobody stays
   * signed in for a colour scheme. `failed` also if its answer was lost: then everything here stays as it is. That it
   * had ended already (401) is as good. It is the one shown now who signs out: a session of someone else stays.
   */
  async signOut(): Promise<SignOut> {
    const who = this.#who;
    // Also for the one that waits behind it, which goes out right after.
    while (this.#sending) await this.#sending;
    try {
      const { ok, status } = await request(LOGOUT_URL, { method: 'POST' }, who);
      if (!ok && status !== 401) return 'failed';
    } catch (error) {
      return error instanceof AccountMismatch ? 'switched' : 'failed';
    }
    // The page goes; if it stays after all, the menu asks who is signed in as soon as it opens.
    this.#loadedAt = 0;
    this.#ended++;
    this.#drop();
    this.#unsaid = false;
    trimPrefs();
    this.#announce(null);
    return 'out';
  }
}

/** The hub's channel, where the browser has channels. */
const openChannel = () => (typeof BroadcastChannel === 'function' ? new BroadcastChannel(TAB_CHANNEL) : null);

const versionOf = (body: unknown): number | null => {
  const { version } = record(body);
  return typeof version === 'number' ? version : null;
};

/**
 * After a sign-out the copy keeps only what the pages without one use. Most browsers have cleared it by then, as the
 * server's answer asks them to (`Clear-Site-Data`), but not all, nor over plain HTTP.
 */
function trimPrefs(): void {
  try {
    const prefs = localStorage.getItem(PREFS_KEY);
    if (prefs === null) return;
    localStorage.setItem(PREFS_KEY, JSON.stringify(JSON.parse(prefs), GUEST_KEYS));
  } catch {
    // Nothing there to read or to keep.
  }
}
