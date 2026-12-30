/**
 * Connectivity of the app: what requests show, with the browser as a hint,
 * and the offline simulation of a developer page. `navigator.onLine` alone is
 * not enough: in a network without a default route Chromium permanently
 * reports `false` although the servers answer. Nor is a single request
 * without an answer: a filter in the browser, a proxy or a connection torn
 * off can cost just that one. The hub is asked then, and only if it is
 * silent too does the connection count as lost (`failed`). The simulation
 * makes all requests fail as without a network (`appFetch`) and lives only
 * in this tab's memory: stored in the settings, the app could not even load
 * the settings that end it after reloading.
 *
 * Next to it, `no-connection.svelte.ts` (`Reconnect`) is the "No connection"
 * message with its retries. It may have an answer after an outage that nothing
 * here knew of, as the browser had reported it: it says so then
 * (`reconnected`), and whoever waits for the return (`onReturn`) hears of it
 * all the same, once.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/state/network.svelte.ts`)
 * without the JMAP client's error type: which further errors count as "no
 * response" is a settable field (`network.unanswered`), so that an app adds
 * its own (Mail: `isJmapError(error, 'unreachable')`).
 */
import { accountFor, accountNamed, inNameOf, noticeRefusal, reads, sendingPage, type PageAccount } from '../account.ts';
import { texts } from '../i18n.ts';
import { devLog } from './devlog.svelte.ts';

const t = texts({
  en: {
    back_online: 'Back online',
    connection_lost: 'Connection lost',
    sim_ended: 'Offline simulation ended',
    sim_started: 'Offline simulation started',
  },
  de: {
    back_online: 'Wieder online',
    connection_lost: 'Verbindung verloren',
    sim_ended: 'Offline-Simulation beendet',
    sim_started: 'Offline-Simulation gestartet',
  },
});

/** Interval of the probes while the app is offline (`network.lost`). */
export const PROBE_MS = 10_000;

/** What `network` asks the hub when a request to it gets no answer (`Network.failed`). */
const QUESTION = '/api/v1/public/config';
/** Longest wait for an answer of the hub then; without one the connection counts as lost. */
export const ASK_MS = 3_000;

/** Origin of a request (backend, another server); relative addresses count for the page. */
export function originOf(input: RequestInfo | URL): string {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- only read, no state
    return new URL(href, globalThis.location?.href).origin;
  } catch {
    return href;
  }
}

/**
 * A network error (`TypeError` from `fetch`) or a timeout: the request got no
 * response. Aborting by itself (`AbortError`) says nothing about the connection.
 */
export function isUnanswered(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError');
}

export class Network {
  /** The browser reports a connection (`navigator.onLine`): only a hint until a request shows something. */
  online = $state(true);
  /** Offline simulation is running. */
  simulated = $state(false);
  /**
   * Outcome of the last request per origin since the browser's last event:
   * `true` answered (also with a server error), `false` without response –
   * of the hub's only if it did not answer the question either (`failed`).
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- immutable, every change replaces the map
  reached = $state.raw<ReadonlyMap<string, boolean>>(new Map());
  /**
   * Without connection, as far as known. If an origin answers, the connection
   * is there; if all stayed without response last, it is missing. A single
   * server without response is thus not offline. Without a request since the
   * last event the browser counts.
   */
  offline = $derived(this.simulated || (this.reached.size ? ![...this.reached.values()].some(Boolean) : !this.online));
  /**
   * Offline, except in the simulation: `pollVisible` then probes more often
   * (`PROBE_MS`), even if only the browser reports offline – in a network
   * without a default route the return would otherwise only come with the next
   * request.
   */
  lost = $derived(!this.simulated && this.offline);

  /** Counts events of the browser and the simulation: outcomes of requests before them no longer count. */
  epoch = 0;

  /**
   * Which failed requests got no response (`appFetch`); an app adds its own
   * errors, e.g. the time limit of its JMAP client.
   */
  unanswered: (error: unknown) => boolean = isUnanswered;

