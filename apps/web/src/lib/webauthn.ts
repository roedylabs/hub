/**
 * Passkeys in the browser (WebAuthn Level 3) for the hub's pages: adding one
 * under Settings › Security, signing in with one on the sign-in page (the
 * button, and the browser's autofill under the email field). Only the hub talks WebAuthn – the apps never see a passkey – so this
 * lives in the web app, not in `@roedy/ui`.
 *
 * The server sends the options as JSON (`PublicKeyCredentialCreationOptionsJSON`,
 * `…RequestOptionsJSON`, Base64url for the binary fields) and takes the
 * browser's answer as `PublicKeyCredential.toJSON()`. Browsers without the
 * JSON methods (`parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`,
 * `toJSON`) get the same conversion from here; no library.
 */

/** Bytes as Base64url without padding (RFC 4648 § 5). */
export function toBase64url(bytes: ArrayBuffer | ArrayBufferView): string {
  const view =
    bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let binary = '';
  for (const b of view) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Base64url (with or without padding) as bytes; throws on other characters. */
export function fromBase64url(text: string): ArrayBuffer {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) throw new TypeError('not Base64url');
  const plain = text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(plain + '='.repeat((4 - (plain.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** The browser can create and use passkeys (`PublicKeyCredential` and `navigator.credentials`). */
export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

const descriptor = (d: PublicKeyCredentialDescriptorJSON): PublicKeyCredentialDescriptor => ({
  type: d.type as PublicKeyCredentialType,
  id: fromBase64url(d.id),
  ...(d.transports ? { transports: d.transports as AuthenticatorTransport[] } : {}),
});

/** Options for `navigator.credentials.create()` from the server's JSON. */
export function creationOptions(json: PublicKeyCredentialCreationOptionsJSON): PublicKeyCredentialCreationOptions {
  const pkc = globalThis.PublicKeyCredential as Partial<typeof PublicKeyCredential> | undefined;
  if (typeof pkc?.parseCreationOptionsFromJSON === 'function') return pkc.parseCreationOptionsFromJSON(json);
  return {
    rp: json.rp,
    user: { ...json.user, id: fromBase64url(json.user.id) },
    challenge: fromBase64url(json.challenge),
    pubKeyCredParams: json.pubKeyCredParams,
    excludeCredentials: (json.excludeCredentials ?? []).map(descriptor),
    ...(json.timeout === undefined ? {} : { timeout: json.timeout }),
    ...(json.authenticatorSelection ? { authenticatorSelection: json.authenticatorSelection } : {}),
    ...(json.attestation ? { attestation: json.attestation as AttestationConveyancePreference } : {}),
    ...(json.hints ? { hints: json.hints } : {}),
    ...extensions(json.extensions),
  };
}

/** The extensions the hub asks for (`credProps`) carry no binary values: they pass as they are. */
const extensions = (json: AuthenticationExtensionsClientInputsJSON | undefined) =>
  json ? { extensions: json as unknown as AuthenticationExtensionsClientInputs } : {};

/** Options for `navigator.credentials.get()` from the server's JSON. */
export function requestOptions(json: PublicKeyCredentialRequestOptionsJSON): PublicKeyCredentialRequestOptions {
  const pkc = globalThis.PublicKeyCredential as Partial<typeof PublicKeyCredential> | undefined;
  if (typeof pkc?.parseRequestOptionsFromJSON === 'function') return pkc.parseRequestOptionsFromJSON(json);
  return {
    challenge: fromBase64url(json.challenge),
    allowCredentials: (json.allowCredentials ?? []).map(descriptor),
    ...(json.rpId ? { rpId: json.rpId } : {}),
    ...(json.timeout === undefined ? {} : { timeout: json.timeout }),
    ...(json.userVerification ? { userVerification: json.userVerification as UserVerificationRequirement } : {}),
    ...(json.hints ? { hints: json.hints } : {}),
    ...extensions(json.extensions),
  };
}

/** The parts of a credential's answer `toJSON()` encodes, for browsers without it. */
interface AnyResponse extends AuthenticatorResponse {
  attestationObject?: ArrayBuffer;
  getTransports?: () => string[];
  getAuthenticatorData?: () => ArrayBuffer;
  getPublicKey?: () => ArrayBuffer | null;
  getPublicKeyAlgorithm?: () => number;
  authenticatorData?: ArrayBuffer;
  signature?: ArrayBuffer;
  userHandle?: ArrayBuffer | null;
}

/** A credential as JSON, as `PublicKeyCredential.toJSON()` gives it. */
export type CredentialJSON = RegistrationResponseJSON | AuthenticationResponseJSON;

/** A credential as JSON (`PublicKeyCredential.toJSON()`), for `POST auth/passkeys` and the sign-in. */
export function credentialJSON(credential: PublicKeyCredential): CredentialJSON {
  if (typeof credential.toJSON === 'function') return credential.toJSON();
  const r = credential.response as AnyResponse;
  const response: Record<string, unknown> = { clientDataJSON: toBase64url(r.clientDataJSON) };
  if (r.attestationObject) {
    response.attestationObject = toBase64url(r.attestationObject);
    response.transports = r.getTransports?.() ?? [];
    const data = r.getAuthenticatorData?.();
    if (data) response.authenticatorData = toBase64url(data);
    const key = r.getPublicKey?.();
    if (key) response.publicKey = toBase64url(key);
    const alg = r.getPublicKeyAlgorithm?.();
    if (alg !== undefined) response.publicKeyAlgorithm = alg;
  } else {
    if (r.authenticatorData) response.authenticatorData = toBase64url(r.authenticatorData);
    if (r.signature) response.signature = toBase64url(r.signature);
    if (r.userHandle) response.userHandle = toBase64url(r.userHandle);
  }
  return {
    id: credential.id,
    rawId: toBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    response,
    clientExtensionResults: credential.getClientExtensionResults(),
  } as unknown as CredentialJSON;
}

/**
 * Why the browser's dialog ended without a passkey: `cancelled` (closed, timed
 * out or aborted – nothing to say), `exists` (this authenticator already holds
 * one of the account's passkeys, `excludeCredentials`) or `failed`.
 */
export type PasskeyFailure = 'cancelled' | 'exists' | 'failed';

export function passkeyFailure(error: unknown): PasskeyFailure {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') return 'cancelled';
  if (name === 'InvalidStateError') return 'exists';
  return 'failed';
}

/** Error of `createPasskey` and the sign-in: what went wrong in the browser. */
export class PasskeyError extends Error {
  readonly failure: PasskeyFailure;

  constructor(failure: PasskeyFailure) {
    super(`passkey ${failure}`);
    this.name = 'PasskeyError';
    this.failure = failure;
  }
}

/**
 * Asks the browser for a new passkey with the server's options (fingerprint,
 * face or device PIN) and answers it as JSON for `POST auth/passkeys`. Throws
 * a `PasskeyError`.
 */
export async function createPasskey(
  options: PublicKeyCredentialCreationOptionsJSON,
  signal?: AbortSignal,
): Promise<CredentialJSON> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({
      publicKey: creationOptions(options),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new PasskeyError(passkeyFailure(error));
  }
  if (!credential) throw new PasskeyError('cancelled');
  return credentialJSON(credential as PublicKeyCredential);
}

/**
 * The browser offers passkeys in a field's autofill list (`autocomplete="… webauthn"`, conditional mediation);
 * `false` where it cannot say.
 */
export async function autofillSupported(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  const pkc = window.PublicKeyCredential as Partial<typeof PublicKeyCredential>;
  if (typeof pkc.isConditionalMediationAvailable !== 'function') return false;
  try {
    return await pkc.isConditionalMediationAvailable();
  } catch {
    return false;
  }
}

/**
 * Asks the browser for a passkey of this site with the server's options and
 * answers it as JSON for `POST auth/passkey`: in its own dialog, or with
 * `autofill` in the email field's autofill list (conditional mediation, open
 * until the user picks one or `signal` aborts). Throws a `PasskeyError`.
 */
export async function getPasskey(
  options: PublicKeyCredentialRequestOptionsJSON,
  { autofill = false, signal }: { autofill?: boolean; signal?: AbortSignal } = {},
): Promise<CredentialJSON> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: requestOptions(options),
      ...(autofill ? { mediation: 'conditional' as CredentialMediationRequirement } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new PasskeyError(passkeyFailure(error));
  }
  if (!credential) throw new PasskeyError('cancelled');
  return credentialJSON(credential as PublicKeyCredential);
}
