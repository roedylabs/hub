//! Passkeys: WebAuthn (W3C Web Authentication, Level 3) on the server – the
//! options for the browser's `navigator.credentials.create()` and `.get()`
//! and the checks of their answers (§ 7.1 "Registering a New Credential",
//! § 7.2 "Verifying an Authentication Assertion").
//!
//! Only what passkeys need, without a WebAuthn crate (`ring` checks the
//! signatures, [`cbor`] reads the authenticator's data):
//! - discoverable credentials with user verification required: a passkey
//!   alone signs in, being possession plus fingerprint, face or PIN;
//! - attestation `none`: the make of the authenticator is not checked, an
//!   attestation statement is read but not evaluated;
//! - ES256 (-7), EdDSA (-8, Ed25519) and RS256 (-257, Windows Hello);
//! - the relying party is the host of `ROEDY_PUBLIC_URL`, the only origin
//!   accepted its origin; a frame of another origin is refused.
//!
//! Challenges are random, valid for five minutes and only once
//! ([`Ceremonies`]).

mod cbor;

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::signature::{
    ECDSA_P256_SHA256_ASN1, ED25519, RSA_PKCS1_2048_8192_SHA256, RsaPublicKeyComponents,
    UnparsedPublicKey,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use url::Url;

/// COSE algorithm ECDSA with P-256 and SHA-256.
pub const ES256: i64 = -7;
/// COSE algorithm EdDSA (here only Ed25519).
pub const EDDSA: i64 = -8;
/// COSE algorithm RSASSA-PKCS1-v1_5 with SHA-256.
pub const RS256: i64 = -257;

/// How long the browser asks and a challenge stays valid.
pub const TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Longest credential ID (§ 5.8.3).
pub const MAX_CREDENTIAL_ID: usize = 1023;
/// Most open challenges at once; beyond that new ones are refused until old
/// ones expire (the options are public, so they are bounded).
const MAX_OPEN: usize = 10_000;

/// Flags of the authenticator data (§ 6.1).
const USER_PRESENT: u8 = 0x01;
const USER_VERIFIED: u8 = 0x04;
const BACKUP_ELIGIBLE: u8 = 0x08;
const BACKED_UP: u8 = 0x10;
const ATTESTED: u8 = 0x40;
const EXTENSIONS: u8 = 0x80;

/// Why an answer of the browser is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rejected {
    /// Not well-formed: JSON, Base64url, CBOR or lengths.
    Malformed,
    /// Another ceremony, origin or relying party, or a cross-origin frame.
    Context,
    /// The authenticator did not confirm presence and user verification.
    NotVerified,
    /// A key type or algorithm other than the three above.
    Unsupported,
    /// The signature does not fit the key.
    Signature,
    /// The signature counter did not go up: perhaps a cloned authenticator.
    Counter,
}

impl From<cbor::Malformed> for Rejected {
    fn from(_: cbor::Malformed) -> Self {
        Self::Malformed
    }
}

/// The relying party: the hub at its public address.
#[derive(Debug, Clone)]
pub struct RelyingParty {
    id: String,
    origin: String,
    id_hash: [u8; 32],
}

impl RelyingParty {
    /// The RP ID is the host of the public address, the origin its origin.
    /// Browsers refuse an IP address as RP ID: then passkeys do not work.
    pub fn new(public_url: &Url) -> Self {
        let id = public_url.host_str().unwrap_or_default().to_owned();
        Self {
            id_hash: Sha256::digest(id.as_bytes()).into(),
            origin: public_url.origin().ascii_serialization(),
            id,
        }
    }

    pub fn id(&self) -> &str {
        &self.id
    }
}

/// Base64url without padding, as WebAuthn's JSON uses it.
pub fn encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Decodes Base64url; padding is tolerated, as some clients add it.
pub fn decode(text: &str) -> Result<Vec<u8>, Rejected> {
    URL_SAFE_NO_PAD
        .decode(text.trim_end_matches('='))
        .map_err(|_| Rejected::Malformed)
}

/// What a passkey needs from the browser: discoverable, with user
/// verification, one of our algorithms, no attestation. `exclude` are the
/// user's passkeys with their transports, so the same authenticator is not
/// registered twice.
pub fn creation_options(
    rp: &RelyingParty,
    rp_name: &str,
    challenge: &[u8],
    user: &User<'_>,
    exclude: &[(Vec<u8>, Vec<String>)],
) -> Value {
    let exclude: Vec<Value> = exclude
        .iter()
        .map(|(id, transports)| json!({ "type": "public-key", "id": encode(id), "transports": transports }))
        .collect();
    let algorithms = [EDDSA, ES256, RS256].map(|alg| json!({ "type": "public-key", "alg": alg }));
    json!({
        "rp": { "id": rp.id, "name": rp_name },
        "user": {
            "id": encode(user.id.as_bytes()),
            "name": user.email,
            "displayName": user.display_name,
        },
        "challenge": encode(challenge),
        "pubKeyCredParams": algorithms,
        "timeout": TIMEOUT.as_millis(),
        "excludeCredentials": exclude,
        "authenticatorSelection": {
            "residentKey": "required",
            "requireResidentKey": true,
            "userVerification": "required",
        },
        "attestation": "none",
        "extensions": { "credProps": true },
    })
}

/// For a sign-in: any passkey of the relying party (no `allowCredentials`,
/// so the page needs no address and tells nobody which accounts have one).
pub fn request_options(rp: &RelyingParty, challenge: &[u8]) -> Value {
    json!({
        "challenge": encode(challenge),
        "rpId": rp.id,
        "timeout": TIMEOUT.as_millis(),
        "userVerification": "required",
        "allowCredentials": [],
    })
}

/// The account a passkey is made for. The user handle is the user's ID: it
/// names nobody, and the sign-in compares it with the passkey's account.
pub struct User<'a> {
    pub id: &'a str,
    pub email: &'a str,
    pub display_name: &'a str,
}

