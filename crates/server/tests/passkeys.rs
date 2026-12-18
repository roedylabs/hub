//! Passkeys via the API: adding one under Account › Security after password
//! (and code), signing in with it without password or code, its challenges
//! valid only once and only for their purpose, and removing it.

mod common;

use axum::http::{Method, StatusCode};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{Env, PASSWORD, code, env};
use ring::{
    rand::SystemRandom,
    signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair as _},
};
use roedy_hub_server::{
    auth::{
        challenge,
        policy::{self, MfaRequired},
        session,
    },
    db::{
        self,
        repo::{passkeys, users::Role},
    },
};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

const ORIGIN: &str = "https://app.example.com";
const RP_ID: &str = "app.example.com";

fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

fn unb64(value: &Value) -> Vec<u8> {
    URL_SAFE_NO_PAD.decode(value.as_str().unwrap()).unwrap()
}

/// CBOR head (RFC 8949) for lengths and small integers.
fn head(out: &mut Vec<u8>, major: u8, n: usize) {
    let major = major << 5;
    match n {
        0..=23 => out.push(major | u8::try_from(n).unwrap()),
        24..=255 => out.extend([major | 24, u8::try_from(n).unwrap()]),
        _ => {
            out.push(major | 25);
            out.extend(u16::try_from(n).unwrap().to_be_bytes());
        }
    }
}

fn int(out: &mut Vec<u8>, n: i64) {
    let (major, n) = if n >= 0 { (0, n) } else { (1, -1 - n) };
    head(out, major, usize::try_from(n).unwrap());
}

fn bytes(out: &mut Vec<u8>, b: &[u8]) {
    head(out, 2, b.len());
    out.extend(b);
}

fn text(out: &mut Vec<u8>, t: &str) {
    head(out, 3, t.len());
    out.extend(t.as_bytes());
}

/// A software authenticator with one ES256 passkey that counts its
/// signatures.
struct Authenticator {
    key: EcdsaKeyPair,
    credential_id: Vec<u8>,
    user_handle: Vec<u8>,
    sign_count: u32,
}

impl Authenticator {
    fn new() -> Self {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng)
            .unwrap();
        Self {
            key,
            credential_id: b"software-authenticator-1".to_vec(),
            user_handle: Vec::new(),
            sign_count: 1,
        }
    }

    fn auth_data(&self, attested: bool) -> Vec<u8> {
        let mut data = Sha256::digest(RP_ID.as_bytes()).to_vec();
        // UP, UV, BE, BS, and AT for a registration.
        data.push(0x01 | 0x04 | 0x08 | 0x10 | if attested { 0x40 } else { 0 });
        data.extend(self.sign_count.to_be_bytes());
        if attested {
            data.extend([0; 16]);
            data.extend(
                u16::try_from(self.credential_id.len())
                    .unwrap()
                    .to_be_bytes(),
            );
            data.extend(&self.credential_id);
            let point = self.key.public_key().as_ref();
            let mut key = Vec::new();
            head(&mut key, 5, 5);
            int(&mut key, 1);
            int(&mut key, 2);
            int(&mut key, 3);
            int(&mut key, -7);
            int(&mut key, -1);
            int(&mut key, 1);
            int(&mut key, -2);
            bytes(&mut key, &point[1..33]);
            int(&mut key, -3);
            bytes(&mut key, &point[33..]);
            data.extend(key);
        }
        data
    }

    fn client_data(kind: &str, options: &Value) -> Vec<u8> {
        let challenge = options["publicKey"]["challenge"].as_str().unwrap();
        json!({ "type": kind, "challenge": challenge, "origin": ORIGIN })
            .to_string()
            .into_bytes()
    }

    /// `navigator.credentials.create()` for `options`.
    fn create(&mut self, options: &Value) -> Value {
        let public_key = &options["publicKey"];
        assert_eq!(public_key["rp"]["id"], RP_ID);
        self.user_handle = unb64(&public_key["user"]["id"]);
        let client = Self::client_data("webauthn.create", options);
        let mut object = Vec::new();
        head(&mut object, 5, 3);
        text(&mut object, "fmt");
        text(&mut object, "none");
        text(&mut object, "attStmt");
        head(&mut object, 5, 0);
        text(&mut object, "authData");
        bytes(&mut object, &self.auth_data(true));
        json!({
            "id": b64(&self.credential_id),
            "rawId": b64(&self.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(&client),
                "attestationObject": b64(&object),
                "transports": ["internal", "hybrid"],
            },
            "authenticatorAttachment": "platform",
            "clientExtensionResults": { "credProps": { "rk": true } },
        })
    }

    /// `navigator.credentials.get()` for `options`.
    fn get(&mut self, options: &Value) -> Value {
        assert_eq!(options["publicKey"]["rpId"], RP_ID);
        self.sign_count += 1;
        let client = Self::client_data("webauthn.get", options);
        let data = self.auth_data(false);
        let message = [&data[..], &Sha256::digest(&client)].concat();
        let sig = self.key.sign(&SystemRandom::new(), &message).unwrap();
        json!({
            "id": b64(&self.credential_id),
            "rawId": b64(&self.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(&client),
                "authenticatorData": b64(&data),
                "signature": b64(sig.as_ref()),
                "userHandle": b64(&self.user_handle),
            },
        })
    }
}

