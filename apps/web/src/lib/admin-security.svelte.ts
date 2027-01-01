/**
 * Administration › Security: who must use multi-factor authentication (`GET/PUT admin/security`; nobody,
 * administrators – the server's choice until it is changed – or everyone).
 *
 * A choice shows at once and is saved, one after another ("Requirement saved"); if the newest one fails, the choice
 * the server last confirmed comes back with the error toast. "Everyone" asks first, naming how many accounts would
 * set up an authenticator app at their next sign-in; that confirmation stays busy until the server answered.
 *
 * Who that concerns comes from the users' list (`GET users`: role, status and `mfa` of every account): accounts the
 * choice covers that have no authenticator app, invitations aside – they set one up when they are accepted. The
 * page shows once both answered; if one fails it says so and why, and offers to try again.
 */
import { api, failText, ui } from '@roedy/ui';
import { lostAccess } from '#lib/access.ts';
import { Failure, Retry } from '#lib/load.svelte.ts';
import { intlLocale } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import { displayName, type ListedUser } from '#lib/users.svelte.ts';

/** Who must use multi-factor authentication (`admin/security`). */
export type MfaRequired = 'none' | 'admins' | 'all';
export const MFA_REQUIRED: readonly MfaRequired[] = ['none', 'admins', 'all'];

/** What the page needs of an account. */
export type SecurityAccount = Pick<ListedUser, 'id' | 'status' | 'name' | 'email' | 'role' | 'mfa'>;

/** The accounts `required` covers that have no authenticator app yet; invitations do not count. */
export function withoutApp(users: readonly SecurityAccount[], required: MfaRequired): SecurityAccount[] {
  if (required === 'none') return [];
  return users.filter((u) => u.status !== 'invited' && (required === 'all' || u.role === 'admin') && !u.mfa);
}

/** "A, B and C" in the language. */
export function namesOf(accounts: readonly Pick<ListedUser, 'name' | 'email'>[]): string {
  const names = accounts.map(displayName);
  try {
    return new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

/** What the confirmation of "Everyone" says about `n` accounts without an authenticator app. */
export function everyoneText(n: number): string {
  const first = n === 0 ? m.adsec_all_zero() : n === 1 ? m.adsec_all_one() : m.adsec_all_many({ n });
  return `${first} ${m.adsec_all_note()}`;
}

/** Saves across page instances, one after another: the server stores them in the order they started. */
const saves = serial();

export class AdminSecurity {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  readonly #failure = new Failure();
  /** Why it could not load. */
  readonly failure = $derived(this.#failure.text);
  readonly #retry = new Retry();
  /** Who must use multi-factor authentication; `null` until the server answered. */
  mfa = $state<MfaRequired | null>(null);
  /** The accounts and invitations of the users' list, by name. */
  users = $state.raw<SecurityAccount[]>([]);
  /** The accounts the choice covers that have no authenticator app yet. */
  left = $derived(this.mfa ? withoutApp(this.users, this.mfa) : []);

  /** Counts loads and changes: only the newest decides what is shown. */
  #seq = 0;
  /** The choice the server last confirmed (loaded or saved): what a failed save brings back. */
  #saved: MfaRequired | null = null;
  /** The question "Everyone" asked, as the shell keeps it: it goes with the page unless its save has started. */
  #asked: typeof ui.confirm = null;
  #disposed = false;

  /**
   * Loads the choice – behind the saves still on their way (also those of a page left meanwhile), so it reads what
   * they stored – and the users' list.
   */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const [security, list] = await Promise.all([
        saves(() => api<{ mfa_required: MfaRequired }>('GET', 'admin/security')),
        api<{ users: SecurityAccount[] }>('GET', 'users'),
      ]);
      if (seq !== this.#seq || this.#disposed) return;
      const byName = (a: SecurityAccount, b: SecurityAccount) =>
        displayName(a).localeCompare(displayName(b), intlLocale());
      this.users = list.users.toSorted(byName);
      this.mfa = security.mfa_required;
      this.#saved = security.mfa_required;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      // Without a session or role the layout shows the sign-in or "Access denied" once the account is reloaded.
      lostAccess(error);
      this.#failure.error = error;
      this.status = 'failed';
    }
  }

  /** The failed card's "Try again" is waiting for the answer: the card stays until then. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /** "Try again" of the card. */
  async retry(): Promise<void> {
    await this.#retry.run(
      () => this.load(),
      () => this.status === 'failed',
    );
  }

  /** A click on an option: "Everyone" asks first, the others apply at once. */
  pick(value: MfaRequired): void {
    if (this.mfa === null || value === this.mfa) return;
    if (value !== 'all') {
      void this.#save(value);
      return;
    }
    ui.ask({
      title: m.adsec_all_title(),
      text: everyoneText(withoutApp(this.users, 'all').length),
      icon: 'ti-shield-lock',
      ok: m.adsec_all_ok(),
      // A page left meanwhile saves nothing: the page shown then would not know of it.
      run: () => (this.#disposed ? undefined : this.#save('all')),
    });
    this.#asked = ui.confirm;
  }

  async #save(value: MfaRequired): Promise<void> {
    const seq = ++this.#seq;
    this.mfa = value;
    try {
      await saves(() => api('PUT', 'admin/security', { mfa_required: value }));
      this.#saved = value;
      ui.toasts.show(m.adsec_saved(), 'ti-shield-check');
    } catch (error) {
      if (seq === this.#seq && !this.#disposed) this.mfa = this.#saved;
      if (!lostAccess(error)) ui.toasts.error(failText(error, m.error_act()));
    }
  }

  /** Leaving the page: its open question closes (navigation keeps the shell's confirmation); saves on their way go on. */
  dispose(): void {
    this.#disposed = true;
    if (this.#asked && ui.confirm === this.#asked && !ui.confirmBusy) ui.confirmCancel();
    this.#asked = null;
  }
}