/// The two ceremonies of `clientDataJSON.type`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Create,
    Get,
}

/// `clientDataJSON` (§ 5.8.1) with its hash, which the signature covers.
#[derive(Debug, Clone)]
pub struct ClientData {
    kind: Option<Kind>,
    challenge: Vec<u8>,
    origin: String,
    cross_origin: bool,
    hash: [u8; 32],
}

impl ClientData {
    pub fn parse(json: &[u8]) -> Result<Self, Rejected> {
        #[derive(Deserialize)]
        struct Raw {
            #[serde(rename = "type")]
            kind: String,
            challenge: String,
            origin: String,
            #[serde(default, rename = "crossOrigin")]
            cross_origin: bool,
            #[serde(default, rename = "topOrigin")]
            top_origin: Option<String>,
        }
        let raw: Raw = serde_json::from_slice(json).map_err(|_| Rejected::Malformed)?;
        Ok(Self {
            kind: match raw.kind.as_str() {
                "webauthn.create" => Some(Kind::Create),
                "webauthn.get" => Some(Kind::Get),
                _ => None,
            },
            challenge: decode(&raw.challenge)?,
            origin: raw.origin,
            cross_origin: raw.cross_origin || raw.top_origin.is_some(),
            hash: Sha256::digest(json).into(),
        })
    }

    /// The challenge, to look up its ceremony.
    pub fn challenge(&self) -> &[u8] {
        &self.challenge
    }

    /// § 7.1 steps 7–10 and § 7.2 steps 10–13: the ceremony, our origin, no
    /// frame of another origin.
    fn check(&self, rp: &RelyingParty, kind: Kind) -> Result<(), Rejected> {
        if self.kind != Some(kind) || self.origin != rp.origin || self.cross_origin {
            return Err(Rejected::Context);
        }
        Ok(())
    }
}

/// The authenticator data (§ 6.1).
struct AuthData<'a> {
    rp_id_hash: &'a [u8],
    flags: u8,
    sign_count: u32,
    attested: Option<Attested<'a>>,
}

/// The attested credential data of a registration (§ 6.5.2).
struct Attested<'a> {
    aaguid: [u8; 16],
    credential_id: &'a [u8],
    /// The public key as COSE_Key, exactly as the authenticator encoded it.
    public_key: &'a [u8],
}

impl<'a> AuthData<'a> {
    fn parse(data: &'a [u8]) -> Result<Self, Rejected> {
        let (head, mut rest) = data.split_at_checked(37).ok_or(Rejected::Malformed)?;
        let flags = head[32];
        let sign_count = u32::from_be_bytes([head[33], head[34], head[35], head[36]]);
        let attested = if flags & ATTESTED == 0 {
            None
        } else {
            let (aaguid, after) = rest.split_at_checked(16).ok_or(Rejected::Malformed)?;
            let (length, after) = after.split_at_checked(2).ok_or(Rejected::Malformed)?;
            let length = usize::from(u16::from_be_bytes([length[0], length[1]]));
            if length == 0 || length > MAX_CREDENTIAL_ID {
                return Err(Rejected::Malformed);
            }
            let (credential_id, after) =
                after.split_at_checked(length).ok_or(Rejected::Malformed)?;
            let (_, after_key) = cbor::read(after)?;
            let public_key = &after[..after.len() - after_key.len()];
            rest = after_key;
            Some(Attested {
                aaguid: aaguid.try_into().map_err(|_| Rejected::Malformed)?,
                credential_id,
                public_key,
            })
        };
        // Extensions are one more map; nothing else may follow.
        if flags & EXTENSIONS == 0 {
            if !rest.is_empty() {
                return Err(Rejected::Malformed);
            }
        } else {
            cbor::read_all(rest)?;
        }
        Ok(Self {
            rp_id_hash: &head[..32],
            flags,
            sign_count,
            attested,
        })
    }

    /// § 7.1 steps 13–17 and § 7.2 steps 15–18: our relying party, the user
    /// present and verified, backup state only with backup eligibility.
    fn check(&self, rp: &RelyingParty) -> Result<(), Rejected> {
        if self.rp_id_hash != rp.id_hash {
            return Err(Rejected::Context);
        }
        let verified = USER_PRESENT | USER_VERIFIED;
        if self.flags & verified != verified {
            return Err(Rejected::NotVerified);
        }
        if self.flags & BACKED_UP != 0 && self.flags & BACKUP_ELIGIBLE == 0 {
            return Err(Rejected::Malformed);
        }
        Ok(())
    }
}

/// Whether `ring`'s `RSA_PKCS1_2048_8192_SHA256` can check signatures of the
/// key, by its rules (ring 0.17): big-endian without leading zeros, an odd
/// modulus of 256 to 1024 bytes and an odd exponent from 3 to 2³³ − 1.
fn rsa_usable(n: &[u8], e: &[u8]) -> bool {
    let minimal = |bytes: &[u8]| bytes.first().is_some_and(|top| *top != 0);
    if !minimal(n) || !minimal(e) || e.len() > 5 {
        return false;
    }
    let exponent = e
        .iter()
        .fold(0u64, |value, byte| (value << 8) | u64::from(*byte));
    (256..=1024).contains(&n.len())
        && n.last().is_some_and(|low| low % 2 == 1)
        && (3..1 << 33).contains(&exponent)
        && exponent % 2 == 1
}

/// A public key in one of the three supported forms.
enum PublicKey<'a> {
    Es256 { point: [u8; 65] },
    Ed25519 { x: &'a [u8] },
    Rs256 { n: &'a [u8], e: &'a [u8] },
}

