//! Mail templates: per template an HTML variant (600 px, table based with
//! inline styles, as mail clients expect) and a text variant in
//! `crates/server/templates/<lang>/`, the subject from the server texts.
//! askama escapes `.html`, not `.txt`. In the templates `f` holds the values
//! shared by every mail, `v` (and `t`) those of the template.
//!
//! Taken over from Roedy Mail (`crates/server/src/mailer/templates.rs`) with
//! the templates of invitation, password reset, email change, the security
//! notices, the notifications by email (digest and one at a time) and the
//! test email; without system notices. The links point to the hub's pages.
//! New in the hub: "Access token created" (`security_token`) and "A copy of
//! your data is ready" (`export_ready`).

use std::net::IpAddr;

use askama::Template;
use jiff::Timestamp;
use serde::Deserialize;
use url::Url;

use super::{
    Mail,
    format::{Format, ago, first_name, full_name, short_ip, size},
};
use crate::{
    db::repo::users::Role,
    i18n::{plural, t, tf},
    push::START_PATH,
    settings::Language,
};

/// The hub's name, the same for everyone: in the mails, on push messages and
/// notifications of its own, as the issuer in authenticator apps and as the
/// passkeys' relying party.
pub const APP_NAME: &str = "Roedy Hub";

/// Light or dark; the administration preview picks it with
/// `theme=light|dark`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Light,
    Dark,
}

/// Surface and text colours of a theme.
struct Colors {
    page: &'static str,
    card: &'static str,
    fg: &'static str,
    mfg: &'static str,
    bd: &'static str,
    soft: &'static str,
}

const LIGHT: Colors = Colors {
    page: "#f3eee7",
    card: "#ffffff",
    fg: "#2b221c",
    mfg: "#6f6155",
    bd: "#e9e0d4",
    soft: "#f8f3ec",
};

const DARK: Colors = Colors {
    page: "#181411",
    card: "#221d19",
    fg: "#f4ece2",
    mfg: "#b3a597",
    bd: "#3a322b",
    soft: "#2a241f",
};

/// The hub's own colour, apricot (`COLORS.hub` in
/// `apps/web/src/lib/brand.ts`), the same in every mail: the plate behind the
/// logo and the buttons, whose labels are in its ink.
const COLOR: &str = "#f5a06e";
const INK: &str = "#3a1b06";

/// The logo at the head of every mail: a file of the web app
/// (`apps/web/static/_hub/`, drawn by its `scripts/hub-icons.ts` with twice
/// the pixels of the 40 px the layout shows), which the mails embed with an
/// absolute address.
const LOGO_PATH: &str = "/_hub/mail-logo.png";

/// The hub's name beside the logo and the details in the footer. The hub
/// sends the default: "Roedy Hub" and no details (then the hub's name is in
/// the footer).
#[derive(Debug, Clone)]
pub struct Brand {
    pub app: String,
    pub org: Option<String>,
    pub support: Option<String>,
    pub imprint: Option<String>,
    pub privacy: Option<String>,
}

impl Default for Brand {
    fn default() -> Self {
        Self {
            app: APP_NAME.into(),
            org: None,
            support: None,
            imprint: None,
            privacy: None,
        }
    }
}

/// What every mail needs.
#[derive(Debug, Clone, Copy)]
pub struct Context<'a> {
    pub brand: &'a Brand,
    pub theme: Theme,
    /// Time zone, clock and language of the recipient.
    pub format: &'a Format,
    /// Public address of the app; the links use its origin.
    pub public_url: &'a Url,
    /// Reference for "Today".
    pub now: Timestamp,
}

impl Context<'_> {
    /// Language of the recipient.
    fn lang(&self) -> Language {
        self.format.lang()
    }

    fn link(&self, path: &str) -> String {
        format!("{}{path}", self.public_url.origin().ascii_serialization())
    }

    /// Date and time in the recipient's time zone and on their clock:
    /// "November 5, 2026 at 09:26".
    fn date_at_time(&self, at: Timestamp) -> String {
        tf(
            self.lang(),
            "mail.date_at_time",
            &[
                ("date", &self.format.date(at)),
                ("time", &self.format.time(at)),
            ],
        )
    }
}

/// Values shared by every mail: colours, the hub's logo and name, footer.
struct Frame<'a> {
    /// Language code of the recipient for `lang` on `<html>` and the outer
    /// table; the same language picks the template.
    lang: &'static str,
    subject: &'a str,
    page: &'static str,
    card: &'static str,
    fg: &'static str,
    mfg: &'static str,
    bd: &'static str,
    soft: &'static str,
    /// The hub's colour (the logo's plate, the buttons) and its ink.
    acc: &'static str,
    acc_ink: &'static str,
    app: &'a str,
    /// Absolute address of the logo.
    logo: String,
    org: &'a str,
    support: Option<&'a str>,
    imprint: Option<&'a str>,
    privacy: Option<&'a str>,
    /// Recipient for the footer.
    to: &'a str,
}

impl<'a> Frame<'a> {
    fn new(ctx: &Context<'a>, subject: &'a str, to: &'a str) -> Self {
        let colors = match ctx.theme {
            Theme::Light => &LIGHT,
            Theme::Dark => &DARK,
        };
        let brand = ctx.brand;
        let some = |value: &'a Option<String>| value.as_deref().filter(|v| !v.trim().is_empty());
        Self {
            lang: ctx.lang().code(),
            subject,
            page: colors.page,
            card: colors.card,
            fg: colors.fg,
            mfg: colors.mfg,
            bd: colors.bd,
            soft: colors.soft,
            acc: COLOR,
            acc_ink: INK,
            app: &brand.app,
            // Without a version: the file changes only with the hub's logo.
            logo: ctx.link(LOGO_PATH),
            org: some(&brand.org).unwrap_or(&brand.app),
            // Only addresses and `http(s)` links: no other scheme ever ends
            // up as a link in a mail.
            support: some(&brand.support).filter(|support| is_address(support)),
            imprint: some(&brand.imprint).filter(|url| is_link(url)),
            privacy: some(&brand.privacy).filter(|url| is_link(url)),
            to,
        }
    }

    /// Separator between the legal notice and privacy policy links.
    fn legal_sep(&self) -> bool {
        self.imprint.is_some() && self.privacy.is_some()
    }
}

/// A link for mails and the web app: `http://` or `https://` with a host, without
/// whitespace and control characters (which the URL parser would otherwise silently remove) –
/// otherwise no link (e.g. `javascript:` or `data:`). The banner's link is checked with the
/// same rule (`api::banner`).
pub fn is_link(value: &str) -> bool {
    let scheme = ["http://", "https://"].iter().any(|prefix| {
        value
            .get(..prefix.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
    });
    scheme
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && Url::parse(value).is_ok_and(|url| url.host().is_some())
}

/// An address for `mailto:` – without whitespace, `?` and control characters.
pub fn is_address(value: &str) -> bool {
    value
        .split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && !domain.is_empty())
        && !value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '?')
}

/// Mail from subject and rendered templates (HTML, text).
fn assemble(template: &'static str, to: &str, subject: String, pair: (String, String)) -> Mail {
    let (html, text) = pair;
    Mail {
        template,
        to: to.to_owned(),
        subject,
        html,
        text,
    }
}

/// Invitation (`invite`).
#[derive(Debug, Clone, Copy)]
pub struct Invite<'a> {
    /// Address of the invited person.
    pub to: &'a str,
    /// Name if given (only with an address); otherwise "Hi,".
    pub name: Option<&'a str>,
    /// Display name of the inviter; without it "Your administrator".
    pub inviter: Option<&'a str>,
    pub role: Role,
    pub token: &'a str,
    pub expires_at: Timestamp,
}

struct InviteView {
    invitee: Option<String>,
    inviter: String,
    role: &'static str,
    link: String,
    until: String,
}

