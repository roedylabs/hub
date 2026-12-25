//! Security notices by mail: "New sign-in", "Password changed",
//! authenticator app or passkey added or removed, access token created,
//! recovery code used, new recovery codes and a second factor reset by an
//! administrator. They always go out – a hijacked session must not be able
//! to switch the warning off.
//!
//! Callers report an event in the transaction of the change ([`security`]);
//! the mail is collected in an [`Outbox`] and sent right after the commit,
//! still in the database job, with [`Outbox::send`] – in the background, so
//! the response does not wait for the mail server, and a cancelled request
//! (whose job still commits) does not lose the notice. Without a sending account the mail is dropped (only in
//! the log); a sending error does not change the event. The notices of the
//! email change (`security_email`, `email_confirm`) are sent by its flow
//! itself (`api::email`), before the link is valid.
//!
//! Each notice also goes to the bell (`notifications`, topic `security`,
//! always on) in the same transaction; [`Outbox::send`] wakes the user's
//! streams after the commit.
//!
//! The same way, [`export_ready`] says that a copy of the account's data is
//! ready (`data_export`): a copy that someone else asked for must not go
//! unnoticed either.
//!
//! Taken over from Roedy Mail (`crates/server/src/events/mod.rs`,
//! `events/mail.rs` and `events/texts.rs`), without push and digests.

use std::net::IpAddr;

use jiff::Timestamp;
use rusqlite::Connection;

use crate::{
    api::sessions::short_ip,
    app::AppState,
    auth::{AuthUser, device::Device, session::Origin},
    db::repo::{
        data_exports::Ready,
        users::{self, Profile},
    },
    geoip::Place,
    i18n::{t, tf},
    mailer::{
        Mail,
        delivery::{Delivery, Unavailable},
        format::Format,
        templates::{
            Context, ExportReady, Place as MailPlace, SecurityLogin, SecurityMfaReset,
            SecurityPasskey, SecurityPassword, SecurityRecoveryCodes, SecurityRecoveryUsed,
            SecurityToken, SecurityTotpAdded, SecurityTotpRemoved,
        },
    },
    notifications::{self, HubTopic},
    settings::{self, Language},
};

/// Recipient of a notice.
#[derive(Debug, Clone, Copy)]
pub struct Recipient<'a> {
    pub id: &'a str,
    pub email: &'a str,
    pub name: &'a str,
}

impl<'a> From<&'a AuthUser> for Recipient<'a> {
    fn from(user: &'a AuthUser) -> Self {
        Self {
            id: &user.id,
            email: &user.email,
            name: &user.display_name,
        }
    }
}

impl<'a> From<&'a Profile> for Recipient<'a> {
    fn from(user: &'a Profile) -> Self {
        Self {
            id: &user.id,
            email: &user.email,
            name: &user.display_name,
        }
    }
}

/// Where a session is: device, IP address (shortened in the mail) and the
/// place from GeoIP if known.
#[derive(Debug, Clone)]
pub struct Whereabouts {
    pub device: Device,
    pub ip: IpAddr,
    pub place: Option<Place>,
}

impl Whereabouts {
    /// For the mail's row "Location" or "IP address".
    fn mail_place(&self, lang: Language) -> MailPlace<'_> {
        MailPlace {
            place: self.place.as_ref().map(|place| place.name(lang)),
            ip: self.ip,
        }
    }
}

impl From<&Origin> for Whereabouts {
    fn from(origin: &Origin) -> Self {
        Self {
            device: origin.device(),
            ip: origin.ip,
            place: origin.place.clone(),
        }
    }
}

