import { afterEach, describe, expect, it, vi } from 'vitest';
import { unstubWebAuthn } from '#lib/test/webauthn.ts';
import {
  autofillSupported,
  createPasskey,
  getPasskey,
  creationOptions,
  credentialJSON,
  fromBase64url,
  PasskeyError,
  passkeyFailure,
  passkeysSupported,
  requestOptions,
  toBase64url,
} from '#lib/webauthn.ts';

afterEach(() => unstubWebAuthn());

const bytes = (b: ArrayBuffer) => [...new Uint8Array(b)];

const CREATION: PublicKeyCredentialCreationOptionsJSON = {
  rp: { id: 'hub.example.com', name: 'Roedy' },
  user: { id: 'dTE', name: 'ada@example.com', displayName: 'Ada' },
  challenge: 'AAEC_-8',
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  timeout: 300_000,
  excludeCredentials: [{ type: 'public-key', id: 'qro', transports: ['internal'] }],
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  attestation: 'none',
  extensions: { credProps: true },
};

describe('Base64url', () => {
  it('encodes without padding and with the URL alphabet', () => {
    expect(toBase64url(new Uint8Array([0, 1, 2, 255, 239]))).toBe('AAEC_-8');
    expect(toBase64url(new Uint8Array([0xfb, 0xff]).buffer)).toBe('-_8');
    expect(toBase64url(new Uint8Array([1, 2, 3, 4]).subarray(1, 3))).toBe('AgM');
  });

  it('decodes with and without padding', () => {
    expect(bytes(fromBase64url('AAEC_-8'))).toEqual([0, 1, 2, 255, 239]);
    expect(bytes(fromBase64url('AgM='))).toEqual([2, 3]);
    expect(bytes(fromBase64url(''))).toEqual([]);
  });

  it('refuses other characters', () => {
    expect(() => fromBase64url('a+b/')).toThrow(TypeError);
    expect(() => fromBase64url('a b')).toThrow(TypeError);
  });
});

describe('Options', () => {
  it('turns the creation options into bytes where WebAuthn wants them', () => {
    const o = creationOptions(CREATION);
    expect(bytes(o.challenge as ArrayBuffer)).toEqual([0, 1, 2, 255, 239]);
    expect(bytes(o.user.id as ArrayBuffer)).toEqual([117, 49]);
    expect(o.user.name).toBe('ada@example.com');
    expect(o.excludeCredentials?.map((d) => [bytes(d.id as ArrayBuffer), d.transports])).toEqual([
      [[170, 186], ['internal']],
    ]);
    expect([o.rp, o.timeout, o.attestation, o.extensions]).toEqual([CREATION.rp, 300_000, 'none', { credProps: true }]);
    expect(o.authenticatorSelection).toEqual(CREATION.authenticatorSelection);
  });

  it('turns the request options into bytes', () => {
    const o = requestOptions({ challenge: 'AQI', rpId: 'hub.example.com', userVerification: 'required' });
    expect(bytes(o.challenge as ArrayBuffer)).toEqual([1, 2]);
    expect([o.allowCredentials, o.rpId, o.userVerification]).toEqual([[], 'hub.example.com', 'required']);
  });

  it('leaves it to the browser where it can parse the JSON itself', () => {
    const parsed = { challenge: new ArrayBuffer(1) };
    const parseCreationOptionsFromJSON = vi.fn(() => parsed);
    const parseRequestOptionsFromJSON = vi.fn(() => parsed);
    vi.stubGlobal('PublicKeyCredential', { parseCreationOptionsFromJSON, parseRequestOptionsFromJSON });
    expect(creationOptions(CREATION)).toBe(parsed);
    expect(requestOptions({ challenge: 'AQI' })).toBe(parsed);
    expect(parseCreationOptionsFromJSON).toHaveBeenCalledWith(CREATION);
  });
});

describe('Credential JSON', () => {
  const buf = (...b: number[]) => new Uint8Array(b).buffer;

  it('uses the browser’s toJSON', () => {
    const json = { id: 'x' };
    expect(credentialJSON({ toJSON: () => json } as unknown as PublicKeyCredential)).toBe(json);
  });

  it('builds a registration’s JSON without toJSON', () => {
    const credential = {
      id: 'qrs',
      rawId: buf(170, 186),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({ credProps: { rk: true } }),
      response: {
        clientDataJSON: buf(123, 125),
        attestationObject: buf(160),
        getTransports: () => ['internal', 'hybrid'],
        getAuthenticatorData: () => buf(1),
        getPublicKey: () => null,
        getPublicKeyAlgorithm: () => -7,
      },
    } as unknown as PublicKeyCredential;
    expect(credentialJSON(credential)).toEqual({
      id: 'qrs',
      rawId: 'qro',
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: {
        clientDataJSON: 'e30',
        attestationObject: 'oA',
        transports: ['internal', 'hybrid'],
        authenticatorData: 'AQ',
        publicKeyAlgorithm: -7,
      },
      clientExtensionResults: { credProps: { rk: true } },
    });
  });

  it('builds an assertion’s JSON without toJSON', () => {
    const credential = {
      id: 'qrs',
      rawId: buf(170, 186),
      type: 'public-key',
      authenticatorAttachment: null,
      getClientExtensionResults: () => ({}),
      response: { clientDataJSON: buf(123, 125), authenticatorData: buf(1), signature: buf(2), userHandle: buf(117) },
    } as unknown as PublicKeyCredential;
    expect(credentialJSON(credential)).toMatchObject({
      rawId: 'qro',
      response: { clientDataJSON: 'e30', authenticatorData: 'AQ', signature: 'Ag', userHandle: 'dQ' },
    });
  });
});