impl<'a> PublicKey<'a> {
    /// Reads a COSE_Key (RFC 9053): EC2 with P-256, OKP with Ed25519, RSA –
    /// each with its algorithm, which must be the one that fits.
    fn from_cose(bytes: &'a [u8]) -> Result<(Self, i64), Rejected> {
        let key = cbor::read_all(bytes)?;
        let int = |label| key.by_int(label).and_then(cbor::Value::int);
        let bytes = |label| key.by_int(label).and_then(cbor::Value::bytes);
        let alg = int(3).ok_or(Rejected::Malformed)?;
        let parsed = match (int(1), alg) {
            // kty EC2, crv P-256, x and y.
            (Some(2), ES256) if int(-1) == Some(1) => {
                let (x, y) = (bytes(-2), bytes(-3));
                let (Some(x), Some(y)) = (x, y) else {
                    return Err(Rejected::Malformed);
                };
                if x.len() != 32 || y.len() != 32 {
                    return Err(Rejected::Malformed);
                }
                let mut point = [4; 65];
                point[1..33].copy_from_slice(x);
                point[33..].copy_from_slice(y);
                Self::Es256 { point }
            }
            // kty OKP, crv Ed25519, x.
            (Some(1), EDDSA) if int(-1) == Some(6) => match bytes(-2) {
                Some(x) if x.len() == 32 => Self::Ed25519 { x },
                _ => return Err(Rejected::Malformed),
            },
            // kty RSA, n and e.
            // kty RSA, n and e – only a key the check at sign-in accepts.
            (Some(3), RS256) => match (bytes(-1), bytes(-2)) {
                (Some(n), Some(e)) if rsa_usable(n, e) => Self::Rs256 { n, e },
                (Some(_), Some(_)) => return Err(Rejected::Unsupported),
                _ => return Err(Rejected::Malformed),
            },
            _ => return Err(Rejected::Unsupported),
        };
        Ok((parsed, alg))
    }

    fn verify(&self, message: &[u8], sig: &[u8]) -> Result<(), Rejected> {
        let result = match self {
            Self::Es256 { point } => {
                UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, point).verify(message, sig)
            }
            Self::Ed25519 { x } => UnparsedPublicKey::new(&ED25519, x).verify(message, sig),
            Self::Rs256 { n, e } => {
                RsaPublicKeyComponents { n, e }.verify(&RSA_PKCS1_2048_8192_SHA256, message, sig)
            }
        };
        result.map_err(|_| Rejected::Signature)
    }
}

/// A new passkey from a registration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Registration {
    pub credential_id: Vec<u8>,
    /// The public key as COSE_Key.
    pub public_key: Vec<u8>,
    pub alg: i64,
    pub sign_count: u32,
    /// The authenticator's model (zero when the browser hides it).
    pub aaguid: [u8; 16],
    /// A synced passkey, e.g. in a password manager.
    pub backup_eligible: bool,
}

/// § 7.1 without attestation: `client` is parsed, and its challenge was
/// taken from [`Ceremonies`] as this user's registration.
pub fn register(
    rp: &RelyingParty,
    client: &ClientData,
    attestation_object: &[u8],
) -> Result<Registration, Rejected> {
    client.check(rp, Kind::Create)?;
    let object = cbor::read_all(attestation_object)?;
    // The format and statement are only read (attestation "none").
    let format = object.by_text("fmt").and_then(cbor::Value::text);
    let statement = object.by_text("attStmt");
    if format.is_none() || !matches!(statement, Some(cbor::Value::Map(_))) {
        return Err(Rejected::Malformed);
    }
    let data = object
        .by_text("authData")
        .and_then(cbor::Value::bytes)
        .ok_or(Rejected::Malformed)?;
    let data = AuthData::parse(data)?;
    data.check(rp)?;
    let attested = data.attested.as_ref().ok_or(Rejected::Malformed)?;
    let (_, alg) = PublicKey::from_cose(attested.public_key)?;
    Ok(Registration {
        credential_id: attested.credential_id.to_vec(),
        public_key: attested.public_key.to_vec(),
        alg,
        sign_count: data.sign_count,
        aaguid: attested.aaguid,
        backup_eligible: data.flags & BACKUP_ELIGIBLE != 0,
    })
}

/// A passkey as stored, for the check of a sign-in.
pub struct Stored<'a> {
    pub public_key: &'a [u8],
    pub alg: i64,
    pub sign_count: u32,
}

/// § 7.2 from step 10: `client` is parsed, and its challenge was taken from
/// [`Ceremonies`] as a sign-in. The result is the new signature counter.
pub fn authenticate(
    rp: &RelyingParty,
    client: &ClientData,
    authenticator_data: &[u8],
    sig: &[u8],
    stored: &Stored<'_>,
) -> Result<u32, Rejected> {
    client.check(rp, Kind::Get)?;
    let data = AuthData::parse(authenticator_data)?;
    data.check(rp)?;
    let (key, alg) = PublicKey::from_cose(stored.public_key)?;
    if alg != stored.alg {
        return Err(Rejected::Unsupported);
    }
    let message = [authenticator_data, &client.hash].concat();
    key.verify(&message, sig)?;
    // § 7.2 step 22: a counter that does not go up – unless both are 0, as
    // with synced passkeys – hints at a clone.
    if (data.sign_count != 0 || stored.sign_count != 0) && data.sign_count <= stored.sign_count {
        return Err(Rejected::Counter);
    }
    Ok(data.sign_count)
}

/// The answer of `navigator.credentials.create()` as
/// `PublicKeyCredential.toJSON()` sends it (Base64url); fields browsers add
/// beyond these are ignored.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrationJson {
    pub raw_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub response: AttestationJson,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttestationJson {
    #[serde(rename = "clientDataJSON")]
    pub client_data_json: String,
    pub attestation_object: String,
    #[serde(default)]
    pub transports: Vec<String>,
}

/// The answer of `navigator.credentials.get()`, likewise.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssertionJson {
    pub raw_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub response: AssertionResponseJson,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssertionResponseJson {
    #[serde(rename = "clientDataJSON")]
    pub client_data_json: String,
    pub authenticator_data: String,
    pub signature: String,
    pub user_handle: Option<String>,
}

/// The transports WebAuthn knows (§ 5.8.4); others are dropped.
const TRANSPORTS: &[&str] = &["ble", "hybrid", "internal", "nfc", "smart-card", "usb"];

