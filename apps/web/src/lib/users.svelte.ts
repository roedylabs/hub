/**
 * Administration › Users against the users API: the list from `GET users` (users and invitations) with search,
 * status filter, sorting and a selection with its bulk actions (`users/bulk`: the role from a list above the
 * selection's bar, app access in a dialog, suspend, reactivate, remove), inviting in a dialog (`POST invites`) with
 * its result – every address not sent by email with "Copy link" (`GET invites/:id/link`) –, and a person's page with
 * the actions of one row and an account's details (`GET users/:id`: signed-in devices, recovery codes).
 *
 * The hub's toasts have no undo: a role, reactivating and app access change
 * the display immediately and go to the server right away; if one fails, the
 * rows return with the error toast. What asks first – suspending, removing,
 * revoking an invitation, "Reset multi-factor", for one person or the
 * selection – keeps its confirmation busy until the server answers and only
 * then shows the change. Local changes the server does not know yet also
 * apply to lists loaded in the meantime (`#overlays`); after every action the
 * list loads again. A row
 * that returns gets the values the server confirmed last in request order
 * (`#confirmed`, `#stamp`), never those of a change rejected meanwhile.
 *
 * Request sequencing: only the latest list load writes (`#seq`), and only the
 * latest details request for the person still shown (`#detailSeq`); an
 * invitation response only closes its own dialog (`InviteForm.id`); nothing
 * writes state after the page is left (`dispose`), only failed actions still
 * show their error toast. The search filters the loaded list locally.
 *
 * App access (`apps` of every row: slug → role): a person's page and the
 * invitation dialog offer "No access" or a role per paired app
 * (`GET admin/apps`); a change on a person's page goes out at once (`PUT|DELETE
 * users/:id/apps/:slug`, for invitations `PATCH invites/:id` with `apps`)
 * and stays shown over lists loaded meanwhile until its response (`#access`);
 * the invitation dialog sends only the apps the administrator changed – the
 * others get their default when the invitation is accepted. The selection's
 * "App access" sends `users/bulk` with `access` once per changed app. A
 * pending app (409 `app_pending`), a role the app no longer has (422) or an
 * app removed meanwhile reload the apps and the list; in the invitation dialog
 * they show at the app (`fields["apps.<slug>"]`).
 *
 * A person's page (`/hub/admin/users/[id]`, `show`) uses the same state for one row: the list (the only source of an
 * invitation), the system mail and the apps load as on the list, and an account's details load once the list
 * has it. Its confirmations wait for the server – the dialog stays busy – and only then show the
 * change: "Suspend", "Reset multi-factor", "Password link" (`POST users/:id/password-link`: sent, or without
 * system mail copied – a link the browser refuses to copy stays on the page, `pwKept`, to copy from there; 502
 * `mail_failed` is an error) and "Remove" or "Revoke invitation", which then go back to the list with their toast.
 * A row gone in the meantime needs no toast there: the page says so itself.
 *
 * Domain errors: `invalid` with `fields` (`emails.<i>`, `name`, `emails`
 * `too_many`), `rate_limited` with `retry_after` (inviting: the dialog locks with
 * the wait time), `mail_failed` on "Resend" (a note on the person's page with "Copy
 * link", for an expired invitation with "Extend"; `POST invites` reports
 * unsent mails per address instead), `last_admin`,
 * `mfa_disabled`, `not_found` (gone in the meantime: toast and reload; for
 * removing it counts as done).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/users.svelte.ts`) without the
 * deferred actions with undo, the list kept for the session (`keptUsers`),
 * the search and invitation shortcuts of the shell and the time zone of the
 * settings; with a person's page in place of the expanded row, "Requested a new
 * invitation" (`requested_at`) and the system mail from
 * `GET admin/system-mail` instead of `auth/me`.
 */