describe('Creating a passkey', () => {
  it('knows whether the browser can', () => {
    expect(passkeysSupported()).toBe(false);
    vi.stubGlobal('PublicKeyCredential', class {});
    expect(passkeysSupported()).toBe(false);
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create() {}, get() {} } });
    expect(passkeysSupported()).toBe(true);
  });

  it('names why the browser’s dialog ended', () => {
    expect(passkeyFailure(new DOMException('', 'NotAllowedError'))).toBe('cancelled');
    expect(passkeyFailure(new DOMException('', 'AbortError'))).toBe('cancelled');
    expect(passkeyFailure(new DOMException('', 'InvalidStateError'))).toBe('exists');
    expect(passkeyFailure(new DOMException('', 'SecurityError'))).toBe('failed');
    expect(passkeyFailure('odd')).toBe('failed');
  });

  it('asks the browser with the options and answers the JSON', async () => {
    const json = { id: 'new' };
    const create = vi.fn(() => Promise.resolve({ toJSON: () => json }));
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create } });
    const signal = new AbortController().signal;
    await expect(createPasskey(CREATION, signal)).resolves.toBe(json);
    const [arg] = create.mock.calls[0] as unknown as [CredentialCreationOptions];
    expect(arg.signal).toBe(signal);
    expect(bytes(arg.publicKey?.challenge as ArrayBuffer)).toEqual([0, 1, 2, 255, 239]);
  });

  it('throws a PasskeyError when the browser refuses', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
      .mockRejectedValueOnce(new DOMException('', 'InvalidStateError'))
      .mockResolvedValueOnce(null);
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create } });
    for (const failure of ['cancelled', 'exists', 'cancelled']) {
      const error: unknown = await createPasskey(CREATION).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PasskeyError);
      expect((error as PasskeyError).failure).toBe(failure);
    }
  });
});

describe('Signing in with a passkey', () => {
  const REQUEST: PublicKeyCredentialRequestOptionsJSON = {
    challenge: 'AAEC',
    rpId: 'hub.example.com',
    timeout: 300_000,
    userVerification: 'required',
    allowCredentials: [],
  };

  it('knows whether the browser offers passkeys in the autofill list', async () => {
    await expect(autofillSupported()).resolves.toBe(false);
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create() {}, get() {} } });
    vi.stubGlobal('PublicKeyCredential', class {});
    await expect(autofillSupported()).resolves.toBe(false);
    for (const [answer, supported] of [
      [() => Promise.resolve(true), true],
      [() => Promise.resolve(false), false],
      [() => Promise.reject(new Error('odd')), false],
    ] as const) {
      vi.stubGlobal(
        'PublicKeyCredential',
        class {
          static isConditionalMediationAvailable = answer;
        },
      );
      await expect(autofillSupported()).resolves.toBe(supported);
    }
  });

  it('asks in the dialog, or in the autofill list with conditional mediation, and answers the JSON', async () => {
    const json = { id: 'cred' };
    const get = vi.fn(() => Promise.resolve({ toJSON: () => json }));
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get } });
    const signal = new AbortController().signal;
    await expect(getPasskey(REQUEST, { signal })).resolves.toBe(json);
    await expect(getPasskey(REQUEST, { autofill: true })).resolves.toBe(json);
    const [modal, autofill] = get.mock.calls as unknown as [CredentialRequestOptions][];
    expect(modal?.[0].mediation).toBeUndefined();
    expect(modal?.[0].signal).toBe(signal);
    expect(modal?.[0].publicKey?.userVerification).toBe('required');
    expect(bytes(modal?.[0].publicKey?.challenge as ArrayBuffer)).toEqual([0, 1, 2]);
    expect(autofill?.[0].mediation).toBe('conditional');
  });

  it('throws a PasskeyError when the browser refuses or answers nothing', async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('', 'AbortError'))
      .mockRejectedValueOnce(new DOMException('', 'SecurityError'))
      .mockResolvedValueOnce(null);
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get } });
    for (const failure of ['cancelled', 'failed', 'cancelled']) {
      const error: unknown = await getPasskey(REQUEST).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PasskeyError);
      expect((error as PasskeyError).failure).toBe(failure);
    }
  });
});