/// A registration decoded and checked against `rp`; the challenge is still
/// to be looked up ([`ClientData::challenge`]).
pub struct Answer {
    pub client: ClientData,
    pub registration: Registration,
    /// The known transports, at most each once.
    pub transports: Vec<String>,
}

impl RegistrationJson {
    pub fn check(&self, rp: &RelyingParty) -> Result<Answer, Rejected> {
        if self.kind != "public-key" {
            return Err(Rejected::Malformed);
        }
        let client = ClientData::parse(&decode(&self.response.client_data_json)?)?;
        let registration = register(rp, &client, &decode(&self.response.attestation_object)?)?;
        // The ID the browser names has to be the one in the authenticator data.
        if decode(&self.raw_id)? != registration.credential_id {
            return Err(Rejected::Malformed);
        }
        let transports = TRANSPORTS
            .iter()
            .filter(|known| self.response.transports.iter().any(|t| t == *known))
            .map(|known| (*known).to_owned())
            .collect();
        Ok(Answer {
            client,
            registration,
            transports,
        })
    }
}

/// An assertion decoded, before the stored passkey is known.
pub struct Assertion {
    pub client: ClientData,
    pub credential_id: Vec<u8>,
    pub authenticator_data: Vec<u8>,
    pub signature: Vec<u8>,
    pub user_handle: Option<Vec<u8>>,
}

impl AssertionJson {
    pub fn decode(&self) -> Result<Assertion, Rejected> {
        if self.kind != "public-key" {
            return Err(Rejected::Malformed);
        }
        let credential_id = decode(&self.raw_id)?;
        if credential_id.is_empty() || credential_id.len() > MAX_CREDENTIAL_ID {
            return Err(Rejected::Malformed);
        }
        let response = &self.response;
        Ok(Assertion {
            client: ClientData::parse(&decode(&response.client_data_json)?)?,
            credential_id,
            authenticator_data: decode(&response.authenticator_data)?,
            signature: decode(&response.signature)?,
            user_handle: response.user_handle.as_deref().map(decode).transpose()?,
        })
    }
}

impl Assertion {
    /// § 7.2 with the stored passkey: the user handle names the passkey's
    /// account. The options name no passkeys (`allowCredentials` empty), so
    /// it is required (§ 7.2 step 6).
    pub fn check(
        &self,
        rp: &RelyingParty,
        user_id: &str,
        stored: &Stored<'_>,
    ) -> Result<u32, Rejected> {
        if self.user_handle.as_deref() != Some(user_id.as_bytes()) {
            return Err(Rejected::Context);
        }
        authenticate(
            rp,
            &self.client,
            &self.authenticator_data,
            &self.signature,
            stored,
        )
    }
}

/// Password managers and platforms by the AAGUID their passkeys carry, for
/// the list under Settings › Security. Only well-known ones; others (and
/// zero, when the browser hides the model) have no name.
const PROVIDERS: &[(&str, &str)] = &[
    (
        "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4",
        "Google Password Manager",
    ),
    ("adce0002-35bc-c60a-648b-0b25f1f05503", "Chrome on Mac"),
    ("fbfc3007-154e-4ecc-8c0b-6e020557d7bd", "iCloud Keychain"),
    ("dd4ec289-e01d-41c9-bb89-70fa845d4bf2", "iCloud Keychain"),
    ("08987058-cadc-4b81-b6e1-30de50dcbe96", "Windows Hello"),
    ("9ddd1817-af5a-4672-a2b9-3e3dd95000a9", "Windows Hello"),
    ("6028b017-b1d4-4c02-b4b3-afcdafc96bb2", "Windows Hello"),
    ("bada5566-a7aa-401f-bd96-45619a55120d", "1Password"),
    ("d548826e-79b4-db40-a3d8-11116f7e8349", "Bitwarden"),
    ("531126d6-e717-415c-9320-3d9aa6981239", "Dashlane"),
    ("fdb141b2-5d84-443e-8a35-4698c205a502", "KeePassXC"),
    ("53414d53-554e-4700-0000-000000000000", "Samsung Pass"),
];

/// The name of the password manager or platform of a passkey, if known.
pub fn provider(aaguid: &[u8; 16]) -> Option<&'static str> {
    let hex: String = aaguid.iter().map(|b| format!("{b:02x}")).collect();
    PROVIDERS
        .iter()
        .find(|(id, _)| id.replace('-', "") == hex)
        .map(|(_, name)| *name)
}

/// What a challenge was issued for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ceremony {
    /// "Add passkey" in this session, after the password (and with an
    /// authenticator app a code) were checked at `password_changed_at`;
    /// `apps`: the user's confirmed apps (IDs) as of before the check;
    /// `mark`: [`Ceremonies::mark`] before the check.
    Register {
        user_id: String,
        session_id: String,
        password_changed_at: String,
        apps: Vec<String>,
        mark: u64,
    },
    /// A sign-in with any passkey.
    SignIn,
}

/// Open challenges in memory, each valid for [`TIMEOUT`] and only once.
/// After a restart they are gone: the browser asks again.
#[derive(Default)]
pub struct Ceremonies {
    inner: Mutex<Entries>,
}

#[derive(Default)]
struct Entries {
    open: HashMap<[u8; 32], (Ceremony, Instant)>,
    /// Discard counter, only read and incremented under the lock.
    discards: u64,
    /// Users whose registrations were discarded: the counter value of the
    /// last discard. Kept for the process' lifetime – one entry per reset
    /// account – so a registration however slow still notices the reset.
    discarded: HashMap<String, u64>,
}

impl Ceremonies {
    /// A new challenge for `ceremony`; `None` while too many are open.
    pub fn start(&self, ceremony: Ceremony) -> anyhow::Result<Option<[u8; 32]>> {
        self.start_at(ceremony, Instant::now())
    }

