//! Sending a system mail with sending account, public address and the hub's
//! name – for flows that wait for the result (email change), and for mails
//! in the background (security notices, "Forgot password"). The result of
//! every send keeps the status of the sending account up to date.
//!
//! Taken over from Roedy Mail (`crates/server/src/mailer/delivery.rs`).

use std::sync::Arc;

use jiff::Timestamp;
use url::Url;

use super::{
    Account, Mail, MailError,
    format::Format,
    system_mail::{self, Credentials, Outcome},
    templates::{Brand, Context, Theme},
};
use crate::{app::AppState, db};

/// Everything a system mail needs.
pub struct Delivery {
    account: Account,
    /// The account's connection for the status.
    credentials: Credentials,
    public_url: Arc<Url>,
    brand: Brand,
}

/// Why no mail goes out before it is rendered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unavailable {
    /// No system mail configured.
    NoSystemMail,
}

impl Delivery {
    /// Loads the sending account.
    pub async fn prepare(state: &AppState) -> anyhow::Result<Result<Self, Unavailable>> {
        let secrets = state.secrets.clone();
        let account = db::call(&state.db, move |conn| {
            system_mail::account_with_credentials(conn, &secrets)
        })
        .await?;
        let Some((account, credentials)) = account else {
            return Ok(Err(Unavailable::NoSystemMail));
        };
        Ok(Ok(Self::for_account(state, account, credentials)))
    }

    /// With the sending account loaded before (the test email from
    /// Administration › Email, which checks it first).
    pub fn for_account(state: &AppState, account: Account, credentials: Credentials) -> Self {
        Self {
            account,
            credentials,
            public_url: state.public_url.clone(),
            brand: Brand::default(),
        }
    }

    /// Renders the mail with `render` in the recipient's language (`format`,
    /// from their settings; without an account the inviter's) and sends it;
    /// the mailer writes the result to the log itself. It is sent light.
    pub async fn send(
        &self,
        state: &AppState,
        format: &Format,
        render: impl FnOnce(&Context<'_>) -> anyhow::Result<Mail>,
    ) -> anyhow::Result<Result<(), MailError>> {
        self.send_at(state, format, Timestamp::now(), render).await
    }

    /// Like [`Self::send`] with `now` as the reference for "Today" and "… ago".
    pub async fn send_at(
        &self,
        state: &AppState,
        format: &Format,
        now: Timestamp,
        render: impl FnOnce(&Context<'_>) -> anyhow::Result<Mail>,
    ) -> anyhow::Result<Result<(), MailError>> {
        let ctx = Context {
            brand: &self.brand,
            theme: Theme::Light,
            format,
            public_url: &self.public_url,
            now,
        };
        let mail = render(&ctx)?;
        let result = state.mailer.send(&self.account, &mail).await;
        if let Some(outcome) = Outcome::of_send(&result) {
            let credentials = self.credentials.clone();
            // The status is secondary: if writing it fails, the
            // send still counts.
            let written = db::call(&state.db, move |conn| {
                system_mail::record(conn, &credentials, Timestamp::now(), outcome)
            })
            .await;
            if let Err(error) = written {
                tracing::warn!(%error, "system mail status not stored");
            }
        }
        Ok(result)
    }
}