impl Invite<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let (lang, app) = (ctx.lang(), &ctx.brand.app);
        let subject = tf(lang, "mail.invite.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = InviteView {
            invitee: self.name.and_then(first_name),
            inviter: self
                .inviter
                .map(full_name)
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| your_administrator(lang).into()),
            role: t(
                lang,
                match self.role {
                    Role::Admin => "mail.role.admin",
                    Role::User => "mail.role.user",
                },
            ),
            link: ctx.link(&format!("/invite/{}", self.token)),
            until: ctx.format.date(self.expires_at),
        };
        let pair = invite::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("invite", self.to, subject, pair))
    }
}

/// Reset password (`reset`).
#[derive(Debug, Clone, Copy)]
pub struct Reset<'a> {
    /// Address of the user.
    pub to: &'a str,
    /// Display name; the greeting uses the first name.
    pub name: &'a str,
    pub token: &'a str,
}

/// Greeting and link (`reset`, `email_confirm`).
struct LinkView {
    first: Option<String>,
    link: String,
}

impl Reset<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(ctx.lang(), "mail.reset.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = LinkView {
            first: first_name(self.name),
            link: ctx.link(&format!("/login/reset/{}", self.token)),
        };
        let pair = reset::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("reset", self.to, subject, pair))
    }
}

/// Password link by an administrator (`password_link`, Administration ›
/// Users): the link of [`Reset`], with who sent it.
#[derive(Debug, Clone, Copy)]
pub struct PasswordLink<'a> {
    /// Address of the account.
    pub to: &'a str,
    /// Display name; the greeting uses the first name.
    pub name: &'a str,
    /// Display name of the administrator; without it "Your
    /// administrator".
    pub by: Option<&'a str>,
    pub token: &'a str,
}

/// Values of `password_link`.
struct PasswordLinkView {
    first: Option<String>,
    by: String,
    link: String,
}

impl PasswordLink<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let (lang, app) = (ctx.lang(), &ctx.brand.app);
        let subject = tf(lang, "mail.password_link.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = PasswordLinkView {
            first: first_name(self.name),
            by: self
                .by
                .map(full_name)
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| your_administrator(lang).into()),
            link: ctx.link(&format!("/login/reset/{}", self.token)),
        };
        let pair = password_link::pair(lang, &f, &v)?;
        Ok(assemble("password_link", self.to, subject, pair))
    }
}

/// Confirm new email address (`email_confirm`): to the new address, link
/// valid for 24 hours.
#[derive(Debug, Clone, Copy)]
pub struct EmailConfirm<'a> {
    /// New, not yet confirmed address, also the recipient.
    pub to: &'a str,
    pub name: &'a str,
    pub token: &'a str,
}

impl EmailConfirm<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(ctx.lang(), "mail.email_confirm.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = LinkView {
            first: first_name(self.name),
            link: ctx.link(&format!("/confirm-email?token={}", self.token)),
        };
        let pair = email_confirm::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("email_confirm", self.to, subject, pair))
    }
}

/// Where a session is: the place if known (GeoIP, already in the
/// recipient's language), otherwise the truncated IP address.
#[derive(Debug, Clone, Copy)]
pub struct Place<'a> {
    pub place: Option<&'a str>,
    pub ip: IpAddr,
}

impl Place<'_> {
    /// Row "Location" or "IP address".
    fn row(self, lang: Language) -> (&'static str, String) {
        match self.place.map(str::trim).filter(|place| !place.is_empty()) {
            Some(place) => (t(lang, "mail.place.location"), place.to_owned()),
            None => (t(lang, "mail.place.ip"), short_ip(self.ip)),
        }
    }
}

/// Who acts when no name is known (invitation, password link, multi-factor
/// reset).
fn your_administrator(lang: Language) -> &'static str {
    t(lang, "mail.your_administrator")
}

/// Security notice "New sign-in" (`security_login`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityLogin<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Device, e.g. "Safari on iPhone".
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Password changed" (`security_password`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityPassword<'a> {
    pub to: &'a str,
    pub name: &'a str,
    pub device: &'a str,
    /// Newly set via the link from "Reset password": all devices are
    /// already signed out, own advice and button to Account › Security.
    /// Otherwise the advice goes via "Forgot password" (signs out all
    /// devices without a code), the button to `/login/forgot`.
    pub reset: bool,
    /// The recipient is the sole active administrator:
    /// nobody in the app can lock their account, so the advice names
    /// the server operator. No effect with `reset`.
    pub sole_admin: bool,
    pub at: Timestamp,
}

/// Security notice "Email address is being changed" (`security_email`): to
/// the previous address when a change is requested.
#[derive(Debug, Clone, Copy)]
pub struct SecurityEmail<'a> {
    /// Previous address, also the recipient.
    pub to: &'a str,
    pub name: &'a str,
    /// New, not yet confirmed address.
    pub new_email: &'a str,
    /// Device of the session that requests the change.
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Authenticator app added" (`security_totp_add`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityTotpAdded<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Name of the app as in Account › Security.
    pub app: &'a str,
    /// The first app: multi-factor is thereby on, removing it
    /// and changing the password require a code from exactly this app – the advice
    /// therefore goes via "Forgot password" (ends all sessions without a code)
    /// to the administration, the button to `/login/forgot`.
    pub first_app: bool,
    /// The recipient is the sole active administrator: instead of the
    /// administration, the mail advises contacting the server operator. Only
    /// effective with `first_app`.
    pub sole_admin: bool,
    /// Device of the session that added it.
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Authenticator app removed" (`security_totp_remove`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityTotpRemoved<'a> {
    pub to: &'a str,
    pub name: &'a str,
    pub app: &'a str,
    /// The last app: multi-factor is off, the recovery codes
    /// are deleted.
    pub last: bool,
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Passkey added" or "Passkey removed"
/// (`security_passkey`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityPasskey<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Name of the passkey.
    pub passkey: &'a str,
    /// Added, otherwise removed.
    pub added: bool,
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Access token created" (`security_token`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityToken<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Name of the token as in Account › Security; the token itself is in no
    /// mail.
    pub token_name: &'a str,
    /// From then on the token is refused.
    pub expires_at: Timestamp,
    /// Device of the session that created it.
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Signed in with a recovery code"
/// (`security_recovery_used`).
#[derive(Debug, Clone, Copy)]
pub struct SecurityRecoveryUsed<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Still unused codes out of `total` ("‹n› of 10"; 0 has its own
    /// advice).
    pub remaining: u32,
    pub total: u32,
    /// From a previously unknown device: then only this mail goes out,
    /// not also "New sign-in".
    pub new_device: bool,
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "New recovery codes generated"
/// (`security_recovery_codes`): after "Generate new codes".
#[derive(Debug, Clone, Copy)]
pub struct SecurityRecoveryCodes<'a> {
    pub to: &'a str,
    pub name: &'a str,
    pub device: &'a str,
    pub place: Place<'a>,
    pub at: Timestamp,
}

/// Security notice "Multi-factor reset" (`security_mfa_reset`): to the
/// person affected after "Reset second factor" in Administration › Users.
/// Taken over from Roedy Mail.
#[derive(Debug, Clone, Copy)]
pub struct SecurityMfaReset<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Display name of the administrator; without it "Your
    /// administrator".
    pub by: Option<&'a str>,
    pub at: Timestamp,
}

/// Values of `security_token`.
struct TokenView<'a> {
    token_name: &'a str,
    /// "January 22, 2027 at 14:57".
    until: String,
}

/// Values of `security_mfa_reset`.
struct MfaResetView {
    by: String,
    /// "November 5, 2026 at 09:26".
    when: String,
}

/// Shared values of all security notices; the template reads each variant's
/// own ones from its input `t`.
struct SecurityView<'a> {
    first: Option<String>,
    device: &'a str,
    loc_key: &'static str,
    loc_value: String,
    when: String,
    /// Button target: [`SECURITY_PATH`], for "Password changed" and the
    /// first authenticator app [`FORGOT_PATH`].
    link: String,
}