    fn start_at(&self, ceremony: Ceremony, now: Instant) -> anyhow::Result<Option<[u8; 32]>> {
        let challenge = crate::random::bytes::<32>()?;
        let mut inner = self.lock();
        let open = &mut inner.open;
        open.retain(|_, (_, expires)| *expires > now);
        if open.len() >= MAX_OPEN {
            return Ok(None);
        }
        open.insert(challenge, (ceremony, now + TIMEOUT));
        Ok(Some(challenge))
    }

    /// Takes the ceremony of `challenge` out, if it is still valid.
    pub fn take(&self, challenge: &[u8]) -> Option<Ceremony> {
        self.take_at(challenge, Instant::now())
    }

    fn take_at(&self, challenge: &[u8], now: Instant) -> Option<Ceremony> {
        let key: [u8; 32] = challenge.try_into().ok()?;
        let (ceremony, expires) = self.lock().open.remove(&key)?;
        (expires > now).then_some(ceremony)
    }

    /// Drops the open registrations of a user (second factor reset) and
    /// notes it for [`Ceremonies::discarded_since`]. Called right after the
    /// reset's commit, in its database job.
    pub fn discard_user(&self, user_id: &str) {
        let mut inner = self.lock();
        inner.open.retain(|_, (ceremony, _)| {
            !matches!(ceremony, Ceremony::Register { user_id: id, .. } if id == user_id)
        });
        inner.discards += 1;
        let discards = inner.discards;
        inner.discarded.insert(user_id.to_owned(), discards);
    }

    /// The discard counter, read before the check that authorizes a
    /// registration (kept in [`Ceremony::Register`]).
    pub fn mark(&self) -> u64 {
        self.lock().discards
    }

    /// Whether the user's registrations were discarded since `mark`: a
    /// registration authorized before then must not be stored afterwards.
    pub fn discarded_since(&self, user_id: &str, mark: u64) -> bool {
        self.lock()
            .discarded
            .get(user_id)
            .is_some_and(|n| *n > mark)
    }