/// Security events (to the person affected), each with its own mail.
#[derive(Debug, Clone)]
pub enum Security<'a> {
    /// "New sign-in" from an unknown device (`security_login`).
    Login { at: Whereabouts },
    /// "Password changed" (`security_password`). `device` is the session that
    /// changed it, or the browser that opened the link from "Forgot password"
    /// (`reset`). Without `reset` the mail advises "Forgot password" and the
    /// administration, the sole administrator the server operator
    /// ([`users::sole_admin`]).
    PasswordChanged { device: Device, reset: bool },
    /// "Authenticator app added" (`security_totp_add`). `first`: multi-factor
    /// is thereby on; the mail's advice then depends on whether the person is
    /// the sole administrator.
    TotpAdded {
        name: &'a str,
        first: bool,
        at: Whereabouts,
    },
    /// "Authenticator app removed" (`security_totp_remove`). `last`:
    /// multi-factor is off, the recovery codes are gone.
    TotpRemoved {
        name: &'a str,
        last: bool,
        at: Whereabouts,
    },
    /// "Passkey added" (`security_passkey`).
    PasskeyAdded { name: &'a str, at: Whereabouts },
    /// "Passkey removed" (`security_passkey`).
    PasskeyRemoved { name: &'a str, at: Whereabouts },
    /// "Access token created" (`security_token`): the token's name and until
    /// when it is valid, never the token.
    TokenCreated {
        name: &'a str,
        expires_at: Timestamp,
        at: Whereabouts,
    },
    /// "Recovery code used" (sign-in, `security_recovery_used`). From an
    /// unknown device this is stated here (`new_device`) instead of in a
    /// second mail "New sign-in".
    RecoveryUsed {
        /// Still unused out of `total`.
        remaining: u32,
        total: u32,
        new_device: bool,
        at: Whereabouts,
    },
    /// "New recovery codes generated" (`security_recovery_codes`): the
    /// previous ones are no longer valid.
    RecoveryCodesRenewed { at: Whereabouts },
    /// "Multi-factor reset" (`security_mfa_reset`): an administrator (`by`,
    /// display name) removed the person's authenticator apps, recovery codes
    /// and passkeys; they now sign in with the password alone.
    MfaReset { by: &'a str },
}

impl Security<'_> {
    /// Whether the mail's advice depends on whether the person is the sole
    /// active administrator: "Password changed" (not after "Reset password")
    /// and the first authenticator app.
    fn depends_on_sole_admin(&self) -> bool {
        matches!(
            self,
            Self::PasswordChanged { reset: false, .. } | Self::TotpAdded { first: true, .. }
        )
    }

    fn mail(&self, at: Timestamp, sole_admin: bool) -> Notice {
        match self.clone() {
            Self::Login { at: seen } => Notice::Login { seen, at },
            Self::PasswordChanged { device, reset } => Notice::Password {
                device,
                reset,
                sole_admin,
                at,
            },
            Self::TotpAdded {
                name,
                first,
                at: seen,
            } => Notice::TotpAdded {
                app: name.to_owned(),
                first,
                sole_admin,
                seen,
                at,
            },
            Self::TotpRemoved {
                name,
                last,
                at: seen,
            } => Notice::TotpRemoved {
                app: name.to_owned(),
                last,
                seen,
                at,
            },
            Self::PasskeyAdded { name, at: seen } => Notice::Passkey {
                passkey: name.to_owned(),
                added: true,
                seen,
                at,
            },
            Self::PasskeyRemoved { name, at: seen } => Notice::Passkey {
                passkey: name.to_owned(),
                added: false,
                seen,
                at,
            },
            Self::TokenCreated {
                name,
                expires_at,
                at: seen,
            } => Notice::Token {
                token_name: name.to_owned(),
                expires_at,
                seen,
                at,
            },
            Self::RecoveryUsed {
                remaining,
                total,
                new_device,
                at: seen,
            } => Notice::RecoveryUsed {
                remaining,
                total,
                new_device,
                seen,
                at,
            },
            Self::RecoveryCodesRenewed { at: seen } => Notice::RecoveryCodes { seen, at },
            Self::MfaReset { by } => Notice::MfaReset {
                by: by.to_owned(),
                at,
            },
        }
    }
}

impl Security<'_> {
    /// Title and text at the bell in `lang`.
    fn bell(&self, lang: Language, sole_admin: bool) -> (String, String) {
        let key = |kind: &str, part: &str| format!("notification.security.{kind}.{part}");
        let title = |kind: &str, part: &str| t(lang, &key(kind, part)).to_owned();
        let device_at = |seen: &Whereabouts| {
            let device = seen.device.label(lang);
            match &seen.place {
                Some(place) => tf(
                    lang,
                    "notification.device_in",
                    &[("device", &device), ("place", &place.name(lang))],
                ),
                None => tf(
                    lang,
                    "notification.device_at",
                    &[("device", &device), ("ip", &short_ip(seen.ip))],
                ),
            }
        };
        match self.clone() {
            Self::Login { at } => (
                title("login", "title"),
                tf(lang, &key("login", "text"), &[("device", &device_at(&at))]),
            ),
            Self::PasswordChanged { device, reset } => {
                let mut text = tf(
                    lang,
                    &key("password", "text"),
                    &[("device", &device.label(lang))],
                );
                if !reset {
                    text.push(' ');
                    text.push_str(t(lang, &key("password", "not_you")));
                }
                let part = if reset { "title_reset" } else { "title" };
                (title("password", part), text)
            }
            Self::TotpAdded { name, first, at } => {
                let text = if first {
                    let advice = if sole_admin {
                        "advice_sole_admin"
                    } else {
                        "advice"
                    };
                    tf(
                        lang,
                        &key("totp_add", "text_first"),
                        &[
                            ("device", &device_at(&at)),
                            ("advice", &t(lang, &key("totp_add", advice))),
                        ],
                    )
                } else {
                    tf(
                        lang,
                        &key("totp_add", "text"),
                        &[("name", &name), ("device", &device_at(&at))],
                    )
                };
                (title("totp_add", "title"), text)
            }
            Self::TotpRemoved { name, last, at } => {
                if last {
                    (
                        title("totp_remove", "title_last"),
                        title("totp_remove", "text_last"),
                    )
                } else {
                    (
                        title("totp_remove", "title"),
                        tf(
                            lang,
                            &key("totp_remove", "text"),
                            &[("name", &name), ("device", &device_at(&at))],
                        ),
                    )
                }
            }
            Self::PasskeyAdded { name, at } => (
                title("passkey_add", "title"),
                tf(
                    lang,
                    &key("passkey_add", "text"),
                    &[("name", &name), ("device", &device_at(&at))],
                ),
            ),
            Self::PasskeyRemoved { name, at } => (
                title("passkey_remove", "title"),
                tf(
                    lang,
                    &key("passkey_remove", "text"),
                    &[("name", &name), ("device", &device_at(&at))],
                ),
            ),
            Self::TokenCreated { name, at, .. } => (
                title("token_create", "title"),
                tf(
                    lang,
                    &key("token_create", "text"),
                    &[("name", &name), ("device", &device_at(&at))],
                ),
            ),
            Self::RecoveryUsed {
                remaining,
                total,
                new_device,
                at,
            } => {
                let left = if remaining == 0 {
                    title("recovery_used", "none_left")
                } else {
                    tf(
                        lang,
                        &key("recovery_used", "left"),
                        &[("remaining", &remaining), ("total", &total)],
                    )
                };
                let text = if new_device {
                    "text_new_device"
                } else {
                    "text"
                };
                (
                    title(
                        "recovery_used",
                        if remaining == 0 {
                            "title_last"
                        } else {
                            "title"
                        },
                    ),
                    tf(
                        lang,
                        &key("recovery_used", text),
                        &[("device", &device_at(&at)), ("left", &left)],
                    ),
                )
            }
            Self::RecoveryCodesRenewed { at } => (
                title("recovery_codes", "title"),
                tf(
                    lang,
                    &key("recovery_codes", "text"),
                    &[("device", &device_at(&at))],
                ),
            ),
            Self::MfaReset { by } => (
                title("mfa_reset", "title"),
                tf(lang, &key("mfa_reset", "text"), &[("by", &by)]),
            ),
        }
    }
}

