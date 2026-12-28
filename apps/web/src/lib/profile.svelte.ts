/**
 * Settings › Profile (canvas "Settings › Account", artboard "Profile")
 * against `GET/PATCH/DELETE auth/me` (`api::me`), the email change of
 * `api::email` and the avatar of `api::avatar`:
 *
 * - The display name: "Edit" opens the field in its tile, Save (or Enter)
 *   applies it at once.
 * - The email address: "Change" opens the form in its tile – the new address
 *   twice, the current password and, with multi-factor, the app the code comes
 *   from and the code – and "Send confirmation link" sends notice and link in
 *   one request (`PATCH auth/me` with password and code). Until the link is
 *   opened the tile says so, with "Resend link" (`POST auth/me/email/resend`)
 *   and "Discard change" (`DELETE auth/me/email`).
 * - Without a system mail (`session.systemMail`, which the answers here keep
 *   current, too) no link can go out: the server keeps the new address
 *   unconfirmed beside the current one, without a link (`expires_at: null`),
 *   until it is discarded or – once there is a system mail – its first link is
 *   sent ("Send confirmation link", the same request as "Resend link"). A link
 *   sent before stays valid when the system mail goes away; only a new one
 *   can't go out.
 * - The avatar: a photo (JPG, PNG or WebP up to 10 MB), cut to a square and
 *   scaled to 512 px in the browser before it goes up – which also drops its
 *   metadata –, or the initials on a colour of the palette.
 * - "Sign-in & security": password age, authenticator apps, recovery codes
 *   and signed-in devices (`auth/totp/devices`, `auth/sessions`).
 * - "Delete account" asks for the word first and is locked for the only
 *   active administrator (`sole_admin`, 409 `last_admin`); it names the
 *   account, so nothing is deleted once the session belongs to another one
 *   (409 `account_mismatch`); afterwards the sign-in opens.
 *
 * Only the latest read writes the state, a change saved in the meantime wins
 * over an older read, and nothing is written once the page is left. After a
 * change of name, address or avatar the session follows (header, account menu).
 * The browser's other tabs hear of a name, photo or colour the server has
 * saved (`session.announce`); this page hears of theirs through its session
 * (`catchUp`). What could not load comes by itself once the connection is back
 * (`reload`).
 *
 * Taken over in part from Roedy Mail (`apps/web/src/lib/profile.svelte.ts`):
 * the races of "Resend link" and "Discard change".
 */
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import {
  api,
  type AvatarValues,
  failText,
  fieldsOf,
  hideTooltip,
  isApiError,
  isOffline,
  loadFailText,
  retryAfter,
  ui,
  waitText,
} from '@roedy/ui';
import { isEmail } from '#lib/email.ts';
import { nameError, nameErrorText, normalizeName } from '#lib/name.ts';
import { loginHref } from '#lib/next.ts';
import { m } from '#lib/paraglide/messages.js';
import { CODE_LENGTH, needsReauth, reauthError } from '#lib/reauth.ts';
import { forgetAccount, resync } from '#lib/state/account.ts';
import { session, type Me } from '#lib/state/session.svelte.ts';

/** Address of the page (`next` of a fresh sign-in). */
export const PROFILE_PATH = '/hub/account/profile';

/** Pending change of the address (`api::email::open_json`). */
export interface EmailChange {
  email: string;
  /** Until when the link is valid; `null`: kept without a link, as there was no system mail to send one. */
  expires_at: string | null;
}

/** User like `user_json` of the backend. */
export interface ProfileUser {
  id: string;
  email: string;
  display_name: string;
  role: 'admin' | 'user';
}

/** Response of `GET auth/me` (`api::me::me`). */
export interface ProfileMe extends ProfileUser {
  mfa_enabled: boolean;
  password_changed_at: string;
  email_change: EmailChange | null;
  /** The only active administrator: cannot delete the account (409 `last_admin`). */
  sole_admin: boolean;
  avatar: AvatarValues;
  created_at: string;
}

/** Answer of `GET auth/me`: the account and, for the session (`systemMail`), whether Administration › Email is set up. */
export interface ProfileAnswer extends ProfileMe {
  system_mail_configured: boolean;
}