    fn lock(&self) -> MutexGuard<'_, Entries> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use ring::{
        rand::SystemRandom,
        signature::{
            ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, Ed25519KeyPair, KeyPair as _,
            RSA_PKCS1_SHA256, RsaKeyPair,
        },
    };

    use super::*;

    pub(crate) const ORIGIN: &str = "https://hub.example.com";

    pub(crate) fn rp() -> RelyingParty {
        RelyingParty::new(&Url::parse(&format!("{ORIGIN}/")).unwrap())
    }

    /// A minimal CBOR writer for the tests' authenticator.
    #[derive(Clone)]
    pub(crate) enum Cbor {
        Int(i64),
        Bytes(Vec<u8>),
        Text(&'static str),
        Map(Vec<(Cbor, Cbor)>),
    }

    impl Cbor {
        fn head(out: &mut Vec<u8>, major: u8, n: u64) {
            let major = major << 5;
            match n {
                0..=23 => out.push(major | u8::try_from(n).unwrap()),
                24..=0xff => out.extend([major | 24, u8::try_from(n).unwrap()]),
                0x100..=0xffff => {
                    out.push(major | 25);
                    out.extend(u16::try_from(n).unwrap().to_be_bytes());
                }
                _ => {
                    out.push(major | 26);
                    out.extend(u32::try_from(n).unwrap().to_be_bytes());
                }
            }
        }

        pub(crate) fn encode(&self) -> Vec<u8> {
            let mut out = Vec::new();
            self.write(&mut out);
            out
        }

        fn write(&self, out: &mut Vec<u8>) {
            match self {
                Self::Int(n) if *n >= 0 => Self::head(out, 0, n.unsigned_abs()),
                Self::Int(n) => Self::head(out, 1, (-1 - n).unsigned_abs()),
                Self::Bytes(b) => {
                    Self::head(out, 2, b.len() as u64);
                    out.extend(b);
                }
                Self::Text(t) => {
                    Self::head(out, 3, t.len() as u64);
                    out.extend(t.as_bytes());
                }
                Self::Map(entries) => {
                    Self::head(out, 5, entries.len() as u64);
                    for (k, v) in entries {
                        k.write(out);
                        v.write(out);
                    }
                }
            }
        }
    }

    /// A software authenticator with one key of the given algorithm.
    pub(crate) struct Authenticator {
        pub(crate) alg: i64,
        key: Key,
        pub(crate) credential_id: Vec<u8>,
        pub(crate) sign_count: u32,
        pub(crate) flags: u8,
    }

    enum Key {
        Es256(EcdsaKeyPair),
        Ed25519(Ed25519KeyPair),
        Rs256(RsaKeyPair),
    }

    impl Authenticator {
        pub(crate) fn new(alg: i64) -> Self {
            let rng = SystemRandom::new();
            let key = match alg {
                ES256 => {
                    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng)
                        .unwrap();
                    Key::Es256(
                        EcdsaKeyPair::from_pkcs8(
                            &ECDSA_P256_SHA256_ASN1_SIGNING,
                            pkcs8.as_ref(),
                            &rng,
                        )
                        .unwrap(),
                    )
                }
                EDDSA => {
                    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
                    Key::Ed25519(Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap())
                }
                RS256 => Key::Rs256(
                    // A test key (openssl genpkey, 2048 bits): ring cannot
                    // generate RSA keys.
                    RsaKeyPair::from_pkcs8(include_bytes!("webauthn/test-rsa-2048.pk8")).unwrap(),
                ),
                _ => panic!("unsupported algorithm {alg}"),
            };
            Self {
                alg,
                key,
                credential_id: crate::random::bytes::<16>().unwrap().to_vec(),
                sign_count: 0,
                flags: USER_PRESENT | USER_VERIFIED | BACKUP_ELIGIBLE | BACKED_UP,
            }
        }

        pub(crate) fn cose_key(&self) -> Vec<u8> {
            let alg = (Cbor::Int(3), Cbor::Int(self.alg));
            match &self.key {
                Key::Es256(pair) => {
                    let point = pair.public_key().as_ref();
                    Cbor::Map(vec![
                        (Cbor::Int(1), Cbor::Int(2)),
                        alg,
                        (Cbor::Int(-1), Cbor::Int(1)),
                        (Cbor::Int(-2), Cbor::Bytes(point[1..33].to_vec())),
                        (Cbor::Int(-3), Cbor::Bytes(point[33..].to_vec())),
                    ])
                }
                Key::Ed25519(pair) => Cbor::Map(vec![
                    (Cbor::Int(1), Cbor::Int(1)),
                    alg,
                    (Cbor::Int(-1), Cbor::Int(6)),
                    (
                        Cbor::Int(-2),
                        Cbor::Bytes(pair.public_key().as_ref().to_vec()),
                    ),
                ]),
                Key::Rs256(pair) => {
                    let parts: ring::rsa::PublicKeyComponents<Vec<u8>> = pair.public().into();
                    Cbor::Map(vec![
                        (Cbor::Int(1), Cbor::Int(3)),
                        alg,
                        (Cbor::Int(-1), Cbor::Bytes(parts.n)),
                        (Cbor::Int(-2), Cbor::Bytes(parts.e)),
                    ])
                }
            }
            .encode()
        }

        fn auth_data(&self, rp_id: &str, attested: bool) -> Vec<u8> {
            let mut data = Sha256::digest(rp_id.as_bytes()).to_vec();
            data.push(self.flags | if attested { ATTESTED } else { 0 });
            data.extend(self.sign_count.to_be_bytes());
            if attested {
                data.extend([0; 16]);
                data.extend(
                    u16::try_from(self.credential_id.len())
                        .unwrap()
                        .to_be_bytes(),
                );
                data.extend(&self.credential_id);
                data.extend(self.cose_key());
            }
            data
        }

        pub(crate) fn client_data(kind: &str, challenge: &[u8], origin: &str) -> Vec<u8> {
            json!({ "type": kind, "challenge": encode(challenge), "origin": origin })
                .to_string()
                .into_bytes()
        }

        /// `clientDataJSON` and `attestationObject` of a registration.
        pub(crate) fn create(&self, challenge: &[u8], rp_id: &str) -> (Vec<u8>, Vec<u8>) {
            let client = Self::client_data("webauthn.create", challenge, ORIGIN);
            let object = Cbor::Map(vec![
                (Cbor::Text("fmt"), Cbor::Text("none")),
                (Cbor::Text("attStmt"), Cbor::Map(vec![])),
                (
                    Cbor::Text("authData"),
                    Cbor::Bytes(self.auth_data(rp_id, true)),
                ),
            ]);
            (client, object.encode())
        }

        /// `clientDataJSON`, `authenticatorData` and signature of a sign-in;
        /// the counter goes up when the authenticator has one.
        pub(crate) fn get(&mut self, challenge: &[u8], rp_id: &str) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
            if self.sign_count > 0 {
                self.sign_count += 1;
            }
            let client = Self::client_data("webauthn.get", challenge, ORIGIN);
            let data = self.auth_data(rp_id, false);
            let sig = self.sign(&[&data[..], &Sha256::digest(&client)].concat());
            (client, data, sig)
        }

        pub(crate) fn sign(&self, message: &[u8]) -> Vec<u8> {
            let rng = SystemRandom::new();
            match &self.key {
                Key::Es256(pair) => pair.sign(&rng, message).unwrap().as_ref().to_vec(),
                Key::Ed25519(pair) => pair.sign(message).as_ref().to_vec(),
                Key::Rs256(pair) => {
                    let mut sig = vec![0; pair.public().modulus_len()];
                    pair.sign(&RSA_PKCS1_SHA256, &rng, message, &mut sig)
                        .unwrap();
                    sig
                }
            }
        }
    }

    fn registered(auth: &Authenticator) -> Registration {
        let rp = rp();
        let (client, object) = auth.create(b"challenge-challenge-challenge-32", rp.id());
        register(&rp, &ClientData::parse(&client).unwrap(), &object).unwrap()
    }

    #[test]
    fn registers_and_signs_in_with_every_algorithm() {
        let rp = rp();
        for alg in [ES256, EDDSA, RS256] {
            let mut auth = Authenticator::new(alg);
            let new = registered(&auth);
            assert_eq!(new.alg, alg);
            assert_eq!(new.credential_id, auth.credential_id);
            assert!(new.backup_eligible);
            let (client, data, sig) = auth.get(b"sign-in", rp.id());
            let stored = Stored {
                public_key: &new.public_key,
                alg,
                sign_count: 0,
            };
            let client = ClientData::parse(&client).unwrap();
            assert_eq!(client.challenge(), b"sign-in");
            assert_eq!(
                authenticate(&rp, &client, &data, &sig, &stored),
                Ok(0),
                "{alg}"
            );
            // Another message or another key: no.
            let mut other = sig.clone();
            *other.last_mut().unwrap() ^= 1;
            assert_eq!(
                authenticate(&rp, &client, &data, &other, &stored),
                Err(Rejected::Signature),
                "{alg}"
            );
            // RSA has only the one test key.
            if alg != RS256 {
                let stranger = registered(&Authenticator::new(alg));
                let wrong = Stored {
                    public_key: &stranger.public_key,
                    ..stored
                };
                assert_eq!(
                    authenticate(&rp, &client, &data, &sig, &wrong),
                    Err(Rejected::Signature),
                    "{alg}"
                );
            }
        }
    }

    #[test]
    fn the_counter_has_to_go_up() {
        let rp = rp();
        let mut auth = Authenticator::new(ES256);
        auth.sign_count = 41;
        let new = registered(&auth);
        assert_eq!(new.sign_count, 41);
        let stored = |sign_count| Stored {
            public_key: &new.public_key,
            alg: ES256,
            sign_count,
        };
        let (client, data, sig) = auth.get(b"one", rp.id());
        let client = ClientData::parse(&client).unwrap();
        assert_eq!(authenticate(&rp, &client, &data, &sig, &stored(41)), Ok(42));
        // The same answer again, or a clone that lags behind.
        assert_eq!(
            authenticate(&rp, &client, &data, &sig, &stored(42)),
            Err(Rejected::Counter)
        );
        assert_eq!(
            authenticate(&rp, &client, &data, &sig, &stored(50)),
            Err(Rejected::Counter)
        );
    }

    #[test]
    fn refuses_other_contexts() {
        let rp = rp();
        let mut auth = Authenticator::new(ES256);
        let new = registered(&auth);
        let stored = Stored {
            public_key: &new.public_key,
            alg: ES256,
            sign_count: 0,
        };
        let (_, data, _) = auth.get(b"x", rp.id());
        let check = |auth: &Authenticator, client: Vec<u8>, data: &[u8]| {
            let sig = auth.sign(&[data, &Sha256::digest(&client)].concat());
            authenticate(&rp, &ClientData::parse(&client)?, data, &sig, &stored)
        };
        // Another origin, a registration's client data, a cross-origin frame.
        let evil = Authenticator::client_data("webauthn.get", b"x", "https://evil.example");
        assert_eq!(check(&auth, evil, &data), Err(Rejected::Context));
        let create = Authenticator::client_data("webauthn.create", b"x", ORIGIN);
        assert_eq!(check(&auth, create, &data), Err(Rejected::Context));
        let framed = json!({ "type": "webauthn.get", "challenge": "eA", "origin": ORIGIN, "crossOrigin": true })
            .to_string()
            .into_bytes();
        assert_eq!(check(&auth, framed, &data), Err(Rejected::Context));
        // Another relying party.
        let (_, other_rp, _) = auth.get(b"x", "evil.example");
        let client = Authenticator::client_data("webauthn.get", b"x", ORIGIN);
        assert_eq!(
            check(&auth, client.clone(), &other_rp),
            Err(Rejected::Context)
        );
        // Without user verification.
        auth.flags = USER_PRESENT;
        let (_, unverified, _) = auth.get(b"x", rp.id());
        assert_eq!(
            check(&auth, client.clone(), &unverified),
            Err(Rejected::NotVerified)
        );
        // Backed up without being eligible.
        auth.flags = USER_PRESENT | USER_VERIFIED | BACKED_UP;
        let (_, odd, _) = auth.get(b"x", rp.id());
        assert_eq!(check(&auth, client.clone(), &odd), Err(Rejected::Malformed));
        // Something after the data.
        let mut longer = data.clone();
        longer.push(0);
        assert_eq!(check(&auth, client, &longer), Err(Rejected::Malformed));
    }

    #[test]
    fn rsa_keys_are_those_the_sign_in_check_accepts() {
        let n = |len: usize, top: u8| [&[top][..], &vec![0xff; len - 1]].concat();
        let f4 = [1, 0, 1];
        assert!(rsa_usable(&n(256, 0x80), &f4));
        assert!(rsa_usable(&n(1024, 0xff), &[3]));
        // 2041 bits in 256 bytes: ring rounds up to whole bytes.
        assert!(rsa_usable(&n(256, 0x01), &f4));
        // 255 bytes (2040 bits), 1025 bytes, none.
        assert!(!rsa_usable(&n(255, 0xff), &f4));
        assert!(!rsa_usable(&n(1025, 0x01), &f4));
        assert!(!rsa_usable(&[], &f4));
        // Leading zeros, which ring refuses.
        assert!(!rsa_usable(&[&[0][..], &n(256, 0x80)].concat(), &f4));
        assert!(!rsa_usable(&n(256, 0x80), &[0, 1, 0, 1]));
        // An even modulus.
        let mut even = n(256, 0x80);
        *even.last_mut().unwrap() = 0xfe;
        assert!(!rsa_usable(&even, &f4));
        // Exponent: odd, from 3 to 2^33 - 1.
        assert!(rsa_usable(&n(256, 0x80), &[1, 0xff, 0xff, 0xff, 0xff]));
        assert!(!rsa_usable(&n(256, 0x80), &[2, 0, 0, 0, 1]));
        assert!(!rsa_usable(&n(256, 0x80), &[1, 0, 0, 0, 0, 1]));
        assert!(!rsa_usable(&n(256, 0x80), &[1]));
        assert!(!rsa_usable(&n(256, 0x80), &[1, 0, 0]));
        assert!(!rsa_usable(&n(256, 0x80), &[]));
    }

    #[test]
    fn refuses_unsupported_keys_and_broken_registrations() {
        let rp = rp();
        let auth = Authenticator::new(ES256);
        let (client, object) = auth.create(b"c", rp.id());
        let client = ClientData::parse(&client).unwrap();
        assert!(register(&rp, &client, &object).is_ok());
        // A P-384 key (crv 2, ES384).
        let p384 = Cbor::Map(vec![
            (Cbor::Int(1), Cbor::Int(2)),
            (Cbor::Int(3), Cbor::Int(-35)),
            (Cbor::Int(-1), Cbor::Int(2)),
            (Cbor::Int(-2), Cbor::Bytes(vec![1; 48])),
            (Cbor::Int(-3), Cbor::Bytes(vec![2; 48])),
        ])
        .encode();
        assert!(matches!(
            PublicKey::from_cose(&p384),
            Err(Rejected::Unsupported)
        ));
        // A truncated object, one without authData, a sign-in's client data.
        assert_eq!(
            register(&rp, &client, &object[..object.len() - 1]),
            Err(Rejected::Malformed)
        );
        let no_data = Cbor::Map(vec![
            (Cbor::Text("fmt"), Cbor::Text("none")),
            (Cbor::Text("attStmt"), Cbor::Map(vec![])),
        ])
        .encode();
        assert_eq!(register(&rp, &client, &no_data), Err(Rejected::Malformed));
        let get = Authenticator::client_data("webauthn.get", b"c", ORIGIN);
        assert_eq!(
            register(&rp, &ClientData::parse(&get).unwrap(), &object),
            Err(Rejected::Context)
        );
        assert_eq!(ClientData::parse(b"{}").err(), Some(Rejected::Malformed));
    }

    #[test]
    fn options_name_the_relying_party_and_the_challenge() {
        let rp = rp();
        let user = User {
            id: "01HUSER",
            email: "max@example.com",
            display_name: "Max Example",
        };
        let options = creation_options(
            &rp,
            "Roedy Hub",
            b"abc",
            &user,
            &[(vec![1, 2], vec!["internal".into()])],
        );
        assert_eq!(options["rp"]["id"], "hub.example.com");
        assert_eq!(options["user"]["id"], encode(b"01HUSER"));
        assert_eq!(options["challenge"], "YWJj");
        assert_eq!(options["excludeCredentials"][0]["id"], "AQI");
        assert_eq!(
            options["authenticatorSelection"]["userVerification"],
            "required"
        );
        let request = request_options(&rp, b"abc");
        assert_eq!(request["rpId"], "hub.example.com");
        assert_eq!(request["allowCredentials"], json!([]));
        assert_eq!(decode("YWJj="), Ok(b"abc".to_vec()));
    }

    #[test]
    fn browser_json_is_decoded_and_checked() {
        let rp = rp();
        let mut auth = Authenticator::new(EDDSA);
        let (client, object) = auth.create(b"c", rp.id());
        let mut json = json!({
            "id": encode(&auth.credential_id),
            "rawId": encode(&auth.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": encode(&client),
                "transports": ["usb", "internal", "carrier-pigeon", "usb"],
            },
            "clientExtensionResults": { "credProps": { "rk": true } },
            "authenticatorAttachment": "platform",
        });
        json["response"]["attestationObject"] = Value::String(encode(&object));
        let parsed: RegistrationJson = serde_json::from_value(json.clone()).unwrap();
        let answer = parsed.check(&rp).unwrap();
        assert_eq!(answer.client.challenge(), b"c");
        assert_eq!(answer.transports, ["internal", "usb"]);
        // Another ID than the authenticator's.
        json["rawId"] = json!("AAAA");
        let parsed: RegistrationJson = serde_json::from_value(json).unwrap();
        assert!(matches!(parsed.check(&rp), Err(Rejected::Malformed)));

        let new = answer.registration;
        let stored = Stored {
            public_key: &new.public_key,
            alg: EDDSA,
            sign_count: 0,
        };
        let (client, data, sig) = auth.get(b"s", rp.id());
        let assertion = |handle: &[u8]| -> AssertionJson {
            serde_json::from_value(json!({
                "id": encode(&auth.credential_id),
                "rawId": encode(&auth.credential_id),
                "type": "public-key",
                "response": {
                    "clientDataJSON": encode(&client),
                    "authenticatorData": encode(&data),
                    "signature": encode(&sig),
                    "userHandle": encode(handle),
                },
            }))
            .unwrap()
        };
        let decoded = assertion(b"01USER").decode().unwrap();
        assert_eq!(decoded.credential_id, auth.credential_id);
        assert_eq!(decoded.check(&rp, "01USER", &stored), Ok(0));
        let other = assertion(b"01OTHER").decode().unwrap();
        assert_eq!(other.check(&rp, "01USER", &stored), Err(Rejected::Context));
        // Without a user handle: the options named no passkey, so it is required.
        let mut none = assertion(b"01USER").decode().unwrap();
        none.user_handle = None;
        assert_eq!(none.check(&rp, "01USER", &stored), Err(Rejected::Context));
    }

    #[test]
    fn providers_are_named_by_their_aaguid() {
        let google = [
            0xea, 0x9b, 0x8d, 0x66, 0x4d, 0x01, 0x1d, 0x21, 0x3c, 0xe4, 0xb6, 0xb4, 0x8c, 0xb5,
            0x75, 0xd4,
        ];
        assert_eq!(provider(&google), Some("Google Password Manager"));
        assert_eq!(provider(&[0; 16]), None);
        for (id, _) in PROVIDERS {
            assert_eq!(id.len(), 36, "{id}");
        }
    }

    #[test]
    fn challenges_are_valid_once_and_for_a_while() {
        let store = Ceremonies::default();
        let now = Instant::now();
        let challenge = store.start_at(Ceremony::SignIn, now).unwrap().unwrap();
        assert_eq!(store.take_at(&challenge, now), Some(Ceremony::SignIn));
        assert_eq!(store.take_at(&challenge, now), None);
        let late = store.start_at(Ceremony::SignIn, now).unwrap().unwrap();
        assert_eq!(store.take_at(&late, now + TIMEOUT), None);
        assert_eq!(store.take_at(b"short", now), None);
        let register = |mark| Ceremony::Register {
            user_id: "u1".into(),
            session_id: "s1".into(),
            password_changed_at: "t".into(),
            apps: Vec::new(),
            mark,
        };
        let mine = store.start_at(register(0), now).unwrap().unwrap();
        store.discard_user("u1");
        assert_eq!(store.take_at(&mine, now), None);

        // Checked before a reset, the challenge started after it (nothing
        // to discard then): its mark notices the reset.
        let mark = store.mark();
        store.discard_user("u1");
        let late = store.start_at(register(mark), now).unwrap().unwrap();
        assert!(store.take_at(&late, now).is_some());
        assert!(store.discarded_since("u1", mark));

        // Taken out before a reset: noticed before storing, however long
        // the storing takes and whatever else is reset meanwhile.
        let mark = store.mark();
        let taken = store.start_at(register(mark), now).unwrap().unwrap();
        assert!(store.take_at(&taken, now).is_some());
        assert!(!store.discarded_since("u1", mark));
        store.discard_user("u2");
        assert!(!store.discarded_since("u1", mark));
        store.discard_user("u1");
        for other in 0..10 {
            store.discard_user(&format!("other-{other}"));
        }
        assert!(store.discarded_since("u1", mark));
        assert!(!store.discarded_since("u1", store.mark()));
    }
}
