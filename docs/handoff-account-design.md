# Handoff: account settings in the new design

Branch `claude/account-design-4b10d8` (this worktree, `.claude/worktrees/invite-design-c493e1`). Not pushed, no PR yet.
Delete this file and `handoff-account-design-pr-body.md` before opening the PR.

## Relation to the username PR

The branch is **based on `claude/remove-username`** (PR https://github.com/roedylabs/hub/pull/52, "refactor(server):
remove the account username", CI green, Auto-fix on). Until #52 is merged, open this PR with base
`claude/remove-username`; after #52 is squash-merged, rebase onto `origin/main`
(`git rebase --onto origin/main claude/remove-username`).

## State: the work is complete; only the release steps are left

Commits on top of #52: server (own log, avatar, notification settings, `/settings` routes), settings frame + log page,
profile, security, notifications, confirm email, tests, review fixes. All checks passed on the last full run:

- `pnpm lint`, `pnpm check`, `pnpm test` (web 2093, ui 485, jmap 106, tokens 16): pass.
- `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`:
  pass (re-run after the review fixes: clippy, `--test own` and `log::` pass; a full `cargo test` again is cheap).
- Self-review (`/code-review` high): 5 findings, all fixed in the last commit (mobile "Open the bell" panel inherited
  `pointer-events: none`; log `unknown` flagged long-lived sessions; recent notices refreshed on any `change` event →
  now `subscribe()` of `frame/live.ts`; settings merge deleted audit rows → now `set_details` in place, same browser;
  pause subtitle without "tomorrow").
- a11y audit per page (0 findings): log, profile, security (52 states; one flaky timeout "security password changed
  (mobile, dark)" once), notifications 36, confirm email 40. A full audit run (`--only` none) was started after the
  review fixes; its result was not read – run it again.

Left to do:
1. Full a11y audit: `scripts/dev/browser.sh run scripts/a11y/audit.mjs $TMPDIR/a11y` (≈ 30–50 min; run in the
   background, alone – parallel CPU load makes it time out).
2. `scripts/e2e.sh --host` (not run on this branch yet).
3. Push (`git push origin claude/account-design-4b10d8`, no `-u`), open the PR (title
   `feat(web): account settings in the new design`), `bind_pr`, `set_monitor` (auto_fix, address_comments).
   The PR body draft is `docs/handoff-account-design-pr-body.md` (fill in Checks / Not verified; style of PR #48).
4. Clean up `target/`, `.svelte-kit`, `build/`, audit/e2e output; give the user the `git worktree remove` command.

## Per artboard

- **Settings frame** (`packages/ui/src/components/settings/*`, `settings-frame.ts`, `apps/web/src/lib/settings-frame.svelte.ts`,
  `routes/+layout.svelte` branch `settingsArea`): done. Desktop header + `SettingsSidebar` + panel, cards in two columns
  (`settingsStacks()`); phone `SettingsBar` + `SettingsIndex` (account row, subtitles, badge, version). Email accounts,
  Appearance, Language & region, General keep their old content in a 780 px column inside the new panel.
- **Profile** (`routes/settings/profile`, `lib/profile.svelte.ts`): done, incl. photo (512 px WebP in the browser),
  colour, name, email form (`?change=email` opens it), ID copy, access, security summary, privacy (hidden without URL),
  delete (sole-admin banner).
- **Security** (`routes/settings/security`, `lib/security.svelte.ts`): done; code fields pick the app (`code_app`).
- **Notifications** (`routes/settings/notifications`, `lib/notifications-page.svelte.ts`,
  `lib/notification-settings.svelte.ts`): done; banner tones, channels (bell, email + test + digest, push), pause and
  quiet hours, tables per source, recent notices, "Open the bell" (new public `show()` on the frame's bell).
- **Log** (`routes/settings/log`, `lib/own-log.svelte.ts`): done. Server `GET auth/log` (`crates/server/src/api/log.rs`,
  `audit_log::own`), 90 days or the retention, cap 1000 (`more`), `audit_log.user_agent`, `settings.change` merged
  within 10 minutes from the same browser, `stalwart.account_*` entries.
- **Confirm email** (`routes/confirm-email`, `lib/email-confirm.svelte.ts`): done on `SignInShell`; token from
  `?token=`; states checking / check failed / locked / ask / confirmed / already / taken / invalid / confirm failed.

## Deviations decided by the user (canvas https://claude.ai/artifact/D9HXrDTPzuK1dzFyftSW4r, now version 298)

| # | Artboard | Design | Decision | Canvas |
|---|---|---|---|---|
| 1 | Security | passkeys card | own PR afterwards; left out | unchanged |
| 2 | Security | access tokens card | own PR afterwards; left out | unchanged |
| 3 | Profile | data export | own PR afterwards; "Your data" only with privacy URL, text "How {app} handles your data." | unchanged |
| 4 | Profile | username | abolished (PR #52) | – |
| 5 | Notifications | no push/digest | keep, added to canvas (push column, push tile, "How emails arrive") | v296, states "Push on", "Push blocked", "One by one" |
| 6 | Log | scope | own actions + blocked sign-ins + admin changes anonymously ("By an administrator"), retention if < 90 days | v296 admin entry |
| 7 | Log | unlimited | newest 1000, then a sentence | v296 state "More than 1000 entries" |
| 8 | all | routes | `/settings/…`, `/confirm-email?token=` | – |
| 9 | Profile | "Your data" always | hidden without privacy URL | v296 state "Without privacy policy" |
| 10 | all | frame | new frame for every setting; old 4 pages keep their column | – |
| 11 | Confirm email | 4 states | + checking, check failed, server error, locked, taken, not signed in | v296 |
| 12 | all | toast | design look everywhere (shared `Toast`) | – |
| 13 | Security/Notif. | OK chip/pill sage 26 % (4.34:1) | 18 % | v298 |
| 14 | Notifications | symbol per kind | app topics without tile; hub/admin keep icons | v298 |
| 15 | Profile/Log | "{what} konnten nicht geladen werden" | singular ("konnte") | v298 (`loadErrT1`) |
| 16 | Notifications | no error states | error toasts (test email incl. limit, save failed) | v298 states "Test email fails", "Saving fails" |
| 17 | Profile | email note always with code | variant without MFA | v298 (state "Without multi-factor") |
| 18 | Security | no place credit | "IP geolocation by DB-IP" under devices (`SettingsCard` `credit`) | v298 |
| 19 | Notifications | "One by one" preselected | daily (server default) | v298 |

Also decided: MFA required by the org → own PR later (state never occurs). Not deviations: `name@beispiel.example`
placeholder (project rule), code checked against the chosen app.

## Open questions

None pending. Follow-ups the user chose as separate PRs: passkeys, access tokens, data export, MFA required by the org.

## Gotchas

- **Canvas artboards:** all 10 `konto-*` settings artboards share one big script; they differ only in the `<title>`
  line, the `data-props` line (state list) and the `const START =` line. Edit a shared master copy, then rebuild each
  file keeping those three lines; `konto-email-bestaetigen` is separate (sign-in shell). Before publishing, `read` the
  artifact (a publish without a read in the session is refused); publish with `url`, `root` = a folder holding
  `project/…`, `file_path` + `files`.
- **a11y audit:** `scripts/dev/browser.sh run scripts/a11y/audit.mjs <out> --only <id-part>`; scenarios in
  `scripts/a11y/scenarios/*.mjs` (`log`, `profile`, `security`, `notifications`, `confirm` are new/rewritten; helpers
  `mock, button, USER, SESSION …`). A route answer may be a function returning a never-resolving promise (the
  "checking" state). Screenshots in `<out>/screenshots/`.
- **Tests:** ESLint's typed rules cannot see the prop types of `@roedy/ui` Settings components in `.svelte` callbacks
  – annotate parameters (`(v: string) =>`, `(event: MouseEvent) =>`). `exactOptionalPropertyTypes`: optional props
  need `| undefined`. After adding a route run `svelte-kit sync`; after editing messages
  `paraglide-js compile --project ./project.inlang --outdir ./src/lib/paraglide`.
- **Icons:** only icons registered in `packages/ui/src/icons.ts` render (e.g. `ti-device-tablet`, not `ti-device-ipad`);
  the frame (`apps/web/src/frame/icons.ts`) has its own path data.
- **Reserved slugs:** `settings` and `confirm-email` are now hub pages (`crates/contract/src/pairing.rs`,
  `admin-apps.svelte.ts`, contract § 3.1); `account` stays reserved.
- **Sandbox:** `. scripts/dev/sandbox-env.sh` before pnpm/cargo/git push in the same shell call; `.git/config` is
  read-only (push without `-u`); never add the sandbox dotfiles in the repo root; `gh` needs `api.github.com`; a server
  you start must be started, checked and stopped in one command.