/// Account › Security.
const SECURITY_PATH: &str = "/hub/account/security";
/// "Forgot password": signs out all devices without a code.
const FORGOT_PATH: &str = "/login/forgot";

impl<'a> SecurityView<'a> {
    /// With the button to Account › Security.
    fn new(
        ctx: &Context<'_>,
        name: &str,
        device: &'a str,
        place: Option<Place<'_>>,
        at: Timestamp,
    ) -> Self {
        Self::linked(ctx, name, device, place, at, SECURITY_PATH)
    }

    /// With the button to `path`.
    fn linked(
        ctx: &Context<'_>,
        name: &str,
        device: &'a str,
        place: Option<Place<'_>>,
        at: Timestamp,
        path: &str,
    ) -> Self {
        let (loc_key, loc_value) = place.map(|place| place.row(ctx.lang())).unwrap_or_default();
        Self {
            first: first_name(name),
            device,
            loc_key,
            loc_value,
            when: ctx.format.when(at, ctx.now),
            link: ctx.link(path),
        }
    }
}

impl SecurityLogin<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(ctx.lang(), "mail.security_login.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_login::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("security_login", self.to, subject, pair))
    }
}

impl SecurityPassword<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = t(
            ctx.lang(),
            if self.reset {
                "mail.security_password.subject_reset"
            } else {
                "mail.security_password.subject"
            },
        )
        .to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        // Without `reset` the button leads to "Forgot password".
        let path = if self.reset {
            SECURITY_PATH
        } else {
            FORGOT_PATH
        };
        let v = SecurityView::linked(ctx, self.name, self.device, None, self.at, path);
        let pair = security_password::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_password", self.to, subject, pair))
    }
}

impl SecurityEmail<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(ctx.lang(), "mail.security_email.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_email::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_email", self.to, subject, pair))
    }
}

impl SecurityTotpAdded<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = t(ctx.lang(), "mail.security_totp_add.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        // For the first app the button leads to "Forgot password".
        let path = if self.first_app {
            FORGOT_PATH
        } else {
            SECURITY_PATH
        };
        let v = SecurityView::linked(ctx, self.name, self.device, Some(self.place), self.at, path);
        let pair = security_totp_add::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_totp_add", self.to, subject, pair))
    }
}

impl SecurityTotpRemoved<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = t(ctx.lang(), "mail.security_totp_remove.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_totp_remove::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_totp_remove", self.to, subject, pair))
    }
}

impl SecurityPasskey<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let key = if self.added {
            "mail.security_passkey.subject"
        } else {
            "mail.security_passkey.subject_remove"
        };
        let subject = t(ctx.lang(), key).to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_passkey::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_passkey", self.to, subject, pair))
    }
}

impl SecurityToken<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = t(ctx.lang(), "mail.security_token.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let t = TokenView {
            token_name: self.token_name,
            until: ctx.date_at_time(self.expires_at),
        };
        let pair = security_token::pair(ctx.lang(), &f, &v, &t)?;
        Ok(assemble("security_token", self.to, subject, pair))
    }
}

impl SecurityRecoveryUsed<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(
            ctx.lang(),
            "mail.security_recovery_used.subject",
            &[("app", &app)],
        );
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_recovery_used::pair(ctx.lang(), &f, &v, self)?;
        Ok(assemble("security_recovery_used", self.to, subject, pair))
    }
}

impl SecurityRecoveryCodes<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = t(ctx.lang(), "mail.security_recovery_codes.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, self.device, Some(self.place), self.at);
        let pair = security_recovery_codes::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("security_recovery_codes", self.to, subject, pair))
    }
}

impl SecurityMfaReset<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let lang = ctx.lang();
        let subject = t(lang, "mail.security_mfa_reset.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = SecurityView::new(ctx, self.name, "", None, self.at);
        let t = MfaResetView {
            by: self
                .by
                .map(full_name)
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| your_administrator(lang).into()),
            when: ctx.date_at_time(self.at),
        };
        let pair = security_mfa_reset::pair(lang, &f, &v, &t)?;
        Ok(assemble("security_mfa_reset", self.to, subject, pair))
    }
}

/// "A copy of your data is ready" (`export_ready`): the copy the user asked
/// for under Account › Profile can be downloaded there (`data_export`). A
/// security notice: someone else may have asked for it.
#[derive(Debug, Clone, Copy)]
pub struct ExportReady<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Name of the download.
    pub file: &'a str,
    /// Size in bytes.
    pub size: u64,
    /// From then on the copy is gone.
    pub expires_at: Timestamp,
}

/// Values of `export_ready`.
struct ExportReadyView<'a> {
    first: Option<String>,
    file: &'a str,
    /// "2.4 MB".
    size: String,
    /// "October 31, 2026 at 14:57".
    until: String,
    /// Account › Profile at its card "Your data", where the download is.
    link: String,
}

impl ExportReady<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let lang = ctx.lang();
        let subject = t(lang, "mail.export_ready.subject").to_owned();
        let f = Frame::new(ctx, &subject, self.to);
        let v = ExportReadyView {
            first: first_name(self.name),
            file: self.file,
            size: size(self.size, lang),
            until: ctx.date_at_time(self.expires_at),
            link: ctx.link("/hub/account/profile?show=data"),
        };
        let pair = export_ready::pair(lang, &f, &v)?;
        Ok(assemble("export_ready", self.to, subject, pair))
    }
}

/// Test email from Administration › Email (`system_test`): without a
/// greeting, because the address is arbitrary.
#[derive(Debug, Clone, Copy)]
pub struct SystemTest<'a> {
    pub to: &'a str,
}

impl SystemTest<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let app = &ctx.brand.app;
        let subject = tf(ctx.lang(), "mail.system_test.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let pair = system_test::pair(ctx.lang(), &f)?;
        Ok(assemble("system_test", self.to, subject, pair))
    }
}

/// A notification by email (`notifications`): title and text in the
/// recipient's language, who sent it and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    /// Empty without a text.
    pub text: String,
    /// The sending app's name, or the hub's.
    pub source: String,
    /// The notification's link; without one the hub's home page.
    pub path: Option<String>,
    pub at: Timestamp,
}

/// Digest (`digest`): daily or weekly, without security notices.
#[derive(Debug, Clone, Copy)]
pub struct Digest<'a> {
    pub to: &'a str,
    pub name: &'a str,
    /// Newest first; each with its link.
    pub notices: &'a [Notice],
}

/// A row of the digest.
struct DigestRow<'a> {
    title: &'a str,
    text: &'a str,
    source: &'a str,
    /// Relative time, e.g. "5 hours ago".
    time: String,
    /// The notification's link, so that one the bell does not show (sent by
    /// email only) can be opened too; none without one.
    link: Option<String>,
}

struct DigestView<'a> {
    first: Option<String>,
    /// "3 new notifications".
    count: String,
    rows: Vec<DigestRow<'a>>,
    /// The hub's home page with the bell ("Open Roedy Hub").
    link: String,
}

impl Digest<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let (lang, app) = (ctx.lang(), &ctx.brand.app);
        let subject = tf(lang, "mail.digest.subject", &[("app", &app)]);
        let f = Frame::new(ctx, &subject, self.to);
        let count = u64::try_from(self.notices.len()).unwrap_or(u64::MAX);
        let v = DigestView {
            first: first_name(self.name),
            count: plural(lang, "mail.digest.count", count, &[]),
            rows: self
                .notices
                .iter()
                .map(|notice| DigestRow {
                    title: &notice.title,
                    text: &notice.text,
                    source: &notice.source,
                    time: ago(notice.at, ctx.now, lang),
                    link: notice.path.as_deref().map(|path| ctx.link(path)),
                })
                .collect(),
            link: ctx.link(START_PATH),
        };
        let pair = digest::pair(lang, &f, &v)?;
        Ok(assemble("digest", self.to, subject, pair))
    }
}

