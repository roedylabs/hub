The account's settings in the new design of the "Roedy Hub" design canvas, page "Settings › Account" (artboards Profile, Security, Notifications, Log – new – and Confirm email), with one new frame for every setting. Stacked on #52 (the username's removal); it needs a rebase once #52 is merged.

## What changed

**Frame** (`@roedy/ui` `Settings*` components, for every settings page) – desktop: the header, a sidebar with "Back to home", the title and the groups Account (Profile, Security, Notifications, Log), Mail server (Email accounts) and Display & language (Appearance, Language & region, General), the page in a panel with its cards in two columns (`settingsStacks()`); phone: a bar with Back and the title over the list of settings (the account on top with photo and address, each setting with what is set – "Multi-factor on", "2 accounts", "Paused until 14:00" …, a badge for accounts that need a sign-in, the hub's version) or the page. Document titles "Profile · Settings · ‹organisation›". Email accounts, Appearance, Language & region and General keep their current content in their 780 px column inside the new panel until their own canvas pages. The routes stay under `/settings/…`; the confirmation link is now `/confirm-email?token=…`. The toast has the design's look everywhere (a tilted tile with the symbol of what happened, the error toast a warning).

**Profile** – a hero with the profile picture (or the initials on one of six colours) and its camera button, name, address, role and member since; "Profile picture" (upload – resized to 512 px WebP in the browser, which drops the metadata –, remove, colour); the details as value tiles: display name (its editor in the tile), email address (one form: new address twice, password and a code from the chosen authenticator app; "Confirmation pending" with resend and discard), user ID with copy; access (role, the apps); a summary of sign-in and security with a link to Security; "Your data" with the privacy policy (left out without one); "Delete account" with its confirmation, blocked with a banner for the only administrator. `?change=email` opens the email form (Notifications › "Change address").

**Security** – a verdict banner (well protected / password alone / recovery codes running low) with the one step that fixes it; the password (its form in the tile, rules, "Forgot password?", signs out every other device); multi-factor (a tile per authenticator app with last use, removing asks for password and code inside the tile, the last tile adds one with QR code and key); recovery codes (ten slots, new codes confirmed in the tile and shown there once, the lock after too many attempts); signed-in devices (sign out one, or all others after a confirmation) with the GeoIP credit; recent activity from the log with "Show all". The code fields pick the authenticator app the code comes from; the server checks the code against that app.

**Notifications** – a banner (in the loop with counts per channel and the quiet hours / paused / bell off / only security left, each with its one step: Resume, Turn the bell on, Recommended settings); Channels: the bell (switch, unread count), the address emails go to ("Send test email", "Change address", how emails arrive: one by one, daily or Mondays at 07:00) and push on this device (switch, test, blocked, unsupported, iPhone hint); Do not disturb: pause for 1 hour, 3 hours or until tomorrow 08:00, quiet hours with fixed start (20–23) and end (06–09) and weekends "nights only" or "all day"; a table per source – the hub, Administration (administrators), each app with topics – with a check box per channel (bell, email, push), security locked on bell and email; "Recently at the bell" with the newest four notices and "Open the bell" (the bell's new `show()`).

**Log** (new, `/settings/log`) – the user's own log of the last 90 days (at most the newest 1000 entries, then a sentence says so): filters for category (sign-ins, security, profile, email accounts, settings – `?cat=` too), period, device, "Only unusual" (blocked sign-ins, devices that never signed in) and a search; entries grouped by "Last 7 days" and month with symbol, text, device and place; an administrator's change shows as "By an administrator" without device or address; a help card ("Something unfamiliar?": change password, sign out other devices).

**Confirm email** – on the sign-in's frame: checking (heading, grey placeholders, the button greyed out), the new address and – only for the signed-in owner – the current one struck through, "Confirm email address" and what to do if it wasn't you; confirmed / already confirmed with "Continue to …"; address taken meanwhile and link invalid with "Open profile" and "Back to sign-in"; check failed with "Try again" (failing again shakes), too many links tried with the lock's sentence and a new check when it ends, a failed confirmation with a sentence under the button.

**Server**
- `GET auth/log`: the own log (own actions, blocked sign-ins, an administrator's changes to the account without who and where), 90 days or the retention if shorter, at most 1000 entries; categories, whitelisted details, the device from the user agent (`audit_log.user_agent`, new), `bad` and `unknown`. Settings changes are logged as `settings.change` with the keys, merged within ten minutes; adding, signing in and removing Stalwart accounts and a server's rejection are logged too.
- Avatar: `PUT/DELETE auth/me/avatar` (PNG, JPEG, WebP; no SVG), `PUT auth/me/avatar/color`, `GET users/:id/avatar` (signed-in users, cached for good); table `avatars`; `user.avatar` in `GET session` and `auth/me`, also `created_at` in `auth/me`; `hub.version` in `GET session`.
- Notification settings `bell` (off: nothing reaches the bell), `pause_until`, `quiet_weekend`, fixed quiet-hour choices; the schedule honours pause and weekends. Hub topics `apps` (an app stops responding or waits for pairing) and `users` (an invitation accepted or expired) for administrators, sent by the health poll, app creation, invitation accept and the session cleanup (`invitations.expiry_noticed_at`). `POST notifications/test-email` (three an hour).
- Codes are checked against the authenticator app the user picked (`code_app` for password, email and multi-factor changes).
- Email confirmation: state `taken`, `current_email` only for the owner's own session.
- Reserved slugs: `settings` and `confirm-email` are now the hub's pages (an app named `settings` would have shadowed the settings); `account` stays reserved.
- Mails name "Settings › Security / Notifications / Profile" instead of "Account › …".
- `0001_init.sql` edited in place (before the first release).

**Contract** (`docs/app-contract.md`, still version 1) – `user.avatar` and `hub.version` in `GET session`; the hub topics `apps` and `users`; the bell's `show()`; links to `/settings/profile` and `/settings/notifications`; delivery honours the bell switch, pause and weekend quiet hours; reserved paths.

**Removed (the old look, nothing uses it any more)** – the old profile, security, notifications and confirm-email pages and their helpers (`notification-delivery.ts`, `EmailConfirmArt`, the `parallax` and `autofocus` actions), the old `notif_*`, `profile_*`, `security_*`, `ec_*` and `reauth_*` messages (157 keys).

## Deviations from the design – decided by the user, canvas updated to match
Design and app are meant to be identical; every deviation was put to the user:

| # | Artboard | Design | Decision | Canvas |
|---|---|---|---|---|
| 1 | Security | passkeys card | **own PR afterwards**; left out here | – |
| 2 | Security | access tokens card | **own PR afterwards**; left out here | – |
| 3 | Profile | data export | **own PR afterwards**; "Your data" only with the privacy policy, text "How ‹organisation› handles your data." until then | – |
| 4 | Profile | username | **abolished** in #52 (sign-in by email only) | – |
| 5 | Notifications | no push, no digest choice | **keep both, add to the canvas**: "Push" column, "Push on this device" tile, "How emails arrive" in the email tile | `konto-benachrichtigungen`: states "Push on", "Push blocked", "One by one" |
| 6 | Log | scope not defined | **proposal**: own actions, blocked sign-ins, an administrator's changes as "By an administrator" (no name, device or address), the retention if shorter than 90 days | `konto-protokoll`: administrator entry |
| 7 | Log | unlimited | **proposal**: newest 1000 entries, then a sentence | `konto-protokoll`: state "More than 1000 entries" |
| 8 | all | routes in the canvas notes | **as in the design**: `/settings/…`, `/confirm-email?token=` | – |
| 9 | Profile | "Your data" always | **proposal**: left out without a privacy policy | `konto-profil`: state "Without privacy policy" |
| 10 | all | new frame only on the new pages | **new frame for every setting**; the four older pages keep their column inside it | – |
| 11 | Confirm email | only normal, confirmed, already confirmed, invalid | **proposal**: checking, check failed, server error, locked, address taken, not signed in (no current address) | `konto-email-bestaetigen`: those states |
| 12 | all | toast only on some pages | **as in the design everywhere** (shared `Toast`) | – |
| 13 | Security, Notifications | OK chips and pills with 26 % sage: 4.34:1 | **proposal**: 18 % sage, ≥ 4.5:1 | all `konto-*` |
| 14 | Notifications | a symbol per kind of notice | **proposal**: apps' topics without a tile (a manifest has no symbol); the hub's keep theirs | `konto-benachrichtigungen` |
| 15 | Profile, Log | "{what} konnten nicht geladen werden" ("Ihr Profil konnten …") | **proposal**: singular where it is one thing | all `konto-*` |
| 16 | Notifications | no error states | **proposal**: error toasts for a failed test email (or its limit) and a change not saved | `konto-benachrichtigungen`: states "Test email fails", "Saving fails" |
| 17 | Profile | email note always with the code | **proposal**: without an authenticator app the note without the code | `konto-profil`: state "Without multi-factor" |
| 18 | Security | no credit for the places | **proposal**: "IP geolocation by DB-IP" under the devices (CC BY) | `konto-sicherheit` |
| 19 | Notifications | "One by one" preselected | **proposal**: daily, the server's default | `konto-benachrichtigungen` |

Not deviations: the German placeholder `name@beispiel.example` instead of a real domain (project rule), and the server's check of the code against the chosen app (the design's picker implies it). Canvas version 298. Prototype-only parts (canvas tweaks, device frames) are not part of the app.

## Checks
CHECKS

## Not verified
NOTVERIFIED

🤖 Generated with [Claude Code](https://claude.com/claude-code)
