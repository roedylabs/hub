/**
 * Confirm email address (`/confirm-email?token=…`) against `auth/email/check`
 * and `auth/email/confirm`: on opening the page only checks the link; the
 * address is only taken over with the button, so that link scanners confirm
 * nothing by opening it. The old address shows only to the signed-in owner
 * (`current_email`).
 *
 * Phases (canvas "Settings › Account", artboard "Confirm email"): `checking`
 * (also while a lock after too many tried links runs – the page checks again
 * by itself when it ends), `check-failed` (the server didn't answer; "Try
 * again"), `ask` (the button; a failed confirmation says so under it),
 * `confirmed`, `already`, `taken` (the address went to another account
 * meanwhile) and `invalid`.
 *
 * Taken over in part from Roedy Mail (`apps/web/src/lib/email-confirm.svelte.ts`).
 */
import { api, isApiError, retryAfter } from '@roedy/ui';
import { Countdown } from '#lib/countdown.svelte.ts';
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
  /** A failed "Try again": the page shakes its card. */
  onrefused: (() => void) | null = null;

  /** New link: check it. */
  open(token: string): Promise<void> {
    this.#token = token;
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
    try {
      const res = await api<LinkResponse>('POST', 'auth/email/check', { token: this.#token });
      if (seq !== this.#seq) return;
      this.#apply(res);
    } catch (error) {
      if (seq !== this.#seq) return;
      if (isApiError(error, 429)) {
        this.phase = 'checking';
        this.lock.start('check', retryAfter(error, 300));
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

  /** "Confirm email address". */
  async confirm(): Promise<void> {
    if (this.phase !== 'ask' || this.busy) return;
    const seq = this.#seq;
    this.busy = true;
    this.failed = false;
    try {
      const res = await api<LinkResponse>('POST', 'auth/email/confirm', { token: this.#token });
      if (seq !== this.#seq) return;
      this.#apply(res);
      // The own session now knows the new address (account menu, profile).
      if (res.state === 'confirmed' && res.own_session) void session.refreshUser().catch(() => {});
    } catch {
      if (seq === this.#seq) this.failed = true;
    } finally {
      if (seq === this.#seq) this.busy = false;
    }
  }

  /** Leaving the page: stop the lock's clock. */
  dispose(): void {
    this.lock.stop();
  }

  #apply(res: LinkResponse): void {
    this.phase = PHASES[res.state] ?? 'invalid';
    this.email = res.email ?? '';
    this.current = res.own_session ? (res.current_email ?? '') : '';
  }
}