import { PALETTE, type PaletteName } from '@roedy/tokens';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { lostAccess } from '#lib/access.ts';
import {
  ago,
  api,
  ApiError,
  AVATAR_DEFAULT,
  avatarColors,
  failText,
  fieldsOf,
  formatNumber,
  type IconName,
  isApiError,
  type KeyInput,
  Loading,
  pageAccount,
  retryAfter,
  type SettingsFilterChip,
  ui,
  waitText,
} from '@roedy/ui';
import {
  accessOptions,
  appName,
  defaultAccess,
  isPaired,
  textIn,
  type AccessChoice,
  type AdminApp,
} from '#lib/apps.ts';
import { copyPending, copyText } from '#lib/clipboard.svelte.ts';
import { cardDate } from '#lib/datetime-input.ts';
import { Countdown } from '#lib/countdown.svelte.ts';
import { isEmail } from '#lib/email.ts';
import { Aside, Failure, Retry } from '#lib/load.svelte.ts';
import { intlLocale } from '#lib/locale.ts';
import { nameError, nameErrorText, normalizeName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { initialsOf, session } from '#lib/state/session.svelte.ts';

/** At most this many addresses at once (`POST invites`, `MAX_INVITES` of the server). */
export const MAX_INVITES = 50;

export type Role = 'admin' | 'user';
export type UserStatus = 'active' | 'locked' | 'invited';
export type UsersFilter = 'all' | UserStatus;
export type SortKey = 'name' | 'role' | 'status';
export type ListStatus = 'loading' | 'ready' | 'failed';

/** Entry of `GET users` (`api::users::user_json` or `api::invites::invite_json`). */
export interface ListedUser {
  id: string;
  status: UserStatus;
  /** Display name; for invitations only if it was in the form. */
  name: string | null;
  email: string;
  role: Role;
  /** Confirmed authenticator app (users only). */
  mfa?: boolean;
  last_seen_at?: string | null;
  created_at: string;
  invited_by?: { id: string; name: string | null } | null;
  /** Last successful sending; empty = "Not sent". */
  mail_sent_at?: string | null;
  expires_at?: string;
  expired?: boolean;
  /** The invitee asked for a new invitation (expired invitations, `invites/:token/request`). */
  requested_at?: string | null;
  /** Paired apps with access, slug → role; for invitations what accepting gives now. */
  apps?: Record<string, string>;
  /** The colour the user picked for their initials, `null` for none (users only). */
  avatar?: { color: string | null };
}

/** Signed-in device of `GET users/:id` (without IP addresses). */
export interface UserSession {
  created_at: string;
  last_seen_at: string | null;
}

/** What `GET users/:id` adds to the row. */
export interface UserDetails {
  sessions: UserSession[];
  /** Unused and total recovery codes; `null` without codes. */
  recovery_codes: { unused: number; total: number } | null;
}

/** Details of the expanded row. */
export interface DetailsState {
  id: string;
  status: 'loading' | 'ready' | 'failed';
  data: UserDetails | null;
  /** Failed, and loading again: the error stays until the answer. */
  retrying?: boolean;
}

/** Response of `POST invites`. */
interface CreatedInvites {
  invites: { id: string; email: string; sent: boolean; recorded?: boolean }[];
  system_mail: boolean;
}

/** Response of `POST users/:id/password-link`: sent to the account's address, or without system mail the link, once. */
type PasswordLink = { sent: true; email: string } | { sent: false; url: string };

/** Form "Invite people". */
interface InviteForm {
  /** Counts up per opened form: responses only apply to their form. */
  id: number;
  /** Text in the field, not yet a chip. */
  email: string;
  name: string;
  list: string[];
  role: Role;
  busy: boolean;
  /** Name error of the server (`fields.name`) until the name changes. */
  nameErr: 'too_long' | 'invalid' | null;
  /** Access the administrator chose per app; apps not named get their default on acceptance. */
  apps: Record<string, AccessChoice>;
  /** Errors of the server per app (`fields["apps.<slug>"]`) until its choice changes. */
  appErr: Record<string, AppError>;
}

/** Reasons of `fields["apps.<slug>"]` of `POST invites`. */
export type AppError = 'not_found' | 'app_pending' | 'invalid';

/** Bulk action "App access": the choice per app; `undefined` keeps it. */
interface BulkAccess {
  /** The accounts it was opened for: a reload adds none, and one of them gone closes the dialog (`#accessLost`). */
  ids: string[];
  choices: Record<string, AccessChoice | undefined>;
  busy: boolean;
}

/** `apps` of a row with `slug` set to `value` (`null`: no access). */
function withApp(apps: Record<string, string> | undefined, slug: string, value: AccessChoice): Record<string, string> {
  const next = { ...apps };
  if (value === null) delete next[slug];
  else next[slug] = value;
  return next;
}

/** Result after "Send invitation" if not all mails went out. */
interface InviteResult {
  /**
   * Unsent invitations as `POST invites` returned them: shown even before the list has them. `off`: created without
   * system mail; otherwise their mail failed. Each keeps its own when the next result joins.
   */
  invites: { id: string; email: string; off: boolean }[];
  n: number;
  /** The invitations a list loaded since accounts for: one of them missing from it was revoked or accepted. */
  listed: string[];
  /** Invitations whose link was copied from the result ("Copied"). */
  copied: string[];
}

/** Roles (order = sorting "Role"). */
export const ROLES: readonly Role[] = ['admin', 'user'];
const STATUS_ORDER: Record<UserStatus, number> = { active: 0, invited: 1, locked: 2 };
const STATUSES: readonly UserStatus[] = ['active', 'invited', 'locked'];
/** Fields that actions of the list change. */
type RowPatch = Partial<Pick<ListedUser, 'role' | 'status' | 'mfa'>>;
const patchKeys = (patch: Partial<Record<keyof RowPatch, unknown>>) => Object.keys(patch) as (keyof RowPatch)[];

/**
 * Value of a field the server has, and when it was confirmed: the position (`#stamp`) of the change or list
 * request that reported it. The server applies requests in the order they arrive, so a later position wins.
 */
interface Confirmed {
  value: RowPatch[keyof RowPatch];
  at: number;
}

/** Local change the server does not know yet (call on its way). */
interface Overlay {
  ids: readonly string[];
  /** Changed fields; without: rows removed. */
  patch?: RowPatch;
  /** These of its rows without this change (as the server still knows them). */
  undo: (rows: ListedUser[], ids: readonly string[]) => ListedUser[];
  /** A newer list from the server: the base for `undo`. */
  rebase?: (users: ListedUser[]) => void;
}

/** Lifting a local change: revert it or, if the server knows it, settle it. */
interface Change {
  revert: () => void;
  /** Settle; with `confirmed` only these rows, the others return (what `users/bulk` skipped). */
  settle: (confirmed?: readonly string[]) => void;
}

/** Separators between addresses in the field (comma, semicolon, whitespace). */
const SEP = /[\s,;]+/;

export const roleLabel = (r: Role) => (r === 'admin' ? m.users_role_admin() : m.users_role_user());
export const roleDesc = (r: Role) => (r === 'admin' ? m.users_role_admin_desc() : m.users_role_user_desc());
export const roleIcon = (r: Role): IconName => (r === 'admin' ? 'ti-crown' : 'ti-user');
export const statusLabel = (s: UserStatus) =>
  s === 'active' ? m.users_status_active() : s === 'invited' ? m.users_status_invited() : m.users_status_locked();

/** Shown name: name, otherwise the address. */
export const displayName = (u: Pick<ListedUser, 'name' | 'email'>) => u.name || u.email;
const people = (n: number) => (n === 1 ? m.users_people_one() : m.users_people_many({ n: formatNumber(n) }));
/** Who changed for a toast: the name of a single changed row, otherwise the number. */
function whoOf(list: readonly ListedUser[], changed: readonly string[]): string {
  const one = changed.length === 1 ? list.find((u) => u.id === changed[0]) : undefined;
  return one ? displayName(one) : people(changed.length);
}

/** Point in time of the row: for invitations the last sending, for users the last activity. */
export function atOf(u: ListedUser): number {
  const iso = u.status === 'invited' ? (u.mail_sent_at ?? u.created_at) : (u.last_seen_at ?? u.created_at);
  return Date.parse(iso) || 0;
}

/**
 * The colour (fill, text) of someone's initials: the one they picked, the hub's apricot until then (`AVATAR_DEFAULT`),
 * as everywhere they show up.
 */
export function avatarOf(color: string | null | undefined): readonly [string, string] {
  return PALETTE[color && Object.hasOwn(PALETTE, color) ? (color as PaletteName) : AVATAR_DEFAULT];
}

function splitAddresses(value: string): string[] {
  return value.split(SEP).filter(Boolean);
}

/** Append addresses, duplicates regardless of case only once. */
function addAddresses(list: readonly string[], tokens: readonly string[]): string[] {
  const out = [...list];
  for (const raw of tokens) {
    const t = raw.trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/** Rejects except for 404: something removed in the meantime is gone as intended. */
function goneIsDone(call: Promise<unknown>): Promise<unknown> {
  return call.catch((error: unknown) => {
    if (isApiError(error, 404)) return null;
    throw error;
  });
}

type ChipKind = 'ok' | 'bad' | 'dup';

/** An address marked red in "Invite people": invalid, or taken by an account. */
export interface BadChip {
  email: string;
  kind: Exclude<ChipKind, 'ok'>;
}

/** Key in a field (`#lib/keys.ts`). */
export type { KeyInput };

export class UsersPage {
  rows = $state<ListedUser[]>([]);
  status = $state<ListStatus>('loading');
  readonly #failure = new Failure();
  /** Reason the first load failed (text of the card). */
  readonly failure = $derived(this.#failure.text);
  /** Skeleton only after the skeleton delay. */
  readonly loading = new Loading();
  /** System mail set up (`GET admin/system-mail`, `system_mail` of `POST invites`); until known: yes. */
  hasMail = $state(true);

  q = $state('');
  filter = $state<UsersFilter>('all');
  sort = $state<SortKey>('name');
  dir = $state<1 | -1>(1);
  /** Details of the person's account on its page (`GET users/:id`). */
  details = $state<DetailsState | null>(null);
  selected = $state<string[]>([]);
  invite = $state<InviteForm | null>(null);
  result = $state<InviteResult | null>(null);
  /** "Resend" failed (`mail_failed`). */
  sendFail = $state<string | null>(null);
  /**
   * A person's page: the password link the browser refused to copy, kept in the page's memory only (never stored or
   * logged) to copy from there, until the page closes or the page learns that it no longer works: a new link replaces
   * it, as may a failure past the point where the server creates one, and suspending the account discards it (the
   * page's own suspension, or a reload that lists the account as suspended). A request the server refuses before that,
   * such as the rate limit, leaves it as it is.
   */
  pwKept = $state<{ id: string; url: string } | null>(null);
  /** The latest password link asked for, unless a reload has listed its account as suspended since (see `load`). */
  #asked: { id: string } | null = null;
  /** The selection's list of roles above its bar ("Change role"). */
  rolesOpen = $state(false);
  /** Rows with a running request, and which (resend, extend). */
  readonly busy = new SvelteMap<string, 'resend' | 'extend'>();
  /** Lock of "Send invitation" after 429 (`invites.mail`); the wait time runs along. */
  readonly inviteLock = new Countdown<'invite'>();
  /** Apps of the administration (`GET admin/apps`); access is given in the paired ones. */
  apps = $state<AdminApp[]>([]);
  paired = $derived(this.apps.filter(isPaired));
  /** Bulk action "App access" while open. */
  bulkAccess = $state<BulkAccess | null>(null);

  /** Addresses reported by the server as taken or invalid (lower case), per form. */
  readonly #taken = new SvelteSet<string>();
  readonly #invalid = new SvelteSet<string>();
  #overlays: Overlay[] = [];
  /**
   * Confirmed values of the fields changes are on their way for, per row; kept while any change (also a removal)
   * of the row is on its way. A change on its way is no baseline: reverting or restoring a row falls back to these.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, nothing renders it (like `#overlays`)
  readonly #confirmed = new Map<string, Partial<Record<keyof RowPatch, Confirmed>>>();
  /** Counts changes and list requests in the order they go out (`Confirmed.at`). */
  #stamp = 0;
  #seq = 0;
  /** The first load and "Try again". */
  readonly #retry = new Retry();
  #detailSeq = 0;
  #formId = 0;
  /** Counts mail states from `POST invites`: a `GET admin/system-mail` sent before writes nothing. */
  #mailRev = 0;
  #disposed = false;
  #appsSeq = 0;
  /** Access changes on their way per row and app (`<id> <slug>`), shown over loaded lists until their response. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, nothing renders it (like `#overlays`)
  readonly #access = new Map<string, { id: string; slug: string; value: AccessChoice; token: number }>();
  #accessToken = 0;
  /** A person's page (`show`): its row, kept open; `null` on the list. */
  #pinned: string | null = null;
  /** A person's page: back to the list, after removing or revoking. */
  #leave: (() => void) | null = null;

  me = $derived(session.user?.id ?? null);

  /** Hits of the search. */
  matched = $derived.by(() => {
    const q = this.q.trim().toLocaleLowerCase(intlLocale());
    if (!q) return this.rows;
    return this.rows.filter(
      (u) =>
        (u.name ?? '').toLocaleLowerCase(intlLocale()).includes(q) ||
        u.email.toLocaleLowerCase(intlLocale()).includes(q),
    );
  });

  /** Visible rows: filter and sorting. */
  list = $derived.by(() => {
    const byName = (a: ListedUser, b: ListedUser) => displayName(a).localeCompare(displayName(b), intlLocale());
    const cmp: Record<SortKey, (a: ListedUser, b: ListedUser) => number> = {
      name: byName,
      role: (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role),
      status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || atOf(b) - atOf(a),
    };
    return this.matched
      .filter((u) => this.filter === 'all' || u.status === this.filter)
      .sort((a, b) => cmp[this.sort](a, b) * this.dir || byName(a, b));
  });

  /** Selectable: visible and not the own account. */
  pickable = $derived(this.list.filter((u) => u.id !== this.me));
  /** Selected and visible. */
  chosen = $derived(this.pickable.filter((u) => this.selected.includes(u.id)));
  /** The accounts of the open "App access" dialog that are still there (`BulkAccess.ids`). */
  accessTargets = $derived.by(() => {
    const ids = this.bulkAccess?.ids ?? [];
    return this.rows.filter((u) => ids.includes(u.id));
  });

  /** All addresses of the list, lower case. */
  #known = $derived(this.rows.map((u) => u.email.toLowerCase()));

  /** Addresses in the form including the text in the field. */
  inviteCount = $derived(this.invite ? addAddresses(this.invite.list, [this.invite.email]).length : 0);

  /** Addresses marked red, each with why (one line each under the field); they lock "Send invitation". */
  badChips = $derived(
    (this.invite?.list ?? []).flatMap((email): BadChip[] => {
      const kind = this.chipKind(email);
      return kind === 'ok' ? [] : [{ email, kind }];
    }),
  );

  /**
   * Message below the form, apart from the addresses marked red: more than 50 addresses, lock (429), name (only
   * with one address), the apps; locks "Send invitation".
   */
  inviteError = $derived.by(() => {
    const form = this.invite;
    if (!form) return '';
    if (this.inviteCount > MAX_INVITES) return m.users_invite_err_max({ n: MAX_INVITES });
    if (this.inviteLock.active('invite')) return m.error_limit({ wait: waitText(this.inviteLock.left('invite')) });
    const name = this.inviteCount <= 1 ? form.nameErr || nameError(form.name) : '';
    if (name) return nameErrorText(name);
    if (this.paired.some((a) => form.appErr[a.slug])) return m.users_invite_err_apps();
    return '';
  });

  chipKind(email: string): ChipKind {
    const key = email.toLowerCase();
    if (!isEmail(email) || this.#invalid.has(key)) return 'bad';
    return this.#known.includes(key) || this.#taken.has(key) ? 'dup' : 'ok';
  }

  /** First load of the page: the list, whether a system mail is set up and the apps. */
  start(): void {
    void this.retryList();
  }

  /**
   * A person's page: loads as the list does, with the row `id` kept open; an account's details load once the list
   * has it. After removing or revoking, `leave` goes back to the list.
   */
  show(id: string, leave: () => void): void {
    this.#pinned = id;
    this.#leave = leave;
    this.start();
  }

  /** Apps for the access choices; on an error none are offered (the rows keep their `apps`). */
  readonly #apps = new Aside(async () => {
    const seq = ++this.#appsSeq;
    const { apps } = await api<{ apps: AdminApp[] }>('GET', 'admin/apps');
    if (seq === this.#appsSeq && !this.#disposed) this.apps = apps;
    return apps;
  });

  /**
   * Whether invitations go out by mail: `GET admin/system-mail` (`status` `none` = no server). Unknown on an error:
   * offer sending; "Resend" then reports `mail_failed`, `POST invites` its `system_mail`.
   */
  readonly #mail = new Aside(async () => {
    const rev = this.#mailRev;
    const { status } = await api<{ status: string }>('GET', 'admin/system-mail');
    if (rev === this.#mailRev && !this.#disposed) this.hasMail = status !== 'none';
    return status;
  });

  /** Loads the list; after the first load it stays as it is on an error. Only the latest load writes. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const at = ++this.#stamp;
    try {
      const { users } = await this.loading.run(api<{ users: ListedUser[] }>('GET', 'users'));
      if (seq !== this.#seq || this.#disposed) return;
      this.rows = this.#overlaid(users, at);
      this.status = 'ready';
      // Suspending discards a person's open links, whoever suspended the account: a kept password link went with them,
      // and so did one on its way (asked for, or being copied).
      const suspended = (id: string | undefined) => this.rows.some((u) => u.id === id && u.status === 'locked');
      if (suspended(this.pwKept?.id)) this.#keep(null);
      if (suspended(this.#asked?.id)) this.#asked = null;
      // Loads before the invitation write nothing any more (`#seq`): this list knows the result's invitations.
      const result = this.result;
      if (result && result.listed.length < result.invites.length) {
        this.result = { ...result, listed: result.invites.map((i) => i.id) };
      }
      const ids = this.rows.map((u) => u.id);
      this.selected = this.selected.filter((id) => ids.includes(id));
      this.#accessLost();
      // Nothing selected is left (removed meanwhile): the bar goes with its list of roles and its dialog.
      if (!this.chosen.length) this.#selectionGone();
      if (this.#pinned) this.#pinnedDetails();
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      // Without a session or role: reload the account, the layout then shows the sign-in or "Access denied".
      lostAccess(error);
      if (this.status !== 'ready') {
        this.#failure.error = error;
        this.status = 'failed';
      } else {
        ui.toasts.error(failText(error, m.users_list_failed()));
      }
    }
  }

  /** Loaded list (requested at `at`) with the local changes the server does not know yet. */
  #overlaid(users: ListedUser[], at: number): ListedUser[] {
    // What the server listed is confirmed, unless a change sent after the list request confirmed something newer.
    for (const u of users) {
      const known = this.#confirmed.get(u.id);
      if (known) for (const key of patchKeys(known)) this.#confirm(u.id, key, u[key], at);
    }
    let rows = users.map((u) => this.#withAccess(u));
    for (const o of this.#overlays) {
      o.rebase?.(users);
      const { patch } = o;
      rows = patch
        ? rows.map((u) => (o.ids.includes(u.id) ? { ...u, ...patch } : u))
        : rows.filter((u) => !o.ids.includes(u.id));
    }
    return rows;
  }

  /** A loaded row with the access changes still on their way. */
  #withAccess(u: ListedUser): ListedUser {
    let apps: Record<string, string> | null = null;
    for (const a of this.#access.values()) if (a.id === u.id) apps = withApp(apps ?? u.apps, a.slug, a.value);
    return apps ? { ...u, apps } : u;
  }

  /** The server has `value` since `at`: it becomes the field's baseline unless something later confirmed one. */
  #confirm(id: string, key: keyof RowPatch, value: RowPatch[keyof RowPatch], at: number): void {
    const known = this.#confirmed.get(id) ?? {};
    const was = known[key];
    if (was && was.at > at) return;
    known[key] = { value, at };
    this.#confirmed.set(id, known);
  }

  /** A row with its confirmed values and the changes still on their way (never one already lifted). */
  #restored(u: ListedUser): ListedUser {
    const row = { ...u };
    for (const [key, c] of Object.entries(this.#confirmed.get(u.id) ?? {})) Object.assign(row, { [key]: c.value });
    for (const o of this.#overlays) if (o.patch && o.ids.includes(u.id)) Object.assign(row, o.patch);
    return row;
  }

  /** Local change until the server knows it (`settle`) or rejects it (`revert`). */
  #change(o: Overlay): Change {
    // Requests go out in this order; the server applies them in it.
    const at = ++this.#stamp;
    this.#overlays.push(o);
    /** Lift the change, bring back these rows without it; forget confirmed values nothing needs any more. */
    const lift = (back: readonly string[]) => {
      this.#overlays = this.#overlays.filter((x) => x !== o);
      if (back.length && !this.#disposed) this.rows = o.undo(this.rows, back);
      for (const id of o.ids) if (!this.#overlays.some((x) => x.ids.includes(id))) this.#confirmed.delete(id);
    };
    return {
      settle: (confirmed = o.ids) => {
        // The server has these values now: the baseline of the other changes of the same fields.
        const { patch } = o;
        if (patch)
          for (const id of confirmed) for (const key of patchKeys(patch)) this.#confirm(id, key, patch[key], at);
        lift(o.ids.filter((id) => !confirmed.includes(id)));
      },
      revert: () => lift(o.ids),
    };
  }

  /** "Try again" on a person's page while the list failed: the page loads again (the frame's busy state). */
  async retry(): Promise<void> {
    this.status = 'loading';
    await this.retryList();
  }

  /** The card's "Try again" is waiting for the list. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /**
   * Loads everything the page shows: the first time, and with "Try again" of the list's card. The card stays, its
   * button busy, until the response; once more if the connection returned meanwhile and this try failed.
   */
  async retryList(): Promise<void> {
    if (this.#disposed || this.#retry.running) return;
    const list = this.#retry.run(
      () => this.load(),
      () => this.status === 'failed' && !this.#disposed,
    );
    this.#loadAside();
    await list;
  }

  /** What the page needs beside the list. */
  #loadAside(): void {
    void this.#mail.load();
    void this.#apps.load();
  }

  /**
   * The connection is back (`network.onReturn`): list, system mail and apps load again; a list that failed to load
   * keeps its card with the busy "Try again" until the response. The first load or "Try again", while on its way, is
   * not dropped for a new one, as often its own answer is what brought the connection back, nor is what loads beside
   * it: only what fails loads once more. A person's devices and codes load again if they had failed to; their "Try
   * again" on its way goes on as well.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.#retry.running) for (const load of [this.#retry, this.#mail, this.#apps]) load.again();
    else if (this.status === 'failed') void this.retryList();
    else {
      void this.load();
      this.#loadAside();
      if (this.details?.status === 'failed' && !this.details.retrying) void this.loadDetails(this.details.id);
    }
  }

  /** Leave the page: late responses write nothing any more; failed actions still show their toast. */
  dispose(): void {
    this.#disposed = true;
    this.#mail.dispose();
    this.#apps.dispose();
    this.inviteLock.stop();
    this.pwKept = null;
  }

  // Search, filter, sorting, selection

  // Search and filter change who of the selection is shown: the list of roles above its bar closes.

  setQuery(value: string): void {
    this.q = value;
    this.rolesOpen = false;
  }

  setFilter(filter: UsersFilter): void {
    this.filter = filter;
    this.rolesOpen = false;
  }

  /** Reset filter and search. */
  resetFilter(): void {
    this.q = '';
    this.filter = 'all';
    this.rolesOpen = false;
  }

  /** Sort by column; the same column again reverses the direction. */
  sortBy(key: SortKey): void {
    this.dir = this.sort === key ? (this.dir === 1 ? -1 : 1) : 1;
    this.sort = key;
  }

  #dropDetails(): void {
    this.#detailSeq++;
    this.details = null;
  }

  /**
   * Details of the person's account: devices and recovery codes. Only the latest request writes, and only on
   * its page; known details stay visible while they load again, and so does an error.
   */
  async loadDetails(id: string): Promise<void> {
    const seq = ++this.#detailSeq;
    const before = this.details?.id === id ? this.details : null;
    const known = before?.data ?? null;
    const retrying = before?.status === 'failed';
    this.details = { id, status: retrying ? 'failed' : 'loading', data: known, retrying };
    try {
      const res = await api<{ user: ListedUser & UserDetails }>('GET', `users/${id}`);
      if (seq !== this.#detailSeq || this.#disposed || this.#pinned !== id) return;
      const { sessions, recovery_codes } = res.user;
      this.details = { id, status: 'ready', data: { sessions, recovery_codes } };
    } catch (error) {
      if (seq !== this.#detailSeq || this.#disposed || this.#pinned !== id) return;
      if (isApiError(error, 404)) {
        // Removed in the meantime (by another administrator): after the reload the page says so itself.
        this.#dropDetails();
        void this.load();
        return;
      }
      this.details = { id, status: 'failed', data: known };
    }
  }

  /** After a change of the person's account: devices and codes may have changed (lock ends sessions, reset). */
  #refreshDetails(id: string): void {
    if (this.#disposed || this.#pinned !== id) return;
    const row = this.rows.find((u) => u.id === id);
    if (row && row.status !== 'invited') void this.loadDetails(id);
  }

  /**
   * A person's page after a list: its account's details, once (later only "Try again", the changes and the return of
   * the connection load them again); none for an invitation or a row the list no longer has.
   */
  #pinnedDetails(): void {
    const id = this.#pinned;
    const row = this.rows.find((u) => u.id === id);
    if (!id || !row || row.status === 'invited') {
      if (this.details) this.#dropDetails();
    } else if (this.details?.id !== id) void this.loadDetails(id);
  }

  toggleSelect(id: string): void {
    if (id === this.me) return;
    this.selected = this.selected.includes(id) ? this.selected.filter((x) => x !== id) : [...this.selected, id];
    if (!this.selected.length) this.#selectionGone();
  }

  /** Select all visible ones or, if all are already selected, none. */
  toggleAll(): void {
    const all = this.chosen.length > 0 && this.chosen.length === this.pickable.length;
    this.selected = all ? [] : this.pickable.map((u) => u.id);
    if (all) this.#selectionGone();
  }

  clearSelection(): void {
    this.selected = [];
    this.#selectionGone();
  }

  /** Nothing selected any more: the bar goes, and with it its list of roles and its dialog. */
  #selectionGone(): void {
    this.rolesOpen = false;
    this.bulkAccess = null;
  }

  /** "Change role": the list of roles above the selection's bar opens or closes. */
  toggleRoles(): void {
    this.rolesOpen = !this.rolesOpen && this.chosen.length > 0;
  }

  closeRoles(): void {
    this.rolesOpen = false;
  }

  // Inviting

  openInvite(): void {
    const id = ++this.#formId;
    this.invite = {
      id,
      email: '',
      name: '',
      list: [],
      role: 'user',
      busy: false,
      nameErr: null,
      apps: {},
      appErr: {},
    };
    // What the server reported as taken may have changed since (e.g. a discarded email change).
    this.#taken.clear();
    this.#invalid.clear();
    this.rolesOpen = false;
    this.result = null;
  }

  closeInvite(): void {
    this.invite = null;
  }

  #setForm(patch: Partial<InviteForm>): void {
    if (this.invite) this.invite = { ...this.invite, ...patch };
  }

  /** Input in the address field: separators make chips. */
  inviteInput(value: string): void {
    const form = this.invite;
    if (!form) return;
    if (!SEP.test(value)) {
      this.#setForm({ email: value });
      return;
    }
    const parts = value.split(SEP);
    const last = /[\s,;]$/.test(value) ? '' : (parts.pop() ?? '');
    this.#setForm({ list: addAddresses(form.list, parts), email: last });
  }

  /** Take over the text in the field as a chip. */
  #commitText(): void {
    const form = this.invite;
    if (form) this.#setForm({ list: addAddresses(form.list, splitAddresses(form.email)), email: '' });
  }

  /** Enter takes over or sends, backspace in the empty field removes the last chip (Escape closes the dialog). */
  inviteKey(event: KeyInput): void {
    const form = this.invite;
    if (!form) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (form.email.trim()) this.#commitText();
      else void this.sendInvites();
    } else if (event.key === 'Backspace' && !form.email && form.list.length) {
      this.#setForm({ list: form.list.slice(0, -1) });
    }
  }

  /** Leaving the address field takes over its text as a chip. */
  inviteBlur(): void {
    this.#commitText();
  }

  inviteName(value: string): void {
    this.#setForm({ name: value, nameErr: null });
  }

  inviteRole(role: Role): void {
    this.#setForm({ role });
  }

  /** Access to an app for the invitation; its error goes. */
  inviteAccess(slug: string, value: AccessChoice): void {
    const form = this.invite;
    if (!form) return;
    const appErr = Object.fromEntries(Object.entries(form.appErr).filter(([s]) => s !== slug));
    this.#setForm({ apps: { ...form.apps, [slug]: value }, appErr });
  }

  removeChip(email: string): void {
    const form = this.invite;
    if (form) this.#setForm({ list: form.list.filter((e) => e !== email) });
  }

  /** "Send invitation" or without system mail "Create invitation". */
  async sendInvites(): Promise<void> {
    const form = this.invite;
    if (!form || form.busy) return;
    const list = addAddresses(form.list, splitAddresses(form.email));
    this.#setForm({ list, email: '' });
    if (!list.length || this.inviteError || this.badChips.length) return;
    const name = list.length === 1 ? normalizeName(form.name) : '';
    // Only the apps still offered: one removed meanwhile is not sent.
    const apps = Object.fromEntries(
      Object.entries(form.apps).filter(([slug]) => this.paired.some((a) => a.slug === slug)),
    );
    this.#setForm({ busy: true });
    // If the form was closed (and reopened) in the meantime, the response does not apply to the new one.
    const current = () => this.invite?.id === form.id;
    try {
      const res = await api<CreatedInvites>('POST', 'invites', {
        emails: list,
        role: form.role,
        ...(name ? { name } : {}),
        ...(Object.keys(apps).length ? { apps } : {}),
      });
      if (this.#disposed) return;
      // `recorded: false`: sent, but the list still shows "Not sent" – no result notice for it.
      const unsent = res.invites.filter((i) => !i.sent).map(({ id, email }) => ({ id, email, off: !res.system_mail }));
      if (current()) this.invite = null;
      this.filter = 'all';
      this.#mailRev++;
      this.hasMail = res.system_mail;
      // A result not dismissed yet – behind the form opened meanwhile, or still open – keeps its invitations: the
      // new ones join it, so that every "Copy link" stays until the administrator closes the result. Each keeps its
      // own kind (`off`) and what a list has said about it (`listed`).
      const kept = this.result;
      if (unsent.length) {
        this.result = {
          invites: [...(kept?.invites ?? []), ...unsent],
          n: (kept?.n ?? 0) + list.length,
          listed: kept?.listed ?? [],
          copied: kept?.copied ?? [],
        };
      }
      if (!unsent.length) {
        ui.toasts.show(list.length === 1 ? m.users_invite_sent() : m.users_invite_sent_many({ n: list.length }));
      }
      await this.load();
    } catch (error) {
      if (this.#disposed || !current()) {
        this.#failed(error);
        return;
      }
      this.#setForm({ busy: false });
      this.#inviteFailed(error, list);
    }
  }

  #inviteFailed(error: unknown, list: readonly string[]): void {
    if (isApiError(error, 422, 'invalid')) {
      let known = false;
      const fields = fieldsOf(error);
      for (const [path, detail] of Object.entries(fields)) {
        const i = /^emails\.(\d+)$/.exec(path)?.[1];
        const email = i === undefined ? undefined : list[Number(i)];
        if (email === undefined) continue;
        known = true;
        (detail.code === 'taken' ? this.#taken : this.#invalid).add(email.toLowerCase());
      }
      const name = fields.name?.code;
      if (name === 'too_long' || name === 'invalid') {
        known = true;
        this.#setForm({ nameErr: name });
      }
      const appErr: Record<string, AppError> = {};
      for (const [path, detail] of Object.entries(fields)) {
        const slug = /^apps\.(.+)$/.exec(path)?.[1];
        const code = detail.code;
        if (slug && (code === 'not_found' || code === 'app_pending' || code === 'invalid')) appErr[slug] = code;
      }
      if (Object.keys(appErr).length) {
        known = true;
        this.#setForm({ appErr });
        // The apps changed meanwhile: offer them as they are now.
        void this.#apps.load();
      }
      // The form already checks more than 50 addresses; if the server counts differently, the same text.
      if (fields.emails?.code === 'too_many') ui.toasts.error(m.users_invite_err_max({ n: MAX_INVITES }));
      else if (!known) ui.toasts.error(m.error_act());
      return;
    }
    if (isApiError(error, 429)) {
      this.inviteLock.start('invite', retryAfter(error));
      return;
    }
    this.#failed(error);
  }

  closeResult(): void {
    this.result = null;
  }

  /** "Copy link" in the result: once copied, its button says so ("Copied"). */
  async copyResultLink(invite: { id: string }): Promise<void> {
    if (!(await this.copyLink(invite)) || this.#disposed) return;
    // The result may have been replaced meanwhile (a list loaded): it still says so while it has the invitation.
    const result = this.result;
    if (!result?.invites.some((i) => i.id === invite.id) || result.copied.includes(invite.id)) return;
    this.result = { ...result, copied: [...result.copied, invite.id] };
  }

  // Actions per row

  /**
   * Action failed: error toast with the text of the place (without a connection "No connection.", gone in the
   * meantime – on a person's page the reload says so –, the last administrator, a lock with its wait time), then
   * reload the list; without a session or role reload the account. After leaving the page only the toast.
   */
  #failed(error: unknown, text: string = m.error_act()): void {
    if (isApiError(error, 429)) {
      ui.toasts.error(m.error_limit({ wait: waitText(retryAfter(error)) }));
      return;
    }
    if (isApiError(error, 404)) {
      if (!this.#pinned) ui.toasts.error(m.users_gone());
    } else if (isApiError(error, 409, 'last_admin')) ui.toasts.error(m.users_last_admin());
    else ui.toasts.error(failText(error, text));
    if (this.#disposed) return;
    if (lostAccess(error)) return;
    void this.load();
  }

  /**
   * Change fields of some rows until the server knows them (`settle`) or they
   * are reverted – then only exactly these fields of these rows.
   */
  #patch(ids: readonly string[], patch: RowPatch): Change {
    for (const u of this.rows) {
      if (!ids.includes(u.id)) continue;
      // A row without a change of this field on its way shows the confirmed value (a change on its way has one).
      for (const key of patchKeys(patch)) if (!this.#confirmed.get(u.id)?.[key]) this.#confirm(u.id, key, u[key], 0);
    }
    this.rows = this.rows.map((u) => (ids.includes(u.id) ? { ...u, ...patch } : u));
    // Back to the confirmed value with the changes still on their way (`settle`/`revert` lift this one first).
    const undo = (rows: ListedUser[], only: readonly string[]) =>
      rows.map((u) => (only.includes(u.id) ? this.#restored(u) : u));
    return this.#change({ ids, patch, undo });
  }

  /** Remove rows (remove, revoke) until the response; `revert` if the server rejects. */
  #drop(ids: readonly string[]): Change {
    // A newer list replaces it: what the server no longer has does not come back.
    let rows = this.rows;
    this.rows = rows.filter((u) => !ids.includes(u.id));
    this.selected = this.selected.filter((id) => !ids.includes(id));
    // Rows come back with their confirmed values: a change of them rejected meanwhile is not shown again.
    const undo = (now: ListedUser[], only: readonly string[]) => {
      const known = now.map((u) => u.id);
      return [
        ...now,
        ...rows.filter((u) => only.includes(u.id) && !known.includes(u.id)).map((u) => this.#restored(u)),
      ];
    };
    const rebase = (users: ListedUser[]) => {
      rows = users;
    };
    return this.#change({ ids, undo, rebase });
  }

  /**
   * Sends a change shown already: on success the toast `done` (or what `done` makes of the response) and a
   * reload; on an error the rows return with the error toast.
   */
  async #send<T>(
    change: Change,
    call: () => Promise<T>,
    done: (res: T) => string | null,
    fail: (error: unknown) => string = () => m.error_act(),
    confirmed?: (res: T) => readonly string[],
  ): Promise<void> {
    let res: T;
    try {
      res = await call();
    } catch (error) {
      change.revert();
      this.#failed(error, fail(error));
      return;
    }
    change.settle(confirmed?.(res));
    const text = done(res);
    if (text) ui.toasts.show(text);
    if (!this.#disposed) void this.load();
  }

  /** Role on a person's page (`PATCH users/:id` or `invites/:id`). */
  setRole(u: ListedUser, role: Role): void {
    if (u.id === this.me || u.role === role) return;
    const change = this.#patch([u.id], { role });
    const path = u.status === 'invited' ? `invites/${u.id}` : `users/${u.id}`;
    void this.#send(
      change,
      () => api('PATCH', path, { role }),
      () => m.users_role_changed(),
      () => m.users_role_failed(),
    );
  }

  /** "Suspend" on a person's page: the confirmation waits for the server. */
  lock(u: ListedUser): void {
    const name = displayName(u);
    ui.ask({
      title: m.users_lock_title({ who: name }),
      text: m.users_lock_text({ name }),
      icon: 'ti-lock',
      ok: m.users_lock(),
      danger: true,
      run: () =>
        this.#awaited(
          u.id,
          () => api('POST', `users/${u.id}/lock`),
          m.users_lock_failed(),
          () => {
            this.#shown(u.id, { status: 'locked' });
            // Suspending discards the person's open links: a kept password link no longer works.
            this.#dropKept(u.id);
            ui.toasts.show(m.users_locked({ who: name }));
          },
        ),
    });
  }

  /** "Reactivate" on a person's page: at once. */
  unlock(u: ListedUser): void {
    void this.#unlock([u], false);
  }

  /**
   * Reactivate at once; the selection via `users/bulk`, one person via its resource. The toast names the changed
   * ones; a person's page loads its details again.
   */
  async #unlock(list: readonly ListedUser[], bulk: boolean): Promise<void> {
    const ids = list.map((u) => u.id);
    const change = this.#patch(ids, { status: 'active' });
    const text = (changed: readonly string[]) => m.users_unlocked({ who: whoOf(list, changed) });
    const fail = ids.length > 1 ? m.users_unlock_failed_many() : m.users_unlock_failed();
    if (bulk) {
      await this.#sendBulk(change, { action: 'unlock', ids }, text, fail);
      return;
    }
    const [one] = ids;
    await this.#send(
      change,
      () => api('POST', `users/${one}/unlock`),
      () => text(ids),
      () => fail,
    );
    if (one) this.#refreshDetails(one);
  }

  /**
   * "Remove" or "Revoke invitation" on a person's page: the confirmation waits for the server, then the page goes
   * back to the list.
   */
  remove(u: ListedUser): void {
    const name = displayName(u);
    const invited = u.status === 'invited';
    ui.ask({
      title: invited ? m.users_revoke_title() : m.users_remove_title({ who: name }),
      text: invited ? m.users_revoke_text({ email: u.email }) : m.users_remove_text({ name, app: session.appName }),
      icon: invited ? 'ti-link-off' : 'ti-user-minus',
      ok: invited ? m.users_revoke_ok() : m.users_remove(),
      danger: true,
      run: () => this.#removeAndLeave(u, invited ? m.users_revoked() : m.users_removed({ who: name })),
    });
  }

  /** "Reset multi-factor" on a person's page: the confirmation waits for the server. */
  resetMfa(u: ListedUser): void {
    const name = displayName(u);
    // No app any more (reset elsewhere in the meantime): the reload shows it.
    const fail = (error: unknown) =>
      isApiError(error, 409, 'mfa_disabled') ? m.users_mfa_none({ name }) : m.error_act();
    ui.ask({
      title: m.users_mfa_title({ name }),
      text: m.users_mfa_text({ name }),
      icon: 'ti-shield-off',
      ok: m.users_mfa_ok(),
      danger: true,
      run: () =>
        this.#awaited(
          u.id,
          () => api('POST', `users/${u.id}/reset-mfa`),
          fail,
          () => {
            this.#shown(u.id, { mfa: false });
            ui.toasts.show(m.users_mfa_done({ name }));
          },
        ),
    });
  }

  /**
   * "Password link" after confirmation (a person's page; an active account other than the own): with system mail
   * the hub sends it to the account's address, without it the link comes back this once and is copied. The
   * confirmation waits for the server.
   */
  passwordLink(u: ListedUser): void {
    const name = displayName(u);
    const off = !this.hasMail;
    ui.ask({
      title: m.users_pw_link_title({ name }),
      text: off ? m.users_pw_link_text_off({ name }) : m.users_pw_link_text({ name }),
      icon: 'ti-link',
      ok: off ? m.users_pw_link_ok_off() : m.users_pw_link_ok(),
      run: () => this.#passwordLink(u, name),
    });
  }

  async #passwordLink(u: ListedUser, name: string): Promise<void> {
    const asked = { id: u.id };
    this.#asked = asked;
    const call = api<PasswordLink>('POST', `users/${u.id}/password-link`);
    // Asked for within the confirmation's click, or Safari refuses the clipboard; a sent link has nothing to copy.
    const copied = copyPending(call.then((r) => (r.sent ? Promise.reject(new Error('sent')) : r.url))).catch(
      () => false,
    );
    let res: PasswordLink;
    try {
      res = await call;
    } catch (error) {
      // A refusal (4xx) comes before the server creates a link and leaves the kept one as it is (a reload that lists
      // the account as suspended drops it, see `load`); past that point (502 `mail_failed`, any other failure, no
      // answer) the server may have replaced the kept one with a link nobody has.
      if (!(error instanceof ApiError && error.status >= 400 && error.status < 500)) this.#keep(null);
      this.#failed(error, isApiError(error, 502, 'mail_failed') ? m.users_pw_link_failed() : m.error_act());
      return;
    }
    // The server decides whether mail goes out: its answer is the page's state of the system mail from now on.
    if (!this.#disposed) {
      this.#mailRev++;
      this.hasMail = res.sent;
    }
    // The new link replaces the one kept on the page, as it does on the server.
    if (res.sent) {
      this.#keep(null);
      ui.toasts.show(m.users_pw_link_sent({ email: res.email }));
    } else if (await copied) {
      this.#keep(null);
      ui.toasts.show(m.users_pw_link_copied({ name }));
    } else {
      // The browser refused the clipboard (or the click's permission ran out while the server answered): the link
      // stays on the page, where a new click copies it or it can be selected – unless a reload has listed the account
      // as suspended since it was asked for (`#asked`), which discarded it even if the account is active again.
      this.#keep(this.#asked === asked ? { id: u.id, url: res.url } : null);
      ui.toasts.error(m.error_copy());
    }
  }

  /** The password link kept on the page from now on (`pwKept`), unless the page has closed. */
  #keep(link: { id: string; url: string } | null): void {
    if (!this.#disposed) this.pwKept = link;
  }

  /** Drops the password link kept for this person (`pwKept`): it no longer works. */
  #dropKept(id: string): void {
    if (this.pwKept?.id === id) this.#keep(null);
  }

  /** Copies the password link kept on the page (`pwKept`) within the click; it stays there in any case. */
  async copyKept(u: ListedUser): Promise<void> {
    const kept = this.pwKept;
    if (kept?.id !== u.id) return;
    if (await copyText(kept.url)) ui.toasts.show(m.users_pw_link_copied({ name: displayName(u) }));
    else ui.toasts.error(m.error_copy());
  }

  /** Shows a change the server has made (a confirmation that waited for it), as the baseline of any on its way. */
  #shown(id: string, patch: RowPatch): void {
    if (!this.#disposed) this.#patch([id], patch).settle();
  }

  /**
   * A person's page: a confirmed action waits for the server – the confirmation stays busy meanwhile –, then `done`
   * shows its result and the list and the account's details load again; an error closes the confirmation with its
   * toast (`fail`), and the list and the details load again too, as on the list: a refusal such as `mfa_disabled`
   * means the account changed meanwhile.
   */
  async #awaited(
    id: string,
    call: () => Promise<unknown>,
    fail: string | ((error: unknown) => string),
    done: () => void,
  ): Promise<void> {
    try {
      await call();
    } catch (error) {
      this.#failed(error, typeof fail === 'string' ? fail : fail(error));
      this.#refreshDetails(id);
      return;
    }
    done();
    if (this.#disposed) return;
    void this.load();
    this.#refreshDetails(id);
  }

  /** A person's page: removing or revoking waits for the server, then back to the list with the toast `done`. */
  async #removeAndLeave(u: ListedUser, done: string): Promise<void> {
    try {
      await goneIsDone(api('DELETE', u.status === 'invited' ? `invites/${u.id}` : `users/${u.id}`));
    } catch (error) {
      this.#failed(error);
      return;
    }
    ui.toasts.show(done);
    if (!this.#disposed) this.#leave?.();
  }

  /** Replaces an invitation's row with the server's (resend, extend), keeping fields of a change on its way. */
  #replace(id: string, now: ListedUser | null): void {
    if (!now || this.#disposed) return;
    const patch = Object.assign(
      {},
      ...this.#overlays.filter((o) => o.ids.includes(id)).map((o) => o.patch),
    ) as RowPatch;
    this.rows = this.rows.map((r) => (r.id === id ? { ...now, ...patch } : r));
  }

  /** "Resend": the same link; if sending fails (`mail_failed`), a message in the row. */
  async resend(u: ListedUser): Promise<void> {
    if (this.busy.has(u.id)) return;
    this.busy.set(u.id, 'resend');
    try {
      const res = await api<{ invite: ListedUser | null }>('POST', `invites/${u.id}/resend`);
      if (this.#disposed) return;
      this.#replace(u.id, res.invite);
      if (this.sendFail === u.id) this.sendFail = null;
      ui.toasts.show(m.users_resent());
      void this.load();
    } catch (error) {
      if (isApiError(error, 502, 'mail_failed') && !this.#disposed) this.sendFail = u.id;
      else this.#failed(error);
    } finally {
      this.busy.delete(u.id);
    }
  }

  /** "Extend" an expired invitation: seven days with the same link, without mail and without confirmation. */
  async extend(u: ListedUser): Promise<void> {
    if (this.busy.has(u.id)) return;
    this.busy.set(u.id, 'extend');
    try {
      const res = await api<{ invite: ListedUser | null }>('POST', `invites/${u.id}/renew`);
      if (this.#disposed) return;
      const now = res.invite;
      this.#replace(u.id, now);
      // A failed "Resend" before no longer applies: the invitation is valid again.
      if (this.sendFail === u.id) this.sendFail = null;
      const until = now?.expires_at ?? null;
      ui.toasts.show(m.users_extended({ date: until ? cardDate(until) : '' }));
      void this.load();
    } catch (error) {
      this.#failed(error);
    } finally {
      this.busy.delete(u.id);
    }
  }

  /**
   * "Copy link": the link from the mail, even if it never went out. The link is requested within the click
   * gesture, otherwise Safari refuses the clipboard.
   */
  async copyLink(u: Pick<ListedUser, 'id'>): Promise<boolean> {
    const link = api<{ url: string }>('GET', `invites/${u.id}/link`).then(({ url }) => url);
    try {
      if (await copyPending(link)) {
        ui.toasts.show(m.users_link_copied());
        return true;
      }
      ui.toasts.error(m.error_copy());
    } catch (error) {
      this.#failed(error);
    }
    return false;
  }

  // App access

  /** Shows `value` as the row's access to `slug`. */
  #setApp(id: string, slug: string, value: AccessChoice): void {
    this.rows = this.rows.map((u) => (u.id === id ? { ...u, apps: withApp(u.apps, slug, value) } : u));
  }

  /**
   * Access of one row to one app, at once: users via `users/:id/apps/:slug`, invitations via `PATCH invites/:id`.
   * The row shows the choice until the response; a later change of the same app wins over an earlier response,
   * which then reports nothing.
   */
  setAccess(u: ListedUser, slug: string, value: AccessChoice): void {
    const app = this.paired.find((a) => a.slug === slug);
    const shown = this.rows.find((r) => r.id === u.id);
    const before = shown?.apps?.[slug] ?? null;
    if (!app || !shown || before === value) return;
    const key = `${u.id} ${slug}`;
    const token = ++this.#accessToken;
    this.#access.set(key, { id: u.id, slug, value, token });
    this.#setApp(u.id, slug, value);
    const call: Promise<ListedUser | null> =
      u.status === 'invited'
        ? api<{ invite: ListedUser | null }>('PATCH', `invites/${u.id}`, { apps: { [slug]: value } }).then(
            (r) => r.invite,
          )
        : value === null
          ? api<{ user: ListedUser }>('DELETE', `users/${u.id}/apps/${slug}`).then((r) => r.user)
          : api<{ user: ListedUser }>('PUT', `users/${u.id}/apps/${slug}`, { app_role: value }).then((r) => r.user);
    const name = appName(app);
    void call.then(
      (row) => {
        if (this.#access.get(key)?.token !== token) return;
        this.#access.delete(key);
        if (!this.#disposed) this.#setApp(u.id, slug, row?.apps?.[slug] ?? value);
        ui.toasts.show(value === null ? m.users_access_removed({ app: name }) : m.users_access_changed({ app: name }));
      },
      (error: unknown) => {
        // A later change of the same app decides; it reports its own result.
        if (this.#access.get(key)?.token !== token) return;
        this.#access.delete(key);
        if (!this.#disposed) this.#setApp(u.id, slug, before);
        this.#accessFailed(error);
      },
    );
  }

  /** A change of access failed: the app is pending, the role or the app is gone – reload apps and list. */
  #accessFailed(error: unknown): void {
    if (isApiError(error, 409, 'app_pending') || isApiError(error, 422) || isApiError(error, 404)) {
      ui.toasts.error(
        isApiError(error, 409)
          ? m.users_access_pending()
          : isApiError(error, 422)
            ? m.users_access_role_gone()
            : m.users_access_gone(),
      );
      if (this.#disposed) return;
      void this.#apps.load();
      void this.load();
      return;
    }
    this.#failed(error, m.users_access_failed());
  }

  /** "App access" of the selection: its dialog, every app "Unchanged". */
  openBulkAccess(): void {
    if (!this.chosen.length) return;
    this.rolesOpen = false;
    this.bulkAccess = { ids: this.chosen.map((u) => u.id), choices: {}, busy: false };
  }

  closeBulkAccess(): void {
    this.bulkAccess = null;
  }

  /**
   * "App access" lost an account it was opened for (removed meanwhile): it closes with the notice its "Apply" shows
   * when the server finds one gone, to be opened again for those left rather than apply to them unasked. Not while
   * "Apply" runs: should it fail, it checks again before "Apply" is offered once more.
   */
  #accessLost(): void {
    const access = this.bulkAccess;
    if (!access || access.busy || this.accessTargets.length === access.ids.length) return;
    this.bulkAccess = null;
    ui.toasts.error(m.users_access_gone());
  }

  bulkChoose(slug: string, value: AccessChoice | undefined): void {
    const b = this.bulkAccess;
    if (b && !b.busy) this.bulkAccess = { ...b, choices: { ...b.choices, [slug]: value } };
  }

  /**
   * "Apply": `users/bulk` with `access` per changed app, one after another, for the accounts the dialog was opened
   * for; then the list loads again. Each names who applied it: the hub refuses the rest once someone else is signed in.
   * Not while a chosen role has left its app (`roleGone`).
   */
  async applyBulkAccess(): Promise<void> {
    const b = this.bulkAccess;
    const targets = this.accessTargets;
    const ids = targets.map((u) => u.id);
    const changes = Object.entries(b?.choices ?? {}).filter(
      (e): e is [string, AccessChoice] => e[1] !== undefined && this.paired.some((a) => a.slug === e[0]),
    );
    const gone = this.paired.some((a) => roleGone(a, b?.choices[a.slug]));
    if (!b || b.busy || !ids.length || !changes.length || gone) return;
    this.bulkAccess = { ...b, busy: true };
    const changed: string[] = [];
    const account = pageAccount();
    try {
      for (const [slug, value] of changes) {
        const body = { action: 'access', ids, slug, access: value !== null, ...(value ? { app_role: value } : {}) };
        const res = await api<{ changed: string[] }>('POST', 'users/bulk', body, { account });
        for (const id of res.changed) if (!changed.includes(id)) changed.push(id);
      }
    } catch (error) {
      if (!this.#disposed && this.bulkAccess) this.bulkAccess = { ...this.bulkAccess, busy: false };
      this.#accessFailed(error);
      // A reload while it ran lost one of its accounts: it closes rather than offer a retry for the rest.
      if (!this.#disposed) this.#accessLost();
      return;
    }
    if (changed.length) ui.toasts.show(m.users_access_changed_for({ who: whoOf(targets, changed) }));
    else ui.toasts.error(m.users_bulk_none());
    if (this.#disposed) return;
    this.bulkAccess = null;
    void this.load();
  }

  // Bulk actions of the selection

  /**
   * `users/bulk`: what does not fit (the last administrator, a locked account for "lock" …) stays unchanged
   * and its rows return before the reload; the toast names the changed ones, without any "Nothing was changed".
   * Returns the changed ids (none on an error).
   */
  async #sendBulk(
    change: Change,
    body: { action: 'role' | 'unlock'; ids: string[]; role?: Role },
    text: (changed: readonly string[]) => string,
    fail: string,
  ): Promise<readonly string[]> {
    let changed: readonly string[] = [];
    await this.#send(
      change,
      () => api<{ changed: string[] }>('POST', 'users/bulk', body),
      (res) => {
        if (res.changed.length > 0) return text(res.changed);
        ui.toasts.error(m.users_bulk_none());
        return null;
      },
      () => fail,
      (res) => (changed = res.changed),
    );
    return changed;
  }

  /** Role for the selection from the list above its bar; only rows with another role change. */
  bulkRole(role: Role): void {
    this.rolesOpen = false;
    const list = this.chosen.filter((u) => u.role !== role);
    if (!list.length) return;
    const ids = list.map((u) => u.id);
    const change = this.#patch(ids, { role });
    void this.#sendBulk(
      change,
      { action: 'role', ids, role },
      (changed) => m.users_role_changed_for({ who: whoOf(list, changed) }),
      m.users_role_failed(),
    );
  }

  /** "Suspend" the selection's active accounts after confirmation, which waits for the server. */
  bulkLock(): void {
    this.rolesOpen = false;
    const list = this.chosen.filter((u) => u.status === 'active');
    const [one] = list;
    if (!one) return;
    const single = list.length === 1;
    ui.ask({
      title: m.users_lock_title({ who: single ? displayName(one) : people(list.length) }),
      text: single ? m.users_bulk_lock_text_one({ name: displayName(one) }) : m.users_bulk_lock_text_many(),
      icon: 'ti-lock',
      ok: m.users_lock(),
      danger: true,
      run: () =>
        this.#bulkAwaited(
          { action: 'lock', ids: list.map((u) => u.id) },
          (changed) => this.#patch(changed, { status: 'locked' }).settle(),
          (changed) => m.users_locked({ who: whoOf(list, changed) }),
          single ? m.users_lock_failed() : m.users_lock_failed_many(),
        ),
    });
  }

  bulkUnlock(): void {
    this.rolesOpen = false;
    const list = this.chosen.filter((u) => u.status === 'locked');
    if (list.length) void this.#unlock(list, true);
  }

  /** Remove the selection or revoke invitations after confirmation, which waits for the server. */
  bulkRemove(): void {
    this.rolesOpen = false;
    const list = this.chosen;
    const [one] = list;
    if (!one) return;
    const single = list.length === 1;
    const invited = single && one.status === 'invited';
    const who = single ? displayName(one) : people(list.length);
    ui.ask({
      title: invited ? m.users_revoke_title() : m.users_remove_title({ who }),
      text: single
        ? invited
          ? m.users_revoke_text({ email: one.email })
          : m.users_remove_text({ name: who, app: session.appName })
        : m.users_bulk_remove_text({ app: session.appName }),
      icon: 'ti-user-minus',
      ok: invited ? m.users_revoke_ok() : m.users_remove(),
      danger: true,
      run: () =>
        this.#bulkAwaited(
          { action: 'remove', ids: list.map((u) => u.id) },
          (changed) => this.#drop(changed).settle(),
          // The selection bar always says "removed", for a single invitation with the address.
          (changed) => m.users_removed({ who: whoOf(list, changed) }),
          m.error_act(),
        ),
    });
  }

  /**
   * A confirmed action of the selection waits for the server – the confirmation stays busy meanwhile –, then `show`
   * shows what `users/bulk` changed, with its toast (or "Nothing was changed"), and the list loads again; an error
   * closes the confirmation with its toast (`fail`).
   */
  async #bulkAwaited(
    body: { action: 'lock' | 'remove'; ids: string[] },
    show: (changed: string[]) => void,
    text: (changed: readonly string[]) => string,
    fail: string,
  ): Promise<void> {
    let changed: string[];
    try {
      ({ changed } = await api<{ changed: string[] }>('POST', 'users/bulk', body));
    } catch (error) {
      this.#failed(error, fail);
      return;
    }
    if (changed.length) ui.toasts.show(text(changed));
    else ui.toasts.error(m.users_bulk_none());
    if (this.#disposed) return;
    show(changed);
    void this.load();
  }
}

// Values of the page

/** A role as a card of "Invite people" or an option of the selection's list of roles. */
export interface RoleCard {
  role: Role;
  label: string;
  desc: string;
  icon: IconName;
  on: boolean;
  pick: () => void;
}

/** An address of "Invite people": red while it is invalid or taken (why: `InviteValues.errs`). */
export interface Chip {
  email: string;
  bad: boolean;
  /** "Remove ‹address›". */
  rmLabel: string;
  remove: () => void;
}

/** The status filter (`SettingsFilterChips`, one at a time): "All" and each status, with how many of the search's hits it holds. */
export interface UsersFilterValues {
  all: { label: string; icon: IconName; count: number; countLabel: string };
  chips: SettingsFilterChip<UserStatus>[];
  /** The status picked; none is "All". */
  value: UserStatus[];
  onchange: (value: UserStatus[]) => void;
}

/** A sortable column of the list's head. */
export interface SortHead {
  key: SortKey;
  label: string;
  /** "Sort by ‹column›". */
  aria: string;
  on: boolean;
  /** Sorted ascending: the arrow points up. */
  asc: boolean;
  sort: () => void;
}

/** A row's status as the list shows it: the colours of its chip. */
export type RowState = 'active' | 'invited' | 'expired' | 'locked';

/** The line under a row's status: quiet, or what stands out – active now, not sent, asked for again. */
export type LastTone = 'quiet' | 'ok' | 'err' | 'deep';

export interface UserRow {
  id: string;
  name: string;
  /** The address; an invitation without a name: "Invitation pending". */
  sub: string;
  initials: string;
  /** The own account's photo, if it has one. */
  photo: string | null;
  /** Avatar: fill and text colour. */
  bg: string;
  fg: string;
  isMe: boolean;
  /** The green dot on the avatar: only the own account is known to be online. */
  online: boolean;
  role: string;
  roleIcon: IconName;
  mfa: boolean;
  state: RowState;
  /** The status chip: "Active", "Invited", "Expired", "Suspended". */
  st: string;
  /** Under the chip: when last active, or what an invitation needs. */
  last: string;
  lastTone: LastTone;
  /** The phone's line after "role · status": what an invitation needs ("Not sent"), in `lastTone`. */
  extra: string;
  sel: boolean;
  /** "Select ‹name›", "Deselect ‹name›"; the own account can't be selected. */
  ckLabel: string;
  /** The name of the row's link: "name, address, role, status", multi-factor after the role where set up. */
  aria: string;
  togSel: () => void;
}

export interface AccessMenuOption {
  value: string;
  label: string;
  sub?: string;
}

/** Access to one app in a dialog: a menu of "No access" and the app's roles ("Unchanged" first for the selection). */
export interface AccessMenu {
  slug: string;
  name: string;
  desc: string;
  icon: string | null;
  value: string;
  options: AccessMenuOption[];
  /** The value changes nothing ("Unchanged"): muted. */
  muted: boolean;
  /** The last of more than two opens upwards, so the dialog does not grow. */
  up: boolean;
  /** The server's error at the app ("Invite people"), otherwise `''`. */
  err: string;
  pick: (value: string) => void;
}

/** "Invite people". */
export interface InviteValues {
  /** No system mail: the dialog creates the invitations, their links are copied afterwards. */
  off: boolean;
  text: string;
  /** Text in the address field, not yet a chip. */
  email: string;
  chips: Chip[];
  placeholder: string;
  /** Under the field; the phone's is shorter while invitations go out by mail. */
  hint: string;
  hintMobile: string;
  /** Why addresses are red, one line each. */
  errs: string[];
  name: string;
  /** Several addresses: the name waits for a single one. */
  nameOff: boolean;
  namePlaceholder: string;
  roles: RoleCard[];
  access: AccessMenu[];
  /** More than 50 addresses, the wait after too many invitations, the name, the apps; otherwise `''`. */
  err: string;
  ok: string;
  okIcon: IconName;
  disabled: boolean;
  busy: boolean;
  onEmail: (value: string) => void;
  onName: (value: string) => void;
  key: (event: KeyInput) => void;
  blur: () => void;
  send: () => void;
  cancel: () => void;
}

/** The result after inviting, while invitations were not sent by email: each with "Copy link". */
export interface ResultValues {
  /** Without system mail: created, not sent (`ti-mail-off`, calm); a mail failed among them: the warning. */
  off: boolean;
  icon: IconName;
  title: string;
  text: string;
  rows: { id: string; email: string; copied: boolean; copy: () => void }[];
  close: () => void;
}

/** The selection's "App access": per app "Unchanged" or a choice. */
export interface BulkAccessValues {
  title: string;
  access: AccessMenu[];
  busy: boolean;
  /** Something to apply. */
  canApply: boolean;
  apply: () => void;
  cancel: () => void;
}

/** The bar of the selection and its list of roles. */
export interface SelectionValues {
  count: number;
  /** Anyone active: "Suspend"; anyone suspended: "Reactivate". */
  canLock: boolean;
  canUnlock: boolean;
  /** Paired apps: "App access". */
  canAccess: boolean;
  rolesOpen: boolean;
  /** "Role for ‹who›": the list's title and name. */
  rolesTitle: string;
  /** The options; one is chosen while every selected person has that role. */
  roles: RoleCard[];
  toggleRoles: () => void;
  closeRoles: () => void;
  access: () => void;
  lock: () => void;
  unlock: () => void;
  remove: () => void;
  clear: () => void;
}

export interface UsersValues {
  /** No system mail: the hint above the list. */
  noMail: boolean;
  q: string;
  setQuery: (value: string) => void;
  filter: UsersFilterValues;
  /** The head with "Select all" and the columns: only above rows. */
  hasRows: boolean;
  all: { on: boolean | 'mixed'; icon: IconName; disabled: boolean; toggle: () => void };
  heads: SortHead[];
  /** Nothing in this view: why, and whether a search or filter is to blame. */
  empty: { query: boolean; title: string; text: string; canReset: boolean; reset: () => void } | null;
  invite: InviteValues | null;
  result: ResultValues | null;
  selection: SelectionValues | null;
  bulkAccess: BulkAccessValues | null;
}

/** The filter's icon per status. */
const FILTER_ICON: Record<UsersFilter, IconName> = {
  all: 'ti-users',
  active: 'ti-circle-check',
  invited: 'ti-mail-forward',
  locked: 'ti-lock',
};

/** "Unchanged" in the selection's app access: no role ID starts with `*` (`docs/app-contract.md`), `''` is "No access". */
const KEEP = '*';

/** An avatar's look: the own one as everywhere (photo or its colour), an invitation without a name quiet, else its colour. */
export function avatarFor(
  u: Pick<ListedUser, 'status' | 'name' | 'avatar'>,
  isMe: boolean,
): { photo: string | null; bg: string; fg: string } {
  if (isMe) {
    const colors = avatarColors(session.avatar.color, ui.dark);
    return { photo: session.avatar.photo, bg: colors.bg, fg: colors.fg };
  }
  if (u.status === 'invited' && !u.name) return { photo: null, bg: 'var(--sunken)', fg: 'var(--mfg)' };
  const [bg, fg] = avatarOf(u.avatar?.color);
  return { photo: null, bg, fg };
}

/** "No access" (`''`) and the app's roles as a menu's options, the app's default marked. */
export function accessMenuOptions(app: AdminApp): AccessMenuOption[] {
  return accessOptions(app, null).map((o) => ({
    value: o.value ?? '',
    label: o.isDefault ? `${o.label} ${m.access_default_mark()}` : o.label,
    ...(o.desc ? { sub: o.desc } : {}),
  }));
}

function roleCards(current: Role | null, pick: (role: Role) => void): RoleCard[] {
  return ROLES.map((role) => ({
    role,
    label: roleLabel(role),
    desc: roleDesc(role),
    icon: roleIcon(role),
    on: role === current,
    pick: () => pick(role),
  }));
}

function appErrorText(code: AppError): string {
  return code === 'not_found'
    ? m.users_app_err_not_found()
    : code === 'app_pending'
      ? m.users_app_err_pending()
      : m.users_app_err_invalid();
}

/**
 * A role chosen in the selection's "App access" that its app no longer offers (its roles changed with a reload): the
 * menu says so, and "Apply" waits for another choice.
 */
function roleGone(app: AdminApp, choice: AccessChoice | undefined): boolean {
  return typeof choice === 'string' && !accessMenuOptions(app).some((o) => o.value === choice);
}

/** An app's menu in a dialog; `i` of `n`: the last of more than two opens upwards. */
function accessMenu(
  app: AdminApp,
  value: string,
  options: AccessMenuOption[],
  pick: (value: string) => void,
  i: number,
  n: number,
  err = '',
): AccessMenu {
  return {
    slug: app.slug,
    name: appName(app),
    desc: textIn(app.description),
    icon: app.icon,
    value,
    options,
    muted: value === KEEP,
    up: n > 2 && i === n - 1,
    err,
    pick,
  };
}

/** Who is selected, for titles: one person by name, otherwise how many. */
function selectionWho(p: UsersPage): string {
  return whoOf(
    p.chosen,
    p.chosen.map((u) => u.id),
  );
}

/** Expiry of an invitation in ms; expired as soon as it has passed (`expired` of the API only applies on loading). */
export function expiryOf(u: ListedUser): number | null {
  return u.status === 'invited' && u.expires_at ? Date.parse(u.expires_at) : null;
}

function rowValues(p: UsersPage, u: ListedUser, now: number): UserRow {
  const isMe = u.id === p.me;
  const name = displayName(u);
  const sel = !isMe && p.selected.includes(u.id);
  const invited = u.status === 'invited';
  const exp = expiryOf(u);
  const expired = invited && (exp === null ? !!u.expired : exp <= now);
  const requested = expired && !!u.requested_at;
  const unsent = invited && !expired && !u.mail_sent_at;
  const when = ago(atOf(u), now);
  const st = expired ? m.users_expired() : statusLabel(u.status);
  const sub = u.name ? u.email : m.users_pending();
  const role = roleLabel(u.role);
  let last: string;
  let lastTone: LastTone = 'quiet';
  let extra = '';
  if (u.status === 'locked') last = m.users_last_locked({ ago: when });
  else if (expired) {
    last = requested ? m.users_requested() : m.users_expired_on({ date: exp === null ? '' : cardDate(exp) });
    if (requested) [lastTone, extra] = ['deep', m.users_requested()];
  } else if (invited) {
    last = unsent ? m.users_unsent() : m.users_invited_long({ ago: when });
    if (unsent) [lastTone, extra] = ['err', m.users_unsent()];
  } else {
    last = isMe ? m.users_last_now() : when;
    if (isMe) lastTone = 'ok';
  }
  return {
    id: u.id,
    name,
    sub,
    initials: initialsOf(name),
    ...avatarFor(u, isMe),
    isMe,
    online: isMe,
    role,
    roleIcon: roleIcon(u.role),
    mfa: !!u.mfa,
    state: expired ? 'expired' : u.status,
    st,
    last,
    lastTone,
    extra,
    sel,
    ckLabel: isMe ? m.users_check_me() : sel ? m.users_check_deselect({ name }) : m.users_check_select({ name }),
    aria: [name, sub, role, ...(u.mfa ? [m.users_mfa_on()] : []), st].join(', '),
    togSel: () => p.toggleSelect(u.id),
  };
}

function inviteValues(p: UsersPage): InviteValues | null {
  const form = p.invite;
  if (!form) return null;
  const n = p.inviteCount;
  const many = n > 1;
  const off = !p.hasMail;
  const bad = new Set(p.badChips.map((c) => c.email));
  const err = p.inviteError;
  const apps = p.paired;
  return {
    off,
    text: off ? m.users_invite_text_no_mail() : m.users_invite_text(),
    email: form.email,
    chips: form.list.map((email) => ({
      email,
      bad: bad.has(email),
      rmLabel: m.users_chip_remove({ email }),
      remove: () => p.removeChip(email),
    })),
    placeholder: form.list.length ? '' : m.users_invite_email_placeholder(),
    hint: off ? m.users_invite_hint_no_mail() : m.users_invite_hint(),
    hintMobile: off ? m.users_invite_hint_no_mail() : m.users_invite_hint_mobile(),
    errs: p.badChips.map(({ email, kind }) =>
      kind === 'dup' ? m.users_invite_err_taken({ email }) : m.users_invite_err_invalid({ email }),
    ),
    name: many ? '' : form.name,
    nameOff: many,
    namePlaceholder: many ? m.users_invite_name_placeholder_many() : m.users_invite_name_placeholder(),
    roles: roleCards(form.role, (role) => p.inviteRole(role)),
    access: apps.map((a, i) => {
      const chosen = Object.hasOwn(form.apps, a.slug) ? (form.apps[a.slug] ?? null) : defaultAccess(a);
      const code = form.appErr[a.slug];
      const pick = (value: string) => p.inviteAccess(a.slug, value === '' ? null : value);
      return accessMenu(a, chosen ?? '', accessMenuOptions(a), pick, i, apps.length, code ? appErrorText(code) : '');
    }),
    err,
    ok: many
      ? off
        ? m.users_invite_create_many({ n })
        : m.users_invite_send_many({ n })
      : off
        ? m.users_invite_create()
        : m.users_invite_send(),
    okIcon: off ? 'ti-link' : 'ti-send',
    disabled: n === 0 || !!err || bad.size > 0,
    busy: form.busy,
    onEmail: (value) => p.inviteInput(value),
    onName: (value) => p.inviteName(value),
    key: (event) => p.inviteKey(event),
    blur: () => p.inviteBlur(),
    send: () => void p.sendInvites(),
    cancel: () => p.closeInvite(),
  };
}

function resultValues(p: UsersPage): ResultValues | null {
  const r = p.result;
  if (!r) return null;
  // Rows disappear after a successful resend, revocation or acceptance; until a list has loaded since,
  // the invitations from `POST invites` stand for themselves.
  const open = r.invites.filter((i) => {
    const u = p.rows.find((x) => x.id === i.id);
    return u ? u.status === 'invited' && !u.mail_sent_at : !r.listed.includes(i.id);
  });
  if (!open.length) return null;
  const failed = r.invites.length;
  const sent = r.n - failed;
  const one = failed === 1;
  // Only created, without system mail; the others' mail failed.
  const created = r.invites.filter((i) => i.off).length;
  const lost = failed - created;
  // Calm only while no mail failed among them: joined with invitations only created, the warning's text holds for
  // both kinds (created; copy the links, or resend later), and a failed mail is never hidden.
  const off = !lost;
  let title: string;
  let text: string;
  if (off) {
    title = r.n === 1 ? m.users_res_created() : m.users_res_created_many({ n: r.n });
    text = one ? m.users_res_off_one() : m.users_res_off_many();
  } else {
    const sentPart = sent === 1 ? m.users_res_sent_one() : m.users_res_sent_many({ n: sent });
    const lostPart = lost === 1 ? m.users_res_unsent_one() : m.users_res_unsent_many({ n: lost });
    if (created) {
      // Both kinds joined: each with its count, the sent ones first, as a partial success names them.
      const createdPart = sent
        ? m.users_res_created_short({ n: created })
        : created === 1
          ? m.users_res_created_one()
          : m.users_res_created_many({ n: created });
      const first = sent ? m.users_res_partial({ sent: sentPart, unsent: createdPart }) : createdPart;
      title = m.users_res_partial({ sent: first, unsent: lostPart });
    } else {
      title = !sent
        ? one
          ? m.users_res_failed()
          : m.users_res_failed_many({ n: failed })
        : m.users_res_partial({ sent: sentPart, unsent: lostPart });
    }
    text = one ? m.users_res_text_one() : m.users_res_text_many();
  }
  return {
    off,
    icon: off ? 'ti-mail-off' : 'ti-alert-triangle',
    title,
    text,
    rows: open.map((i) => ({
      id: i.id,
      email: i.email,
      copied: r.copied.includes(i.id),
      copy: () => void p.copyResultLink(i),
    })),
    close: () => p.closeResult(),
  };
}

function bulkAccessValues(p: UsersPage): BulkAccessValues | null {
  const b = p.bulkAccess;
  const targets = p.accessTargets;
  if (!b || !targets.length) return null;
  const apps = p.paired;
  return {
    title: m.users_access_bulk_title({
      who: whoOf(
        targets,
        targets.map((u) => u.id),
      ),
    }),
    access: apps.map((a, i) => {
      const choice = b.choices[a.slug];
      const options = [{ value: KEEP, label: m.access_unchanged() }, ...accessMenuOptions(a)];
      const pick = (value: string) => p.bulkChoose(a.slug, value === KEEP ? undefined : value === '' ? null : value);
      // A role the app no longer has keeps its value, so that no option is the chosen one and any choice replaces it.
      const err = roleGone(a, choice) ? appErrorText('invalid') : '';
      return accessMenu(a, choice === undefined ? KEEP : (choice ?? ''), options, pick, i, apps.length, err);
    }),
    busy: b.busy,
    canApply:
      !b.busy && apps.some((a) => b.choices[a.slug] !== undefined) && !apps.some((a) => roleGone(a, b.choices[a.slug])),
    apply: () => void p.applyBulkAccess(),
    cancel: () => p.closeBulkAccess(),
  };
}

function selectionValues(p: UsersPage): SelectionValues | null {
  const list = p.chosen;
  const [first] = list;
  if (!first) return null;
  const common = list.every((u) => u.role === first.role) ? first.role : null;
  return {
    count: list.length,
    canLock: list.some((u) => u.status === 'active'),
    canUnlock: list.some((u) => u.status === 'locked'),
    canAccess: p.paired.length > 0,
    rolesOpen: p.rolesOpen,
    rolesTitle: m.users_role_for({ who: selectionWho(p) }),
    roles: roleCards(common, (role) => p.bulkRole(role)),
    toggleRoles: () => p.toggleRoles(),
    closeRoles: () => p.closeRoles(),
    access: () => p.openBulkAccess(),
    lock: () => p.bulkLock(),
    unlock: () => p.bulkUnlock(),
    remove: () => p.bulkRemove(),
    clear: () => p.clearSelection(),
  };
}

function sortHead(p: UsersPage, key: SortKey, label: string): SortHead {
  const on = p.sort === key;
  return { key, label, aria: m.users_sort_by({ label }), on, asc: on && p.dir === 1, sort: () => p.sortBy(key) };
}

/**
 * Rows of the list, derivable separately from the other values: they do not depend on the dialogs, the search in
 * the field or the selection's bar.
 */
export function rowsValues(p: UsersPage, now = Date.now()): UserRow[] {
  return p.list.map((u) => rowValues(p, u, now));
}

/** Values of the page around its rows (`rowsValues`). */
export function usersValues(p: UsersPage): UsersValues {
  const q = p.q.trim();
  const nSel = p.chosen.length;
  const all: boolean | 'mixed' = nSel === 0 ? false : nSel === p.pickable.length ? true : 'mixed';
  const count = (f: UsersFilter) => p.matched.filter((u) => f === 'all' || u.status === f).length;
  const chip = (f: UsersFilter, label: string) => {
    const n = count(f);
    return { label, icon: FILTER_ICON[f], count: n, countLabel: people(n) };
  };
  return {
    noMail: !p.hasMail,
    q: p.q,
    setQuery: (value) => p.setQuery(value),
    filter: {
      all: chip('all', m.users_filter_all()),
      chips: STATUSES.map((status) => ({ value: status, ...chip(status, statusLabel(status)) })),
      value: p.filter === 'all' ? [] : [p.filter],
      onchange: (value) => p.setFilter(value[0] ?? 'all'),
    },
    hasRows: p.list.length > 0,
    all: {
      on: all,
      icon: all === 'mixed' ? 'ti-minus' : 'ti-check',
      disabled: !p.pickable.length,
      toggle: () => p.toggleAll(),
    },
    heads: [
      sortHead(p, 'name', m.users_head_name()),
      sortHead(p, 'role', m.users_head_role()),
      sortHead(p, 'status', m.users_head_status()),
    ],
    empty: p.list.length
      ? null
      : {
          query: !!q,
          title: q ? m.users_empty_query({ q }) : m.users_empty(),
          text: q ? m.users_empty_query_text() : m.users_empty_text(),
          canReset: !!q || p.filter !== 'all',
          reset: () => p.resetFilter(),
        },
    invite: inviteValues(p),
    result: resultValues(p),
    selection: selectionValues(p),
    bulkAccess: bulkAccessValues(p),
  };
}
