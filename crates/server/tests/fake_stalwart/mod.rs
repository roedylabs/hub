//! Mock of the Stalwart endpoints the system mails use (behaviour as in
//! Stalwart v1), on `127.0.0.1` with a random port: the JMAP session with
//! [`MAIL_USER`]/[`MAIL_PASSWORD`] (Basic) for an account with two
//! identities, and the API with `Identity/get`, `Mailbox/get`, `Email/set`
//! and `EmailSubmission/set`.
//!
//! Taken over from Roedy Mail (`crates/server/tests/fake_stalwart`), trimmed
//! to sending.

#![allow(dead_code, reason = "not every test file uses everything")]

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use tokio::{
    net::TcpListener,
    sync::{oneshot, watch},
};

/// Sending account with its app password (tests only).
pub const MAIL_USER: &str = "noreply@example.com";
pub const MAIL_PASSWORD: &str = "app-password-1";
/// ID of the account.
const ACCOUNT_ID: &str = "a1";

#[derive(Clone)]
struct Fake {
    base: String,
    started: Instant,
    mail: Arc<Mutex<MailState>>,
    hold: Arc<watch::Sender<Hold>>,
}

/// Mails held back on their way out ([`Server::hold_mail`]).
#[derive(Debug, Default, Clone, Copy)]
struct Hold {
    held: bool,
    /// Requests with a mail that wait.
    waiting: usize,
}

/// What happened in the account.
#[derive(Debug, Default, Clone)]
pub struct MailState {
    /// Mails in the account by ID.
    pub emails: BTreeMap<String, Value>,
    /// Sent mails (state at sending).
    pub submitted: Vec<Value>,
    /// Rejected sign-ins.
    pub failed_logins: usize,
    /// Signed-in requests to the `apiUrl` in order.
    pub calls: Vec<Call>,
    /// `EmailSubmission/set` rejects mails to this address
    /// ([`Server::reject_mail_to`]).
    reject_to: Option<String>,
    /// Mails rejected that way (state at the attempt).
    pub rejected: Vec<Value>,
    next_id: u32,
}

impl MailState {
    /// Number of signed-in requests to the `apiUrl`.
    pub fn requests(&self) -> usize {
        self.calls.len()
    }

    /// Sent mails to `to`.
    pub fn sent_to(&self, to: &str) -> Vec<&Value> {
        self.submitted
            .iter()
            .filter(|email| email["to"][0]["email"] == to)
            .collect()
    }

    /// Text part of a sent mail.
    pub fn text(email: &Value) -> String {
        email["bodyValues"]["text"]["value"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }
}

/// A signed-in request to the `apiUrl`: time since the server start and the
/// methods in it, so that an unexpected request shows its origin in a test's
/// message.
#[derive(Debug, Clone)]
pub struct Call {
    pub at: Duration,
    pub methods: Vec<String>,
}

pub struct Server {
    pub url: String,
    mail: Arc<Mutex<MailState>>,
    hold: Arc<watch::Sender<Hold>>,
    stop: Mutex<Option<oneshot::Sender<()>>>,
}

impl Server {
    pub async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mail = Arc::new(Mutex::new(MailState::default()));
        let hold = Arc::new(watch::channel(Hold::default()).0);
        let fake = Fake {
            base: url.clone(),
            started: Instant::now(),
            mail: mail.clone(),
            hold: hold.clone(),
        };
        let app = Router::new()
            .route("/.well-known/jmap", get(well_known))
            .route("/jmap/session", get(session))
            .route("/jmap/", post(api))
            .with_state(fake);
        let (stop, stopped) = oneshot::channel();
        tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    stopped.await.ok();
                })
                .await
                .unwrap();
        });
        Self {
            url,
            mail,
            hold,
            stop: Mutex::new(Some(stop)),
        }
    }

    /// Stops the server; afterwards it is no longer reachable.
    pub async fn stop(&self) {
        if let Some(stop) = self.stop.lock().unwrap().take() {
            stop.send(()).ok();
        }
        // Until the port is closed.
        while tokio::net::TcpStream::connect(self.url.trim_start_matches("http://"))
            .await
            .is_ok()
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// State of the account.
    pub fn mail(&self) -> MailState {
        self.mail.lock().unwrap().clone()
    }

    /// From now on rejects mails to `to` (`None`: send all again).
    pub fn reject_mail_to(&self, to: Option<&str>) {
        self.mail.lock().unwrap().reject_to = to.map(str::to_owned);
    }

    /// From now on a request that sends a mail waits, unanswered and before
    /// anything of it applies, until [`Server::release_mail`]: for what
    /// happens while a mail is on its way.
    pub fn hold_mail(&self) {
        self.hold.send_modify(|hold| hold.held = true);
    }

    /// Returns once a mail waits ([`Server::hold_mail`]).
    pub async fn mail_waits(&self) {
        self.hold
            .subscribe()
            .wait_for(|hold| hold.waiting > 0)
            .await
            .unwrap();
    }

    /// Lets the waiting mails go and holds none back any more.
    pub fn release_mail(&self) {
        self.hold.send_modify(|hold| hold.held = false);
    }
}

