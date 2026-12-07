//! Intermediate sign-in step: after the correct password
//! of an account with multi-factor there is no session yet, only a
//! short-lived intermediate state in memory. The browser keeps its
//! token in the cookie `__Host-roedy_hub_mfa`; `auth/totp` and `auth/recovery`
//! complete the sign-in with it.
//!
//! To check a code, the intermediate step is taken out
//! ([`Challenges::claim`]): a concurrent request then does not find it
//! and cannot use up a second code. If the check ends without
//! sign-in (wrong code, rate limit), [`Claim`] puts it back when
//! dropped.
//!
//! An account the organization requires multi-factor for that has no
//! authenticator app gets a setup step instead ([`Challenge::setup`]):
//! `auth/totp/setup` creates the key with it (no session yet), and
//! `auth/totp/setup/verify` adds the app and completes the sign-in. It
//! lives longer ([`SETUP_TTL`]), as scanning a code and typing a name takes
//! a while.
//!
//! The setup step's answer carries the recovery codes once. If it gets lost
//! (the browser gave up waiting, the body broke off), the same request again
//! – the same key and code, with the step's cookie or the session it started –
//! gets the same answer for [`REPLAY_TTL`] ([`Challenges::replay`]); one that
//! arrives while the first is still being checked waits for it. Nothing new
//! is created: the codes and the session's cookie are kept in memory only
//! for this, never logged, and dropped when they expire (a timer, not the
//! next sign-in), with the user's steps ([`Challenges::discard_user`]) or
//! once the codes are confirmed ([`Challenges::forget_session`]). The
//! session the answer carries stays restricted until then
//! (`sessions::restrict`), the repeat changes nothing about that.
//!
//! After a restart the intermediate states are gone – the password then
//! has to be entered again.
//!
//! Taken over from Roedy Mail (`crates/server/src/auth/challenge.rs`) with the cookie
//! `__Host-roedy_hub_mfa`.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError, Weak},
    time::{Duration, Instant},
};

use axum::http::{HeaderMap, HeaderValue};
use sha2::{Digest as _, Sha256};
use tokio::{runtime::Handle, sync::watch};

use super::session::{self, AuthUser, Token};

/// Cookie with the token of the intermediate step.
pub const COOKIE: &str = "__Host-roedy_hub_mfa";
/// How long an intermediate step is valid.
pub const TTL: Duration = Duration::from_secs(5 * 60);
/// How long a setup step is valid (the longest of all steps).
pub const SETUP_TTL: Duration = Duration::from_secs(15 * 60);
/// How long the answer of a completed setup step can be fetched again.
pub const REPLAY_TTL: Duration = Duration::from_secs(5 * 60);
/// How long a repeat waits for the check of the same step that is still
/// running.
pub const REPLAY_WAIT: Duration = Duration::from_secs(30);

/// What is settled after the password.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Challenge {
    pub user_id: String,
    /// "Stay signed in" from the first step.
    pub remember: bool,
    /// If the password changes in the meantime, the intermediate step is invalid.
    pub password_changed_at: String,
    /// The account has to set up an authenticator app first (the
    /// organization requires multi-factor); only the setup accepts it.
    pub setup: bool,
    /// The passkey the sign-in began with (ID): removed meanwhile, the setup
    /// starts no session.
    pub passkey: Option<String>,
}

impl Challenge {
    /// How long the step is valid.
    pub fn ttl(&self) -> Duration {
        if self.setup { SETUP_TTL } else { TTL }
    }
}

/// The answer of a completed setup step (`auth/totp/setup/verify`), kept for
/// the same request again whose answer got lost. No `Debug`: the codes and
/// the cookie never go into a log.
#[derive(Clone)]
pub struct Replay {
    /// Signed in, with the session the step started (it is found by it too:
    /// the cookie can arrive without the body).
    pub user: AuthUser,
    /// The cookie of the new session (`None`: the session was renewed).
    pub cookie: Option<HeaderValue>,
    pub codes: Vec<String>,
    /// [`proof`] of the request.
    proof: [u8; 32],
}

