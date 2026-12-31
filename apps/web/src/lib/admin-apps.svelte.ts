/**
 * Administration › Apps against `admin/apps` (`api::apps` of the server):
 * the list with status and order (`AppsPage`) and the page of one app
 * (`AppPage`).
 *
 * List: the apps in their order on the home page with status and number of
 * people, above them the hub itself. Two loads beside the list fill in what
 * `admin/apps` does not know: who is in the user list (`GET users`: accounts
 * and open invitations, the hub's number and each app's) and whether the hub
 * has an update (`GET admin/updates`); one that fails only leaves its own
 * part out. "Move up"/"Move down" (buttons, so the order works with the
 * keyboard and a screen reader, which hears the new position) change the
 * list at once, light up the moved row for a moment (`lit`) and send the
 * whole order (`PATCH admin/apps`, every slug once); the requests go out one
 * after another (`serial`). A 422 means an app was added or removed in the
 * meantime: the list loads again with a toast; other failures load it again
 * too. "Add app" asks for the slug (the address `/<slug>`) and the internal
 * address; the response carries the first pairing code, a secret that is
 * shown once with "Copy" and forgotten when it is closed. Field errors are
 * checked before sending like the server does (`apps::check_slug`,
 * `apps::internal_origin`) and shown at the field, as are the server's
 * (`fields.slug`, `fields.internal_url`). Each row has the switch "Switched
 * on" (`switchApp`, below).
 *
 * App page: the app (`GET admin/apps/:slug`) and, loaded with it, who has
 * access (`GET admin/apps/:slug/users`) and what the update check knows
 * (`GET admin/updates`); a first load shows them together, so nothing jumps
 * in later, and one of the two that fails only leaves its own part out. The
 * licenses of what the app ships load once their dialog opens. "New pairing
 * code" (shown once), the access default for new users (`PATCH
 * admin/apps/:slug`; existing access stays as it is, the page says so) and
 * "Remove app" after a confirmation that stays open, busy, until the answer.
 * Each action shows only what it changed: its answer may be older than
 * another one's. A 404 shows "App not found". The hub's own page has its
 * state in `#lib/hub-page.svelte.ts`, what both show in `#lib/app-page.ts`.
 *
 * Both pages switch an app off and on (`PATCH admin/apps/:slug` with
 * `enabled`, `switchApp`): off only after a confirmation that says what
 * happens (gone from the home page, `503` at its address, events wait), on
 * at once. The switch shows the new state only once the server has it. The
 * number next to "Updates" counts neither an app that is off nor one that is
 * gone: after a switch and after removing one it is loaded again
 * (`refreshUpdatesBadge`).
 *
 * Only the latest load writes; nothing writes after `dispose`, failed actions
 * still show their toast. 401/403 reload the account (`lostAccess`).
 */
import { lostAccess } from '#lib/access.ts';
import {
  api,
  failText,
  fieldsOf,
  isApiError,
  isOffline,
  LicenseDialogState,
  loadFailText,
  Loading,
  network,
  ui,
} from '@roedy/ui';
import { refreshUpdatesBadge, type UpdatesView } from '#lib/admin-updates.svelte.ts';
import { appName, nameWithEntries, type AccessDefault, type AdminApp, type Pairing } from '#lib/apps.ts';
import { copyText } from '#lib/clipboard.svelte.ts';
import { licensesOf } from '#lib/licenses.ts';
import { Aside, Retry } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import { trimWs } from '#lib/trim.ts';
import type { ListedUser } from '#lib/users.svelte.ts';

export type LoadStatus = 'loading' | 'ready' | 'failed';

/** Reasons of `fields.slug`. */
export type SlugError = 'required' | 'invalid' | 'reserved' | 'taken';
/** Reasons of `fields.internal_url`. */
export type UrlError = 'required' | 'invalid';

/** First path segments the hub keeps (`RESERVED_SLUGS` of the contract crate, in its order). */
export const RESERVED_SLUGS: readonly string[] = [
  'login',
  'hub',
  'confirm-email',
  'setup',
  'invite',
  'api',
  'internal',
  'healthz',
  'readyz',
  '.well-known',
  '_hub',
  'favicon.ico',
  'robots.txt',
  // Kept free for later.
  'account',
  'admin',
  'apps',
  'auth',
  'branding',
  'error',
  'help',
  'logout',
  'oauth',
  'settings',
  'static',
];

