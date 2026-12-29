/**
 * `connectHub()`: an app behind the hub takes over the user's shared
 * settings (docs/app-contract.md › `GET /api/v1/session`, `prefs`) and the
 * package follows them – language and colour scheme of its texts and
 * `ui.dark`, font size, density and animations on `<html>`, `ui.motion`,
 * `ui.undoMs`, `ui.confirmDelete`, `ui.shortcuts`, `ui.developer` and the
 * formats of `date.ts`.
 *
 * Order: the copy in `localStorage["roedy.hub.prefs"]` first (before the
 * first request, no flash), then `GET /api/v1/session`; changes in another
 * tab arrive as `storage` events, a choice in the frame's account menu of
 * this one as its event `change`.
 *
 * It also makes the account of that session the page's: from then on
 * `appFetch` and `api` name it in every request (docs/app-contract.md › The
 * account of a page). Once the hub refuses one, as someone else is signed in
 * by now, the package asks who that is and tells the app
 * (`accountChanged`), or loads the page anew.
 *
 * The hub's own web app connects its state with `connectSettings()` and
 * `connectAccount()` instead.
 */
import { connectAccount } from './account.ts';
import { api, isApiError, isRecord } from './api.ts';
import {
  applyDisplay,
  browserStorage,
  DEFAULT_PREFS,
  effectiveZone,
  knownPrefs,
  PREFS_KEY,
  readHubPrefs,
  type HubPrefs,
} from './prefs.ts';
import { browserLang, connectSettings, type Lang } from './settings.svelte.ts';
import { network } from './state/network.svelte.ts';

const state = $state<{ prefs: HubPrefs; browserLang: Lang }>({ prefs: { ...DEFAULT_PREFS }, browserLang: 'en' });

/** The shared settings as currently known (the hub's defaults until `connectHub()` has read any). */
export function hubPrefs(): Readonly<HubPrefs> {
  return state.prefs;
}

/** The language the user's choice means here: `system` is the browser's. */
export function hubLang(prefs: Pick<HubPrefs, 'language'> = state.prefs, browser: Lang = browserLang()): Lang {
  return prefs.language === 'system' ? browser : prefs.language;
}

/** Who is signed in, as `GET /api/v1/session` names them (`user`). */
export interface SignedInUser {
  id: string;
  name: string;
  email: string;
}

export interface ConnectHubOptions {
  /** Element for `data-font-size`, `data-density` and `data-animations`; default `<html>`, `null` for none. */
  root?: HTMLElement | null;
  /** Storage with the copy; default `localStorage`. */
  storage?: Pick<Storage, 'getItem'>;
  /**
   * The answer of `GET /api/v1/session`, if the app has already loaded it. `false`: only the copy and the events after
   * it; the package then does not know whose the page is, and its requests name no account.
   */
  session?: false | { user?: unknown; prefs?: unknown };
  /**
   * The page shows an account that is no longer the one signed in: the hub has refused a request for that, nothing of it
   * happened, and `now` is signed in instead, or nobody (`null`). Without this the page loads anew, and with it what is
   * not saved is gone: an app that may have something of the kind asks first, as before a sign-out, and loads the page
   * itself. Until then the hub refuses every further request too; this runs again for one of them only once the promise
   * returned here has settled.
   */
  accountChanged?: (now: SignedInUser | null) => void | Promise<void>;
}

/** The user of a `GET /api/v1/session` body, else `null`. */
function userOf(body: unknown): SignedInUser | null {
  const user = isRecord(body) ? body.user : null;
  if (!isRecord(user) || typeof user.id !== 'string') return null;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return { id: user.id, name: text(user.name), email: text(user.email) };
}

/** Who is signed in now, `null` for nobody; without an answer that says so it fails. */
async function signedIn(): Promise<SignedInUser | null> {
  try {
    const user = userOf(await api('GET', 'session'));
    if (user) return user;
  } catch (error) {
    if (isApiError(error, 401)) return null;
    throw error;
  }
  throw new Error('No session in the answer');
}

/**
 * Connects the hub's shared settings and the account of the page; returns the disconnect (listeners and effect end, the
 * package's defaults apply again, requests name no account). Fields the hub does not send or that this version does not
 * know keep the hub's defaults.
 */
