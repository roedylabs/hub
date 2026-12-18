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
 * too. "Add app" asks for the slug (the address `/<slug>/`) and the internal
 * address; the response carries the first pairing code, a secret that is
 * shown once with "Copy" and forgotten when it is closed. Field errors are
 * checked before sending like the server does (`apps::check_slug`,
 * `apps::internal_origin`) and shown at the field, as are the server's
 * (`fields.slug`, `fields.internal_url`). Each row has the switch "Switched
 * on" (`switchApp`, below).
 *
 * App page: status, addresses, version, the event delivery, "New pairing
 * code" (shown once), the access default for new users (`PATCH
 * admin/apps/:slug`; existing access stays as it is, the page says so), the
 * roles of the manifest, who has access (`GET admin/apps/:slug/users`) and
 * "Remove app" after a confirmation. A 404 shows "App not found".
 *
 * Both pages switch an app off and on (`PATCH admin/apps/:slug` with
 * `enabled`, `switchApp`): off only after a confirmation that says what
 * happens (gone from the home page, `503` at its address, events wait), on
 * at once. The switch shows the new state only once the server has it.
 *
 * Only the latest load writes; nothing writes after `dispose`, failed actions
 * still show their toast. 401/403 reload the account (`lostAccess`).
 */
import { lostAccess } from '#lib/access.ts';
import { api, failText, fieldsOf, isApiError, loadFailText, Loading, ui } from '@roedy/ui';
import type { UpdatesView } from '#lib/admin-updates.svelte.ts';
import { appName, nameWithEntries, type AccessDefault, type AdminApp, type Pairing } from '#lib/apps.ts';
import { copyText } from '#lib/clipboard.svelte.ts';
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

/** Copies a pairing code; the toast says whether it worked, as does the result. */
async function copyCode(code: string): Promise<boolean> {
  const copied = await copyText(code);
  if (copied) ui.toasts.show(m.apps_code_copied(), 'ti-copy');
  else ui.toasts.error(m.error_copy());
  return copied;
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
  failure = $state('');
  /** The failed card's "Try again" is waiting for the list: the card stays until the answer. */
  retrying = $state(false);
  readonly loading = new Loading();
  add = $state<AddForm | null>(null);
  /** Pairing code of the app just added. */
  shown = $state<ShownCode | null>(null);
  /** Announcement after moving an app (live region). */
  moved = $state('');
  /** The app just moved: its row is lit up for a moment. */
  lit = $state<string | null>(null);
  /** The apps of everyone in the user list, accounts and open invitations; `null` until it is there. */
  #people = $state.raw<readonly Record<string, string>[] | null>(null);
  /** The newer version of the hub that the update check found, if any. */
  hubUpdate = $state<string | null>(null);

  #seq = 0;
  #asideSeq = 0;
  #formId = 0;
  #disposed = false;
  /** The connection returned while "Try again" ran: if that try fails, the list loads once more. */
  #againOnFail = false;
  #litTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #order = serial();
  /** Order writes not settled yet. */
  #ordering = 0;
  /** An order write failed: load the list once all have settled. */
  #reconcile = false;
  /** Loads on their way: one a switch discards is replaced (it may be the reload after a failed order write). */
  #loadsOut = 0;

  start(): void {
    void this.load();
    this.#loadAside();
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
        this.failure = loadFailText(error);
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

  /**
   * What the list shows beside the apps: the number of people and the hub's update. What fails to load is unknown
   * again, not as it was: by then the list may be newer and the hub up to date.
   */
  #loadAside(): void {
    const seq = ++this.#asideSeq;
    const current = () => seq === this.#asideSeq && !this.#disposed;
    void api<{ users: Pick<ListedUser, 'apps'>[] }>('GET', 'users').then(
      ({ users }) => {
        if (current()) this.#people = users.map((u) => u.apps ?? {});
      },
      () => {
        if (current()) this.#people = null;
      },
    );
    void api<Pick<UpdatesView, 'items'>>('GET', 'admin/updates').then(
      ({ items }) => {
        const hub = items.find((i) => i.kind === 'hub');
        if (current()) this.hubUpdate = hub?.available ? hub.latest : null;
      },
      () => {
        if (current()) this.hubUpdate = null;
      },
    );
  }

  /** Everyone in the user list, the hub's users; `null` while unknown. */
  get peopleCount(): number | null {
    return this.#people?.length ?? null;
  }

  /** How many people have access to `app`, open invitations included; while unknown the accounts it came with. */
  usersOf(app: AdminApp): number {
    return this.#people?.filter((apps) => Object.hasOwn(apps, app.slug)).length ?? app.user_count;
  }

  /** "Try again": the card stays, its button busy, until the answer; once more if the connection returned meanwhile. */
  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    this.#loadAside();
    try {
      do {
        this.#againOnFail = false;
        await this.load();
      } while (this.#againOnFail && this.status === 'failed' && !this.#disposed);
    } finally {
      this.retrying = false;
      this.#againOnFail = false;
    }
  }

  /**
   * The connection is back (`network.onReturn`): everything loads again. A list that failed to load keeps its card;
   * while "Try again" runs, its try is not dropped for a new one.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.status === 'failed' && !this.retrying) {
      void this.retry();
      return;
    }
    if (this.retrying) this.#againOnFail = true;
    else this.#refresh();
    this.#loadAside();
  }

  dispose(): void {
    this.#disposed = true;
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
    // The hint names the path, `/mail/`: typed with its slashes it is the same address. Inside it, one is an error.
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

  async copyShown(): Promise<void> {
    const code = this.shown;
    if (code && (await copyCode(code.pairing.code))) code.copied = true;
  }
}

/** Row of "Access" on an app's page (`GET admin/apps/:slug/users`). */
export interface AppUser {
  id: string;
  status: 'active' | 'locked' | 'invited';
  name: string | null;
  email: string;
  role: 'admin' | 'user';
  app_role: string | null;
}

export type AppPageStatus = LoadStatus | 'gone';

export interface AppPageContext {
  /** After removing: back to the list. */
  leave: () => void;
}

export class AppPage {
  app = $state<AdminApp | null>(null);
  status = $state<AppPageStatus>('loading');
  failure = $state('');
  readonly loading = new Loading();
  users = $state<AppUser[]>([]);
  usersStatus = $state<LoadStatus>('loading');
  /** The pairing code just made (shown once). */
  pairing = $state<Pairing | null>(null);
  /** "New pairing code" or the access default on its way. */
  busy = $state(false);

  readonly #slug: string;
  readonly #ctx: AppPageContext;
  #seq = 0;
  #usersSeq = 0;
  #disposed = false;
  readonly #save = serial();
  /** Counts `setDefault` calls: only the latest one's response or failure shows. */
  #defaultGen = 0;
  /** Default saves not settled yet; a reload waits for them (`#reload`). */
  #saving = 0;
  #reloadAfterSaves = false;
  /** Loads on their way: one a switch discards is replaced. */
  #loadsOut = 0;

  constructor(slug: string, ctx: AppPageContext) {
    this.#slug = slug;
    this.#ctx = ctx;
  }

  get slug(): string {
    return this.#slug;
  }

  start(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const seq = ++this.#seq;
    this.#loadsOut++;
    try {
      const { app } = await this.loading.run(api<{ app: AdminApp }>('GET', `admin/apps/${this.#slug}`));
      if (seq !== this.#seq || this.#disposed) return;
      this.app = app;
      this.status = 'ready';
      if (app.state === 'paired') void this.loadUsers();
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      if (isApiError(error, 404)) {
        this.status = 'gone';
        return;
      }
      lostAccess(error);
      if (this.status !== 'ready') {
        this.failure = loadFailText(error);
        this.status = 'failed';
      } else ui.toasts.error(failText(error, m.apps_app_failed()));
    } finally {
      this.#loadsOut--;
    }
  }

  async loadUsers(): Promise<void> {
    const seq = ++this.#usersSeq;
    try {
      const res = await api<{ users: AppUser[]; invites: AppUser[] }>('GET', `admin/apps/${this.#slug}/users`);
      if (seq !== this.#usersSeq || this.#disposed) return;
      this.users = [...res.users, ...res.invites];
      this.usersStatus = 'ready';
    } catch {
      if (seq !== this.#usersSeq || this.#disposed) return;
      if (this.usersStatus !== 'ready') this.usersStatus = 'failed';
    }
  }

  async retry(): Promise<void> {
    this.status = 'loading';
    await this.load();
  }

  dispose(): void {
    this.#disposed = true;
  }

  /** A failed action: toast; 404 shows "App not found", 401/403 reload the account, others reload the app. */
  #failed(error: unknown, text?: string): void {
    if (isApiError(error, 404)) {
      ui.toasts.error(m.apps_gone());
      if (!this.#disposed) this.status = 'gone';
      return;
    }
    ui.toasts.error(failText(error, text));
    if (this.#disposed || lostAccess(error)) return;
    this.#reload();
  }

  /** Loads the app again, once the queued default saves have settled: it then reads the default the server ended with. */
  #reload(): void {
    if (this.#saving > 0) this.#reloadAfterSaves = true;
    else void this.load();
  }

  async newCode(): Promise<void> {
    if (this.busy || !this.app) return;
    this.busy = true;
    try {
      const res = await api<{ app: AdminApp; pairing: Pairing }>('POST', `admin/apps/${this.#slug}/pairing-code`);
      if (this.#disposed) return;
      // A new code never changes the default, and the response may predate a save of it: the shown one stays.
      const shown = this.app?.access_default;
      this.app = shown ? { ...res.app, access_default: shown } : res.app;
      this.pairing = res.pairing;
    } catch (error) {
      this.#failed(error);
    } finally {
      this.busy = false;
    }
  }

  closeCode(): void {
    this.pairing = null;
  }

  copyCode(): void {
    if (this.pairing) void copyCode(this.pairing.code);
  }

  /** "Switched on": off after a confirmation, on at once; shows the server's answer. */
  setEnabled(on: boolean): void {
    const app = this.app;
    if (!app || app.enabled === on || this.busy) return;
    switchApp(app, on, {
      start: () => (this.busy = true),
      done: (next) => {
        this.busy = false;
        if (this.#disposed || !this.app) return;
        // A load still on its way may predate the switch: it would show the old state. It is discarded and
        // loaded again after the switch.
        const discarded = this.#loadsOut > 0;
        this.#seq++;
        // Only the switch: the response may predate a save of the default.
        this.app = { ...this.app, enabled: next.enabled, disabled_at: next.disabled_at, events: next.events };
        if (discarded) this.#reload();
      },
      failed: (error) => {
        this.busy = false;
        this.#failed(error, m.apps_switch_failed());
      },
    });
  }

  /** Access default for new users: shown at once, back on an error. */
  setDefault(value: AccessDefault): void {
    const app = this.app;
    if (!app || app.access_default === value) return;
    const before = app.access_default;
    const gen = ++this.#defaultGen;
    // A load on its way predates this change: it would show the old default.
    this.#seq++;
    this.app = { ...app, access_default: value };
    const current = () => !this.#disposed && gen === this.#defaultGen && !!this.app;
    this.#saving++;
    void this.#save(() => api<{ app: AdminApp }>('PATCH', `admin/apps/${this.#slug}`, { access_default: value }))
      .then(
        (res) => {
          // Not the switch: the response may predate a switch that succeeded meanwhile.
          if (current() && this.app) {
            const { enabled, disabled_at, events } = this.app;
            this.app = { ...res.app, enabled, disabled_at, events };
          }
          ui.toasts.show(m.apps_default_saved());
        },
        (error: unknown) => {
          if (current() && this.app) this.app = { ...this.app, access_default: before };
          // Every failure loads the app again (after the queued saves): the server's default then shows.
          this.#failed(error, m.apps_default_failed());
        },
      )
      .finally(() => {
        if (--this.#saving > 0 || !this.#reloadAfterSaves) return;
        this.#reloadAfterSaves = false;
        if (!this.#disposed) void this.load();
      });
  }

  /** "Remove app" after confirmation; then back to the list. */
  remove(): void {
    const app = this.app;
    if (!app) return;
    const name = appName(app);
    ui.ask({
      title: m.apps_remove_title({ name }),
      text: m.apps_remove_text({ name }),
      icon: 'ti-trash',
      ok: m.apps_remove(),
      danger: true,
      run: () => {
        void api('DELETE', `admin/apps/${this.#slug}`)
          .catch((error: unknown) => {
            // Removed in the meantime: done.
            if (!isApiError(error, 404)) throw error;
          })
          .then(
            () => {
              ui.toasts.show(m.apps_removed({ name }));
              if (!this.#disposed) this.#ctx.leave();
            },
            (error: unknown) => this.#failed(error, m.apps_remove_failed()),
          );
      },
    });
  }
}