/** Slug error like `apps::check_slug` (2–32 of `a-z0-9-`, a letter first, no hyphen last, not reserved). */
export function slugError(slug: string): SlugError | null {
  const s = slug.trim();
  if (!s) return 'required';
  if (RESERVED_SLUGS.includes(s)) return 'reserved';
  return /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(s) ? null : 'invalid';
}

/** Internal address like `apps::internal_origin`: `http(s)://host[:port]`, nothing else. */
export function internalUrlError(value: string): UrlError | null {
  const t = value.trim();
  if (!t) return 'required';
  try {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- parsed once to check it, not state
    const url = new URL(t);
    const ok =
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== '' &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      // `URL` drops an empty query or fragment: they must not be there either.
      !/[?#]/.test(t);
    return ok ? null : 'invalid';
  } catch {
    return 'invalid';
  }
}

export function slugErrorText(code: SlugError): string {
  switch (code) {
    case 'required':
      return m.apps_err_slug_required();
    case 'reserved':
      return m.apps_err_slug_reserved();
    case 'taken':
      return m.apps_err_slug_taken();
    default:
      return m.apps_err_slug_invalid();
  }
}

export function urlErrorText(code: UrlError): string {
  return code === 'required' ? m.apps_err_url_required() : m.apps_err_url_invalid();
}

/** Copies the code a page shows; the toast says whether it worked, as does the button ("Copied"). */
async function copyShownCode(code: ShownCode | null): Promise<void> {
  if (!code) return;
  if (await copyText(code.pairing.code)) {
    code.copied = true;
    ui.toasts.show(m.apps_code_copied(), 'ti-copy');
  } else ui.toasts.error(m.error_copy());
}

/** What the caller of `switchApp` hears. */
export interface SwitchHandlers {
  /** The request goes out (after the confirmation, if any). */
  start: () => void;
  /** The app as the server returns it. */
  done: (app: AdminApp) => void;
  /** The request's error; a toast is up to the caller. */
  failed: (error: unknown) => void;
}

/**
 * Switches `app` off (after a confirmation that names its entries too and stays open, busy, until the answer;
 * cancelling it changes nothing) or on.
 */
export function switchApp(app: AdminApp, on: boolean, handlers: SwitchHandlers): void {
  const send = () => {
    handlers.start();
    return api<{ app: AdminApp }>('PATCH', `admin/apps/${app.slug}`, { enabled: on }).then((res) => {
      const name = appName(res.app);
      if (on) ui.toasts.show(m.apps_enabled({ name }), 'ti-eye');
      else ui.toasts.show(m.apps_disabled({ name }), 'ti-eye-off');
      handlers.done(res.app);
      void refreshUpdatesBadge();
    }, handlers.failed);
  };
  if (on) {
    void send();
    return;
  }
  ui.ask({
    title: m.apps_disable_title({ name: appName(app) }),
    text: m.apps_disable_text({ name: nameWithEntries(app) }),
    icon: 'ti-eye-off',
    ok: m.apps_disable_ok(),
    // Everyone loses the app at once: it asks in the danger tone.
    danger: true,
    run: send,
  });
}

/** Form "Add app". */
interface AddForm {
  /** Counts up per opened form: responses only apply to their form. */
  id: number;
  slug: string;
  internal: string;
  busy: boolean;
  /** Errors at the fields: after "Add" or from the server, until the field changes. */
  slugErr: SlugError | null;
  urlErr: UrlError | null;
}

/** The pairing code just made, for the app it belongs to. */
export interface ShownCode {
  slug: string;
  name: string;
  pairing: Pairing;
  /** It is in the clipboard ("Copied"). */
  copied: boolean;
}

/** How long a moved app's row is lit up. */
const LIT_MS = 1400;

export class AppsPage {
  rows = $state<AdminApp[]>([]);
  status = $state<LoadStatus>('loading');
  #error = $state.raw<unknown>(null);
  /** Why it is `failed`: in the current language, and "No connection" only while there is none. */
  readonly failure = $derived(this.status === 'failed' ? loadFailText(this.#error) : '');
  readonly loading = new Loading();
  add = $state<AddForm | null>(null);
  /** Pairing code of the app just added. */
  shown = $state<ShownCode | null>(null);
  /** Announcement after moving an app (live region). */
  moved = $state('');
  /** The app just moved: its row is lit up for a moment. */
  lit = $state<string | null>(null);
  /** The apps of everyone in the user list, accounts and open invitations. */
  readonly #people = new Aside(() =>
    api<{ users: Pick<ListedUser, 'apps'>[] }>('GET', 'users').then(({ users }) => users.map((u) => u.apps ?? {})),
  );
  /** Whether the update check is on, and the newer version of the hub it found, if any. */
  readonly #updates = new Aside(() =>
    api<Pick<UpdatesView, 'enabled' | 'items'>>('GET', 'admin/updates').then(({ enabled, items }) => {
      const hub = items.find((i) => i.kind === 'hub');
      return { enabled, hub: enabled && hub?.available ? hub.latest : null };
    }),
  );

  #seq = 0;
  #formId = 0;
  #disposed = false;
  readonly #retry = new Retry();
  #litTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #order = serial();
  /** Order writes not settled yet. */
  #ordering = 0;
  /** An order write failed: load the list once all have settled. */
  #reconcile = false;
  /** Loads on their way: one a switch discards is replaced (it may be the reload after a failed order write). */
  #loadsOut = 0;

  start(): void {
    void this.retry();
  }

  async load(): Promise<void> {
    const seq = ++this.#seq;
    this.#loadsOut++;
    try {
      const { apps } = await this.loading.run(api<{ apps: AdminApp[] }>('GET', 'admin/apps'));
      if (seq !== this.#seq || this.#disposed) return;
      this.rows = apps;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      if (this.status !== 'ready') {
        this.#error = error;
        this.status = 'failed';
      } else ui.toasts.error(failText(error, m.apps_list_failed()));
    } finally {
      this.#loadsOut--;
    }
  }

  /** Loads the list again, behind queued order writes: an earlier read would show the old order. */
  #refresh(): void {
    if (this.#ordering > 0) this.#reconcile = true;
    else void this.load();
  }

  /** What the list shows beside the apps: the number of people and what the update check knows. */
  #loadAside(): void {
    void this.#people.load();
    void this.#updates.load();
  }

  /** Everyone in the user list, the hub's users; `null` while unknown. */
  get peopleCount(): number | null {
    return this.#people.value?.length ?? null;
  }

  /** The newer version of the hub; `null` without one and while unknown. */
  get hubUpdate(): string | null {
    return this.#updates.value?.hub ?? null;
  }

  /**
   * The newer version of `app`, if any: not one found before the update check or the app was switched off. The check is
   * off if it was when it was last heard of; until then, what the list says about its apps counts.
   */
  updateOf(app: AdminApp): string | null {
    return app.enabled && this.#updates.last?.enabled !== false ? (app.update?.latest ?? null) : null;
  }

  /** How many people have access to `app`, open invitations included; while unknown the accounts it came with. */
  usersOf(app: AdminApp): number {
    return this.#people.value?.filter((apps) => Object.hasOwn(apps, app.slug)).length ?? app.user_count;
  }

  /** The failed card's "Try again" is waiting for the list: the card stays until the answer. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /** The first load, and "Try again" on the failed card. */
  async retry(): Promise<void> {
    if (this.#disposed || this.#retry.running) return;
    const list = this.#retry.run(
      () => this.load(),
      () => this.status === 'failed' && !this.#disposed,
    );
    this.#loadAside();
    await list;
  }

  /**
   * The connection is back (`network.onReturn`): everything loads again. A list that failed to load keeps its card;
   * the first load or "Try again", while on its way, is not dropped for a new one, as often its own answer is what
   * brought the connection back, nor is what loads beside it.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.#retry.running) for (const load of [this.#retry, this.#people, this.#updates]) load.again();
    else if (this.status === 'failed') void this.retry();
    else {
      this.#refresh();
      this.#loadAside();
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#people.dispose();
    this.#updates.dispose();
    this.shown = null;
    clearTimeout(this.#litTimer);
  }

  // Order

  /** Moves an app by `delta` places (−1 up, +1 down) and sends the new order. */
  move(slug: string, delta: -1 | 1): void {
    const from = this.rows.findIndex((a) => a.slug === slug);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= this.rows.length) return;
    const rows = [...this.rows];
    const [app] = rows.splice(from, 1);
    if (!app) return;
    rows.splice(to, 0, app);
    this.rows = rows;
    this.moved = m.apps_moved({ name: appName(app), n: to + 1, total: rows.length });
    this.lit = slug;
    clearTimeout(this.#litTimer);
    this.#litTimer = setTimeout(() => (this.lit = null), LIT_MS);
    const order = rows.map((a) => a.slug);
    // Invalidate a list load on its way: it may predate this order.
    this.#seq++;
    this.#ordering++;
    void this.#order(() => api<{ apps: AdminApp[] }>('PATCH', 'admin/apps', { order }))
      .then(
        () => {},
        (error: unknown) => {
          if (isApiError(error, 422)) ui.toasts.error(m.apps_order_changed());
          else ui.toasts.error(failText(error, m.apps_order_failed()));
          // The app did not stay there.
          this.moved = '';
          if (!lostAccess(error)) this.#reconcile = true;
        },
      )
      .finally(() => {
        // Reload only once the queued writes have settled, so the list shows the order the server ended with;
        // a move after that invalidates this load (`#seq`).
        if (--this.#ordering > 0 || !this.#reconcile) return;
        this.#reconcile = false;
        if (!this.#disposed) void this.load();
      });
  }

  // Adding

  openAdd(): void {
    this.add = { id: ++this.#formId, slug: '', internal: '', busy: false, slugErr: null, urlErr: null };
    this.shown = null;
  }

  closeAdd(): void {
    this.add = null;
  }

  #setForm(patch: Partial<AddForm>): void {
    if (this.add) this.add = { ...this.add, ...patch };
  }

  setSlug(value: string): void {
    // Slugs are lower case; typing upper case is no error.
    this.#setForm({ slug: value.toLowerCase(), slugErr: null });
  }

  setInternal(value: string): void {
    this.#setForm({ internal: value, urlErr: null });
  }

  async submitAdd(): Promise<void> {
    const form = this.add;
    if (!form || form.busy) return;
    // The hint names the path, `/mail`: typed with slashes around it, it is the same address. Inside it, one is an error.
    const slug = trimWs(form.slug).split('/').filter(Boolean).join('/');
    const internal = trimWs(form.internal);
    const slugErr = slugError(slug);
    const urlErr = internalUrlError(internal);
    if (slugErr || urlErr) {
      // Nothing goes out, so the server cannot say that the address is taken: the list does, beside the other error.
      const taken = !slugErr && this.rows.some((a) => a.slug === slug);
      this.#setForm({ slugErr: taken ? 'taken' : slugErr, urlErr });
      return;
    }
    this.#setForm({ busy: true });
    const current = () => this.add?.id === form.id;
    try {
      const res = await api<{ app: AdminApp; pairing: Pairing }>('POST', 'admin/apps', {
        slug,
        internal_url: internal,
      });
      if (this.#disposed) return;
      if (current()) this.add = null;
      this.shown = { slug: res.app.slug, name: appName(res.app), pairing: res.pairing, copied: false };
      ui.toasts.show(m.apps_added({ slug: res.app.slug }), 'ti-plus');
      if (!this.rows.some((a) => a.slug === res.app.slug)) this.rows = [...this.rows, res.app];
      this.#refresh();
    } catch (error) {
      // The hub may have added it all the same, and only its answer got lost. A lost connection loads on its return.
      if (isOffline(error) && !network.offline && !this.#disposed) this.#refresh();
      if (this.#disposed || !current()) {
        ui.toasts.error(failText(error));
        return;
      }
      this.#setForm({ busy: false });
      if (isApiError(error, 422)) {
        const fields = fieldsOf(error);
        const s = fields.slug?.code as SlugError | undefined;
        const u = fields.internal_url?.code as UrlError | undefined;
        if (s || u) {
          this.#setForm({ slugErr: s ?? null, urlErr: u ?? null });
          return;
        }
      }
      if (!lostAccess(error)) ui.toasts.error(failText(error));
    }
  }

  closeShown(): void {
    this.shown = null;
  }

  /** Slugs whose switch is on its way. */
  switching = $state<readonly string[]>([]);

  /** "Switched on" of a row: off after a confirmation, on at once; the row shows the server's answer. */
  setEnabled(slug: string, on: boolean): void {
    const app = this.rows.find((a) => a.slug === slug);
    if (!app || app.enabled === on || this.switching.includes(slug)) return;
    const settle = () => (this.switching = this.switching.filter((s) => s !== slug));
    switchApp(app, on, {
      start: () => (this.switching = [...this.switching, slug]),
      done: (next) => {
        settle();
        if (this.#disposed) return;
        // A list load still on its way may predate the switch: it would show the old state. It is discarded and
        // loaded again after the switch, so that what it was for (e.g. the order after a failed move) still applies.
        const discarded = this.#loadsOut > 0;
        this.#seq++;
        // Only the switch and the event delivery (switching on resets its backoff): a move on its way keeps its order.
        this.rows = this.rows.map((a) =>
          a.slug === slug ? { ...a, enabled: next.enabled, disabled_at: next.disabled_at, events: next.events } : a,
        );
        if (discarded) this.#refresh();
      },
      failed: (error) => {
        settle();
        if (isApiError(error, 404)) ui.toasts.error(m.apps_gone());
        else ui.toasts.error(failText(error, m.apps_switch_failed()));
        if (!this.#disposed && !lostAccess(error)) this.#refresh();
      },
    });
  }

  copyShown(): Promise<void> {
    return copyShownCode(this.shown);
  }
}

/** An account or an open invitation with its role in an app (`GET admin/apps/:slug/users`). */
export interface AppUser extends Pick<ListedUser, 'id' | 'status' | 'name' | 'email' | 'role' | 'avatar' | 'expired'> {
  /** `null`: no access. */
  app_role: string | null;
}

export type AppPageStatus = LoadStatus | 'gone';

export interface AppPageContext {
  /** After removing: back to the list. */
  leave: () => void;
}

/**
 * Whether it is still the app that was paired here: one added anew under the address has another id; one paired again
 * keeps it, but another app may have taken its place.
 */
const samePairing = (a: AdminApp | null, b: AdminApp | null) => a?.id === b?.id && a?.paired_at === b?.paired_at;

export class AppPage {
  app = $state<AdminApp | null>(null);
  status = $state<AppPageStatus>('loading');
  #error = $state.raw<unknown>(null);
  /** Why it is `failed`, see `AppsPage`. */
  readonly failure = $derived(this.status === 'failed' ? loadFailText(this.#error) : '');
  readonly loading = new Loading();
  /** Accounts and open invitations, each with their role in the app; only a paired app has them. */
  readonly people: Aside<AppUser[]>;
  /** The installed and the newest versions, as the update check knows them. */
  readonly updates = new Aside(() => api<UpdatesView>('GET', 'admin/updates'));
  /** The licenses of what the app ships: their dialog and the list (`showLicenses`). */
  readonly licenses: LicenseDialogState;
  /** The app that list is of, as it was then. */
  #listed: AdminApp | null = null;
  /** The pairing code just made (shown once). */
  shown = $state<ShownCode | null>(null);
  /** "New pairing code" is on its way. */
  coding = $state(false);
  /** The switch is on its way. */
  switching = $state(false);

  readonly #slug: string;
  readonly #ctx: AppPageContext;
  #seq = 0;
  #disposed = false;
  readonly #retry = new Retry();
  readonly #save = serial();
  /** Counts `setDefault` calls: only the latest one's response or failure shows. */
  #defaultGen = 0;
  /** Default saves not settled yet; a reload waits for them (`#reload`). */
  #saving = 0;
  #reloadAfterSaves = false;
  /** Loads on their way: one that an action discards is replaced. */
  #loadsOut = 0;

  constructor(slug: string, ctx: AppPageContext) {
    this.#slug = slug;
    this.#ctx = ctx;
    this.people = new Aside(() =>
      api<{ users: AppUser[]; invites: AppUser[] }>('GET', `admin/apps/${slug}/users`).then((res) => [
        ...res.users,
        ...res.invites,
      ]),
    );
    this.licenses = new LicenseDialogState(licensesOf(slug));
  }

  get slug(): string {
    return this.#slug;
  }

  start(): void {
    void this.retry();
  }

  /**
   * Loads everything: the app and the versions, then who has access – asked for after the app, as it depends on the
   * app's state and, for open invitations, on its default. An app that was not paired so far (the first load, too)
   * shows together with both, so nothing jumps in later; one that was shows at once, and they follow. If only the app
   * fails to load again, it stays as it was, but who has access is asked for all the same. What stands beside the app
   * and has nothing to show yet keeps its request on its way, see `Aside.load`.
   */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const current = () => seq === this.#seq && !this.#disposed;
    this.#loadsOut++;
    const updates = this.updates.load(true);
    const request = async () => {
      const { app } = await api<{ app: AdminApp }>('GET', `admin/apps/${this.#slug}`);
      if (app.state !== 'paired' || !current()) return app;
      const beside = Promise.all([this.people.load(true), updates]);
      if (this.app?.state !== 'paired') await beside;
      return app;
    };
    try {
      const app = await this.loading.run(request());
      if (!current()) return;
      if (!samePairing(app, this.app)) this.licenses.close();
      this.app = app;
      this.status = 'ready';
    } catch (error) {
      if (!current()) return;
      if (isApiError(error, 404)) {
        this.#gone();
        return;
      }
      lostAccess(error);
      if (this.status !== 'ready') {
        this.#error = error;
        this.status = 'failed';
        return;
      }
      ui.toasts.error(failText(error, m.apps_app_failed()));
      if (this.app?.state === 'paired') void this.people.load(true);
    } finally {
      this.#loadsOut--;
    }
  }

  /** The failed card's "Try again" is waiting for the app: the card stays until the answer. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /** The first load, and "Try again" on the failed card. */
  async retry(): Promise<void> {
    if (this.#disposed) return;
    await this.#retry.run(
      () => this.load(),
      () => !this.#disposed && this.status === 'failed',
    );
  }

  /**
   * The connection is back (`network.onReturn`): everything loads again. A page that failed to load keeps its card;
   * the first load or "Try again", while on its way, is not dropped for a new one, nor is the first request for what
   * stands beside the app, even if the page waits for it no longer.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.#retry.running) for (const load of [this.#retry, this.people, this.updates]) load.again();
    else if (this.status === 'failed') void this.retry();
    else if (this.#saving > 0) this.#reloadAfterSaves = true;
    else void this.load();
  }

  dispose(): void {
    this.#disposed = true;
    this.people.dispose();
    this.updates.dispose();
    this.shown = null;
  }

  /**
   * Opens the licenses; their list loads once, and again for another version of the app, which ships other packages, or
   * once another app may answer under this address.
   */
  showLicenses = (): void => {
    const { app } = this;
    if (!samePairing(app, this.#listed) || app?.version !== this.#listed?.version) this.licenses.store.reset();
    this.#listed = app;
    this.licenses.show();
  };

  /** "App not found": its licenses go with it. */
  #gone(): void {
    this.status = 'gone';
    this.licenses.close();
  }

  /** A failed action: toast; 404 shows "App not found", 401/403 reload the account, others load the page again. */
  #failed(error: unknown, text?: string): void {
    if (isApiError(error, 404)) {
      ui.toasts.error(m.apps_gone());
      if (!this.#disposed) this.#gone();
      return;
    }
    ui.toasts.error(failText(error, text));
    if (this.#disposed || lostAccess(error)) return;
    this.#reload();
  }

  /**
   * Loads again after an action, once the queued default saves have settled: it then reads the default the server
   * ended with. Who has access may have been asked for before the action: that answer no longer counts.
   */
  #reload(): void {
    if (this.#saving > 0) {
      this.#reloadAfterSaves = true;
      return;
    }
    this.people.drop();
    void this.load();
  }

  /**
   * Shows what an action changed (`patch`), and only that: its `answer` may be older than another one's. A load still
   * on its way may predate it too and would show the old state: it is discarded and sent again. An app paired
   * meanwhile is loaded again as well, with everything that comes with it.
   */
  #changed(answer: AdminApp, patch: Partial<AdminApp>): void {
    if (this.#disposed || !this.app) return;
    const again = this.#loadsOut > 0 || answer.state !== this.app.state;
    this.#seq++;
    this.app = { ...this.app, ...patch };
    if (again) this.#reload();
  }

  async newCode(): Promise<void> {
    if (this.coding || !this.app) return;
    this.coding = true;
    try {
      const res = await api<{ app: AdminApp; pairing: Pairing }>('POST', `admin/apps/${this.#slug}/pairing-code`);
      if (this.#disposed) return;
      this.#changed(res.app, { pairing: res.app.pairing });
      // It is shown only now: it takes the place of the licenses, if those were opened while it was on its way.
      this.licenses.close();
      this.shown = { slug: this.#slug, name: appName(res.app), pairing: res.pairing, copied: false };
    } catch (error) {
      this.#failed(error);
    } finally {
      this.coding = false;
    }
  }

  closeShown(): void {
    this.shown = null;
  }

  copyShown(): Promise<void> {
    return copyShownCode(this.shown);
  }

  /** "Switched on": off after a confirmation, on at once; shows the server's answer. */
  setEnabled(on: boolean): void {
    const app = this.app;
    if (!app || app.enabled === on || this.switching) return;
    switchApp(app, on, {
      start: () => (this.switching = true),
      done: (next) => {
        const { enabled, disabled_at, events } = next;
        this.switching = false;
        // Switching on resets the event delivery's backoff.
        this.#changed(next, { enabled, disabled_at, events });
      },
      failed: (error) => {
        this.switching = false;
        this.#failed(error, m.apps_switch_failed());
      },
    });
  }

  /** Access default for new users: shown at once, back on an error. The page loads again after it, see `load`. */
  setDefault(value: AccessDefault): void {
    const app = this.app;
    if (!app || app.access_default === value) return;
    const before = app.access_default;
    const gen = ++this.#defaultGen;
    // A load on its way predates this change: it would show the old default.
    this.#seq++;
    this.app = { ...app, access_default: value };
    const show = (access_default: AccessDefault) => {
      if (!this.#disposed && gen === this.#defaultGen && this.app) this.app = { ...this.app, access_default };
    };
    this.#saving++;
    void this.#save(() => api<{ app: AdminApp }>('PATCH', `admin/apps/${this.#slug}`, { access_default: value }))
      .then(
        (res) => {
          show(res.app.access_default);
          ui.toasts.show(m.apps_default_saved());
          // Who is invited without a choice of their own gets what the default gives: the list follows it.
          this.#reload();
        },
        (error: unknown) => {
          show(before);
          // Every failure loads again as well: the server's default then shows.
          this.#failed(error, m.apps_default_failed());
        },
      )
      .finally(() => {
        if (--this.#saving > 0 || !this.#reloadAfterSaves) return;
        this.#reloadAfterSaves = false;
        if (!this.#disposed) this.#reload();
      });
  }

  /** "Remove app": the confirmation names its entries too and stays open, busy, until the answer; then the list. */
  remove(): void {
    const app = this.app;
    if (!app) return;
    const name = appName(app);
    ui.ask({
      title: m.apps_remove_title({ name }),
      text: m.apps_remove_text({ name: nameWithEntries(app) }),
      icon: 'ti-trash',
      ok: m.apps_remove(),
      danger: true,
      run: () =>
        api('DELETE', `admin/apps/${this.#slug}`)
          .catch((error: unknown) => {
            // Removed in the meantime: done.
            if (!isApiError(error, 404)) throw error;
          })
          .then(
            () => {
              ui.toasts.show(m.apps_removed({ name }), 'ti-trash');
              void refreshUpdatesBadge();
              if (!this.#disposed) this.#ctx.leave();
            },
            (error: unknown) => this.#failed(error, m.apps_remove_failed()),
          ),
    });
  }
}