  /** Counts the returns reported so far (`onReturn`). */
  returns = 0;

  /** Listeners of `onReturn`. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- listeners, not displayed
  readonly #listeners = new Set<() => void>();

  /** Requests to the hub on their way (`send`), since the last event. */
  #open = 0;
  /** Whether the hub is there, while that is asked (`failed`), and what ends the question. */
  #asking: Promise<boolean> | null = null;
  #settle: ((there: boolean) => void) | null = null;

  /** Reports the end of an offline phase, also of the simulation; returns the unsubscribe. */
  onReturn(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Follows the browser's connection and records it in the log. An event
   * forgets the outcomes: afterwards the browser counts until the next request
   * shows something.
   */
  attach(target: Window): () => void {
    const read = () => target.navigator.onLine !== false;
    const update = () => {
      const was = this.offline;
      this.online = read();
      this.forget();
      devLog.add(this.online ? 'info' : 'warning', this.online ? t.back_online() : t.connection_lost());
      this.#announce(was);
    };
    this.online = read();
    target.addEventListener('online', update);
    target.addEventListener('offline', update);
    return () => {
      target.removeEventListener('online', update);
      target.removeEventListener('offline', update);
    };
  }

  /**
   * Outcome of a request (`appFetch`, or one sent without it); if it changes
   * the connection, it goes into the log. The first response after an offline
   * only according to the browser (network without default route at start) is
   * not a return for the log. An answer of the hub also ends the question
   * whether it is there (`failed`).
   */
  record(origin: string, answered: boolean): void {
    if (answered && origin === originOf('/')) this.#settle?.(true);
    if (this.reached.get(origin) === answered) return;
    const was = this.offline;
    const known = this.reached.size > 0;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- immutable, replaces the map
    this.reached = new Map([...this.reached, [origin, answered]]);
    if (was !== this.offline && !this.simulated && (!was || known))
      devLog.add(was ? 'info' : 'warning', was ? t.back_online() : t.connection_lost());
    this.#announce(was);
  }

  /**
   * "No connection" (`Reconnect`) has an answer of the page's origin and has closed. Everyone who waits for the return
   * hears of it, unless they have since the message opened (`since`: `returns` at that time): with a request that had
   * shown the outage, the answer has told them already.
   */
  reconnected(since: number): void {
    // An attempt need not have asked with `appFetch`.
    this.record(originOf('/'), true);
    if (this.returns === since && !this.offline) this.#return();
  }

  /** Start and end of the simulation forget the outcomes like a browser event: they are from before. */
  simulate(on: boolean): void {
    if (on === this.simulated) return;
    const was = this.offline;
    this.simulated = on;
    this.forget();
    devLog.add('warning', on ? t.sim_started() : t.sim_ended());
    this.#announce(was);
  }

  /** All that requests have shown is from before: their outcomes, what is still on its way and an open question. */
  forget(): void {
    this.epoch++;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- immutable, replaces the map
    this.reached = new Map();
    this.#open = 0;
    this.#settle?.(false);
  }

  /**
   * Sends a request once, for `appFetch`: an answer is recorded, and one of the hub also answers the question whether
   * it is there. Without any request left on its way nothing can answer that any more.
   */
  send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (this.simulated) return Promise.reject(new TypeError('Offline simulation'));
    // `async`: a stand-in of `fetch` may answer or throw directly (tests).
    const run = (async () => globalThis.fetch(input, init))();
    const origin = originOf(input);
    const hub = origin === originOf('/');
    const { epoch } = this;
    if (hub) this.#open++;
    const over = (answered: boolean) => {
      // If the request ends after a browser event, it says nothing about the new network.
      if (this.epoch !== epoch) return;
      if (hub) this.#open--;
      if (answered) this.record(origin, true);
      else if (hub && !this.#open) this.#settle?.(false);
    };
    void run.then(
      () => over(true),
      () => over(false),
    );
    return run;
  }

  /**
   * A request got no response; returns whether the hub is there all the same, and records a lost connection if not.
   * All that fail meanwhile share one question. Any other answer of the hub counts as one too, as the question may be
   * blocked like the request before it: while requests are on their way, their answers are waited for (`ASK_MS`).
   * Nothing is asked while the hub counts as lost – its next answer brings the connection back –, for the question
   * itself, which a page sends as well, and for another origin.
   */
  async failed(input: RequestInfo | URL): Promise<boolean> {
    const origin = originOf(input);
    const asked = input === QUESTION;
    if (origin !== originOf('/') || this.reached.get(origin) === false || (asked && !this.#open)) {
      this.record(origin, false);
      return false;
    }
    this.#asking ??= this.#ask(origin, asked);
    return this.#asking;
  }

  /** Asks the hub whether it is there; when that was `asked` just now, the other requests on their way decide. */
  async #ask(origin: string, asked: boolean): Promise<boolean> {
    const { epoch } = this;
    const ctrl = new AbortController();
    let limit: ReturnType<typeof setTimeout> | undefined;
    const there = await new Promise<boolean>((settle) => {
      this.#settle = settle;
      limit = setTimeout(() => settle(false), ASK_MS);
      if (!asked) this.send(QUESTION, { cache: 'no-store', signal: ctrl.signal }).catch(() => {});
    });
    clearTimeout(limit);
    ctrl.abort();
    this.#asking = this.#settle = null;
    if (!there && this.epoch === epoch) this.record(origin, false);
    return there;
  }

  /** All sources count: if the simulation ends without a network, the connection is not back. */
  #announce(was: boolean): void {
    if (was && !this.offline) this.#return();
  }

