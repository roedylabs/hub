/**
 * Server responses to checking password and code in an existing session:
 * change password, add and remove an authenticator app, new recovery codes
 * (Settings › Security) and a new email address (Settings › Profile). The
 * server checks the password before the code (`api::me::Reauth`); a wrong
 * password clears only the password, a wrong or already used code only the
 * code, and during a lockout (429 `rate_limited` with `retry_after`) the
 * inputs stay. Also the request for a fresh sign-in (`reauth_required`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/reauth.ts`), with
 * `needsReauth` and `reauthFields`.
 */
import { ApiError, fieldsOf, isApiError, retryAfter, waitText } from '@roedy/ui';
import type { Say, Says } from '#lib/field-errors.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

/** Input cleared after the response. */
export type ReauthClear = 'password' | 'code' | null;

export interface ReauthError {
  say: Say;
  clear: ReauthClear;
}

/** A code from the authenticator app: six digits. */
export const CODE_LENGTH = 6;

/**
 * Message for a check response, otherwise `null` (other errors that the
 * page handles itself). `newApp`: when adding an app, the code comes from
 * "the new app". `password` is the request field of the password.
 */
export function reauthError(error: unknown, newApp = false, password = 'password'): ReauthError | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 429) {
    const wait = retryAfter(error);
    return { say: () => m.reauth_locked({ wait: waitText(wait) }), clear: null };
  }
  if (error.status !== 422) return null;
  switch (error.code) {
    case 'invalid_password':
      return { say: m.reauth_password, clear: 'password' };
    case 'invalid_code':
      return { say: newApp ? m.reauth_code_new : m.reauth_code, clear: 'code' };
    case 'code_used':
      return { say: m.reauth_code_used, clear: 'code' };
    case 'invalid': {
      // Checked beforehand; only a password that is too long or a malformed code remains.
      const fields = fieldsOf(error);
      if (fields[password]) return { say: m.reauth_password, clear: 'password' };
      if (fields.code) return { say: m.reauth_code_short, clear: 'code' };
      return null;
    }
    default:
      return null;
  }
}

/**
 * A check response by field, in a form with the current password and – with an authenticator app – its code (the
 * passkeys and the access tokens under Settings › Security): a wrong password under the password; a code asked for
 * but none sent (an app set up in another tab, unknown to the page) under the code; a wrong code naming the app it was
 * checked against (`appName`); a lockout under the code, without multi-factor under the password.
 */
export function reauthFields(reauth: ReauthError, error: unknown, mfa: boolean, appName: string): Says<'pw' | 'code'> {
  if (reauth.clear === 'password') return { pw: m.sec_pw_wrong };
  if (!mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) return { code: m.sec_code_empty };
  if (reauth.clear === 'code') {
    const named = isApiError(error, 422, 'invalid_code') && appName;
    return { code: named ? () => m.sec_code_wrong_app({ name: appName }) : reauth.say };
  }
  return mfa ? { code: reauth.say } : { pw: reauth.say };
}

/** The server asks for a fresh sign-in (`reauth_required`, docs/app-contract.md › Fresh sign-in). */
export function needsReauth(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'reauth_required';
}