impl Replay {
    pub fn new(
        user: AuthUser,
        cookie: Option<HeaderValue>,
        codes: Vec<String>,
        proof: [u8; 32],
    ) -> Self {
        Self {
            user,
            cookie,
            codes,
            proof,
        }
    }
}

/// What makes a repeat the same request: the key's ID and the code (as
/// checked), hashed.
pub fn proof(key_id: &str, code: &str) -> [u8; 32] {
    Sha256::new()
        .chain_update(key_id.as_bytes())
        .chain_update(b"\0")
        .chain_update(code.as_bytes())
        .finalize()
        .into()
}

#[derive(Default)]
struct Entries {
    open: HashMap<[u8; 32], (Challenge, Instant)>,
    /// Steps being checked: their number and what tells a waiting repeat
    /// that the check is over ([`Running`]).
    running: HashMap<[u8; 32], (u64, watch::Receiver<()>)>,
    /// Numbers the checks in `running`.
    runs: u64,
    /// Answers of completed setup steps ([`Replay`]) until they expire.
    done: HashMap<[u8; 32], (Replay, Instant)>,
    /// Discard counter; [`Claim`] remembers its value when
    /// taken out. It is only read and incremented under the lock, so
    /// the order does not depend on clocks of different threads.
    discards: u64,
    /// Users whose intermediate steps were discarded: counter value
    /// and time (for cleanup). An intermediate step that is being checked
    /// does not come back afterwards.
    discarded: HashMap<String, (u64, Instant)>,
}

#[derive(Default)]
pub struct Challenges {
    inner: Mutex<Entries>,
}

impl Challenges {
    /// Creates an intermediate step; the result is the `Set-Cookie`.
    pub fn start(&self, challenge: Challenge) -> anyhow::Result<HeaderValue> {
        self.start_at(challenge, Instant::now())
    }

    fn start_at(&self, challenge: Challenge, now: Instant) -> anyhow::Result<HeaderValue> {
        let token = Token::generate()?;
        let ttl = challenge.ttl();
        let mut inner = self.lock();
        inner.open.retain(|_, (_, expires)| *expires > now);
        inner.done.retain(|_, (_, expires)| *expires > now);
        inner.open.insert(token.hash(), (challenge, now + ttl));
        Ok(token.cookie_named(COOKIE, Some(ttl)))
    }

    /// The valid intermediate step for the request's cookie, left in place
    /// (the setup's key is created with it; only its confirmation takes it
    /// out).
    pub fn peek(&self, headers: &HeaderMap) -> Option<Challenge> {
        self.peek_at(headers, Instant::now())
    }

    fn peek_at(&self, headers: &HeaderMap, now: Instant) -> Option<Challenge> {
        let hash = token_hash(headers)?;
        let inner = self.lock();
        inner
            .open
            .get(&hash)
            .filter(|(_, expires)| *expires > now)
            .map(|(challenge, _)| challenge.clone())
    }

    /// Takes out the valid intermediate step for the request's cookie.
    pub fn claim(self: &Arc<Self>, headers: &HeaderMap) -> Option<Claim> {
        self.claim_at(headers, Instant::now())
    }

    fn claim_at(self: &Arc<Self>, headers: &HeaderMap, now: Instant) -> Option<Claim> {
        let hash = token_hash(headers)?;
        let mut inner = self.lock();
        let (challenge, expires) = inner
            .open
            .remove(&hash)
            .filter(|(_, expires)| *expires > now)?;
        let discards = inner.discards;
        inner.runs += 1;
        let run = inner.runs;
        let (done, waiting) = watch::channel(());
        inner.running.insert(hash, (run, waiting));
        drop(inner);
        let running = Running {
            store: self.clone(),
            hash,
            run,
            _done: done,
        };
        Some(Claim {
            store: self.clone(),
            hash,
            entry: Some((challenge, expires)),
            discards,
            running: Some(running),
            runtime: Handle::try_current().ok(),
        })
    }

