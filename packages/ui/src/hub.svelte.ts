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
 * It also makes the account of that session the page's: `appFetch` and `api`
 * name it in every request and wait until it is known (docs/app-contract.md ›
 * The account of a page). Once the hub refuses one, as someone else is signed
 * in by now, the package asks who that is and tells the app
 * (`accountChanged`), or loads the page anew.
 *
 * The hub's own web app connects its state with `connectSettings()` and
 * `connectAccount()` instead.
 */
import { connectAccount, waitFor } from './account.ts';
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
   * The answer of `GET /api/v1/session`, if the app has already loaded it: then no request has to wait for it. `false`:
   * only the copy and the events after it; the package then does not know whose the page is, and its requests name no
   * account.
   */
  session?: false | { user?: unknown; prefs?: unknown };
  /**
   * The page shows an account that is no longer the one signed in: the hub has refused a request for that, nothing of it
   * happened, and `now` is signed in instead, or nobody (`null`). Or the hub had not said yet whose the page is when it
   * refused one: then `now` can be the very person the page was opened for, so an app that names someone compares first.
   * Without this the page loads anew, and with it what is not saved is gone: an app that may have something of the kind
   * asks first, as before a sign-out, and loads the page itself. Until then the hub refuses every further request too;
   * this runs again for one of them only once the promise returned here has settled.
   */
  accountChanged?: (now: SignedInUser | null) => void | Promise<void>;
}

/**
 * So long the hub may take to say who is signed in. Requests wait for that at the start, though a service worker may have
 * answers to them, and after a refusal nothing else is asked meanwhile. Nobody waits longer (`waitFor`): `api` alone
 * would take `ASK_MS` more, as it finds out first whether the hub is there at all.
 */
const ANSWER_MS = 10_000;

/** The user of a `GET /api/v1/session` body, else `null`. */
function userOf(body: unknown): SignedInUser | null {
  const user = isRecord(body) ? body.user : null;
  if (!isRecord(user) || typeof user.id !== 'string') return null;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return { id: user.id, name: text(user.name), email: text(user.email) };
}

/** Who is signed in now, `null` for nobody; `undefined` without an answer in time that says so. */
async function signedIn(): Promise<SignedInUser | null | undefined> {
  const signal = AbortSignal.timeout(ANSWER_MS);
  let now: SignedInUser | null | undefined;
  const answered = api('GET', 'session', undefined, { signal }).then(
    (body) => {
      now = userOf(body) ?? undefined;
    },
    (error: unknown) => {
      if (isApiError(error, 401)) now = null;
    },
  );
  await waitFor(answered, signal);
  return now;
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

  /**
   * Whose the page is: the account signed in when it loaded. That stays until the page loads anew. `undefined` if nobody
   * was, or if it is not to be asked (`session: false`). `''` until the hub has said: what gets through to it meanwhile
   * it refuses, rather than answer for whoever is signed in just then.
   */
  let account = options.session === false ? undefined : (userOf(options.session)?.id ?? '');
  /** The hub has refused a request, and who is signed in is being asked, or the app told. */
  let asking = false;
  const refused = async (named: string) => {
    if (asking) return;
    asking = true;
    try {
      // Without an answer the next refusal asks again.
      const now = await signedIn();
      // Signed in again meanwhile: the page goes on.
      if (!live || now === undefined || now?.id === named) return;
      if (options.accountChanged) await options.accountChanged(now);
      else location.reload();
    } finally {
      asking = false;
    }
  };

  const load = async (session: Promise<unknown>) => {
    const before = changes;
    let body: unknown;
    try {
      body = await session;
    } catch (error) {
      // The copy stays. Signed out, the page is nobody's. Any other answer is not the hub's word on that, but that of a
      // proxy while the hub starts, say: whose it is stays open, as without an answer.
      if (isApiError(error, 401)) account = undefined;
      return;
    }
    // Also after the disconnect: a request may still wait for it.
    if (account === '') account = userOf(body)?.id ?? '';
    // A change after the request started is newer than this answer.
    if (live && before === changes && isRecord(body) && isRecord(body.prefs)) take(knownPrefs(body.prefs));
  };
  const ask = () => {
    const signal = AbortSignal.timeout(ANSWER_MS);
    return waitFor(load(api('GET', 'session', undefined, { signal })), signal);
  };
  /** The question whose the page is, while it is on its way. */
  let question: Promise<void> | undefined;
  /** Asks that, as long as the hub has not said so: at the start, with every request and once it can be reached again. */
  const asked = () => {
    if (account !== '') return undefined;
    question ??= ask().finally(() => (question = undefined));
    return question;
  };
  connectAccount({ id: () => account, asked, refused: (named) => void refused(named) });

  let stopReturn = () => {};
  if (options.session) void load(Promise.resolve(options.session));
  else if (options.session === undefined) {
    void asked();
    // Opened without a connection, as an installed app may be: the answer is still to come.
    stopReturn = network.onReturn(() => void asked());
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