/** An authenticator app (`GET auth/totp/devices`). */
export interface ProfileApp {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

/** Response of `PATCH auth/me`. */
interface ProfileResponse {
  status: 'ok' | 'reauth_required' | 'email_sent' | 'email_unconfirmed';
  user: ProfileUser;
  email_change?: EmailChange;
}

/** "Resend link" sends two mails; after this long the page shows the server's state. */
export const RESEND_TIMEOUT_MS = 60_000;
/** Reading `auth/me` again before "Discard change" and after "Resend link". */
export const READ_TIMEOUT_MS = 15_000;

/** Confirmation value of the API for `DELETE auth/me`, independent of the UI language. */
export const DELETE_CONFIRM = 'delete';

/** Photos the page takes, and how large they may be before scaling. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_MAX = 10 * 1024 * 1024;
/** Side of the stored photo. */
export const PHOTO_SIDE = 512;

/** Colours of the avatar (`api::avatar`), in the order of the swatches. */
export const AVATAR_COLORS = ['apricot', 'sage', 'lavender', 'sky', 'rose', 'honey'] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export type LoadStatus = 'loading' | 'ready' | 'failed';

/** Errors of the email form, by field. */
export interface EmailErrors {
  addr?: string;
  addr2?: string;
  pw?: string;
  code?: string;
}

/** Result of reading `auth/me` again (`#reread`). */
type Read = { me: ProfileMe } | { error: unknown } | null;

const sameAvatar = (a: AvatarValues, b: AvatarValues): boolean => a.photo === b.photo && a.color === b.color;

/**
 * The photo as a square of `PHOTO_SIDE` px from its middle, as a data URL (WebP, else PNG): the browser decodes and
 * draws it anew, which drops metadata such as the place it was taken.
 */
export async function squarePhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIDE;
  canvas.height = PHOTO_SIDE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    PHOTO_SIDE,
    PHOTO_SIDE,
  );
  bitmap.close();
  return canvas.toDataURL('image/webp', 0.9);
}

export class ProfilePage {
  me = $state<ProfileMe | null>(null);
  status = $state<LoadStatus>('loading');
  /** Text of the failed first load. */
  loadError = $state('');
  /** The failed first load runs again: its card stays until the answer, the button busy. */
  retrying = $state(false);
  /** Authenticator apps and recovery codes; `null` until known. */
  apps = $state<ProfileApp[] | null>(null);
  codesLeft = $state<number | null>(null);
  /** Signed-in devices, this one included; `null` until known. */
  devices = $state<number | null>(null);

  /** The display name's field while it is open. */
  nameDraft = $state<string | null>(null);
  nameErr = $state<string | null>(null);
  saving = $state(false);

  /** The email form while it is open. */
  em = $state<{ email: string; email2: string; pw: string; code: string } | null>(null);
  /** The app the code comes from (ID); `null`: the one used last. */
  codeApp = $state<string | null>(null);
  emErr = $state<EmailErrors>({});
  sending = $state(false);
  /** The change of address not confirmed yet: the error of sending its link, above the buttons. */
  pendErr = $state<string | null>(null);
  resending = $state(false);
  /** "Discard change" is checking the server's state first. */
  checking = $state(false);

  /** The photo was refused: not an image of the three types, or too large. */
  photoErr = $state<'type' | 'size' | null>(null);
  photoBusy = $state(false);

  /** The user ID was just copied: the button shows a check for a moment. */
  idCopied = $state(false);

  /** "Delete account" confirmation open. */
  deleteOpen = $state(false);
  deleting = $state(false);

  /** The page is gone: late answers change nothing anymore. */
  #disposed = false;
  /** Counts the writes of `me` and the starts of `load`: a read applies only if nothing happened since it started. */
  #version = 0;
  /** Number of the newest load; while it is on its way `#loading`. */
  #load = 0;
  #loading = $state(false);
  /** The connection came back while the newest load was on its way (`reload`). */
  #returned = false;
  /** The session's account the page compared its own with last (`catchUp`). */
  #seen: Me | null = null;
  /** Number of the latest read of `auth/me` applied (`#readMe`): the answer to an older one is outdated. */
  #readApplied = 0;
  /** Number of the latest read by `load` or `#reread`: until it or a later one applies, the next is due (`reload`). */
  #due = 0;
  /** Counts the accounts shown (`follow`): an answer for the previous account changes nothing on the page. */
  #account = 0;
  #copiedTimer: ReturnType<typeof setTimeout> | undefined;