export function connectHub(options: ConnectHubOptions = {}): () => void {
  const storage = options.storage ?? browserStorage();
  const root = options.root === undefined ? globalThis.document?.documentElement : options.root;
  const take = (prefs: Partial<HubPrefs>) => {
    state.prefs = { ...DEFAULT_PREFS, ...prefs };
  };
  state.browserLang = browserLang();
  take(readHubPrefs(storage));

  connectSettings({
    lang: () => hubLang(state.prefs, state.browserLang),
    mode: () => state.prefs.theme,
    fontSize: () => state.prefs.font_size,
    density: () => state.prefs.density,
    animations: () => state.prefs.animations,
    region: () => state.prefs.region,
    timeZone: () => effectiveZone(state.prefs),
    dateFormat: () => state.prefs.date_format,
    timeFormat: () => state.prefs.time_format,
    weekStart: () => state.prefs.week_start,
    numberFormat: () => state.prefs.number_format,
    confirmDelete: () => state.prefs.confirm_delete,
    undoDelay: () => state.prefs.undo_delay,
    shortcuts: () => state.prefs.shortcuts,
    developer: () => state.prefs.developer,
  });

  let live = true;
  /** Counts the changes taken from events: a session response older than one of them is stale. */
  let changes = 0;
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFS_KEY || event.key === null) {
      changes++;
      take(readHubPrefs(storage));
    }
  };
  /** From `<roedy-account-menu>`, with all the shared settings; other `change` events carry none. */
  const onChange = (event: Event) => {
    const prefs = (event as CustomEvent<{ prefs?: unknown } | null | undefined>).detail?.prefs;
    if (typeof prefs !== 'object' || prefs === null) return;
    changes++;
    take(knownPrefs(prefs));
  };
  const onLanguage = () => {
    state.browserLang = browserLang();
  };
  globalThis.addEventListener?.('storage', onStorage);
  globalThis.addEventListener?.('change', onChange);
  globalThis.addEventListener?.('languagechange', onLanguage);

  const stop = root
    ? $effect.root(() => {
        // Before the page renders, first and after every change: what measures itself there sees the new font size.
        $effect.pre(() => {
          const { font_size, density, animations } = state.prefs;
          applyDisplay(root, { fontSize: font_size, density, animations });
        });
      })
    : () => {};

  /** Whose the page is: the account signed in when it loaded. That stays until the page loads anew. */
  let account: string | undefined;
  /** The hub has refused a request, and who is signed in is being asked, or the app told. */
  let asking = false;
  const refused = async () => {
    if (asking) return;
    asking = true;
    try {
      // Without an answer the next refusal asks again.
      const now = await signedIn().catch(() => undefined);
      // Signed in again meanwhile: the page goes on.
      if (!live || now === undefined || now?.id === account) return;
      if (options.accountChanged) await options.accountChanged(now);
      else location.reload();
    } finally {
      asking = false;
    }
  };
  connectAccount({ id: () => account, refused: () => void refused() });

  const load = async (session: Promise<unknown>) => {
    const before = changes;
    // Signed out or no connection: the copy stays.
    const body = await session.catch(() => null);
    if (!live || !isRecord(body)) return;
    account ??= userOf(body)?.id;
    // A change after the request started is newer than this answer.
    if (before === changes && isRecord(body.prefs)) take(knownPrefs(body.prefs));
  };
  let stopReturn = () => {};
  if (options.session) {
    account = userOf(options.session)?.id;
    void load(Promise.resolve(options.session));
  } else if (options.session === undefined) {
    void load(api('GET', 'session'));
    // Opened without a connection, as an installed app may be: the answer is still to come.
    stopReturn = network.onReturn(() => {
      if (account === undefined) void load(api('GET', 'session'));
    });
  }

  return () => {
    live = false;
    stopReturn();
    connectAccount(null);
    globalThis.removeEventListener?.('storage', onStorage);
    globalThis.removeEventListener?.('change', onChange);
    globalThis.removeEventListener?.('languagechange', onLanguage);
    stop();
    connectSettings({});
  };
}