/// Adds a passkey in `session`; returns the list after adding.
async fn add(env: &Env, session: &str, auth: &mut Authenticator, verify: Value) -> Value {
    let options = env
        .as_user(
            session,
            Method::POST,
            "/auth/passkeys/options",
            Some(verify),
        )
        .await;
    assert_eq!(options.status, StatusCode::OK, "{}", options.body);
    let credential = auth.create(&options.json());
    let added = env
        .as_user(
            session,
            Method::POST,
            "/auth/passkeys",
            Some(json!({ "credential": credential })),
        )
        .await;
    assert_eq!(added.status, StatusCode::OK, "{}", added.body);
    added.json()
}

async fn sign_in_options(env: &Env) -> Value {
    let reply = env
        .request(Method::POST, "/auth/passkey/options", None, &[])
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()
}

async fn sign_in(env: &Env, credential: &Value) -> common::Reply {
    env.request(
        Method::POST,
        "/auth/passkey",
        Some(json!({ "credential": credential })),
        &[],
    )
    .await
}

#[tokio::test]
async fn add_sign_in_and_remove() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    let mut auth = Authenticator::new();

    // Without the password no options.
    let wrong = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys/options",
            Some(json!({ "password": "wrong" })),
        )
        .await;
    assert_eq!(wrong.error(), "invalid_password");

    let list = add(&env, &session, &mut auth, json!({ "password": PASSWORD })).await;
    let passkey = &list["passkeys"][0];
    assert_eq!(passkey["name"], "Firefox on Linux");
    assert_eq!(passkey["synced"], true);
    assert_eq!(passkey["provider"], Value::Null);
    assert_eq!(auth.user_handle, id.as_bytes());
    let passkey_id = passkey["id"].as_str().unwrap().to_owned();
    env.wait_for_audit("auth.passkey_add", 1).await;

    // The same authenticator again: excluded by the options, refused here.
    let options = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys/options",
            Some(json!({ "password": PASSWORD })),
        )
        .await
        .json();
    assert_eq!(
        options["publicKey"]["excludeCredentials"][0]["id"],
        b64(&auth.credential_id)
    );
    let again = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys",
            Some(json!({ "credential": auth.create(&options) })),
        )
        .await;
    assert_eq!(
        (again.status, again.error().as_str()),
        (StatusCode::CONFLICT, "passkey_exists")
    );

    // Signed in without password or code.
    let options = sign_in_options(&env).await;
    assert_eq!(options["publicKey"]["allowCredentials"], json!([]));
    let credential = auth.get(&options);
    let reply = sign_in(&env, &credential).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["id"], id);
    assert!(reply.cookie(session::COOKIE).is_some());
    env.wait_for_audit("auth.login", 2).await;
    let used = env
        .as_user(&session, Method::GET, "/auth/passkeys", None)
        .await
        .json();
    assert!(used["passkeys"][0]["last_used_at"].is_string());

    // The same answer again: its challenge is used up.
    let replay = sign_in(&env, &credential).await;
    assert_eq!(replay.error(), "passkey_invalid");

    // Removed with the password; afterwards it is unknown.
    let removed = env
        .as_user(
            &session,
            Method::DELETE,
            &format!("/auth/passkeys/{passkey_id}"),
            Some(json!({ "password": PASSWORD })),
        )
        .await;
    assert_eq!(removed.status, StatusCode::OK, "{}", removed.body);
    assert_eq!(removed.json()["passkeys"], json!([]));
    let options = sign_in_options(&env).await;
    let unknown = sign_in(&env, &auth.get(&options)).await;
    assert_eq!(
        (unknown.status, unknown.error().as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, "passkey_unknown")
    );
    let actions = env.audit_actions().await;
    assert!(
        actions.contains(&"auth.passkey_remove".to_owned()),
        "{actions:?}"
    );

    // The own log has both, with the passkey's name and the browser.
    let log = env
        .as_user(&session, Method::GET, "/auth/log", None)
        .await
        .json();
    let entries: Vec<&Value> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entry| entry["action"].as_str().unwrap().contains("passkey"))
        .collect();
    let actions: Vec<&Value> = entries.iter().map(|entry| &entry["action"]).collect();
    assert_eq!(actions, ["auth.passkey_remove", "auth.passkey_add"]);
    for entry in entries {
        assert_eq!(entry["cat"], "sec");
        assert_eq!(entry["details"], json!({ "name": "Firefox on Linux" }));
        assert_eq!(entry["device"]["label"], "Firefox on Linux");
    }
}