    /// The kept answer of the setup step for the same request again: by
    /// the step's cookie or by the session it started (`session_id`), with
    /// the same [`proof`]. A check of the step that is still running is
    /// waited for (at most [`REPLAY_WAIT`]). `None`: nothing kept for it –
    /// the request goes the usual way.
    pub async fn replay(
        &self,
        headers: &HeaderMap,
        session_id: Option<&str>,
        proof: [u8; 32],
    ) -> Option<Replay> {
        let hash = token_hash(headers);
        let waiting = {
            let inner = self.lock();
            if let Some(found) = inner.kept(hash.as_ref(), session_id, Instant::now()) {
                return (found.proof == proof).then(|| found.clone());
            }
            hash.and_then(|hash| inner.running.get(&hash).map(|(_, rx)| rx.clone()))
        };
        let mut waiting = waiting?;
        // Over when the check's sender goes; nothing is ever sent.
        let _ = tokio::time::timeout(REPLAY_WAIT, waiting.changed()).await;
        let inner = self.lock();
        inner
            .kept(hash.as_ref(), session_id, Instant::now())
            .filter(|found| found.proof == proof)
            .cloned()
    }

    /// Discards all intermediate steps of the user (multi-factor
    /// reset, locked, removed): otherwise one would be valid again as soon as
    /// the person confirms a new app within the five minutes.
    pub fn discard_user(&self, user_id: &str) {
        self.discard_user_at(user_id, Instant::now());
    }

    fn discard_user_at(&self, user_id: &str, now: Instant) {
        let mut inner = self.lock();
        inner
            .open
            .retain(|_, (challenge, _)| challenge.user_id != user_id);
        inner
            .done
            .retain(|_, (replay, _)| replay.user.id != user_id);
        // The note need not be older than the longest intermediate step:
        // whatever came back after that has expired anyway.
        inner.discarded.retain(|_, (_, at)| *at + SETUP_TTL > now);
        inner.discards += 1;
        let discards = inner.discards;
        inner.discarded.insert(user_id.to_owned(), (discards, now));
    }

    /// Drops the kept answer of the setup step that started this session:
    /// its recovery codes were confirmed, nobody asks for them again.
    pub fn forget_session(&self, session_id: &str) {
        self.lock()
            .done
            .retain(|_, (replay, _)| replay.user.session_id != session_id);
    }

    /// Drops the kept answers that have expired.
    fn forget_expired(&self, now: Instant) {
        self.lock().done.retain(|_, (_, expires)| *expires > now);
    }

    fn lock(&self) -> MutexGuard<'_, Entries> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Entries {
    /// The unexpired answer kept for the step's cookie or its session.
    fn kept(
        &self,
        hash: Option<&[u8; 32]>,
        session_id: Option<&str>,
        now: Instant,
    ) -> Option<&Replay> {
        let by_hash = hash.and_then(|hash| self.done.get(hash));
        let by_session = || {
            session_id.and_then(|sid| {
                self.done
                    .values()
                    .find(|(replay, _)| replay.user.session_id == sid)
            })
        };
        by_hash
            .or_else(by_session)
            .filter(|(_, expires)| *expires > now)
            .map(|(replay, _)| replay)
    }
}

/// A step being checked; when it goes (the step put back, or the ticket
/// dropped after the session), repeats waiting for it look again.
struct Running {
    store: Arc<Challenges>,
    hash: [u8; 32],
    run: u64,
    _done: watch::Sender<()>,
}

impl Drop for Running {
    fn drop(&mut self) {
        let mut inner = self.store.lock();
        // Only its own: the step may be checked anew already.
        if inner
            .running
            .get(&self.hash)
            .is_some_and(|(run, _)| *run == self.run)
        {
            inner.running.remove(&self.hash);
        }
    }
}