  /** Leaving the page (`onDestroy`). */
  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#copiedTimer);
  }

  /**
   * First load and "Try again": reads `auth/me`, the apps and the devices. Only the most recent read writes; a
   * change saved while it runs stays.
   */
  async load(): Promise<void> {
    if (this.#disposed) return;
    const load = ++this.#load;
    const version = ++this.#version;
    const asked = (this.#due = session.askSystemMail());
    const { user } = session;
    this.#loading = true;
    if (!this.me && !this.retrying) this.status = 'loading';
    const [read, mfa, sessions] = await Promise.allSettled([
      // Every read with a deadline: one that stalls must not keep the page loading without "Try again".
      this.#readMe(asked),
      api<{ devices: ProfileApp[]; recovery: { unused: number } | null }>('GET', 'auth/totp/devices', undefined, {
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      }),
      api<{ sessions: unknown[] }>('GET', 'auth/sessions', undefined, {
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      }),
    ]);
    if (this.#disposed || load !== this.#load) return;
    this.#loading = false;
    // The connection came back meanwhile: what got no answer before is asked for once more, before it shows as missing.
    const again = this.#returned && [read, mfa, sessions].some((r) => r.status === 'rejected');
    this.#returned = false;
    if (again) return this.load();
    // A side read that failed leaves its values unknown ("Not available"), not those of an earlier read.
    this.apps = mfa.status === 'fulfilled' ? mfa.value.devices : null;
    this.codesLeft = mfa.status === 'fulfilled' ? (mfa.value.recovery?.unused ?? null) : null;
    this.devices = sessions.status === 'fulfilled' ? sessions.value.sessions.length : null;
    // The account was changed here meanwhile.
    if (version !== this.#version) {
      if (read.status === 'fulfilled') this.#askAgain();
      return;
    }
    if (read.status === 'fulfilled') {
      this.#readApplied = asked;
      this.#seen = user;
      this.#write(read.value);
      this.status = 'ready';
      // A later read has failed, or is still on its way.
      if (asked < this.#due) this.#askAgain();
      return;
    }
    const error: unknown = read.reason;
    // Without a session the account reloads, the layout then shows the sign-in.
    if (isApiError(error, 401)) this.#syncSession();
    // A reload in the background (after a change): the page keeps what it shows.
    if (this.me) return;
    this.loadError = loadFailText(error);
    this.status = 'failed';
  }

  /** "Try again" of the failed first load. */
  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    await this.load();
    this.retrying = false;
  }

  /**
   * The connection is back (`network.onReturn`): what is missing loads by itself, the page, a value that shows as "Not
   * available" or another look at the account (`#due`); what is being typed stays. A load on its way is not dropped
   * for a new one, as often its own answer is what brought the connection back. With all of it there, what another tab
   * changed may still be missing.
   */
  reload(): void {
    const due = this.#readApplied < this.#due;
    if (this.#loading) this.#returned = true;
    else if (this.status === 'failed') void this.retry();
    else if (due || this.devices === null || (this.mfa && this.apps === null)) void this.load();
    else {
      this.#seen = null;
      void this.catchUp();
    }
  }

  /** A change of its own or a load is on its way: what another tab changed waits for it (`catchUp`). */
  get occupied(): boolean {
    return this.saving || this.photoBusy || this.#colorSending || this.#loading;
  }

  /**
   * The session's account was read again, as in every tab when another one has saved something (`#lib/state/account.ts`).
   * If its name, photo or colour is not the page's, the page reads its own again: these three alone, the rest comes
   * with the next load, together with what belongs to it (apps, codes). A failure changes nothing and says nothing; the
   * page looks once more when the connection is back (`reload`).
   */
  async catchUp(): Promise<void> {
    const { me } = this;
    const { user } = session;
    if (!me || this.occupied || user === this.#seen) return;
    this.#seen = user;
    if (user?.id !== me.id) return;
    if (user.name === me.display_name && sameAvatar(user.avatar, me.avatar)) return;
    const version = this.#version;
    let read: ProfileMe;
    try {
      read = await this.#readMe();
    } catch {
      return;
    }
    const now = this.me;
    if (this.#disposed || now?.id !== read.id) return;
    // The session changed again meanwhile, so this answer may be older than that: the look at the new one decides, which
    // has begun already or begins here.
    if (session.user !== user) return this.catchUp();
    // Changed here meanwhile, so the answer may be older than that: once more, after what is still on its way.
    if (this.occupied || version !== this.#version) {
      this.#seen = null;
      return this.catchUp();
    }
    this.#write({ ...now, display_name: read.display_name, avatar: read.avatar });
    // The session's answer may be older than a photo or colour changed here while it was on its way.
    if (!sameAvatar(session.avatar, read.avatar)) session.setAvatar(read.avatar);
  }

  /**
   * The session's account changed (another tab signed in someone else): the page shows the new account's profile.
   */
  follow(id: string | undefined): void {
    const me = this.me;
    if (!me || !id || id === me.id) return;
    this.#account++;
    // The confirmation names the previous account: confirming must not delete the new one.
    this.deleteOpen = false;
    this.nameDraft = null;
    this.closeEmail();
    this.pendErr = null;
    // Its colours not sent yet go too: the server would refuse them now (409 `account_mismatch`), and the page shows
    // the account's colour from the server when it loads that account again.
    this.#colorQueue = this.#colorQueue.filter((c) => c.owner === id);
    // Their confirmed colours go with them, unless a request of theirs is still on its way.
    for (const owner of Object.keys(this.#colorSaved)) {
      if (owner !== this.#colorInFlight && !this.#newerColor(owner)) delete this.#colorSaved[owner];
    }
    // Nothing of the previous account's security stays: its apps, codes and devices.
    this.apps = null;
    this.codesLeft = null;
    this.devices = null;
    this.codeApp = null;
    this.me = null;
    void this.load();
  }

  get mfa(): boolean {
    return this.me?.mfa_enabled ?? false;
  }

  /** The app a code is expected from: the chosen one, otherwise the one used last. */
  get codeAppId(): string | null {
    const apps = this.apps ?? [];
    if (this.codeApp && apps.some((a) => a.id === this.codeApp)) return this.codeApp;
    const last = [...apps].sort((a, b) => (b.last_used_at ?? '').localeCompare(a.last_used_at ?? ''))[0];
    return last?.id ?? null;
  }

  // ---- Display name ----

  editName(): void {
    this.nameDraft = this.me?.display_name ?? '';
    this.nameErr = null;
  }

  setName(value: string): void {
    this.nameDraft = value;
    this.nameErr = null;
  }

  cancelName(): void {
    this.nameDraft = null;
    this.nameErr = null;
  }

  /** Save (or Enter): checks like the backend, then saves at once. */
  async saveName(): Promise<void> {
    const user = this.me;
    if (!user || this.saving || this.nameDraft === null) return;
    const name = normalizeName(this.nameDraft);
    if (!name) {
      this.nameErr = m.prof_name_err();
      return;
    }
    const bad = nameError(name);
    if (bad) {
      this.nameErr = nameErrorText(bad);
      return;
    }
    if (name === user.display_name) {
      this.nameDraft = null;
      return;
    }
    this.saving = true;
    const account = this.#account;
    const owner = user.id;
    try {
      // The server saves nothing if the session's account is another by now (409 `account_mismatch`).
      const res = await api<ProfileResponse>('PATCH', 'auth/me', { display_name: name, id: owner });
      // Header and account menu follow a saved name also after the page was left, and so do the other tabs.
      this.#syncSession();
      session.announce();
      if (account !== this.#account || !this.#owns(owner)) return;
      this.#applyUser(res.user);
      this.nameDraft = null;
      ui.toasts.show(m.prof_saved());
    } catch (error) {
      // What is typed stays until the page shows the other account.
      if (this.#mismatch(owner, error) || account !== this.#account || !this.#owns(owner)) return;
      if (isApiError(error, 422, 'invalid')) {
        const code = fieldsOf(error).display_name?.code;
        if (code === 'too_long' || code === 'invalid') {
          this.nameErr = nameErrorText(code);
          return;
        }
      }
      this.#unexpected(error);
    } finally {
      this.saving = false;
    }
  }

  // ---- Email address ----

  openEmail(): void {
    this.em = { email: '', email2: '', pw: '', code: '' };
    this.emErr = {};
  }

  closeEmail(): void {
    this.em = null;
    this.emErr = {};
  }

  setEm(field: 'email' | 'email2' | 'pw' | 'code', value: string): void {
    if (!this.em) return;
    this.em = { ...this.em, [field]: field === 'code' ? value.replace(/\D/g, '').slice(0, CODE_LENGTH) : value };
    const key = ({ email: 'addr', email2: 'addr2', pw: 'pw', code: 'code' } as const)[field];
    if (this.emErr[key]) this.emErr = { ...this.emErr, [key]: undefined };
  }

  /**
   * "Send confirmation link", without a system mail "Change address": checks the form, then the server checks
   * password and code and sends both mails – or keeps the address without a link (`email_unconfirmed`). What it did
   * decides, not what the page knew about the system mail.
   */
  async sendLink(): Promise<void> {
    const em = this.em;
    const me = this.me;
    if (!em || !me || this.sending || this.resending || this.checking) return;
    const mfa = this.mfa;
    const errors: EmailErrors = {};
    const email = em.email.trim();
    if (!isEmail(email)) errors.addr = m.prof_em_bad();
    else if (email.toLowerCase() === me.email.toLowerCase()) errors.addr = m.prof_em_same();
    else if (em.email2.trim().toLowerCase() !== email.toLowerCase()) errors.addr2 = m.prof_em_mismatch();
    if (!em.pw) errors.pw = m.prof_pw_empty();
    if (mfa && em.code.length !== CODE_LENGTH) errors.code = m.prof_code_empty();
    if (Object.keys(errors).length) {
      this.emErr = errors;
      return;
    }
    this.sending = true;
    const codeApp = this.codeAppId;
    const asked = session.askSystemMail();
    const applied = this.#readApplied;
    try {
      const body = {
        email,
        password: em.pw,
        ...(mfa ? { code: em.code, ...(codeApp ? { code_app: codeApp } : {}) } : {}),
      };
      const res = await api<ProfileResponse>('PATCH', 'auth/me', body);
      // A form opened again in the meantime stays with its inputs.
      if (this.em === em) this.closeEmail();
      this.pendErr = null;
      if (res.status === 'email_sent' || res.status === 'email_unconfirmed') {
        const sent = res.status === 'email_sent';
        session.setSystemMail(sent, asked);
        // Only the address: a name saved meanwhile stays (this answer may have read the earlier one).
        const name = this.me?.display_name ?? res.user.display_name;
        this.#applyUser({ ...res.user, display_name: name }, { email_change: res.email_change ?? null });
        if (this.#disposed) return;
        // The account was read meanwhile, perhaps after a newer change made elsewhere.
        if (this.#readApplied !== applied) this.#askAgain();
        if (sent) ui.toasts.show(m.prof_em_sent(), 'ti-send');
        else ui.toasts.show(m.prof_em_saved(), 'ti-circle-check');
      } else {
        // The address already applies in the meantime (confirmed elsewhere): reload the account.
        this.#applyUser(res.user);
        void this.load();
        this.#syncSession();
      }
    } catch (error) {
      // Without an answer the link may have been sent all the same.
      if (isOffline(error)) this.#askAgain();
      if (this.em === em) this.#sendFailed(error, mfa);
    } finally {
      this.sending = false;
    }
  }

  #sendFailed(error: unknown, mfa: boolean): void {
    const reauth = reauthError(error);
    if (reauth && this.em) {
      const appName = this.apps?.find((a) => a.id === this.codeAppId)?.name;
      if (reauth.clear === 'password') {
        this.em = { ...this.em, pw: '' };
        this.emErr = { pw: m.prof_pw_wrong() };
      } else if (reauth.clear === 'code') {
        this.em = { ...this.em, code: '' };
        this.emErr = {
          code:
            isApiError(error, 422, 'invalid_code') && appName ? m.prof_code_wrong_app({ name: appName }) : reauth.text,
        };
      } else this.emErr = mfa ? { code: reauth.text } : { pw: reauth.text };
      // Multi-factor turned on in the meantime (another tab): reload the account, then the code fields appear.
      if (!mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) void this.load();
      return;
    }
    if (isApiError(error, 502, 'mail_failed') && this.em) {
      // The code is used up; the password stays.
      this.emErr = { addr: mfa ? m.profile_mail_failed_code() : m.profile_mail_failed() };
      this.em = { ...this.em, code: '' };
      return;
    }
    if (isApiError(error, 422, 'email_taken')) {
      this.emErr = { addr: m.profile_email_taken() };
      return;
    }
    if (isApiError(error, 422, 'invalid') && fieldsOf(error).email) {
      this.emErr = { addr: m.prof_em_bad() };
      return;
    }
    this.#unexpected(error);
  }

  // ---- Change not confirmed yet ----

  /**
   * "Resend link": new link with a new 24 hours; if it fails, everything stays. "Send confirmation link" of an
   * address kept without a link: the first one.
   */
  async resend(): Promise<void> {
    const before = this.me;
    if (!before?.email_change || this.resending || this.checking || this.sending) return;
    const first = before.email_change.expires_at === null;
    const asked = session.askSystemMail();
    this.resending = true;
    this.pendErr = null;
    try {
      const open = await api<EmailChange>('POST', 'auth/me/email/resend', undefined, {
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
      session.setSystemMail(true, asked);
      const me = this.me;
      if (this.#disposed || !me || !this.#unchanged(before)) return this.#askAgain();
      this.#write({ ...me, email_change: open });
      ui.toasts.show(first ? m.prof_em_sent() : m.prof_em_resent(), 'ti-send');
    } catch (error) {
      if (this.#disposed || !this.#unchanged(before)) return this.#askAgain();
      if (isApiError(error, 502, 'mail_failed')) {
        this.pendErr =
          error.body.previous_link_valid === true ? m.profile_resend_failed_valid() : m.profile_resend_failed();
        // Perhaps there is no system mail anymore: then the tile says so and offers no link. Not awaited, the buttons
        // stay usable meanwhile.
        void this.#reread(before);
      } else if (isApiError(error, 422, 'email_taken')) {
        this.pendErr = m.profile_email_taken();
      } else if (isApiError(error, 429)) {
        this.pendErr = m.error_limit({ wait: waitText(retryAfter(error)) });
      } else if (isApiError(error, 404) || isApiError(error, 409, 'email_change_discarded')) {
        await this.#gone(before);
      } else {
        if (isOffline(error)) await this.#reread(before);
        this.#unexpected(error);
      }
    } finally {
      this.resending = false;
    }
  }

  /**
   * "Discard change": reads `auth/me` first, so that only the change the user sees is discarded – one discarded
   * or confirmed elsewhere is reported instead, one that replaced it in the meantime stays.
   */
  async discardChange(): Promise<void> {
    const before = this.me;
    if (!before?.email_change || this.resending || this.checking) return;
    const clicked = before.email_change;
    this.checking = true;
    try {
      const read = await this.#reread(before);
      if (!read) return;
      if ('error' in read) {
        if (!isApiError(read.error, 401)) ui.toasts.error(failText(read.error));
        return;
      }
      if (read.me.email_change?.email !== clicked.email) {
        this.#reportGone(clicked, read.me);
        return;
      }
      if (this.sending) return;
      const shown = this.me;
      if (!shown || shown.email_change?.email !== clicked.email) return;
      try {
        await api('DELETE', 'auth/me/email');
      } catch (error) {
        if (!isApiError(error, 404)) {
          if (!this.#disposed) void this.load();
          this.#unexpected(error);
          return;
        }
      }
      this.pendErr = null;
      const now = this.me;
      if (now && this.#unchanged(shown)) this.#write({ ...now, email_change: null });
      else this.#askAgain();
      ui.toasts.show(m.prof_em_dropped());
    } finally {
      this.checking = false;
    }
  }

  // ---- Avatar ----

  /** A file from the picker: checked, cut to a square and sent; refused ones show their line under the row. */
  async setPhoto(file: File): Promise<void> {
    if (this.photoBusy) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      this.photoErr = 'type';
      return;
    }
    if (file.size > PHOTO_MAX) {
      this.photoErr = 'size';
      return;
    }
    const owner = this.me?.id;
    if (!owner) return;
    this.photoErr = null;
    this.photoBusy = true;
    try {
      let image: string;
      try {
        image = await squarePhoto(file);
      } catch {
        this.photoErr = 'type';
        return;
      }
      // Another account signed in while the picture was cut: it must not get this one.
      if (!this.#owns(owner)) return;
      // The server stores nothing if the session's account is another by now (409 `account_mismatch`).
      const res = await api<{ avatar: AvatarValues }>('PUT', 'auth/me/avatar', { image, id: owner });
      session.announce();
      if (!this.#avatar(owner, res.avatar)) return;
      ui.toasts.show(m.prof_photo_done(), 'ti-photo');
    } catch (error) {
      if (this.#mismatch(owner, error) || !this.#owns(owner)) return;
      if (isApiError(error, 422, 'invalid'))
        this.photoErr = fieldsOf(error).image?.code === 'too_large' ? 'size' : 'type';
      else this.#unexpected(error);
    } finally {
      this.photoBusy = false;
    }
  }

  async removePhoto(): Promise<void> {
    const owner = this.me?.id;
    if (this.photoBusy || !owner) return;
    this.photoBusy = true;
    try {
      // The server removes nothing if the session's account is another by now (409 `account_mismatch`).
      const res = await api<{ avatar: AvatarValues }>('DELETE', 'auth/me/avatar', { id: owner });
      session.announce();
      if (!this.#avatar(owner, res.avatar)) return;
      this.photoErr = null;
      ui.toasts.show(m.prof_photo_removed(), 'ti-trash');
    } catch (error) {
      if (!this.#mismatch(owner, error) && this.#owns(owner)) this.#unexpected(error);
    } finally {
      this.photoBusy = false;
    }
  }

  /**
   * Colours chosen and not yet sent, oldest first, at most one per account (a newer choice replaces the account's
   * entry and moves to the end); one request at a time sends them (`#sendColors`).
   */
  #colorQueue: { owner: string; color: AvatarColor }[] = [];
  #colorSending = $state(false);
  /** The account whose colour request is on its way. */
  #colorInFlight: string | null = null;
  /** The colour the server last confirmed, per account, while choices are on their way: what a refused one goes back to. */
  #colorSaved: Record<string, AvatarColor | null> = {};

  /**
   * A colour of the palette for the initials; shown at once. All choices – of every account the page shows – go to
   * the server one at a time, each account's newest last, so an older one can never undo a newer; a refused one goes
   * back to the last confirmed colour. Only the colour changes, never the photo.
   */
  async setColor(color: AvatarColor): Promise<void> {
    const me = this.me;
    if (!me || me.avatar.color === color) return;
    const owner = me.id;
    if (!Object.hasOwn(this.#colorSaved, owner)) this.#colorSaved[owner] = me.avatar.color as AvatarColor | null;
    this.#showColor(owner, color);
    this.#colorQueue = [...this.#colorQueue.filter((c) => c.owner !== owner), { owner, color }];
    if (this.#colorSending) return;
    this.#colorSending = true;
    try {
      await this.#sendColors();
    } finally {
      this.#colorSending = false;
    }
  }

  async #sendColors(): Promise<void> {
    for (let next = this.#colorQueue.shift(); next; next = this.#colorQueue.shift()) {
      const { owner, color } = next;
      this.#colorInFlight = owner;
      try {
        const res = await api<{ avatar: AvatarValues }>('PUT', 'auth/me/avatar/color', { color, id: owner });
        session.announce();
        this.#colorSaved[owner] = res.avatar.color as AvatarColor | null;
        // A newer choice of the same account is on its way: it decides what shows.
        if (this.#newerColor(owner)) continue;
        this.#showColor(owner, res.avatar.color as AvatarColor | null);
        if (this.#owns(owner)) ui.toasts.show(m.prof_saved());
      } catch (error) {
        const refused = this.#mismatch(owner, error);
        if (this.#newerColor(owner)) continue;
        this.#showColor(owner, this.#colorSaved[owner] ?? null);
        if (!refused && this.#owns(owner)) this.#unexpected(error);
      }
      this.#colorInFlight = null;
      // Nothing of this account on its way any more: its next choice starts from the colour it has then.
      if (!this.#newerColor(owner)) delete this.#colorSaved[owner];
    }
  }

  /** A newer colour of account `owner` waits to be sent. */
  #newerColor(owner: string): boolean {
    return this.#colorQueue.some((c) => c.owner === owner);
  }

  /** Shows `color` of account `id`, keeping its photo as it is now. */
  #showColor(id: string, color: AvatarColor | null): void {
    const me = this.me;
    const now = me?.id === id ? me.avatar : session.avatar;
    this.#avatar(id, { ...now, color });
  }

  /**
   * The server refused a change of account `id` since someone else is signed in by now (409 `account_mismatch`). Nothing
   * is said of it, but a tab that still shows `id` has not heard of the other one's sign-in, and reads who it is. If the
   * tab knows and only the page has the profile of the one before, as when it loaded meanwhile, the page follows.
   */
  #mismatch(id: string, error: unknown): boolean {
    if (!isApiError(error, 409, 'account_mismatch')) return false;
    if (session.user?.id === id) void resync();
    else this.follow(session.user?.id);
    return true;
  }

  /** The account `id` is still the session's and the page's. */
  #owns(id: string): boolean {
    return !this.#disposed && this.me?.id === id && (!session.user || session.user.id === id);
  }

  /** Shows `avatar` of account `id` on the page and in the header – not if another account is signed in by now. */
  #avatar(id: string, avatar: AvatarValues): boolean {
    if (session.user && session.user.id !== id) return false;
    const me = this.me;
    if (me?.id === id) this.#write({ ...me, avatar });
    session.setAvatar(avatar);
    return !this.#disposed;
  }

  // ---- User ID ----

  async copyId(): Promise<void> {
    const id = this.me?.id;
    if (!id) return;
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      ui.toasts.error(m.prof_id_copy_failed());
      return;
    }
    this.idCopied = true;
    ui.toasts.show(m.prof_id_copied(), 'ti-copy');
    clearTimeout(this.#copiedTimer);
    this.#copiedTimer = setTimeout(() => (this.idCopied = false), 1600);
  }

  // ---- Delete account ----

  /** "Delete account": opens the confirmation; locked for the only administrator. */
  askDelete(): void {
    const me = this.me;
    if (!me || me.sole_admin || this.deleting) return;
    this.deleteOpen = true;
  }

  /**
   * Deletes the account the confirmation names. `DELETE auth/me` deletes the account of the session cookie, which
   * another tab may already have replaced: the request names the ID, and the server deletes nothing if the session
   * belongs to a different account (409 `account_mismatch`).
   */
  async deleteAccount(): Promise<void> {
    const id = this.me?.id;
    if (!id || this.deleting || session.user?.id !== id) return;
    this.deleting = true;
    try {
      await api('DELETE', 'auth/me', { confirm: DELETE_CONFIRM, id });
    } catch (error) {
      this.deleting = false;
      this.deleteOpen = false;
      if (isApiError(error, 409, 'account_mismatch')) {
        ui.toasts.error(m.profile_delete_switched());
        this.#syncSession();
        return;
      }
      if (isApiError(error, 409, 'last_admin')) {
        const me = this.me;
        if (me) this.#write({ ...me, sole_admin: true });
        ui.toasts.error(m.profile_delete_last());
        return;
      }
      this.#unexpected(error);
      return;
    }
    this.deleting = false;
    this.deleteOpen = false;
    // Like signing out: the server deleted the account and the cookie.
    hideTooltip();
    forgetAccount();
    ui.toasts.show(m.prof_deleted(), 'ti-trash');
    await goto(resolve('/login'), { replace: true });
  }

  // ---- internal ----

  /** Writes `me` unless the page is gone; older reads that are still running no longer apply. */
  #write(me: ProfileMe): void {
    if (this.#disposed) return;
    this.#version++;
    this.me = me;
  }

  /** Account, address and pending change are still those of `before`. */
  #unchanged(before: ProfileMe): boolean {
    const now = this.me;
    return (
      !!now &&
      now.id === before.id &&
      now.email === before.email &&
      now.email_change?.email === before.email_change?.email &&
      now.email_change?.expires_at === before.email_change?.expires_at
    );
  }

  /**
   * Reads `auth/me`, numbered in the order the requests start (`asked`). What it says about the system mail goes to
   * the session, for every page, whatever becomes of the rest here.
   */
  async #readMe(asked = session.askSystemMail()): Promise<ProfileMe> {
    const { system_mail_configured: configured, ...me } = await api<ProfileAnswer>('GET', 'auth/me', undefined, {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    session.setSystemMail(configured, asked);
    return me;
  }

  /**
   * Reads `auth/me` for a change not confirmed yet and applies address, pending change and `mfa_enabled`. `null`: the
   * page changed in the meantime, what it shows stays until the next read (`#askAgain`); `error`: no answer, nothing
   * changed. Once a later read applies, `me` is what that one says.
   */
  async #reread(before: ProfileMe): Promise<Read> {
    const asked = (this.#due = session.askSystemMail());
    let read: ProfileMe;
    try {
      read = await this.#readMe(asked);
    } catch (error) {
      if (isApiError(error, 401)) this.#syncSession();
      return !this.#disposed && this.#unchanged(before) ? { error } : null;
    }
    const now = this.me;
    if (this.#disposed || !now || !this.#unchanged(before)) {
      this.#askAgain();
      return null;
    }
    if (asked < this.#readApplied) return { me: now };
    if (read.id !== before.id) {
      this.#syncSession();
      return null;
    }
    const merged = {
      ...now,
      email: read.email,
      email_change: read.email_change,
      mfa_enabled: read.mfa_enabled,
    };
    this.#readApplied = asked;
    this.#write(merged);
    if (read.email !== before.email) this.#syncSession();
    return { me: merged };
  }

  /**
   * A read of the account and a change made here overlapped, or that change got no answer: what the server has now
   * cannot be told, as another tab may have asked for a different address as well. The account is read once more.
   */
  #askAgain(): void {
    if (this.me && !this.#disposed) void this.#reread(this.me);
  }

  /** "Resend link" found no pending change anymore: reload the account, then report it. */
  async #gone(before: ProfileMe): Promise<void> {
    const read = await this.#reread(before);
    if (!read) return;
    if ('error' in read) {
      if (isApiError(read.error, 401)) return;
      const now = this.me;
      if (!now) return;
      const gone = { ...now, email_change: null };
      this.#write(gone);
      this.#reportGone(before.email_change, gone);
    } else if (read.me.email_change?.email !== before.email_change?.email) {
      this.#reportGone(before.email_change, read.me);
    }
  }

  /** Discarded elsewhere: the toast; confirmed elsewhere (the address applies): none. */
  #reportGone(open: EmailChange | null | undefined, user: ProfileMe): void {
    this.pendErr = null;
    if (open && user.email === open.email) return;
    ui.toasts.show(m.profile_email_gone());
  }

  /** Takes over the response with the user (`user_json`) and what else it says; the other fields of `auth/me` stay. */
  #applyUser(user: ProfileUser, more: Partial<ProfileMe> = {}): void {
    const now = this.me;
    if (!now || now.id !== user.id) return;
    this.#write({ ...now, ...user, ...more });
  }

  /** Reloads the session's account (header, account menu); without a session the layout shows the sign-in. */
  #syncSession(): void {
    void session.refreshUser().catch(() => {});
  }

  /**
   * Without a text of its own: error toast; a change discarded in the meantime with its own text and the account
   * reloaded; a fresh sign-in asked for leads to it.
   */
  #unexpected(error: unknown): void {
    if (this.#disposed) return;
    if (needsReauth(error)) {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- `/login` with the fixed `next` of this page
      void goto(loginHref(PROFILE_PATH, true));
      return;
    }
    const gone = isApiError(error, 409, 'email_change_discarded');
    if (gone) void this.load();
    if (isApiError(error, 401)) this.#syncSession();
    if (gone) ui.toasts.show(m.profile_email_gone());
    else if (!isApiError(error, 401)) ui.toasts.error(failText(error));
  }
}

/** Days since a point in time (password age), at least 0. */
export function daysSince(at: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - Date.parse(at)) / 86_400_000));
}