#[tokio::test]
async fn with_an_authenticator_app_adding_needs_its_code_signing_in_does_not() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let id = env.add_user("eva@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let login = env
        .login_with_code("eva@example.com", &code(&secret, 0))
        .await;
    assert_eq!(login.status, StatusCode::OK, "{}", login.body);
    let session = login.cookie(session::COOKIE).unwrap();
    let mut auth = Authenticator::new();

    let without = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys/options",
            Some(json!({ "password": PASSWORD })),
        )
        .await;
    assert_eq!(
        without.json()["fields"]["code"]["code"],
        "required",
        "{}",
        without.body
    );
    add(
        &env,
        &session,
        &mut auth,
        json!({ "password": PASSWORD, "code": code(&secret, 1) }),
    )
    .await;

    let options = sign_in_options(&env).await;
    let reply = sign_in(&env, &auth.get(&options)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["status"], "ok");
    assert_eq!(reply.json()["user"]["id"], id);
}

#[tokio::test]
async fn challenges_serve_only_their_purpose() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    let other = env.session_for("max@example.com").await;
    let mut auth = Authenticator::new();

    // A sign-in's challenge does not register a passkey ...
    let options = sign_in_options(&env).await;
    let mut wrong = auth.create(&json!({
        "publicKey": {
            "challenge": options["publicKey"]["challenge"],
            "rp": { "id": RP_ID },
            "user": { "id": b64(b"x") },
        }
    }));
    let reply = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys",
            Some(json!({ "credential": wrong })),
        )
        .await;
    assert_eq!(reply.error(), "passkey_invalid");

    // ... nor does another session's registration.
    let options = env
        .as_user(
            &other,
            Method::POST,
            "/auth/passkeys/options",
            Some(json!({ "password": PASSWORD })),
        )
        .await
        .json();
    wrong = auth.create(&options);
    let reply = env
        .as_user(
            &session,
            Method::POST,
            "/auth/passkeys",
            Some(json!({ "credential": wrong })),
        )
        .await;
    assert_eq!(reply.error(), "passkey_invalid");
    assert_eq!(env.count("passkeys").await, 0);

    // A tampered answer of a registered passkey is refused and logged.
    add(&env, &session, &mut auth, json!({ "password": PASSWORD })).await;
    let options = sign_in_options(&env).await;
    let mut credential = auth.get(&options);
    credential["response"]["signature"] = json!("AAAA");
    assert_eq!(sign_in(&env, &credential).await.error(), "passkey_invalid");
    env.wait_for_audit("auth.login_failed", 1).await;
}