/// An intermediate step that was taken out. Without [`Claim::consume`] it
/// comes back with its previous expiry when dropped.
pub struct Claim {
    store: Arc<Challenges>,
    hash: [u8; 32],
    entry: Option<(Challenge, Instant)>,
    /// Value of [`Entries::discards`] when taken out.
    discards: u64,
    /// Goes on to the [`Ticket`] with `consume`.
    running: Option<Running>,
    /// Where the [`Ticket`] sets the timer of a kept answer: the request's
    /// runtime, as the answer is kept on the database thread.
    runtime: Option<Handle>,
}

impl Claim {
    pub fn challenge(&self) -> &Challenge {
        &self.entry.as_ref().expect("present until consume").0
    }

    /// Ends the intermediate step (signed in or no longer valid); the
    /// [`Ticket`] tells later whether it was discarded meanwhile.
    pub fn consume(mut self) -> (Challenge, Ticket) {
        let (challenge, expires) = self.entry.take().expect("present until consume");
        let ticket = Ticket {
            store: self.store.clone(),
            hash: self.hash,
            user_id: challenge.user_id.clone(),
            discards: self.discards,
            expires,
            _running: self.running.take(),
            runtime: self.runtime.take(),
        };
        (challenge, ticket)
    }
}

/// What remains of a consumed intermediate step: whether the user's steps
/// were discarded since it was taken out (locked, removed, second factor
/// reset). The sign-in checks it in the transaction that starts the session;
/// discarding happens on the same database thread right after the commit of
/// such a change, so either the session exists before the change (and the
/// change ends it) or the check sees the discard.
///
/// The step's expiry stays with it: discard notes live for [`SETUP_TTL`] after
/// the discard, which is at least as long as the step was valid, so the
/// note can only be gone once the step has expired – and an expired ticket
/// counts as spent.
///
/// While it lives, a repeat of the step waits for it ([`Challenges::replay`]).
pub struct Ticket {
    store: Arc<Challenges>,
    hash: [u8; 32],
    user_id: String,
    discards: u64,
    expires: Instant,
    _running: Option<Running>,
    runtime: Option<Handle>,
}

impl Ticket {
    /// Whether the step may no longer start a session: discarded since it
    /// was taken out, or expired.
    pub fn spent(&self) -> bool {
        self.spent_at(Instant::now())
    }

    fn spent_at(&self, now: Instant) -> bool {
        now >= self.expires || self.discarded(&self.store.lock())
    }

    fn discarded(&self, inner: &Entries) -> bool {
        inner
            .discarded
            .get(&self.user_id)
            .is_some_and(|(n, _)| *n > self.discards)
    }

    /// Keeps the answer of the completed setup step for [`REPLAY_TTL`]
    /// (on the database thread right after the session's commit, like
    /// discarding) – unless the user's steps were discarded meanwhile. A
    /// timer drops it when it expires, so the codes do not stay in memory
    /// until the next sign-in.
    pub fn keep(&self, replay: Replay) {
        self.keep_at(replay, Instant::now());
    }

    fn keep_at(&self, replay: Replay, now: Instant) {
        let mut inner = self.store.lock();
        if self.discarded(&inner) {
            return;
        }
        inner.done.retain(|_, (_, expires)| *expires > now);
        let expires = now + REPLAY_TTL;
        inner.done.insert(self.hash, (replay, expires));
        drop(inner);
        if let Some(runtime) = &self.runtime {
            let store: Weak<Challenges> = Arc::downgrade(&self.store);
            runtime.spawn(async move {
                tokio::time::sleep_until(expires.into()).await;
                if let Some(store) = store.upgrade() {
                    store.forget_expired(Instant::now());
                }
            });
        }
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        if let Some(entry) = self.entry.take() {
            let mut inner = self.store.lock();
            let discarded = inner
                .discarded
                .get(&entry.0.user_id)
                .is_some_and(|(n, _)| *n > self.discards);
            if !discarded {
                inner.open.insert(self.hash, entry);
            }
        }
    }
}