/// Whether the request signs in with [`MAIL_USER`] and [`MAIL_PASSWORD`];
/// counts rejected sign-ins.
fn signed_in(fake: &Fake, headers: &HeaderMap) -> bool {
    use base64::Engine as _;
    let basic = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{MAIL_USER}:{MAIL_PASSWORD}"))
    );
    let valid = headers
        .get(header::AUTHORIZATION)
        .is_some_and(|value| value == basic.as_str());
    if !valid {
        fake.mail.lock().unwrap().failed_logins += 1;
    }
    valid
}

/// Address where nobody answers: without root nobody can bind port 1, not
/// even a test running in parallel (a released random port could be
/// assigned again right away).
pub fn unreachable_url() -> String {
    "http://127.0.0.1:1".into()
}

async fn well_known() -> Response {
    (
        StatusCode::TEMPORARY_REDIRECT,
        [(header::LOCATION, "/jmap/session")],
    )
        .into_response()
}

async fn session(State(fake): State<Fake>, headers: HeaderMap) -> Response {
    if !signed_in(&fake, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let base = &fake.base;
    Json(json!({
        "capabilities": {
            "urn:ietf:params:jmap:core": { "maxSizeUpload": 50_000_000 },
            "urn:ietf:params:jmap:mail": {},
            "urn:ietf:params:jmap:submission": {},
        },
        "accounts": { ACCOUNT_ID: { "name": MAIL_USER, "isPersonal": true } },
        "primaryAccounts": {
            "urn:ietf:params:jmap:mail": ACCOUNT_ID,
            "urn:ietf:params:jmap:submission": ACCOUNT_ID,
        },
        "username": MAIL_USER,
        "apiUrl": format!("{base}/jmap/"),
        "downloadUrl": format!("{base}/jmap/download/{{accountId}}/{{blobId}}/{{name}}?accept={{type}}"),
        "uploadUrl": format!("{base}/jmap/upload/{{accountId}}/"),
        "eventSourceUrl": format!("{base}/jmap/eventsource/?types={{types}}&closeafter={{closeafter}}&ping={{ping}}"),
        "state": "0",
    }))
    .into_response()
}

/// Waits as long as mails are held back ([`Server::hold_mail`]).
async fn wait_while_held(hold: &watch::Sender<Hold>) {
    let mut state = hold.subscribe();
    if !state.borrow().held {
        return;
    }
    hold.send_modify(|hold| hold.waiting += 1);
    state.wait_for(|hold| !hold.held).await.ok();
    hold.send_modify(|hold| hold.waiting -= 1);
}

/// Two identities of the test account.
fn identities() -> Value {
    json!([
        { "id": "i1", "name": "Example Ltd", "email": MAIL_USER, "mayDelete": false },
        { "id": "i2", "name": "Example Support", "email": "support@example.com", "mayDelete": true },
    ])
}

/// `POST /jmap/`: method calls one after another, creation IDs (`#m`) apply
/// in the whole request (RFC 8620, 5.3).
async fn api(State(fake): State<Fake>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    if !signed_in(&fake, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let calls = body["methodCalls"].as_array().cloned().unwrap_or_default();
    if calls.iter().any(|call| call[0] == "EmailSubmission/set") {
        wait_while_held(&fake.hold).await;
    }
    let mut state = fake.mail.lock().unwrap();
    state.calls.push(Call {
        at: fake.started.elapsed(),
        methods: calls
            .iter()
            .map(|call| call[0].as_str().unwrap_or_default().to_owned())
            .collect(),
    });
    let mut created = HashMap::new();
    let mut responses = Vec::new();
    for call in calls {
        let (name, args, id) = (call[0].as_str().unwrap_or_default(), &call[1], &call[2]);
        if args["accountId"] != ACCOUNT_ID {
            responses.push(json!(["error", { "type": "accountNotFound" }, id]));
            continue;
        }
        match name {
            "Identity/get" => responses.push(json!([
                name,
                { "accountId": ACCOUNT_ID, "state": "1", "list": identities(), "notFound": [] },
                id,
            ])),
            "Mailbox/get" => responses.push(json!([
                name,
                {
                    "accountId": ACCOUNT_ID,
                    "state": "1",
                    "list": [
                        { "id": "inbox", "role": "inbox" },
                        { "id": "drafts", "role": "drafts" },
                        { "id": "archiv", "role": null },
                        { "id": "sent", "role": "sent" },
                    ],
                    "notFound": [],
                },
                id,
            ])),
            "Email/set" => {
                let result = email_set(&mut state, args, &mut created);
                responses.push(json!([name, result, id]));
            }
            "EmailSubmission/set" => {
                for response in submission_set(&mut state, args, &created) {
                    responses.push(json!([response.0, response.1, id]));
                }
            }
            _ => responses.push(json!(["error", { "type": "unknownMethod" }, id])),
        }
    }
    Json(json!({ "methodResponses": responses, "sessionState": "1" })).into_response()
}

fn email_set(
    state: &mut MailState,
    args: &Value,
    created_ids: &mut HashMap<String, String>,
) -> Value {
    let mut created = serde_json::Map::new();
    let mut not_created = serde_json::Map::new();
    for (key, email) in args["create"].as_object().cloned().unwrap_or_default() {
        let valid = email["mailboxIds"]
            .as_object()
            .is_some_and(|m| !m.is_empty())
            && email["bodyValues"].is_object();
        if !valid {
            not_created.insert(key, json!({ "type": "invalidProperties" }));
            continue;
        }
        state.next_id += 1;
        let id = format!("e{}", state.next_id);
        state.emails.insert(id.clone(), email);
        created.insert(key.clone(), json!({ "id": id, "blobId": format!("b{id}"), "threadId": format!("t{id}"), "size": 1000 }));
        created_ids.insert(key, id);
    }
    let mut updated = serde_json::Map::new();
    for (id, patch) in args["update"].as_object().cloned().unwrap_or_default() {
        if let Some(email) = state.emails.get_mut(&id) {
            apply_patch(email, &patch);
            updated.insert(id, Value::Null);
        }
    }
    let mut destroyed = Vec::new();
    for id in args["destroy"].as_array().cloned().unwrap_or_default() {
        if let Some(id) = id.as_str()
            && state.emails.remove(id).is_some()
        {
            destroyed.push(json!(id));
        }
    }
    json!({
        "accountId": ACCOUNT_ID,
        "newState": "2",
        "created": created,
        "notCreated": not_created,
        "updated": updated,
        "destroyed": destroyed,
    })
}

/// Patch per RFC 8620, 5.3 (`mailboxIds/<id>`, `keywords/<k>`).
fn apply_patch(email: &mut Value, patch: &Value) {
    for (path, value) in patch.as_object().cloned().unwrap_or_default() {
        let (property, key) = path.split_once('/').unwrap();
        let map = email[property].as_object_mut().unwrap();
        if value.is_null() {
            map.remove(key);
        } else {
            map.insert(key.to_owned(), value);
        }
    }
}

/// Like Stalwart: the identity must exist, `From` must match it; after
/// sending the implicit `Email/set` (RFC 8621, 7.5) with the same ID.
fn submission_set(
    state: &mut MailState,
    args: &Value,
    created_emails: &HashMap<String, String>,
) -> Vec<(&'static str, Value)> {
    let mut created = serde_json::Map::new();
    let mut not_created = serde_json::Map::new();
    let mut sent = HashMap::new();
    for (key, submission) in args["create"].as_object().cloned().unwrap_or_default() {
        let email_id = submission["emailId"].as_str().unwrap_or_default();
        let email_id = match email_id.strip_prefix('#') {
            Some(reference) => created_emails.get(reference).cloned(),
            None => Some(email_id.to_owned()),
        };
        let identity = identities()
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == submission["identityId"])
            .cloned();
        let (Some(email_id), Some(identity)) = (email_id, identity) else {
            not_created.insert(key, json!({ "type": "invalidProperties" }));
            continue;
        };
        let Some(email) = state.emails.get(&email_id).cloned() else {
            not_created.insert(
                key,
                json!({ "type": "invalidProperties", "description": "Email not found." }),
            );
            continue;
        };
        if email["from"][0]["email"] != identity["email"] {
            not_created.insert(key, json!({ "type": "forbiddenFrom" }));
            continue;
        }
        if state.reject_to.is_some()
            && email["to"][0]["email"].as_str() == state.reject_to.as_deref()
        {
            not_created.insert(
                key,
                json!({ "type": "forbiddenToSend", "description": "Rejected." }),
            );
            state.rejected.push(email);
            continue;
        }
        state.submitted.push(email);
        created.insert(
            key.clone(),
            json!({ "id": format!("s{email_id}"), "undoStatus": "final" }),
        );
        sent.insert(format!("#{key}"), email_id);
    }
    let mut responses = vec![(
        "EmailSubmission/set",
        json!({ "accountId": ACCOUNT_ID, "newState": "2", "created": created, "notCreated": not_created }),
    )];
    let mut update = serde_json::Map::new();
    for (reference, patch) in args["onSuccessUpdateEmail"]
        .as_object()
        .cloned()
        .unwrap_or_default()
    {
        if let Some(id) = sent.get(&reference) {
            update.insert(id.clone(), patch);
        }
    }
    let destroy: Vec<Value> = args["onSuccessDestroyEmail"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|reference| sent.get(reference.as_str()?))
        .map(|id| json!(id))
        .collect();
    if !update.is_empty() || !destroy.is_empty() {
        let args = json!({ "accountId": ACCOUNT_ID, "update": update, "destroy": destroy });
        responses.push(("Email/set", email_set(state, &args, &mut HashMap::new())));
    }
    responses
}