#[tokio::test]
async fn a_suspended_account_is_told_so_after_the_right_passkey() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    let mut auth = Authenticator::new();
    add(&env, &session, &mut auth, json!({ "password": PASSWORD })).await;
    env.sql(|c| c.execute("UPDATE users SET status = 'locked'", []))
        .await;
    let sessions = env.count("sessions").await;

    // A tampered answer tells nothing about the account: as for any other.
    let options = sign_in_options(&env).await;
    let mut wrong = auth.get(&options);
    wrong["response"]["signature"] = json!("AAAA");
    let reply = sign_in(&env, &wrong).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json(), json!({ "error": "passkey_invalid" }));
    assert!(reply.set_cookies().is_empty());
    env.wait_for_audit("auth.login_failed", 1).await;

    // The right passkey: told so, without a session.
    let options = sign_in_options(&env).await;
    let reply = sign_in(&env, &auth.get(&options)).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.json(), json!({ "error": "account_suspended" }));
    assert!(reply.set_cookies().is_empty());
    env.wait_for_audit("auth.login_failed", 2).await;
    assert_eq!(env.count("sessions").await, sessions);
    let rows: Vec<(String, String)> = env
        .sql(|c| {
            c.prepare(
                "SELECT target, details FROM audit_log WHERE action = 'auth.login_failed' ORDER BY id",
            )?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .await;
    assert_eq!(
        rows,
        [
            (id.clone(), r#"{"reason":"passkey"}"#.to_owned()),
            (id, r#"{"reason":"locked"}"#.to_owned()),
        ]
    );

    // Active again, the passkey signs in.
    env.sql(|c| c.execute("UPDATE users SET status = 'active'", []))
        .await;
    let options = sign_in_options(&env).await;
    let reply = sign_in(&env, &auth.get(&options)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(reply.cookie(session::COOKIE).is_some());
}

#[tokio::test]
async fn a_passkey_does_not_count_where_an_app_is_required() {
    let env = env().await;
    let mut accounts = Vec::new();
    for (login, removed) in [("max@example.com", false), ("eva@example.com", true)] {
        let id = env.add_user(login, Role::User).await;
        let session = env.session_for(login).await;
        let mut auth = Authenticator::new();
        auth.credential_id = format!("passkey-of-{login}").into_bytes();
        add(&env, &session, &mut auth, json!({ "password": PASSWORD })).await;
        accounts.push((id, auth, removed));
    }
    db::call(&env.state.db, |c| policy::store(c, MfaRequired::All))
        .await
        .unwrap();
    // As after the password: set up the app first, no session yet. The
    // setup completes only while the passkey still exists.
    for (id, mut auth, removed) in accounts {
        let options = sign_in_options(&env).await;
        let reply = sign_in(&env, &auth.get(&options)).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        assert_eq!(reply.json(), json!({ "status": "totp_setup_required" }));
        assert!(reply.cookie(session::COOKIE).is_none());
        let step = reply.cookie(challenge::COOKIE).unwrap();
        let post = |path: &'static str, body: Option<Value>| {
            let step = step.clone();
            let env = &env;
            async move {
                env.request(Method::POST, path, body, &[(challenge::COOKIE, &step)])
                    .await
            }
        };
        let key = post("/auth/totp/setup", None).await;
        assert_eq!(key.status, StatusCode::OK, "{}", key.body);
        let device = key.json()["id"].as_str().unwrap().to_owned();
        let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
            .unwrap()
            .to_vec();
        if removed {
            db::call(&env.state.db, move |c| Ok(passkeys::delete_all(c, &id)?))
                .await
                .unwrap();
        }
        let reply = post(
            "/auth/totp/setup/verify",
            Some(json!({ "id": device, "code": code(&secret, 0) })),
        )
        .await;
        if removed {
            assert_eq!(reply.error(), "login_expired", "{}", reply.body);
            assert!(reply.cookie(session::COOKIE).is_none());
        } else {
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
            assert!(reply.cookie(session::COOKIE).is_some());
        }
    }
}

#[tokio::test]
async fn a_registration_ends_with_a_reset_of_the_second_factor() {
    let env = env().await;
    env.add_user("admin@example.com", Role::Admin).await;
    let admin = env.session_for("admin@example.com").await;
    let id = env.add_user("eva@example.com", Role::User).await;
    let session = env.session_for("eva@example.com").await;
    let mut auth = Authenticator::new();
    let (env, session) = (&env, &session);
    let options = || async move {
        let reply = env
            .as_user(
                session,
                Method::POST,
                "/auth/passkeys/options",
                Some(json!({ "password": PASSWORD })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        reply.json()
    };
    let store = |credential: Value| async move {
        env.as_user(
            session,
            Method::POST,
            "/auth/passkeys",
            Some(json!({ "credential": credential })),
        )
        .await
    };

    // Checked without an app, one set up meanwhile: its code is needed.
    let before_app = options().await;
    env.add_device(&id, "Phone").await;
    let reply = store(auth.create(&before_app)).await;
    assert_eq!(
        reply.json()["fields"]["code"]["code"],
        "required",
        "{}",
        reply.body
    );

    // Checked without an app, one set up and the second factor reset by an
    // administrator: the registration does not apply any more.
    db::call(&env.state.db, {
        let id = id.clone();
        move |c| Ok(c.execute("DELETE FROM totp_devices WHERE user_id = ?1", [&id])?)
    })
    .await
    .unwrap();
    let before_reset = options().await;
    env.add_device(&id, "Phone").await;
    let reset = env
        .as_user(
            &admin,
            Method::POST,
            &format!("/users/{id}/reset-mfa"),
            None,
        )
        .await;
    assert_eq!(reset.status, StatusCode::OK, "{}", reset.body);
    let reply = store(auth.create(&before_reset)).await;
    assert_eq!(reply.error(), "passkey_invalid", "{}", reply.body);
    assert_eq!(env.count("passkeys").await, 0);
}