/// One notification per mail (`digest_instant`), the subject its title.
#[derive(Debug, Clone, Copy)]
pub struct DigestInstant<'a> {
    pub to: &'a str,
    pub name: &'a str,
    pub notice: &'a Notice,
}

struct InstantView<'a> {
    first: Option<String>,
    title: &'a str,
    text: &'a str,
    source: &'a str,
    when: String,
    link: String,
}

impl DigestInstant<'_> {
    pub fn render(&self, ctx: &Context<'_>) -> anyhow::Result<Mail> {
        let subject = self.notice.title.clone();
        let f = Frame::new(ctx, &subject, self.to);
        let v = InstantView {
            first: first_name(self.name),
            title: &self.notice.title,
            text: &self.notice.text,
            source: &self.notice.source,
            when: ctx.format.when(self.notice.at, ctx.now),
            link: ctx.link(self.notice.path.as_deref().unwrap_or(START_PATH)),
        };
        let pair = digest_instant::pair(ctx.lang(), &f, &v)?;
        Ok(assemble("digest_instant", self.to, subject, pair))
    }
}

/// HTML and text template of a mail in each language, under
/// `templates/<lang>/`, all with the same values. `pair` renders them in the
/// recipient's language.
macro_rules! templates {
    ($($name:ident($en_html:tt, $en_text:tt, $de_html:tt, $de_text:tt) { $($field:ident: $ty:ty),* })*) => {$(
        mod $name {
            use super::*;

            #[derive(Template)]
            #[template(path = $en_html)]
            struct EnglishHtml<'a> {
                f: &'a Frame<'a>,
                $($field: $ty,)*
            }

            #[derive(Template)]
            #[template(path = $en_text)]
            struct EnglishText<'a> {
                f: &'a Frame<'a>,
                $($field: $ty,)*
            }

            #[derive(Template)]
            #[template(path = $de_html)]
            struct GermanHtml<'a> {
                f: &'a Frame<'a>,
                $($field: $ty,)*
            }

            #[derive(Template)]
            #[template(path = $de_text)]
            struct GermanText<'a> {
                f: &'a Frame<'a>,
                $($field: $ty,)*
            }

            /// HTML and text in `lang`.
            pub(super) fn pair<'a>(
                lang: Language,
                f: &'a Frame<'a>,
                $($field: $ty,)*
            ) -> askama::Result<(String, String)> {
                Ok(match lang {
                    // `System` is resolved before (`settings::Stored::lang`).
                    Language::English | Language::System => (
                        EnglishHtml { f, $($field,)* }.render()?,
                        EnglishText { f, $($field,)* }.render()?,
                    ),
                    Language::German => (
                        GermanHtml { f, $($field,)* }.render()?,
                        GermanText { f, $($field,)* }.render()?,
                    ),
                })
            }
        }
    )*};
}