/// Puts a security notice to the bell of `user_id` in the caller's
/// transaction; the caller wakes the user's streams after the commit.
pub fn bell(
    conn: &Connection,
    user_id: &str,
    text: impl Fn(Language) -> (String, String),
    link: &str,
) -> anyhow::Result<()> {
    let title = notifications::texts(|lang| text(lang).0);
    let body = notifications::texts(|lang| text(lang).1);
    notifications::hub(
        conn,
        user_id,
        HubTopic::Security,
        &title,
        Some(&body),
        Some(link),
    )?;
    Ok(())
}

/// Reports a security event to `to` by mail via `outbox`, in their language.
/// In the event's transaction: the advice names the server operator only if
/// nobody else can lock the account.
pub fn security(
    conn: &Connection,
    outbox: &mut Outbox,
    to: Recipient<'_>,
    event: Security<'_>,
) -> anyhow::Result<()> {
    let sole_admin = event.depends_on_sole_admin() && users::sole_admin(conn, to.id)?;
    bell(
        conn,
        to.id,
        |lang| event.bell(lang, sole_admin),
        "/hub/account/security",
    )?;
    outbox.1.push(to.id.to_owned());
    let mail = event.mail(Timestamp::now(), sole_admin);
    outbox.0.push(Pending {
        to: to.email.to_owned(),
        name: to.name.to_owned(),
        format: settings::format_of(conn, to.id)?,
        mail,
    });
    Ok(())
}