  #return(): void {
    this.returns++;
    for (const listener of this.#listeners) listener();
  }
}

export const network = new Network();

/**
 * Calls `run` every `ms` while the page is visible, on returning to the tab
 * and after an offline phase; while the app is offline (`network.lost`),
 * every `PROBE_MS`, so that the return is noticed soon without a browser
 * event. Returns the cleanup.
 */
export function pollVisible(target: Window, ms: number, visible: () => boolean, run: () => void): () => void {
  const tick = () => {
    if (visible()) run();
  };
  const timer = setInterval(tick, ms);
  const probe = setInterval(() => {
    if (network.lost) tick();
  }, PROBE_MS);
  target.document.addEventListener('visibilitychange', tick);
  const stopReturn = network.onReturn(tick);
  return () => {
    clearInterval(timer);
    clearInterval(probe);
    target.document.removeEventListener('visibilitychange', tick);
    stopReturn();
  };
}

/** The signal that ends a request; `signal: null` in `init` drops the request's own, as in `fetch`. */
function signalOf(input: RequestInfo | URL, init: RequestInit | undefined): AbortSignal | null {
  if (init?.signal !== undefined) return init.signal;
  return input instanceof Request ? input.signal : null;
}

/** Reason of an expired `AbortSignal.timeout()`. */
function isTimeout(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === 'TimeoutError';
}

/**
 * `fetch` for the app's requests (the hub's API with `api()`, an app's own
 * servers): fails in the simulation as without a network and otherwise
 * reports the outcome to `network`. A `GET` or `HEAD` without an answer goes
 * out once more if the hub is there; anything else may have arrived. The
 * second try says nothing more about the connection: the hub has just
 * answered. Aborted by itself says nothing about it either. An already open
 * stream keeps running in the simulation, but the app fetches its changes
 * with requests that fail here again.
 *
 * If the connection changes or comes back while a `GET` or `HEAD` is on its
 * way and that fails only then, it goes out anew: the failure is from before.
 * So who loads something again on `network.onReturn` need not remember what is
 * on its way just then – unless it has a deadline, which ends it for good, or
 * its body breaks off after `appFetch` has returned (`api()` sees to that).
 *
 * A request to the page's own origin names the account the page shows
 * (`connectAccount`), and waits while it is still being asked whose the page
 * is, unless it names one itself: if someone else is signed in by now, the hub
 * refuses it before anything happens, and the page hears of it before the
 * caller gets the answer (409 `account_mismatch`).
 */
