/**
 * A browser with passkeys for the tests (jsdom has no WebAuthn):
 * `PublicKeyCredential` and `navigator.credentials` whose `create` answers
 * what the test says. `unstubWebAuthn` takes them away again.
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

export function unstubWebAuthn(): void {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'credentials');
}