/// Like [`security`] to the user `user_id` with the address and name as of
/// now, in the event's transaction: a confirmed email change during the
/// request already applies.
pub fn security_for(
    conn: &Connection,
    outbox: &mut Outbox,
    user_id: &str,
    event: Security<'_>,
) -> anyhow::Result<()> {
    let Some(profile) = users::credentials_by_id(conn, user_id)?.map(|c| c.user) else {
        return Ok(());
    };
    security(conn, outbox, (&profile).into(), event)
}

/// "A copy of your data is ready" to `user_id` in the transaction that marks
/// the copy ready: to the bell (topic `security`, with a link to Account ›
/// Profile) and by mail, both with the copy's expiry in the user's time zone.
pub fn export_ready(
    conn: &Connection,
    outbox: &mut Outbox,
    user_id: &str,
    ready: &Ready,
) -> anyhow::Result<()> {
    let Some(profile) = users::credentials_by_id(conn, user_id)?.map(|c| c.user) else {
        return Ok(());
    };
    let expires_at: Timestamp = ready.expires_at.parse()?;
    let format = settings::format_of(conn, user_id)?;
    bell(
        conn,
        user_id,
        |lang| {
            let until = format.clone().with_lang(lang).date(expires_at);
            (
                t(lang, "notification.export_ready.title").to_owned(),
                tf(lang, "notification.export_ready.text", &[("date", &until)]),
            )
        },
        "/hub/account/profile",
    )?;
    outbox.1.push(user_id.to_owned());
    outbox.0.push(Pending {
        to: profile.email,
        name: profile.display_name,
        format,
        mail: Notice::ExportReady {
            file: ready.file_name.clone(),
            size: ready.size,
            expires_at,
        },
    });
    Ok(())
}

/// Content of a mail for an event.
#[derive(Debug, Clone)]
enum Notice {
    Login {
        seen: Whereabouts,
        at: Timestamp,
    },
    Password {
        device: Device,
        reset: bool,
        sole_admin: bool,
        at: Timestamp,
    },
    TotpAdded {
        app: String,
        first: bool,
        sole_admin: bool,
        seen: Whereabouts,
        at: Timestamp,
    },
    TotpRemoved {
        app: String,
        last: bool,
        seen: Whereabouts,
        at: Timestamp,
    },
    Passkey {
        passkey: String,
        added: bool,
        seen: Whereabouts,
        at: Timestamp,
    },
    Token {
        token_name: String,
        expires_at: Timestamp,
        seen: Whereabouts,
        at: Timestamp,
    },
    RecoveryUsed {
        remaining: u32,
        total: u32,
        new_device: bool,
        seen: Whereabouts,
        at: Timestamp,
    },
    RecoveryCodes {
        seen: Whereabouts,
        at: Timestamp,
    },
    MfaReset {
        by: String,
        at: Timestamp,
    },
    ExportReady {
        file: String,
        size: u64,
        expires_at: Timestamp,
    },
}

#[derive(Debug, Clone)]
struct Pending {
    to: String,
    name: String,
    /// Language and time zone of the person.
    format: Format,
    mail: Notice,
}