export const appFetch: typeof fetch = async (input, init) => {
  const sender = sendingPage();
  if (originOf(input) !== originOf('/')) return fetchFor(undefined, sender, input, init);
  const account = accountNamed(input, init) ?? accountFor(signalOf(input, init));
  // At once if that is known: a page that is being closed sends nothing any later.
  return fetchFor(account instanceof Promise ? await account : account, sender, input, init);
};

/**
 * `appFetch` in the name of `account`, or of none, whoever the page shows. `sender`: the page it is for; `tries`: those of
 * the request so far, for whoever reads the answer as well.
 */
export function fetchFor(
  account: string | undefined,
  sender: PageAccount | null,
  input: RequestInfo | URL,
  init?: RequestInit,
  tries = noTries(),
): Promise<Response> {
  if (account === undefined) return answerFor(input, init, tries);
  return answerFor(input, inNameOf(account, input, init), tries).then((response) =>
    noticeRefusal(account, response, sender),
  );
}

async function answerFor(input: RequestInfo | URL, init: RequestInit | undefined, tries: Tries): Promise<Response> {
  for (;;) {
    tries.epoch = network.epoch;
    tries.returns = network.returns;
    try {
      return await network.send(input, init);
    } catch (error) {
      const there = !tries.again && (await recordUnanswered(input, init, error, tries.epoch));
      if (!goesOutAgain(input, init, error, tries, there)) throw error;
    }
  }
}

/** The tries of one request: two, whether an answer does not come at all or breaks off. */
interface Tries {
  /** `network.epoch` and `network.returns` when it last went out. */
  epoch: number;
  returns: number;
  /** That was the second one: the hub was there after the first. */
  again: boolean;
}

export const noTries = (): Tries => ({ epoch: 0, returns: 0, again: false });

/**
 * Whether a request without an answer goes out again, which `tries` then knows: with two new ones if the connection has
 * changed or come back since. The failure is from before, and whoever waits for the return has heard of it. (While the
 * connection is lost again, the next return is still to come.) Else once, if the hub is `there`. Never one that may have
 * arrived, nor one that nobody waits for any more.
 */
export function goesOutAgain(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  error: unknown,
  tries: Tries,
  there: boolean,
): boolean {
  if (!reads(input, init) || signalOf(input, init)?.aborted || !network.unanswered(error)) return false;
  const anew = !network.offline && (network.epoch !== tries.epoch || network.returns !== tries.returns);
  if (!anew && (tries.again || !there)) return false;
  tries.again = !anew;
  return true;
}

/**
 * A request of `appFetch` that failed – also one whose body broke off after the headers, which `appFetch` had
 * already recorded as answered (`api()` reads the body): no answer, unless the caller cancelled it. `epoch` is
 * `network.epoch` when the request started. Resolves once `network` knows whether the connection is lost: `true` if
 * the hub is there and the caller still waits.
 */
export async function recordUnanswered(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  error: unknown,
  epoch: number,
): Promise<boolean> {
  // Cancelled by the caller (also with a reason of its own, e.g. a `TypeError`): no answer was awaited. A
  // deadline (`AbortSignal.timeout()`) is no cancellation: no answer in time counts.
  const signal = signalOf(input, init);
  if (signal?.aborted && !isTimeout(signal.reason)) return false;
  if (network.simulated || network.epoch !== epoch || !network.unanswered(error)) return false;
  const there = network.failed(input);
  if (!signal) return there;
  // Cancelled meanwhile: nobody waits any more. A deadline, over by now or meanwhile, ends the request but not this
  // question (`ASK_MS` at most): only its answer tells the caller whether to say "No connection" or that it failed.
  const cancelled = new Promise<false>((end) => {
    signal.addEventListener('abort', () => !isTimeout(signal.reason) && end(false), { once: true });
  });
  return (await Promise.race([there, cancelled])) && !signal.aborted;
}
