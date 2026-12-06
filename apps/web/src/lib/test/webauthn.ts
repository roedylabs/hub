/**
 * A browser with passkeys for the tests (jsdom has no WebAuthn):
 * `PublicKeyCredential` and `navigator.credentials` whose `create` answers
 * what the test says (`stubWebAuthn`), or whose `get` signs in
 * (`stubSignIn`). `unstubWebAuthn` takes them away again.
 */
import { vi } from 'vitest';

/** What `navigator.credentials.create` does: a credential's JSON (returned through `toJSON`), or an error's name. */
export type CreateAnswer = Record<string, unknown> | { error: string } | (() => Promise<unknown>);

/** The credential JSON the tests send. */
export const CREDENTIAL = {
  id: 'cred-1',
  rawId: 'cred-1',
  type: 'public-key',
  response: { clientDataJSON: 'e30', attestationObject: 'oA', transports: ['internal'] },
  clientExtensionResults: {},
};

/** Installs the stand-in; each call of `create` takes the next answer (the last one repeats). */
export function stubWebAuthn(...answers: CreateAnswer[]) {
  const queue = answers.length ? answers : [CREDENTIAL];
  const create = vi.fn((options: CredentialCreationOptions) => {
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof answer === 'function') return answer();
    if (answer && 'error' in answer) return Promise.reject(new DOMException('stand-in', String(answer.error)));
    void options;
    return Promise.resolve({ toJSON: () => answer });
  });
  vi.stubGlobal('PublicKeyCredential', class PublicKeyCredential {});
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create, get: vi.fn() },
  });
  return { create };
}

/** The assertion's JSON the sign-in tests send. */
export const ASSERTION = {
  id: 'cred-1',
  rawId: 'cred-1',
  type: 'public-key',
  response: { clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA', userHandle: 'dTE' },
  clientExtensionResults: {},
};

/** What a dialog's `navigator.credentials.get` does: an assertion's JSON, an error's name, or a function. */
export type GetAnswer = Record<string, unknown> | { error: string } | (() => Promise<unknown>);

/** Rejects with an `AbortError` once `signal` aborts (as the browser does). */
function abortable<T>(signal: AbortSignal | null | undefined, wait: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('aborted', 'AbortError'));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    wait.then(resolve, reject);
  });
}

function answerOf(answer: GetAnswer): Promise<unknown> {
  if (typeof answer === 'function') return answer();
  if ('error' in answer) return Promise.reject(new DOMException('stand-in', String(answer.error)));
  return Promise.resolve({ toJSON: () => answer });
}

/**
 * Installs a browser that signs in with passkeys: a dialog's request (`get` without mediation) takes the next answer
 * (the last one repeats; it is abortable); the autofill request (`mediation: "conditional"`, offered only with
 * `autofill`) waits until the test picks a passkey (`pick`) or the page aborts it.
 */
export function stubSignIn({ autofill = true, answers = [ASSERTION] as GetAnswer[] } = {}) {
  const queue = [...answers];
  /** The open autofill request: how the test answers it. */
  let open: ((answer: GetAnswer) => void) | null = null;
  const get = vi.fn((options: CredentialRequestOptions) => {
    if (options.mediation !== 'conditional') {
      const answer = (queue.length > 1 ? queue.shift() : queue[0]) ?? ASSERTION;
      return abortable(options.signal, answerOf(answer));
    }
    const picked = new Promise<GetAnswer>((resolve) => (open = resolve));
    options.signal?.addEventListener('abort', () => (open = null), { once: true });
    return abortable(
      options.signal,
      picked.then((answer) => answerOf(answer)),
    );
  });
  vi.stubGlobal(
    'PublicKeyCredential',
    class PublicKeyCredential {
      static isConditionalMediationAvailable = () => Promise.resolve(autofill);
    },
  );
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: vi.fn(), get },
  });
  return {
    get,
    /** An autofill request is open (started, neither aborted nor answered). */
    autofillOpen: () => open !== null,
    /** The user picks a passkey in the email field's autofill list. */
    pick(answer: GetAnswer = ASSERTION) {
      const answerIt = open;
      open = null;
      answerIt?.(answer);
    },
  };
}

export function unstubWebAuthn(): void {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'credentials');
}