impl Pending {
    fn template(&self) -> &'static str {
        match self.mail {
            Notice::Login { .. } => "security_login",
            Notice::Password { .. } => "security_password",
            Notice::TotpAdded { .. } => "security_totp_add",
            Notice::TotpRemoved { .. } => "security_totp_remove",
            Notice::Passkey { .. } => "security_passkey",
            Notice::Token { .. } => "security_token",
            Notice::RecoveryUsed { .. } => "security_recovery_used",
            Notice::RecoveryCodes { .. } => "security_recovery_codes",
            Notice::MfaReset { .. } => "security_mfa_reset",
            Notice::ExportReady { .. } => "export_ready",
        }
    }

    fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let (to, name) = (self.to.as_str(), self.name.as_str());
        let lang = ctx.format.lang();
        match &self.mail {
            Notice::Login { seen, at } => SecurityLogin {
                to,
                name,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::Password {
                device,
                reset,
                sole_admin,
                at,
            } => SecurityPassword {
                to,
                name,
                device: &device.label(lang),
                reset: *reset,
                sole_admin: *sole_admin,
                at: *at,
            }
            .render(ctx),
            Notice::TotpAdded {
                app,
                first,
                sole_admin,
                seen,
                at,
            } => SecurityTotpAdded {
                to,
                name,
                app,
                first_app: *first,
                sole_admin: *sole_admin,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::TotpRemoved {
                app,
                last,
                seen,
                at,
            } => SecurityTotpRemoved {
                to,
                name,
                app,
                last: *last,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::Passkey {
                passkey,
                added,
                seen,
                at,
            } => SecurityPasskey {
                to,
                name,
                passkey,
                added: *added,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::Token {
                token_name,
                expires_at,
                seen,
                at,
            } => SecurityToken {
                to,
                name,
                token_name,
                expires_at: *expires_at,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::RecoveryUsed {
                remaining,
                total,
                new_device,
                seen,
                at,
            } => SecurityRecoveryUsed {
                to,
                name,
                remaining: *remaining,
                total: *total,
                new_device: *new_device,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::RecoveryCodes { seen, at } => SecurityRecoveryCodes {
                to,
                name,
                device: &seen.device.label(lang),
                place: seen.mail_place(lang),
                at: *at,
            }
            .render(ctx),
            Notice::MfaReset { by, at } => SecurityMfaReset {
                to,
                name,
                by: Some(by),
                at: *at,
            }
            .render(ctx),
            Notice::ExportReady {
                file,
                size,
                expires_at,
            } => ExportReady {
                to,
                name,
                file,
                size: *size,
                expires_at: *expires_at,
            }
            .render(ctx),
        }
    }
}

/// Mails that go out after the commit. If it is not sent (error, rollback),
/// nothing goes out.
#[derive(Debug, Default)]
#[must_use = "send with Outbox::send after the commit"]
pub struct Outbox(Vec<Pending>, Vec<String>);

impl Outbox {
    /// Wakes the streams of the users with a new notice at the bell and
    /// sends the mails one after the other in the background (the mailer
    /// sends one at a time anyway). Call it right after the commit, also
    /// from the database thread.
    pub fn send(self, state: &AppState) {
        // The bell's notices are committed: wake the users' streams.
        for user_id in &self.1 {
            state.notifier.changed(user_id);
        }
        if self.0.is_empty() {
            return;
        }
        let worker = state.clone();
        let pending = self.0;
        state.background.spawn(async move {
            for pending in pending {
                if let Err(error) = deliver(&worker, &pending).await {
                    tracing::warn!(template = pending.template(), "notice not sent: {error:#}");
                }
            }
        });
    }

    /// Templates of the collected mails, for tests.
    pub fn templates(&self) -> Vec<&'static str> {
        self.0.iter().map(Pending::template).collect()
    }
}

async fn deliver(state: &AppState, pending: &Pending) -> anyhow::Result<()> {
    let delivery = match Delivery::prepare(state).await? {
        Ok(delivery) => delivery,
        Err(Unavailable::NoSystemMail) => {
            tracing::debug!(
                template = pending.template(),
                "no system mail configured, notice dropped"
            );
            return Ok(());
        }
    };
    // The mailer writes the result to the log itself.
    let _ = delivery
        .send(state, &pending.format, |ctx| pending.render(ctx))
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    fn seen() -> Whereabouts {
        Whereabouts {
            device: Device::parse(Some("Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0")),
            ip: "198.51.100.56".parse().unwrap(),
            place: None,
        }
    }

    fn texts(outbox: &Outbox) -> Vec<String> {
        use crate::mailer::templates::{Brand, Theme};
        let (brand, url) = (
            Brand::default(),
            url::Url::parse("https://hub.example.com").unwrap(),
        );
        outbox
            .0
            .iter()
            .map(|pending| {
                let ctx = Context {
                    brand: &brand,
                    theme: Theme::Light,
                    format: &pending.format,
                    public_url: &url,
                    now: Timestamp::now(),
                };
                pending.render(&ctx).unwrap().text
            })
            .collect()
    }

    #[test]
    fn every_event_has_its_mail() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let profile = users::credentials_by_id(&conn, &id).unwrap().unwrap().user;
        let mut outbox = Outbox::default();
        let device = seen().device;
        for event in [
            Security::Login { at: seen() },
            Security::PasswordChanged {
                device,
                reset: false,
            },
            Security::TotpAdded {
                name: "Phone",
                first: true,
                at: seen(),
            },
            Security::TotpRemoved {
                name: "Phone",
                last: true,
                at: seen(),
            },
            Security::RecoveryUsed {
                remaining: 9,
                total: 10,
                new_device: true,
                at: seen(),
            },
            Security::RecoveryCodesRenewed { at: seen() },
            Security::MfaReset { by: "Anna Example" },
            Security::PasskeyAdded {
                name: "Pixel",
                at: seen(),
            },
            Security::PasskeyRemoved {
                name: "Pixel",
                at: seen(),
            },
            Security::TokenCreated {
                name: "Home Assistant",
                expires_at: "2027-01-22T13:57:00Z".parse().unwrap(),
                at: seen(),
            },
        ] {
            security(&conn, &mut outbox, (&profile).into(), event).unwrap();
        }
        assert_eq!(
            outbox.templates(),
            [
                "security_login",
                "security_password",
                "security_totp_add",
                "security_totp_remove",
                "security_recovery_used",
                "security_recovery_codes",
                "security_mfa_reset",
                "security_passkey",
                "security_passkey",
                "security_token",
            ]
        );
        let texts = texts(&outbox);
        assert!(texts[0].contains("Firefox on Linux"), "{}", texts[0]);
        assert!(texts[0].contains("198.51.x.x"), "{}", texts[0]);
        assert!(texts[4].contains("Unused: 9 of 10"), "{}", texts[4]);
        assert!(texts[6].contains("Anna Example reset"), "{}", texts[6]);
        assert!(
            texts[6].contains("and passkeys were removed"),
            "{}",
            texts[6]
        );
        assert!(
            texts[7].contains("passkey “Pixel” was added"),
            "{}",
            texts[7]
        );
        assert!(
            texts[8].contains("passkey “Pixel” was removed"),
            "{}",
            texts[8]
        );
        assert!(
            texts[9].contains("access token “Home Assistant” was created"),
            "{}",
            texts[9]
        );

        // The same at the bell, in both languages, even with the topic off.
        let bell = crate::db::repo::notifications::list(&conn, &profile.id, None, 50).unwrap();
        let shown: Vec<(serde_json::Value, serde_json::Value)> = bell
            .iter()
            .rev()
            .map(|n| {
                assert_eq!(n.topic, "security");
                assert_eq!(n.link.as_deref(), Some("/hub/account/security"));
                (
                    serde_json::from_str(&n.title).unwrap(),
                    serde_json::from_str(n.body.as_deref().unwrap()).unwrap(),
                )
            })
            .collect();
        assert_eq!(shown.len(), 10);
        assert_eq!(shown[0].0["en"], "New sign-in");
        assert_eq!(shown[0].0["de"], "Neue Anmeldung");
        assert_eq!(
            shown[0].1["en"],
            "Firefox on Linux, 198.51.x.x. Not you? Sign out the device."
        );
        assert_eq!(
            shown[1].1["de"],
            "Mit Firefox auf Linux. Nicht Sie? Passwort zurücksetzen."
        );
        assert_eq!(
            shown[2].1["en"],
            "Your first app, from Firefox on Linux, 198.51.x.x. Not you? Contact your administrator right away."
        );
        assert_eq!(shown[3].0["en"], "Last authenticator app removed");
        assert_eq!(
            shown[4].1["en"],
            "New device: Firefox on Linux, 198.51.x.x. 9 of 10 codes left. Not you? Sign out the device."
        );
        assert_eq!(
            shown[6].1["de"],
            "Von Anna Example. Richten Sie wieder eine Authenticator-App ein."
        );
        assert_eq!(shown[7].0["de"], "Passkey hinzugefügt");
        assert_eq!(
            shown[8].1["en"],
            "“Pixel”, from Firefox on Linux, 198.51.x.x."
        );
        assert_eq!(shown[9].0["en"], "Access token created");
        assert_eq!(shown[9].0["de"], "Zugangstoken erstellt");
        assert_eq!(
            shown[9].1["en"],
            "“Home Assistant”, from Firefox on Linux, 198.51.x.x."
        );
        assert_eq!(
            shown[9].1["de"],
            "„Home Assistant“, mit Firefox auf Linux, 198.51.x.x."
        );
        assert_eq!(outbox.1, vec![profile.id.clone(); 10]);
    }

    /// The mail about a new access token, here in German: what it lets
    /// programs do, until when it is valid (in the user's time zone, Berlin
    /// by default) and what to do about one that is not the user's – also
    /// that a password change does not end it.
    #[test]
    fn a_new_access_token_is_explained_by_mail() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let settings = settings::Settings {
            lang: settings::Language::German,
            ..settings::Settings::default()
        };
        settings::save(&conn, &id, 0, &settings).unwrap();
        let mut outbox = Outbox::default();
        let event = Security::TokenCreated {
            name: "Home Assistant",
            expires_at: "2027-01-22T23:30:00Z".parse().unwrap(),
            at: seen(),
        };
        security_for(&conn, &mut outbox, &id, event).unwrap();
        let mail = &texts(&outbox)[0];
        for part in [
            "für Ihr Konto max@example.com wurde das Zugangstoken „Home Assistant“ erstellt. \
             Damit können Skripte und Programme die API von Roedy Hub in Ihrem Namen nutzen, \
             ohne sich anzumelden.",
            "\nZugangstoken: Home Assistant\nGültig bis: 23. Januar 2027 um 00:30 Uhr\n",
            "\nGerät: Firefox auf Linux\nIP-Adresse: 198.51.x.x\n",
            "Ändern Sie unter Konto > Sicherheit sofort Ihr Passwort",
            "widerrufen Sie Zugangstokens, die Sie nicht kennen – sie gelten auch nach einer \
             Passwortänderung weiter.",
            "\nhttps://hub.example.com/hub/account/security\n",
        ] {
            assert!(mail.contains(part), "{part:?} not in {mail}");
        }
    }

    /// A ready copy of the account's data: at the bell in both languages with
    /// the expiry in the user's time zone (Berlin by default) and date
    /// format, and one mail.
    #[test]
    fn a_ready_copy_goes_to_the_bell_and_by_mail() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let settings = settings::Settings {
            date_format: Some(settings::DateFormat::De),
            ..settings::Settings::default()
        };
        settings::save(&conn, &id, 0, &settings).unwrap();
        let ready = Ready {
            ready_at: "2026-12-13T23:30:00.000Z".into(),
            expires_at: "2026-12-20T23:30:00.000Z".into(),
            file_name: "roedy-hub-max-example.zip".into(),
            size: 2_516_582,
        };
        let mut outbox = Outbox::default();
        export_ready(&conn, &mut outbox, &id, &ready).unwrap();
        assert_eq!(outbox.templates(), ["export_ready"]);
        assert_eq!(outbox.1, std::slice::from_ref(&id));
        let mail = &texts(&outbox)[0];
        assert!(mail.contains("File: roedy-hub-max-example.zip"), "{mail}");
        assert!(mail.contains("Size: 2.4 MB"), "{mail}");
        assert!(
            mail.contains("Available until: December 21, 2026 at 00:30"),
            "{mail}"
        );
        assert!(
            mail.contains("https://hub.example.com/hub/account/profile"),
            "{mail}"
        );

        let bell = crate::db::repo::notifications::list(&conn, &id, None, 5).unwrap();
        assert_eq!(bell.len(), 1);
        assert_eq!(bell[0].topic, "security");
        assert_eq!(bell[0].link.as_deref(), Some("/hub/account/profile"));
        let title: serde_json::Value = serde_json::from_str(&bell[0].title).unwrap();
        let body: serde_json::Value =
            serde_json::from_str(bell[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(title["en"], "A copy of your data is ready");
        assert_eq!(title["de"], "Eine Kopie Ihrer Daten ist fertig");
        assert_eq!(body["en"], "Available until December 21, 2026.");
        assert_eq!(body["de"], "Verfügbar bis 21. Dezember 2026.");
    }

    /// Security notices reach the bell even when the user turned the topic
    /// off.
    #[test]
    fn security_notices_cannot_be_turned_off() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        crate::db::repo::notifications::set_channels(&conn, &id, "", "security", Some(&[]))
            .unwrap();
        let profile = users::credentials_by_id(&conn, &id).unwrap().unwrap().user;
        let mut outbox = Outbox::default();
        security(
            &conn,
            &mut outbox,
            (&profile).into(),
            Security::Login { at: seen() },
        )
        .unwrap();
        assert_eq!(
            crate::db::repo::notifications::unread(&conn, &id).unwrap(),
            1
        );
        assert_eq!(outbox.templates(), ["security_login"]);
    }

    /// The advice for the sole administrator is decided in the transaction.
    #[test]
    fn sole_admin_is_sent_to_the_server_operator() {
        let conn = conn();
        let admin = add(&conn, "anna@example.com", Role::Admin);
        let user = add(&conn, "max@example.com", Role::User);
        let mut outbox = Outbox::default();
        for id in [&admin, &user] {
            let profile = users::credentials_by_id(&conn, id).unwrap().unwrap().user;
            let event = Security::PasswordChanged {
                device: seen().device,
                reset: false,
            };
            security(&conn, &mut outbox, (&profile).into(), event).unwrap();
        }
        let texts = texts(&outbox);
        assert!(texts[0].contains("server operator"), "{}", texts[0]);
        assert!(texts[0].contains("roedy-hub reset-admin"), "{}", texts[0]);
        assert!(!texts[1].contains("server operator"), "{}", texts[1]);
    }

    /// German users get German mails.
    #[test]
    fn mails_in_the_users_language() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        users::set_sign_in_lang(&conn, &id, settings::Language::German).unwrap();
        let settings = settings::Settings {
            lang: settings::Language::German,
            ..settings::Settings::default()
        };
        settings::save(&conn, &id, 0, &settings).unwrap();
        let profile = users::credentials_by_id(&conn, &id).unwrap().unwrap().user;
        let mut outbox = Outbox::default();
        let event = Security::Login { at: seen() };
        security(&conn, &mut outbox, (&profile).into(), event).unwrap();
        assert!(
            texts(&outbox)[0].starts_with("Hallo"),
            "{}",
            texts(&outbox)[0]
        );
    }

    /// With GeoIP the place takes the IP address's spot: in the mail in the
    /// recipient's language, at the bell in both.
    #[test]
    fn the_place_instead_of_the_ip_address() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let settings = settings::Settings {
            lang: settings::Language::German,
            ..settings::Settings::default()
        };
        settings::save(&conn, &id, 0, &settings).unwrap();
        let profile = users::credentials_by_id(&conn, &id).unwrap().unwrap().user;
        let mut outbox = Outbox::default();
        let at = Whereabouts {
            place: Some(Place {
                en: "Munich, Germany".into(),
                de: "München, Deutschland".into(),
                by: None,
            }),
            ..seen()
        };
        security(
            &conn,
            &mut outbox,
            (&profile).into(),
            Security::Login { at },
        )
        .unwrap();
        let mail = &texts(&outbox)[0];
        assert!(mail.contains("Ort: München, Deutschland"), "{mail}");
        assert!(!mail.contains("198.51"), "{mail}");
        let bell = crate::db::repo::notifications::list(&conn, &id, None, 1).unwrap();
        let body: serde_json::Value =
            serde_json::from_str(bell[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(
            body["en"],
            "Firefox on Linux in Munich, Germany. Not you? Sign out the device."
        );
        assert_eq!(
            body["de"],
            "Firefox auf Linux in München, Deutschland. Nicht Sie? Gerät abmelden."
        );
    }
}