fn token_hash(headers: &HeaderMap) -> Option<[u8; 32]> {
    session::named_cookie(headers, COOKIE)
        .and_then(Token::parse)
        .map(|token| token.hash())
}

/// `Set-Cookie` that deletes the intermediate step in the browser.
pub fn clear_cookie() -> HeaderValue {
    session::clear_named_cookie(COOKIE)
}

#[cfg(test)]
mod tests {
    use axum::http::header;

    use super::*;

    fn challenge() -> Challenge {
        Challenge {
            user_id: "u1".into(),
            remember: false,
            password_changed_at: "2026-10-24T10:00:00.000Z".into(),
            setup: false,
            passkey: None,
        }
    }

    /// Request headers with the cookie from `Set-Cookie`.
    fn request_with(set_cookie: &HeaderValue) -> HeaderMap {
        let pair = set_cookie.to_str().unwrap().split(';').next().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, HeaderValue::from_str(pair).unwrap());
        headers
    }

    #[test]
    fn cookie_has_host_prefix_and_short_lifetime() {
        let store = Challenges::default();
        let cookie = store.start(challenge()).unwrap();
        let text = cookie.to_str().unwrap();
        assert!(text.starts_with("__Host-roedy_hub_mfa="), "{text}");
        assert!(text.ends_with("; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax"));
        assert_eq!(
            clear_cookie().to_str().unwrap(),
            "__Host-roedy_hub_mfa=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax"
        );
    }

    #[test]
    fn claims_once_and_returns_unless_consumed() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(challenge()).unwrap());
        let claim = store.claim(&headers).unwrap();
        assert_eq!(claim.challenge(), &challenge());
        // During the check a second request finds nothing.
        assert!(store.claim(&headers).is_none());
        drop(claim);
        // Put back (wrong code): available again.
        let claim = store.claim(&headers).unwrap();
        let (taken, ticket) = claim.consume();
        assert_eq!(taken, challenge());
        assert!(!ticket.spent());
        assert!(store.claim(&headers).is_none());
        assert!(store.claim(&HeaderMap::new()).is_none());
    }

    /// A step whose code was already checked: if the user's steps are
    /// discarded before the session starts, the ticket says so – also after
    /// an unlock, which discards nothing.
    #[test]
    fn ticket_sees_a_discard_during_the_check() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(challenge()).unwrap());
        let claim = store.claim(&headers).unwrap();
        store.discard_user("u1");
        let (_, ticket) = claim.consume();
        assert!(ticket.spent());
        // Another user's discard does not count.
        let headers = request_with(&store.start(challenge()).unwrap());
        let claim = store.claim(&headers).unwrap();
        store.discard_user("u2");
        let (_, ticket) = claim.consume();
        assert!(!ticket.spent());
        // Once the step has expired the ticket is spent, whether or not a
        // discard note is still there.
        assert!(ticket.spent_at(ticket.expires));
        assert!(!ticket.spent_at(ticket.expires - Duration::from_secs(1)));
    }

    /// The discard note of a user can be pruned by a later discard of
    /// another user; by then the ticket of the discarded step has expired, so
    /// it stays spent.
    #[test]
    fn ticket_stays_spent_after_its_note_is_pruned() {
        let store = Arc::new(Challenges::default());
        let t0 = Instant::now();
        let headers = request_with(&store.start_at(challenge(), t0).unwrap());
        let claim = store
            .claim_at(&headers, t0 + Duration::from_secs(1))
            .unwrap();
        let discarded_at = t0 + Duration::from_secs(2);
        store.discard_user_at("u1", discarded_at);
        let (_, ticket) = claim.consume();
        assert!(ticket.spent_at(discarded_at));
        // Another discard after the note's lifetime prunes the note …
        let later = discarded_at + SETUP_TTL + Duration::from_secs(1);
        store.discard_user_at("u2", later);
        assert!(!store.lock().discarded.contains_key("u1"));
        // … but the step expired before that.
        assert!(ticket.expires <= later);
        assert!(ticket.spent_at(later));
    }

    /// A setup step lives longer, and looking at it leaves it in place.
    #[test]
    fn setup_steps_last_longer_and_can_be_peeked() {
        let store = Arc::new(Challenges::default());
        let start = Instant::now();
        let setup = Challenge {
            setup: true,
            ..challenge()
        };
        let cookie = store.start_at(setup.clone(), start).unwrap();
        assert!(cookie.to_str().unwrap().contains("; Max-Age=900;"));
        let headers = request_with(&cookie);
        assert_eq!(store.peek_at(&headers, start + TTL), Some(setup.clone()));
        assert_eq!(store.peek_at(&headers, start + TTL), Some(setup));
        assert!(store.claim_at(&headers, start + TTL).is_some());
        assert!(store.peek_at(&headers, start + SETUP_TTL).is_none());
        assert!(store.peek(&HeaderMap::new()).is_none());
    }

    fn setup() -> Challenge {
        Challenge {
            setup: true,
            ..challenge()
        }
    }

    /// The kept answer of a step that started session `sid`.
    fn kept(sid: &str) -> Replay {
        let user = AuthUser {
            id: "u1".into(),
            email: "max@example.com".into(),
            display_name: "Max".into(),
            role: crate::db::repo::users::Role::User,
            session_id: sid.into(),
            auth_time: 0,
        };
        let cookie = HeaderValue::from_static("__Host-roedy_hub_session=x");
        Replay::new(
            user,
            Some(cookie),
            vec!["AAAA-BBBB".into()],
            proof("k", "123456"),
        )
    }

    /// A repeat during the check waits for it and gets its answer; then by
    /// the cookie or the session, only with the same proof, until the user's
    /// steps are discarded.
    #[tokio::test]
    async fn a_repeat_waits_for_the_running_check() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(setup()).unwrap());
        let same = proof("k", "123456");
        assert!(
            store.replay(&headers, None, same).await.is_none(),
            "nothing yet"
        );
        let claim = store.claim(&headers).unwrap();
        let waiting = {
            let (store, headers) = (store.clone(), headers.clone());
            tokio::spawn(async move { store.replay(&headers, None, same).await })
        };
        tokio::task::yield_now().await;
        let (_, ticket) = claim.consume();
        ticket.keep(kept("s1"));
        assert!(!waiting.is_finished(), "until the ticket goes");
        drop(ticket);
        let got = waiting.await.unwrap().unwrap();
        assert_eq!(got.codes, ["AAAA-BBBB"]);
        assert_eq!(got.user.session_id, "s1");
        assert!(store.lock().running.is_empty());

        let none = HeaderMap::new();
        assert!(store.replay(&none, Some("s1"), same).await.is_some());
        assert!(store.replay(&none, Some("s2"), same).await.is_none());
        assert!(store.replay(&none, None, same).await.is_none());
        let other = proof("k", "654321");
        assert!(store.replay(&headers, None, other).await.is_none());
        assert!(
            store
                .replay(&none, Some("s1"), proof("k2", "123456"))
                .await
                .is_none()
        );
        store.discard_user("u2");
        assert!(store.replay(&headers, None, same).await.is_some());
        store.discard_user("u1");
        assert!(store.replay(&headers, None, same).await.is_none());
        assert!(store.replay(&none, Some("s1"), same).await.is_none());
    }

    /// A check that ends without sign-in (wrong code) puts the step back: the
    /// waiting repeat gets nothing and goes the usual way.
    #[tokio::test]
    async fn a_repeat_after_a_failed_check_gets_nothing() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(setup()).unwrap());
        let claim = store.claim(&headers).unwrap();
        let waiting = {
            let (store, headers) = (store.clone(), headers.clone());
            tokio::spawn(async move { store.replay(&headers, None, proof("k", "1")).await })
        };
        tokio::task::yield_now().await;
        drop(claim);
        assert!(waiting.await.unwrap().is_none());
        assert!(store.lock().running.is_empty());
        assert!(store.claim(&headers).is_some(), "the step is back");
    }

    /// Discarded during the check: nothing is kept. Kept answers expire.
    #[test]
    fn kept_answers_expire_and_not_after_a_discard() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(setup()).unwrap());
        let hash = token_hash(&headers).unwrap();
        let claim = store.claim(&headers).unwrap();
        store.discard_user("u1");
        let (_, ticket) = claim.consume();
        ticket.keep(kept("s1"));
        assert!(store.lock().done.is_empty());

        let headers = request_with(&store.start(setup()).unwrap());
        let hash2 = token_hash(&headers).unwrap();
        assert_ne!(hash, hash2);
        let (_, ticket) = store.claim(&headers).unwrap().consume();
        let now = Instant::now();
        ticket.keep_at(kept("s1"), now);
        let inner = store.lock();
        assert!(inner.kept(Some(&hash2), None, now).is_some());
        assert!(inner.kept(None, Some("s1"), now + REPLAY_TTL / 2).is_some());
        assert!(inner.kept(Some(&hash2), None, now + REPLAY_TTL).is_none());
        assert!(inner.kept(None, Some("s1"), now + REPLAY_TTL).is_none());
    }

    /// An expired answer goes without another sign-in.
    #[tokio::test]
    async fn kept_answers_are_dropped_when_they_expire() {
        let store = Arc::new(Challenges::default());
        let headers = request_with(&store.start(setup()).unwrap());
        let (_, ticket) = store.claim(&headers).unwrap().consume();
        // Kept almost the whole time ago: it expires in a moment.
        let past = Instant::now() - REPLAY_TTL + Duration::from_millis(20);
        ticket.keep_at(kept("s1"), past);
        assert_eq!(store.lock().done.len(), 1);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(store.lock().done.is_empty());
    }

    #[test]
    fn expires_after_ttl() {
        let store = Arc::new(Challenges::default());
        let start = Instant::now();
        let headers = request_with(&store.start_at(challenge(), start).unwrap());
        drop(store.claim_at(&headers, start + TTL / 2).unwrap());
        assert!(store.claim_at(&headers, start + TTL).is_none());
        // Expired ones disappear on the next insert.
        let other = request_with(&store.start_at(challenge(), start).unwrap());
        store.start_at(challenge(), start + TTL).unwrap();
        assert!(store.claim_at(&other, start + TTL / 2).is_none());
        assert_eq!(store.lock().open.len(), 1);
    }

    #[test]
    fn discarding_a_user_also_covers_a_running_check() {
        let store = Arc::new(Challenges::default());
        let start = Instant::now();
        let first = request_with(&store.start_at(challenge(), start).unwrap());
        let second = request_with(&store.start_at(challenge(), start).unwrap());
        let other = Challenge {
            user_id: "u2".into(),
            ..challenge()
        };
        let third = request_with(&store.start_at(other, start).unwrap());
        // The first one is being checked when the app is reset.
        let running = store.claim_at(&first, start).unwrap();
        store.discard_user_at("u1", start);
        drop(running);
        assert!(store.claim_at(&first, start).is_none());
        assert!(store.claim_at(&second, start).is_none());
        assert!(store.claim_at(&third, start).is_some(), "others stay");
        // A later intermediate step of the same person is valid again.
        let later = start + Duration::from_secs(1);
        let fresh = request_with(&store.start_at(challenge(), later).unwrap());
        drop(store.claim_at(&fresh, later).unwrap());
        assert!(store.claim_at(&fresh, later).is_some());
    }
}