templates! {
    invite("en/invite.html", "en/invite.txt", "de/invite.html", "de/invite.txt") {
        v: &'a InviteView
    }
    reset("en/reset.html", "en/reset.txt", "de/reset.html", "de/reset.txt") { v: &'a LinkView }
    password_link(
        "en/password_link.html", "en/password_link.txt",
        "de/password_link.html", "de/password_link.txt"
    ) {
        v: &'a PasswordLinkView
    }
    email_confirm(
        "en/email_confirm.html", "en/email_confirm.txt",
        "de/email_confirm.html", "de/email_confirm.txt"
    ) {
        v: &'a LinkView
    }
    security_login(
        "en/security_login.html", "en/security_login.txt",
        "de/security_login.html", "de/security_login.txt"
    ) {
        v: &'a SecurityView<'a>
    }
    security_password(
        "en/security_password.html", "en/security_password.txt",
        "de/security_password.html", "de/security_password.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityPassword<'a>
    }
    security_email(
        "en/security_email.html", "en/security_email.txt",
        "de/security_email.html", "de/security_email.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityEmail<'a>
    }
    security_totp_add(
        "en/security_totp_add.html", "en/security_totp_add.txt",
        "de/security_totp_add.html", "de/security_totp_add.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityTotpAdded<'a>
    }
    security_totp_remove(
        "en/security_totp_remove.html", "en/security_totp_remove.txt",
        "de/security_totp_remove.html", "de/security_totp_remove.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityTotpRemoved<'a>
    }
    security_passkey(
        "en/security_passkey.html", "en/security_passkey.txt",
        "de/security_passkey.html", "de/security_passkey.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityPasskey<'a>
    }
    security_token(
        "en/security_token.html", "en/security_token.txt",
        "de/security_token.html", "de/security_token.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a TokenView<'a>
    }
    security_recovery_used(
        "en/security_recovery_used.html", "en/security_recovery_used.txt",
        "de/security_recovery_used.html", "de/security_recovery_used.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a SecurityRecoveryUsed<'a>
    }
    security_recovery_codes(
        "en/security_recovery_codes.html", "en/security_recovery_codes.txt",
        "de/security_recovery_codes.html", "de/security_recovery_codes.txt"
    ) {
        v: &'a SecurityView<'a>
    }
    security_mfa_reset(
        "en/security_mfa_reset.html", "en/security_mfa_reset.txt",
        "de/security_mfa_reset.html", "de/security_mfa_reset.txt"
    ) {
        v: &'a SecurityView<'a>, t: &'a MfaResetView
    }
    digest(
        "en/digest.html", "en/digest.txt",
        "de/digest.html", "de/digest.txt"
    ) {
        v: &'a DigestView<'a>
    }
    digest_instant(
        "en/digest_instant.html", "en/digest_instant.txt",
        "de/digest_instant.html", "de/digest_instant.txt"
    ) {
        v: &'a InstantView<'a>
    }
    export_ready(
        "en/export_ready.html", "en/export_ready.txt",
        "de/export_ready.html", "de/export_ready.txt"
    ) {
        v: &'a ExportReadyView<'a>
    }
    system_test(
        "en/system_test.html", "en/system_test.txt",
        "de/system_test.html", "de/system_test.txt"
    ) {}
}

#[cfg(test)]
pub(super) mod tests {
    use std::{collections::BTreeSet, fmt::Display, fs, path::PathBuf};

    use super::*;
    use crate::{auth::device, settings::TimeFormat};

    /// Snapshots under `src/mailer/snapshots`, rendered in English: `*.txt`
    /// and `*.light.html`/`*.dark.html` per sample of [`mails`] (in German
    /// only `password_link.de.txt`). Regenerate
    /// them with `ROEDY_UPDATE_SNAPSHOTS=1 cargo test -p roedy-hub-server mailer`
    /// and review the diff.
    fn snapshot(name: &str, actual: &str) {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src/mailer/snapshots")
            .join(name);
        let actual = format!("{actual}\n");
        if std::env::var_os("ROEDY_UPDATE_SNAPSHOTS").is_some() {
            fs::write(&path, &actual).unwrap();
            return;
        }
        let expected = fs::read_to_string(&path)
            .unwrap_or_else(|_| panic!("snapshot {} missing", path.display()));
        assert!(
            expected == actual,
            "Snapshot {name} differs.\n--- expected\n{expected}\n--- actual\n{actual}"
        );
    }

    /// Whether `text` still contains a `{name}` placeholder.
    fn has_placeholder(text: &str) -> bool {
        text.match_indices('{').any(|(i, _)| {
            let rest = &text[i + 1..];
            rest.find('}').is_some_and(|end| {
                end > 0
                    && rest[..end]
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c == '_')
            })
        })
    }

    /// `html` declares `lang` on `<html>` and on the outer layout table, so
    /// clients that drop `<html>` (webmailers) keep the language.
    fn assert_lang(html: &str, lang: &str) {
        let doctype = format!("<!DOCTYPE html>\n<html lang=\"{lang}\">");
        assert!(html.starts_with(&doctype), "<html lang> is not {lang}");
        let outer = &html[html.find("<table").expect("no table")..];
        let table = format!("<table role=\"presentation\" lang=\"{lang}\" width=\"100%\"");
        assert!(outer.starts_with(&table), "outer table lang is not {lang}");
    }

    /// `german` is the German rendering of the same mail as `english`: the
    /// subject comes from the German texts, body and HTML are translated,
    /// every placeholder is filled and the HTML declares German, the English
    /// one English.
    fn assert_german(english: &Mail, german: &Mail, app: &str) {
        let name = english.template;
        assert_eq!(german.template, name);
        assert_eq!(german.to, english.to, "{name}");
        let args: [(&str, &dyn Display); 1] = [("app", &app)];
        if name == "digest_instant" {
            // The subject is the notification's title in the recipient's
            // language.
            let title = &digest_notices(Language::German)[0].title;
            assert_eq!(&german.subject, title, "{name}");
        } else {
            let keys = [
                format!("mail.{name}.subject"),
                "mail.security_password.subject_reset".to_owned(),
                "mail.security_passkey.subject_remove".to_owned(),
            ];
            let key = keys
                .iter()
                .find(|key| tf(Language::English, key, &args) == english.subject)
                .unwrap_or_else(|| panic!("{name}: no key for {:?}", english.subject));
            assert_eq!(german.subject, tf(Language::German, key, &args), "{name}");
        }
        assert_ne!(german.text, english.text, "{name}: text not translated");
        assert_ne!(german.html, english.html, "{name}: HTML not translated");
        assert_lang(&german.html, "de");
        assert_lang(&english.html, "en");
        for mail in [english, german] {
            for text in [&mail.subject, &mail.text, &mail.html] {
                assert!(!has_placeholder(text), "{name}: placeholder in {text}");
            }
        }
    }

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    /// Every detail of the footer filled in.
    fn brand() -> Brand {
        Brand {
            org: Some("Example Ltd".into()),
            support: Some("support@example.com".into()),
            imprint: Some("https://example.com/imprint".into()),
            privacy: Some("https://example.com/privacy".into()),
            ..Brand::default()
        }
    }

    fn with_context<T>(brand: &Brand, theme: Theme, f: impl FnOnce(&Context<'_>) -> T) -> T {
        with_context_in(brand, theme, Language::English, f)
    }

    fn with_context_in<T>(
        brand: &Brand,
        theme: Theme,
        lang: Language,
        f: impl FnOnce(&Context<'_>) -> T,
    ) -> T {
        with_format(brand, theme, Format::default().with_lang(lang), f)
    }

    fn with_format<T>(
        brand: &Brand,
        theme: Theme,
        format: Format,
        f: impl FnOnce(&Context<'_>) -> T,
    ) -> T {
        let public_url = Url::parse("https://hub.example.com/").unwrap();
        f(&Context {
            brand,
            theme,
            format: &format,
            public_url: &public_url,
            // October 24, 2026, 18:00 in Berlin; "Today" is the 24th.
            now: at("2026-10-24T16:00:00Z"),
        })
    }

    /// 15:57 in Berlin (summer time).
    const AT: &str = "2026-10-24T13:57:00Z";
    /// Documentation address (RFC 5737) of the sample sessions.
    const IP: &str = "198.51.100.56";

    fn place() -> Place<'static> {
        Place {
            place: None,
            ip: IP.parse().unwrap(),
        }
    }

    fn invite() -> Invite<'static> {
        Invite {
            to: "jonas@example.com",
            name: Some("Jonas"),
            inviter: Some("Max Example"),
            role: Role::User,
            token: "k7Qe2xR9",
            expires_at: at("2026-10-30T14:57:00Z"),
        }
    }

    fn password(reset: bool, sole_admin: bool) -> SecurityPassword<'static> {
        SecurityPassword {
            to: "max@example.net",
            name: "Max Example",
            device: "Safari on iPhone",
            reset,
            sole_admin,
            at: at(AT),
        }
    }

    fn totp_added(first_app: bool, sole_admin: bool) -> SecurityTotpAdded<'static> {
        SecurityTotpAdded {
            to: "max@example.net",
            name: "Max Example",
            app: "Authenticator app",
            first_app,
            sole_admin,
            device: "Safari on iPhone",
            place: place(),
            at: at(AT),
        }
    }

    fn totp_removed(last: bool) -> SecurityTotpRemoved<'static> {
        SecurityTotpRemoved {
            to: "max@example.net",
            name: "Max Example",
            app: "Authenticator app",
            last,
            device: "Safari on iPhone",
            place: place(),
            at: at(AT),
        }
    }

    fn passkey(added: bool) -> SecurityPasskey<'static> {
        SecurityPasskey {
            to: "max@example.net",
            name: "Max Example",
            passkey: "Google Password Manager",
            added,
            device: "Safari on iPhone",
            place: place(),
            at: at(AT),
        }
    }

    fn access_token() -> SecurityToken<'static> {
        SecurityToken {
            to: "max@example.net",
            name: "Max Example",
            token_name: "Home Assistant",
            // 90 days later: 14:57 in Berlin (winter time).
            expires_at: at("2027-01-22T13:57:00Z"),
            device: "Safari on iPhone",
            place: place(),
            at: at(AT),
        }
    }

    fn recovery_used(remaining: u32, new_device: bool) -> SecurityRecoveryUsed<'static> {
        SecurityRecoveryUsed {
            to: "max@example.net",
            name: "Max Example",
            remaining,
            total: 10,
            new_device,
            device: "Safari on iPhone",
            place: place(),
            at: at(AT),
        }
    }

    /// One sample per template and variant, in the language of `ctx`.
    fn mails(ctx: &Context<'_>) -> Vec<(&'static str, Mail)> {
        let lang = ctx.lang();
        let safari = device::label(Some("Safari"), Some("iPhone"), lang);
        let chrome = device::label(Some("Chrome"), Some("macOS"), lang);
        let authenticator = t(lang, "totp.default_name");

        vec![
            ("invite", invite().render(ctx).unwrap()),
            (
                "reset",
                Reset {
                    to: "max@example.net",
                    name: "Max Example",
                    token: "Zm4pT1",
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "password_link",
                PasswordLink {
                    to: "max@example.net",
                    name: "Max Example",
                    by: Some("Example, Anna"),
                    token: "Hq7mV3",
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "email_confirm",
                EmailConfirm {
                    to: "max.example@example.com",
                    name: "Max Example",
                    token: "b3Xr8kQ2vN",
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_login",
                SecurityLogin {
                    to: "max@example.net",
                    name: "Max Example",
                    device: &safari,
                    place: Place {
                        place: Some("Hamburg, Germany"),
                        ..place()
                    },
                    at: at(AT),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_password",
                SecurityPassword {
                    device: &safari,
                    ..password(false, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_password_sole_admin",
                SecurityPassword {
                    device: &safari,
                    ..password(false, true)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_password_reset",
                SecurityPassword {
                    device: &safari,
                    ..password(true, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_email",
                SecurityEmail {
                    to: "max@example.net",
                    name: "Example, Max",
                    new_email: "max.example@example.com",
                    device: &chrome,
                    place: Place {
                        place: None,
                        ip: "203.0.113.2".parse().unwrap(),
                    },
                    at: at(AT),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_totp_add",
                SecurityTotpAdded {
                    app: authenticator,
                    device: &safari,
                    ..totp_added(false, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_totp_add_first",
                SecurityTotpAdded {
                    app: authenticator,
                    device: &safari,
                    ..totp_added(true, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_totp_add_first_sole_admin",
                SecurityTotpAdded {
                    app: authenticator,
                    device: &safari,
                    ..totp_added(true, true)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_totp_remove",
                SecurityTotpRemoved {
                    app: authenticator,
                    device: &safari,
                    ..totp_removed(false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_totp_remove_last",
                SecurityTotpRemoved {
                    app: authenticator,
                    device: &safari,
                    ..totp_removed(true)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_passkey_add",
                SecurityPasskey {
                    device: &safari,
                    ..passkey(true)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_passkey_remove",
                SecurityPasskey {
                    device: &safari,
                    ..passkey(false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_token",
                SecurityToken {
                    device: &safari,
                    ..access_token()
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_recovery_used",
                SecurityRecoveryUsed {
                    device: &safari,
                    ..recovery_used(7, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_recovery_used_new_device",
                SecurityRecoveryUsed {
                    device: &safari,
                    ..recovery_used(7, true)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_recovery_used_none",
                SecurityRecoveryUsed {
                    device: &safari,
                    ..recovery_used(0, false)
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_recovery_codes",
                SecurityRecoveryCodes {
                    to: "max@example.net",
                    name: "Max Example",
                    device: &chrome,
                    place: place(),
                    at: at(AT),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "security_mfa_reset",
                SecurityMfaReset {
                    to: "max@example.net",
                    name: "Max Example",
                    by: Some("Example, Anna"),
                    at: at(AT),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "digest",
                Digest {
                    to: "max@example.net",
                    name: "Max Example",
                    notices: &newest_first(digest_notices(lang)),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "digest_instant",
                DigestInstant {
                    to: "max@example.net",
                    name: "Max Example",
                    notice: &digest_notices(lang).remove(0),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "export_ready",
                ExportReady {
                    to: "max@example.net",
                    name: "Max Example",
                    file: "roedy-hub-max-example.zip",
                    size: 2_516_582,
                    expires_at: at("2026-10-31T13:57:00Z"),
                }
                .render(ctx)
                .unwrap(),
            ),
            (
                "system_test",
                SystemTest {
                    to: "max@example.net",
                }
                .render(ctx)
                .unwrap(),
            ),
        ]
    }

    fn newest_first(mut notices: Vec<Notice>) -> Vec<Notice> {
        notices.sort_by_key(|notice| std::cmp::Reverse(notice.at));
        notices
    }

    /// Notifications relative to `now` of [`with_context`], as an app and
    /// the hub send them, in `lang`.
    fn digest_notices(lang: Language) -> Vec<Notice> {
        let german = lang == Language::German;
        let notice = |title: (&str, &str), text: (&str, &str), source: &str, when: &str| Notice {
            title: (if german { title.1 } else { title.0 }).to_owned(),
            text: (if german { text.1 } else { text.0 }).to_owned(),
            source: source.to_owned(),
            path: None,
            at: at(when),
        };
        vec![
            notice(
                ("Invitation: Team meeting", "Einladung: Teamtreffen"),
                (
                    "Alex Example invites you to Thursday, 10:00.",
                    "Alex Example lädt Sie zu Donnerstag, 10:00 ein.",
                ),
                "Calendar",
                "2026-10-24T11:00:00Z",
            ),
            notice(
                (
                    "Mia Example accepted the invitation",
                    "Mia Example hat die Einladung angenommen",
                ),
                (
                    "mia@example.com can sign in now.",
                    "mia@example.com kann sich jetzt anmelden.",
                ),
                APP_NAME,
                "2026-10-23T07:00:00Z",
            ),
            notice(
                ("Shared with you", "Mit Ihnen geteilt"),
                ("", ""),
                "Contacts",
                "2026-10-24T15:58:30Z",
            ),
        ]
        .into_iter()
        .zip([
            Some("/calendar/events/01JDX8"),
            Some("/hub/admin/users"),
            None,
        ])
        .map(|(notice, path)| Notice {
            path: path.map(str::to_owned),
            ..notice
        })
        .collect()
    }

    #[test]
    fn text_snapshots() {
        let brand = brand();
        with_context(&brand, Theme::Light, |ctx| {
            for (name, mail) in mails(ctx) {
                snapshot(&format!("{name}.txt"), &mail.text);
            }
        });
    }

    #[test]
    fn html_snapshots_light_and_dark() {
        let brand = brand();
        for (theme, suffix) in [(Theme::Light, "light"), (Theme::Dark, "dark")] {
            with_context(&brand, theme, |ctx| {
                for (name, mail) in mails(ctx) {
                    snapshot(&format!("{name}.{suffix}.html"), &mail.html);
                }
            });
        }
    }

    /// The password link in German as well (`password_link.de.txt`): its
    /// wording was agreed in both languages.
    #[test]
    fn password_link_in_german() {
        let brand = brand();
        with_context_in(&brand, Theme::Light, Language::German, |ctx| {
            let (_, mail) = mails(ctx)
                .into_iter()
                .find(|(name, _)| *name == "password_link")
                .unwrap();
            assert_eq!(mail.subject, "Neues Passwort für Roedy Hub festlegen");
            snapshot("password_link.de.txt", &mail.text);
        });
    }

    /// Recipients elsewhere with another clock or language
    /// (`settings::Stored::format`): the sign-in notice ("Today" with a time)
    /// and the invitation (a date days ahead), as `<sample>@<zone>.txt`.
    const ZONES: [(&str, &str, TimeFormat, Language); 3] = [
        (
            "new_york",
            "America/New_York",
            TimeFormat::H12,
            Language::English,
        ),
        ("tokyo", "Asia/Tokyo", TimeFormat::H24, Language::German),
        (
            "london",
            "Europe/London",
            TimeFormat::H24,
            Language::English,
        ),
    ];

    #[test]
    fn text_in_the_recipients_zone_and_clock() {
        let brand = brand();
        for (suffix, zone, time, lang) in ZONES {
            let format = Format::new(zone, time, lang);
            with_format(&brand, Theme::Light, format, |ctx| {
                for (name, mail) in mails(ctx) {
                    if ["security_login", "invite"].contains(&name) {
                        snapshot(&format!("{name}@{suffix}.txt"), &mail.text);
                    }
                }
            });
        }
    }

    /// Every snapshot belongs to a sample: none is left over from a removed
    /// one.
    #[test]
    fn no_stale_snapshots() {
        let brand = brand();
        let names: Vec<_> = with_context(&brand, Theme::Light, mails)
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/mailer/snapshots");
        for entry in fs::read_dir(dir).unwrap() {
            let file = entry.unwrap().file_name().to_string_lossy().into_owned();
            if file.starts_with('.') {
                continue;
            }
            let stem = file.split(['.', '@']).next().unwrap();
            assert!(names.contains(&stem), "stale snapshot {file}");
            if let Some((_, zone)) = file.split('.').next().unwrap().split_once('@') {
                assert!(
                    ZONES.iter().any(|(suffix, ..)| *suffix == zone),
                    "stale snapshot {file}"
                );
            }
        }
    }

    #[test]
    fn subjects_and_recipients() {
        let brand = brand();
        with_context(&brand, Theme::Light, |ctx| {
            let subjects: Vec<_> = mails(ctx)
                .into_iter()
                .map(|(_, mail)| (mail.template, mail.to, mail.subject))
                .collect();
            let net = "max@example.net";
            let expected = [
                ("invite", "jonas@example.com", "Invitation to Roedy Hub"),
                ("reset", net, "Reset your Roedy Hub password"),
                ("password_link", net, "Set a new password for Roedy Hub"),
                (
                    "email_confirm",
                    "max.example@example.com",
                    "Confirm your new email address for Roedy Hub",
                ),
                ("security_login", net, "New sign-in to Roedy Hub"),
                ("security_password", net, "Your password was changed"),
                ("security_password", net, "Your password was changed"),
                ("security_password", net, "Your password was reset"),
                (
                    "security_email",
                    net,
                    "Your email address for Roedy Hub is being changed",
                ),
                ("security_totp_add", net, "Authenticator app added"),
                ("security_totp_add", net, "Authenticator app added"),
                ("security_totp_add", net, "Authenticator app added"),
                ("security_totp_remove", net, "Authenticator app removed"),
                ("security_totp_remove", net, "Authenticator app removed"),
                ("security_passkey", net, "Passkey added"),
                ("security_passkey", net, "Passkey removed"),
                ("security_token", net, "Access token created"),
                (
                    "security_recovery_used",
                    net,
                    "Recovery code used to sign in to Roedy Hub",
                ),
                (
                    "security_recovery_used",
                    net,
                    "Recovery code used to sign in to Roedy Hub",
                ),
                (
                    "security_recovery_used",
                    net,
                    "Recovery code used to sign in to Roedy Hub",
                ),
                (
                    "security_recovery_codes",
                    net,
                    "New recovery codes generated",
                ),
                (
                    "security_mfa_reset",
                    net,
                    "Multi-factor authentication reset",
                ),
                ("digest", net, "Your Roedy Hub digest"),
                ("digest_instant", net, "Invitation: Team meeting"),
                ("export_ready", net, "A copy of your data is ready"),
                ("system_test", net, "Test email from Roedy Hub"),
            ];
            let expected: Vec<_> = expected
                .into_iter()
                .map(|(t, to, s)| (t, to.to_owned(), s.to_owned()))
                .collect();
            assert_eq!(subjects, expected);
        });
    }

    /// A mail whose link unlocks something on its own never stays in the
    /// sending account's "Sent" ([`Mail::has_token`]): the list there names
    /// every template with such a link, and no other.
    #[test]
    fn mails_with_a_token_link_are_marked() {
        let brand = brand();
        with_context(&brand, Theme::Light, |ctx| {
            for (name, mail) in mails(ctx) {
                let token = ["/invite/", "/login/reset/", "/confirm-email?token="]
                    .iter()
                    .any(|path| mail.text.contains(path));
                assert_eq!(mail.has_token(), token, "{name}");
            }
        });
    }

    #[test]
    fn german_renderings() {
        let brand = brand();
        let english = with_context(&brand, Theme::Light, mails);
        let german = with_context_in(&brand, Theme::Light, Language::German, mails);
        assert_eq!(english.len(), german.len());
        for ((name, english), (german_name, german)) in english.iter().zip(&german) {
            assert_eq!(name, german_name);
            assert_german(english, german, &brand.app);
        }
    }

    /// The pages `body` names, as area and page: "Account › Security", with
    /// `arrow` between the two.
    fn pages<'a>(body: &'a str, arrow: &str) -> BTreeSet<(&'a str, &'a str)> {
        let no_letter = |c: char| !c.is_alphabetic();
        let parts: Vec<_> = body.split(arrow).collect();
        parts
            .windows(2)
            .map(|sides| {
                (
                    sides[0].rsplit(no_letter).next().unwrap(),
                    sides[1].split(no_letter).next().unwrap(),
                )
            })
            .collect()
    }

    /// HTML and text of a mail name the same pages, and the own account's
    /// under "Account" as the web app does, not under "Settings".
    #[test]
    fn html_and_text_name_the_same_pages() {
        let brand = brand();
        for (lang, settings, download) in [
            (Language::English, "Settings", ("Account", "Profile")),
            (Language::German, "Einstellungen", ("Konto", "Profil")),
        ] {
            with_context_in(&brand, Theme::Light, lang, |ctx| {
                for (name, mail) in mails(ctx) {
                    let mut html = pages(&mail.html, " › ");
                    let text = pages(&mail.text, " > ");
                    if name == "export_ready" {
                        // The text says where the download is, in the HTML a
                        // button leads there.
                        assert!(html.insert(download), "{name}: {html:?}");
                    }
                    assert_eq!(html, text, "{name}");
                    assert!(
                        html.iter().all(|(area, _)| *area != settings),
                        "{name}: {html:?}"
                    );
                }
            });
        }
    }

    /// In the text a link follows what it opens: a page named right before it
    /// is the one it leads to.
    #[test]
    fn a_page_named_before_a_link_is_where_it_leads() {
        let brand = brand();
        let pages = [
            ("Account > Profile:", "/hub/account/profile"),
            ("Account > Security:", "/hub/account/security"),
            ("Konto > Profil:", "/hub/account/profile"),
            ("Konto > Sicherheit:", "/hub/account/security"),
        ];
        for lang in [Language::English, Language::German] {
            with_context_in(&brand, Theme::Light, lang, |ctx| {
                let mut named = 0;
                for (name, mail) in mails(ctx) {
                    let lines: Vec<_> = mail.text.lines().collect();
                    for pair in lines.windows(2) {
                        if let Some((_, path)) =
                            pages.iter().find(|(page, _)| pair[0].ends_with(page))
                        {
                            assert!(pair[1].contains(path), "{name}: {pair:?}");
                            named += 1;
                        }
                    }
                }
                assert!(named > 0, "no page named before a link");
            });
        }
    }

    #[test]
    fn dark_uses_the_dark_colors() {
        let brand = brand();
        let light = with_context(&brand, Theme::Light, |ctx| invite().render(ctx).unwrap());
        let dark = with_context(&brand, Theme::Dark, |ctx| invite().render(ctx).unwrap());
        assert!(light.html.contains(LIGHT.page) && !light.html.contains(DARK.page));
        assert!(dark.html.contains(DARK.page) && !dark.html.contains(LIGHT.page));
        assert_eq!(light.text, dark.text);
    }

    /// The hub's mails, as it sends them: every footer names the hub and
    /// links nothing – no support address, legal notice or privacy policy, in
    /// both languages and themes.
    #[test]
    fn defaults_without_details() {
        let brand = Brand::default();
        for lang in [Language::English, Language::German] {
            for theme in [Theme::Light, Theme::Dark] {
                with_context_in(&brand, theme, lang, |ctx| {
                    for (name, mail) in mails(ctx) {
                        assert!(
                            mail.text.contains("\n--\nRoedy Hub"),
                            "{name}: {}",
                            mail.text
                        );
                        assert!(!mail.html.contains("mailto:"), "{name}: {}", mail.html);
                        for word in ["Legal notice", "Privacy policy", "Impressum", "Datenschutz"] {
                            assert!(!mail.text.contains(word), "{name}: {word}");
                            assert!(!mail.html.contains(word), "{name}: {word}");
                        }
                    }
                });
            }
        }
    }

    /// Every mail is headed by the hub's logo on its plate, in light and dark
    /// alike: the plate's colour behind it shows where pictures are blocked.
    /// The buttons have the hub's colour too.
    #[test]
    fn the_hubs_logo_heads_every_mail() {
        let brand = brand();
        for theme in [Theme::Light, Theme::Dark] {
            with_context(&brand, theme, |ctx| {
                for (name, mail) in mails(ctx) {
                    assert!(mail.html.contains(
                        r##"<td width="40" height="40" bgcolor="#f5a06e" aria-hidden="true" style="width:40px;height:40px;padding:0;border-radius:13.33px;background:#f5a06e;vertical-align:middle"><img src="https://hub.example.com/_hub/mail-logo.png" width="40" height="40" alt="" style="display:block;width:40px;height:40px;border:0;border-radius:13.33px"></td>"##
                    ), "{name}: {}", mail.html);
                    assert_eq!(mail.html.matches("<img ").count(), 1, "{name}");
                    let buttons = mail.html.matches("border-radius:9999px;background:");
                    let apricot = mail.html.matches("border-radius:9999px;background:#f5a06e");
                    assert_eq!(apricot.count(), buttons.count(), "{name}");
                }
            });
        }
    }

    /// The logo the mails link to is the web app's file (it serves its
    /// `static/` folder at the root of the origin), with twice the pixels of
    /// the 40 px the layout shows it at.
    #[test]
    fn the_logo_is_a_file_of_the_web_app() {
        let file = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/web/static")
            .join(LOGO_PATH.trim_start_matches('/'));
        let png = fs::read(&file).unwrap_or_else(|error| panic!("{}: {error}", file.display()));
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "{}", file.display());
        let size = imagesize::blob_size(&png).unwrap();
        assert_eq!((size.width, size.height), (80, 80), "{}", file.display());
    }

    #[test]
    fn html_escapes_values_text_does_not() {
        let brand = Brand {
            app: "<b>A&B</b>".into(),
            ..Brand::default()
        };
        let mail = with_context(&brand, Theme::Light, |ctx| {
            Invite {
                name: Some("Jo\"<i>"),
                ..invite()
            }
            .render(ctx)
            .unwrap()
        });
        // askama escapes numerically.
        assert!(mail.html.contains("Hi Jo&#34;&#60;i&#62;,"));
        assert!(
            mail.html
                .contains("<title>Invitation to &#60;b&#62;A&#38;B&#60;/b&#62;</title>")
        );
        assert!(!mail.html.contains("<b>A&B</b>"));
        assert!(mail.text.starts_with("Hi Jo\"<i>,"));
        assert_eq!(mail.subject, "Invitation to <b>A&B</b>");
    }

    #[test]
    fn links_only_http_with_host_and_without_spaces() {
        for ok in ["https://example.com/imprint", "HTTP://example.com"] {
            assert!(is_link(ok), "{ok}");
        }
        for bad in [
            "javascript:alert(1)",
            "data:text/html,x",
            "https://",
            "https://exa mple.com",
            "https://example.com/\n",
            "ftp://example.com",
        ] {
            assert!(!is_link(bad), "{bad}");
        }
        assert!(is_address("support@example.com"));
        for bad in [
            "support",
            "@example.com",
            "a@b?subject=x",
            "a b@example.com",
        ] {
            assert!(!is_address(bad), "{bad}");
        }
    }

    /// The links lead to the hub's pages at the origin of the public address,
    /// where the logo is too.
    #[test]
    fn links_use_the_origin() {
        let brand = Brand::default();
        let format = Format::default();
        let public_url = Url::parse("https://hub.example.com/subpath/").unwrap();
        let ctx = Context {
            brand: &brand,
            theme: Theme::Light,
            format: &format,
            public_url: &public_url,
            now: at("2026-10-24T16:00:00Z"),
        };
        let link = |mail: Mail, path: &str| {
            let url = format!("\nhttps://hub.example.com{path}");
            assert!(mail.text.contains(&url), "{}: {}", mail.template, mail.text);
        };
        let invitation = invite().render(&ctx).unwrap();
        assert!(
            invitation
                .html
                .contains(r#"<img src="https://hub.example.com/_hub/mail-logo.png" "#),
            "{}",
            invitation.html
        );
        link(invitation, "/invite/k7Qe2xR9\n");
        let reset = Reset {
            to: "max@example.net",
            name: "",
            token: "Zm4pT1",
        };
        link(reset.render(&ctx).unwrap(), "/login/reset/Zm4pT1");
        let confirm = EmailConfirm {
            to: "max@example.net",
            name: "",
            token: "b3Xr8kQ2vN",
        };
        link(
            confirm.render(&ctx).unwrap(),
            "/confirm-email?token=b3Xr8kQ2vN",
        );
        link(
            password(true, false).render(&ctx).unwrap(),
            "/hub/account/security",
        );
        link(
            password(false, false).render(&ctx).unwrap(),
            "/login/forgot",
        );
        link(
            totp_added(true, false).render(&ctx).unwrap(),
            "/login/forgot",
        );
        link(
            totp_added(false, false).render(&ctx).unwrap(),
            "/hub/account/security",
        );
        // "Open Roedy Hub" and a notification without a link of its own: the
        // home page itself, not an address that only leads there.
        let notices = digest_notices(Language::English);
        let without = notices.iter().find(|notice| notice.path.is_none());
        let digest = Digest {
            to: "max@example.net",
            name: "",
            notices: &notices,
        };
        link(digest.render(&ctx).unwrap(), "/hub/start\n");
        let instant = DigestInstant {
            to: "max@example.net",
            name: "",
            notice: without.unwrap(),
        };
        link(instant.render(&ctx).unwrap(), "/hub/start\n");

        let mail = SecurityPassword {
            name: "",
            ..password(true, false)
        }
        .render(&ctx)
        .unwrap();
        assert!(mail.text.starts_with("Hi,\n"));
        assert!(mail.text.contains("Time: Today, 15:57\n"), "{}", mail.text);
        let mail = invite().render(&ctx).unwrap();
        assert!(
            mail.text
                .contains("The link is valid until October 30, 2026."),
            "{}",
            mail.text
        );
    }

    /// The sole administrator is sent to the server operator and
    /// `roedy-hub reset-admin`, nobody else; after "Reset password" and for
    /// further apps it makes no difference.
    #[test]
    fn sole_admin_only_changes_its_variants() {
        let brand = brand();
        with_context(&brand, Theme::Light, |ctx| {
            let same = |a: Mail, b: Mail| a.text == b.text && a.html == b.html;
            let render = |mail: &dyn Fn(bool) -> Mail| same(mail(false), mail(true));
            assert!(render(&|sole| password(true, sole).render(ctx).unwrap()));
            assert!(render(&|sole| totp_added(false, sole).render(ctx).unwrap()));
            assert!(!render(&|sole| password(false, sole).render(ctx).unwrap()));
            assert!(!render(&|sole| totp_added(true, sole).render(ctx).unwrap()));
            for sole in [false, true] {
                for mail in [
                    password(false, sole).render(ctx).unwrap(),
                    totp_added(true, sole).render(ctx).unwrap(),
                ] {
                    assert_eq!(mail.html.contains("server operator"), sole);
                    assert_eq!(mail.text.contains("server operator"), sole);
                    assert_eq!(mail.text.contains("roedy-hub reset-admin"), sole);
                    assert_eq!(mail.html.contains("roedy-hub reset-admin"), sole);
                }
            }
        });
    }

    fn spans(text: &str, open: &str, close: &str) -> Vec<String> {
        let mut found = Vec::new();
        let mut rest = text;
        while let Some(start) = rest.find(open) {
            let Some(len) = rest[start..].find(close) else {
                break;
            };
            let span = &rest[start..start + len + close.len()];
            found.push(span.split_whitespace().collect::<Vec<_>>().join(" "));
            rest = &rest[start + len + close.len()..];
        }
        found
    }

    #[test]
    fn translations_share_the_template_structure() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("templates");
        let names = |lang: &str| {
            let mut names: Vec<_> = fs::read_dir(dir.join(lang))
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        };
        let english_names = names("en");
        assert!(english_names.len() > 1, "no templates found");
        assert_eq!(english_names, names("de"));
        // Language-specific parts: the language of the layout path and of the
        // `lang` attribute.
        let neutral = |text: &str| {
            text.replace("\"en/", "\"lang/")
                .replace("\"de/", "\"lang/")
                .replace("lang=\"en\"", "lang=\"\"")
                .replace("lang=\"de\"", "lang=\"\"")
        };
        for name in english_names {
            let english = neutral(&fs::read_to_string(dir.join("en").join(&name)).unwrap());
            let german = neutral(&fs::read_to_string(dir.join("de").join(&name)).unwrap());
            assert_eq!(
                spans(&english, "{%", "%}"),
                spans(&german, "{%", "%}"),
                "{name}: askama tags"
            );
            let sorted = |text: &str| {
                let mut found = spans(text, "{{", "}}");
                found.sort();
                found
            };
            assert_eq!(sorted(&english), sorted(&german), "{name}: expressions");
            if name.ends_with(".html") {
                assert_eq!(
                    spans(&english, "<", ">"),
                    spans(&german, "<", ">"),
                    "{name}: HTML tags"
                );
            }
            assert_ne!(english, german, "{name}: not translated");
        }
    }
}
