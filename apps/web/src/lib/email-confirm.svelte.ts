/**
 * Confirm email address (`/confirm-email?token=…`) against `auth/email/check`
 * and `auth/email/confirm`: on opening the page only checks the link; the
 * address is only taken over with the button, so that link scanners confirm
 * nothing by opening it. The old address shows only to the signed-in owner
 * (`current_email`).
 *
 * Phases: `checking` (also while a lock after too many tried links runs,
 * which the check or the button may meet – the page checks again by itself
 * when it ends), `check-failed` (a server error, or only this request got no
 * answer; "Try again"), `ask` (the button; a failed confirmation says so
 * under it), `confirmed`, `already`, `taken` (the address went to another
 * account meanwhile) and `invalid`.
 *
 * A lost connection shows "No connection" (`onoffline`) over the phase it came
 * from, as does a confirmation that got no answer. Once the server answers
 * again (`online`), a lost check runs again by itself; a lost confirmation
 * waits for the button (if it went through after all, the server answers
 * `already_confirmed`).
 *
 * Taken over in part from Roedy Mail (`apps/web/src/lib/email-confirm.svelte.ts`).
 */
import { api, isApiError, network, NetworkError, retryAfter } from '@roedy/ui';
import { Countdown } from '#lib/countdown.svelte.ts';
import { loadSignedIn } from '#lib/state/account.ts';
import { session } from '#lib/state/session.svelte.ts';

/** `state` of the responses; `confirmed` only from `confirm`. */
export type LinkState = 'valid' | 'confirmed' | 'already_confirmed' | 'taken' | 'invalid';

interface LinkResponse {
  state: LinkState;
  /** The new address (not for an invalid link). */
  email?: string;
  own_session: boolean;
  /** The account's address now: only for the signed-in owner. */
  current_email?: string;
}

export type Phase = 'checking' | 'check-failed' | 'ask' | 'confirmed' | 'already' | 'taken' | 'invalid';

const PHASES: Record<LinkState, Phase> = {
  valid: 'ask',
  confirmed: 'confirmed',
  already_confirmed: 'already',
  taken: 'taken',
  invalid: 'invalid',
};

export class EmailConfirmFlow {
  phase = $state<Phase>('checking');
  email = $state('');
  /** The current address, if the owner is signed in. */
  current = $state('');
  /** "Try again" or "Confirm email address" is running. */
  busy = $state(false);
  /** Confirming failed: the sentence under the button. */
  failed = $state(false);
  /** Too many links tried (429): the lock's sentence; the page checks again when it ends. */
  readonly lock = new Countdown<'check'>(() => void this.load());
  #token = '';
  #seq = 0;
  /** The connection was lost during the last check: `online` runs it again. */
  #lost = false;
  /** A failed "Try again": the page shakes its card. */
  onrefused: (() => void) | null = null;
  /** A request got no answer: "No connection". */
  onoffline: (() => void) | null = null;
  /** The server named the link's state, `asked` for with the button rather than by itself. */
  onresult: ((asked: boolean) => void) | null = null;

  /** New link: check it. */
  open(token: string): Promise<void> {
    this.#token = token;
    // The lock of the link before does not check this one again when it ends.
    this.lock.clear('check');
    this.phase = 'checking';
    this.email = '';
    this.current = '';
    this.failed = false;
    return this.load();
  }

  /** `check` (also "Try again"); changes nothing on the account. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const again = this.phase === 'check-failed';
    if (again) this.busy = true;
    this.#lost = false;
    try {
      const res = await api<LinkResponse>('POST', 'auth/email/check', { token: this.#token });
      if (seq !== this.#seq) return;
      this.#apply(res, again);
    } catch (error) {
      if (seq !== this.#seq) return;
      if (this.#locked(error)) return;
      if (network.offline && this.#offline(error)) {
        this.#lost = true;
      } else {
        this.phase = 'check-failed';
        if (again) this.onrefused?.();
      }
    } finally {
      if (seq === this.#seq) this.busy = false;
    }
  }

  /** "Try again" after a failed check. */
  retry(): void {
    if (!this.busy && !this.lock.active('check')) void this.load();
  }

  /** The server answers again ("No connection" has closed). */
  online(): void {
    if (this.#lost) void this.load();
  }

  /** "Confirm email address". */
  async confirm(): Promise<void> {
    if (this.phase !== 'ask' || this.busy) return;
    const seq = this.#seq;
    this.busy = true;
    this.failed = false;
    try {
      const res = await api<LinkResponse>('POST', 'auth/email/confirm', { token: this.#token });
      // The own session now knows the new address (account menu, profile): also when the page was left meanwhile, or
      // the answer to an earlier press got lost. If this tab shows nobody, it is of a sign-in in another one since.
      if (res.own_session && (res.state === 'confirmed' || res.state === 'already_confirmed')) {
        if (session.user) void session.refreshUser().catch(() => {});
        else void loadSignedIn();
      }
      if (seq !== this.#seq) return;
      this.#apply(res, true);
    } catch (error) {
      if (seq === this.#seq && !this.#locked(error) && !this.#offline(error)) this.failed = true;
    } finally {
      if (seq === this.#seq) this.busy = false;
    }
  }

  /** Leaving the page: stop the lock's clock; an answer still to come changes nothing any more. */
  dispose(): void {
    this.#seq++;
    this.lock.stop();
  }

  /** Too many links tried, whichever request says so: nothing works until the lock ends, then the link is checked. */
  #locked(error: unknown): boolean {
    if (!isApiError(error, 429)) return false;
    this.phase = 'checking';
    this.lock.start('check', retryAfter(error, 300));
    return true;
  }

  /** Without an answer "No connection" shows instead of the phase's own message. */
  #offline(error: unknown): boolean {
    if (!(error instanceof NetworkError) || !this.onoffline) return false;
    this.onoffline();
    return true;
  }

  #apply(res: LinkResponse, asked: boolean): void {
    this.phase = PHASES[res.state] ?? 'invalid';
    this.email = res.email ?? '';
    this.current = res.own_session ? (res.current_email ?? '') : '';
    this.onresult?.(asked);
  }
}
