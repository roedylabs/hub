# Contributing to Roedy Hub

Thanks for your interest in Roedy Hub! Bug reports, ideas, translations, documentation and code are all welcome.

- **Questions and ideas:** [GitHub Discussions](https://github.com/roedylabs/hub/discussions)
- **Bugs and feature requests:** [issues](https://github.com/roedylabs/hub/issues/new/choose)
- **Security vulnerabilities:** never in public, see [SECURITY.md](SECURITY.md)

For larger changes, please open an issue or discussion first so we can agree on the approach before you invest time.
Changes to the app contract ([`docs/app-contract.md`](docs/app-contract.md)) affect every Roedy app; discuss them first.

## Development setup

**Requirements:** Node 26, pnpm 12 and Rust stable. The easiest way is [mise](https://mise.jdx.dev) (`mise install`). Without mise, enable pnpm via corepack (`npm install -g corepack && corepack enable`); the pnpm version is pinned in `package.json`.

```sh
pnpm install          # dependencies and Git hooks (lefthook)
ROEDY_PUBLIC_URL=http://localhost:5173 ROEDY_LOG_FORMAT=text cargo run -- serve   # server on :8080 and :8081, data in ./data
pnpm dev              # web app on http://localhost:5173, proxies /api and the health checks to the server
```

`ROEDY_PUBLIC_URL` is required; in development it is the address of the web app. The first start prints a setup token in the server log (`cargo run -- setup-token` shows it again). The other commands are `healthcheck`, `migrate` and `reset-admin`; all settings are in [`docs/ops.md`](docs/ops.md#configuration). To try the server with the built web app instead of `pnpm dev`, run `pnpm build` and start it with `ROEDY_WEB_DIR=apps/web/build` (or build it with `--features embed-web`, as the image will).

Useful environment variables during development: `ROEDY_LOG_FORMAT=text` for readable logs, `ROEDY_LOG=debug,tower_http=debug` to log every request, `ROEDY_INTERNAL_LISTEN=` (empty) to turn the internal listener off.

In a sandboxed shell with a read-only home directory, run `. scripts/dev/sandbox-env.sh` first; it moves the pnpm, npm and cargo caches to `$TMPDIR`.

Common tasks are in the [`justfile`](justfile) (`pnpm exec just …` if [just](https://just.systems) is not installed):

| Command | What it does |
|---|---|
| `just check` | All checks below |
| `just dist [<targets>]` | Web app and static musl binaries to `dist/` (needs Zig, cargo-zigbuild, cargo-auditable, cargo-about and the rustup targets) |
| `just image` / `just smoke` | Image for the local platform from `dist/` and its smoke test with the budgets |
| `just dist-example`, `just image-example`, `just smoke-compose` | The example app's image and the smoke test of `deploy/compose.yml` (the smoke tests need curl, openssl and, for Compose, jq) |
| `just e2e` / `just e2e-host` | The [end-to-end suite](#end-to-end-suite) against the Compose test setup or against debug binaries on the host |
| `just release <version>` / `just release-tag <version>` | A [release](#releases) of the hub: release PR, then the tag on `main` ([`release.yml`](.github/workflows/release.yml)) |
| `just release-packages <version>` / `just release-packages-tag <version>` | The same for the npm packages, apart from the hub ([`release-packages.yml`](.github/workflows/release-packages.yml)) |
| `just packages [<dir>]` | The npm packages and crates as their releases publish them, without publishing ([Packages and crates](#packages-and-crates); needs npm and crates.io) |

## Checks

The same checks run in CI and in the `pre-push` hook:

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm lint             # ESLint and Prettier (pnpm format fixes formatting)
pnpm check            # svelte-check and TypeScript
pnpm test             # Vitest and script tests
```

CI also runs Clippy and the tests with `--all-features`, which embeds `apps/web/build` (`embed-web`); run `pnpm build` first to do the same locally.

While iterating, run single test files: `pnpm --filter @roedy/hub-web exec vitest run <file>` (the packages: `@roedy/ui`, `@roedy/tokens`) or `cargo test -p roedy-hub-server <filter>`.

### End-to-end suite

[`apps/e2e`](apps/e2e) is a Playwright suite with axe against the hub and the example app as
[`compose.test.yml`](apps/e2e/compose.test.yml) runs them: HTTPS with a self-signed certificate for `localhost`
on `127.0.0.1:8443`, plain HTTP on `127.0.0.1:8080`. One serial flow builds on itself: the redirect to HTTPS and
HSTS, the setup with the authenticator app (codes from the shown key), sign-in with password and code, pairing the
example app from Administration › Apps, its tile on the home page opening it through the gateway with the identity,
SSE and WebSocket in the browser, a user without access getting the 403 page, every page state on desktop and mobile
in light and dark, and sign-out closing the app's streams with `Clear-Site-Data`. axe checks every page state with
the rule set of the [accessibility audit](#accessibility-audit), but only what is in view without scrolling. CI runs it
in the job "End-to-end" against the images the job "Image" built.

[`scripts/e2e.sh`](scripts/e2e.sh) starts everything, passes it to the suite and stops it again; never run
`playwright test` directly. Once, install the browser:
`pnpm --filter @roedy/hub-e2e exec playwright install chromium-headless-shell` (or `scripts/dev/browser.sh install`,
whose browser the script finds as well). Ports 8443 and 8080 on `127.0.0.1` must be free.

```sh
# Against the containers, as in CI (needs Docker with Compose ≥ 2.24.4, or Podman: ROEDY_E2E_COMPOSE="podman compose")
just dist x86_64-unknown-linux-musl && just dist-example x86_64-unknown-linux-musl
just image && just image-example
pnpm e2e                         # = scripts/e2e.sh

# Without containers: debug binaries in target/e2e (also uses 8081 and 8090)
pnpm e2e:host                    # builds the web app, the hub and the example app first
scripts/e2e.sh --host --no-build -g 'setup|sign-in|pairing|sign-out'   # reuse the binaries; arguments go to `playwright test`
```

The browser trusts the test certificate only (`--ignore-certificate-errors-spki-list` with its key's hash) and Node
gets it as `NODE_EXTRA_CA_CERTS`; TLS checks stay on. To pair the example app the suite calls `scripts/e2e.sh --pair`
with the code (no shell), which recreates its container or restarts the binary, as the run started it. On a failure,
`apps/e2e/test-results/` holds a trace, a screenshot and the page's accessibility snapshot per failed test plus the
hub's and the example's log (`compose.log` or `host.log`); CI uploads it as the artifact `e2e-results`. Open a trace
with `pnpm --filter @roedy/hub-e2e exec playwright show-trace <trace.zip>`; add `--headed` or `--debug` to watch a
run locally (these need the full browser once: `pnpm --filter @roedy/hub-e2e exec playwright install chromium`). The tests build on each other against one fresh hub: with `-g`, also select the ones a test needs (as in
the example above for the sign-out).

### Accessibility audit

[`scripts/a11y/audit.mjs`](scripts/a11y/audit.mjs) opens every state of the web app's pages in Chromium, with made-up
data in place of the server, in light and dark and at the window sizes that its scenario names, by default a desktop
and a phone. axe-core checks it, and the audit the title, the headings and the ring of the focus. axe judges only what
is on the screen, and not every contrast there: the audit rolls through whatever hides a part of itself and measures
what axe leaves open or out in pictures of the page ([`whole-page.mjs`](scripts/a11y/whole-page.mjs)). Without
findings, the texts of a page have a contrast of at least 4.5:1, large ones of 3:1. Faults planted in some pages show
that the audit still finds them.

It says nothing about

- controls that are out of use, with their descriptions, as WCAG leaves them out;
- what an open menu, a dialog or a toast covers: the state without it shows that;
- text that nobody can bring into view, text in a transparent colour and text from a style sheet (`content`);
- what the pointer changes. The tests of `packages/ui/src/testing` check the tones that the tokens have for it. Colours
  of a component's own in `:hover` or `:active` need a check of their own.

CI does not run it. Run it when a change shows on a page, at least with `--only`:

```sh
scripts/dev/browser.sh install   # once: Playwright, Chromium and axe-core, outside the repository
scripts/dev/browser.sh run scripts/a11y/audit.mjs <output-dir> --no-shots --only users,profile
```

### Pictures of the README

[`scripts/readme/images.mjs`](scripts/readme/images.mjs) makes the animation and the pictures in `docs/images` from the
built web app, with made-up data in place of the server and a clock that stands still: the same source gives the same
files. Make them anew when what they show has changed, and check them in once, at the end of that change, as every
version stays in the history. The script needs the browser of the [end-to-end suite](#end-to-end-suite).

```sh
pnpm build
node scripts/readme/images.mjs        # all of them, in about a minute
node scripts/readme/images.mjs tour   # only those with "tour" in their name
```

It also writes `target/readme/social-preview.png`, the picture that links to the repository show. GitHub takes it only
by hand: a maintainer uploads it under Settings › General › Social preview.

## Releases

The hub and the [npm packages](#packages-and-crates) each have a version and releases of their own. A release of one
leaves the version, the tags and the changelog of the other alone:

| | Hub | npm packages |
|---|---|---|
| Publishes | the image `ghcr.io/roedylabs/hub`, the GitHub release, the crates | `@roedy/tokens` and `@roedy/ui` |
| 1. Release PR | `just release <version>` | `just release-packages <version>` |
| 2. Tag, after the merge | `just release-tag <version>` sets `v<version>` | `just release-packages-tag <version>` sets `packages-v<version>` |
| 3. Workflow, started by the tag | [`release.yml`](.github/workflows/release.yml) | [`release-packages.yml`](.github/workflows/release-packages.yml) |
| Version in | `package.json` (the source), `Cargo.toml`, `Cargo.lock` | `packages/*/package.json` |
| Changelog | `CHANGELOG.md`: every change | `packages/CHANGELOG.md`: the changes that touch one of the two packages |

Releases need the [GitHub CLI](https://cli.github.com), signed in with push access (`gh auth status`); the first command
checks that before it changes anything. It opens a PR from `main` with the new version and the section of the changelog
(git-cliff). After the maintainer merged it, the second command sets the tag on the release commit on `main`, and the
workflow builds, checks and publishes. Only a pushed tag publishes; a manual run of a workflow is a dry run.

Versions are `0.x` for now, and pre-releases such as `0.2.0-rc.1` never become `latest`. The version the files start with
was never released, so the first release may take it or a pre-release of it, but nothing lower. Never change a version by
hand: `scripts/versions.test.mjs` compares the copies, and `scripts/release.test.mjs` plays both kinds of release through
in a throwaway repository.

The image's `x.y` and `latest` and npm's `latest` move only to the newest stable version, whatever order releases publish
in.

**After the first release of the hub:** GitHub creates the package `hub` as private, and the workflow cannot change
that. A maintainer makes it public once (the package's settings › Danger Zone › Change visibility), so that `docker
compose pull` works without login as `docs/ops.md` describes; until then the workflow's step "Image pullable without
login" warns. Check it with `gh api orgs/roedylabs/packages/container/hub --jq .visibility`.

### Packages and crates

What the Roedy apps share: `@roedy/tokens` and `@roedy/ui` on npm with provenance, `roedy-hub-contract` and
`roedy-jmap` on crates.io.

- **npm packages:** both share one version and are always released together, apart from the hub, so that an app gets a
  change without waiting for the hub's next release. Their version says nothing about the hub's; which version of the
  app contract they need is in their READMEs. `@roedy/ui` depends on exactly the `@roedy/tokens` of its own version.
  Pre-releases go to the npm tag `next`, and a version that publishes after a newer one (a failed release that is run
  again later) goes to `older`. The packages get no GitHub release: the hub's update check reads only the newest releases
  of this repository, and theirs would push the hub's out of its view.
- **Crates:** they carry the hub's version and appear with its releases, after the image and the GitHub release (job
  "Crates" of `release.yml`): `roedy-hub-contract` is the contract as that very hub implements it.
- **Compatibility:** there are no promises before the first release.
- **Packing:** in the workspace the packages export their TypeScript sources; `pnpm pack` builds `dist/` (`prepack`:
  `svelte-package` for `@roedy/ui`, which keeps the components as Svelte source and writes what runs to `dist/src` and
  the declarations to `dist/types`, `tsc` for the others), switches the exports to it (`publishConfig.exports`), turns
  `workspace:*` into the exact version and adds the licence. Relative imports keep their `.ts` extension in the
  sources; the build rewrites them to `.js`. `svelte-package` notes that `exports` should point to declarations; it
  means the workspace's, so that is expected.
- **Checks:** the CI job "Packages" packs them on every pull request, installs the tarballs with npm into a throwaway
  SvelteKit app outside the workspace (`scripts/packages/consumer`: type check against the published declarations,
  build, a rendered component, Node), runs `npm publish --dry-run` and `cargo package` (which builds the crates from
  the packed sources). `just packages` does the same locally (`scripts/packages.sh`).
- **Publishing:** only a pushed release tag publishes. What a registry already has is skipped, so rerunning a failed
  job continues where it stopped; a published version is never overwritten.

### Before the first release

A maintainer sets up, once (no workflow creates any of this):

1. **npm:** the organization `roedy` (scope `@roedy`) with the maintainers as owners, each with two-factor
   authentication. `release-packages.yml` publishes as a [trusted publisher](https://docs.npmjs.com/trusted-publishers/):
   it signs in with GitHub's OIDC token (`id-token: write`), which also signs the provenance, and no npm token is stored
   anywhere. npm accepts a trusted publisher only for a package that exists. So first publish an empty version `0.0.0` of
   both packages by hand: `npm publish --access public` in a directory with nothing but a `package.json` (`name`,
   `version`, `license`, `repository` as in `packages/*/package.json`). Then, at most two days before the first tag
   (a new configuration that has not published by then expires), with npm 11.15 or newer:

   ```sh
   npm trust github @roedy/tokens --repo roedylabs/hub --file release-packages.yml --allow-publish
   npm trust github @roedy/ui --repo roedylabs/hub --file release-packages.yml --allow-publish
   ```

   After the first release, set "Publishing access" in both packages' settings to "Require two-factor authentication and
   disallow tokens".
2. **crates.io:** an account with the crate names `roedy-hub-contract` and `roedy-jmap` free, and an API token with the
   scopes `publish-new` and `publish-update` for these two crates as the repository secret `CARGO_REGISTRY_TOKEN`. After
   the first publication add the other maintainers as owners (`cargo owner --add`) and narrow the token to
   `publish-update`, or switch to crates.io's trusted publishing.
3. **GitHub:** two rulesets for the tags `v*` and `packages-v*`, since a tag is what publishes: one restricts creations,
   with the maintainers on its bypass list, the other restricts updates and deletions for everyone.

## Project layout

| Path | Content |
|---|---|
| `crates/server` | Server (Rust, axum, SQLite), binary `roedy-hub` |
| `crates/contract` | The app contract's types, signing and verification (`roedy-hub-contract`); makes and checks the test vectors in `docs/app-contract/vectors.json` |
| `crates/example-app` | The example app (`roedy-hub-example`): a test app that implements the contract, for the hub's tests; not part of the image |
| `apps/web` | Web app of the hub (Svelte 5, SvelteKit as an SPA) |
| `apps/e2e` | End-to-end suite (Playwright with axe) against the hub and the example app, and the Compose setup it shares with the smoke test: `compose.test.yml` on top of `deploy/compose.yml`, the example app's image |
| `packages/tokens` | `@roedy/tokens`: design tokens as CSS and TypeScript constants, the source for all Roedy apps ([README](packages/tokens/README.md)) |
| `packages/ui` | `@roedy/ui`: Svelte 5 components, attachments and helpers that every Roedy app shares, with their own English and German texts ([README](packages/ui/README.md)) |
| `docs/` | App contract, operator documentation ([`ops.md`](docs/ops.md)), the pictures of the README (`images`) |
| `deploy/` | What an operator needs to run the hub with Docker Compose, nothing else: `compose.yml`, `.env.example` and `restore.sh` for backups. Every app brings a Compose file of its own |
| `Dockerfile` | The image: packages `dist/<arch>/roedy-hub` on `scratch` |
| `scripts/` | Git hooks, smoke tests of the image and the Compose setup, release and package scripts (`packages/consumer`: the app that checks the packed packages), the script for the [pictures of the README](#pictures-of-the-readme) (`readme`) and developer tooling |

## Conventions

- **Language:** code, comments, commits and docs are in English. UI texts live in `apps/web/messages/{en,de}.json`, the texts of `@roedy/ui` in `texts()` tables next to their code (no message keys for the apps). English is the source language; every key needs both languages.
- **Web app:** imports via `#lib/…` with file extension, colours through the design tokens. What several Roedy apps need goes into `packages/ui` (relative imports with file extension inside the package), and the web app imports it from `@roedy/ui`.
- **Accessibility:** every interactive element must be usable with the keyboard and a screen reader, in the light and the dark theme.
- **Database:** until the first release the schema is one migration, `crates/server/src/db/migrations/0001_init.sql`; change it in place and delete your development database (`ROEDY_DATA_DIR`) afterwards. From the first release on, released migrations are never edited; every change is a new migration. Nothing before the first release needs a migration path or compatibility code.
- **Dependencies:** keep the hub lightweight (image ≤ 25 MB, idle memory ≤ 40 MB). Justify new dependencies in the PR. Libraries that end up in the browser bundle belong in `dependencies`, build and test tools in `devDependencies`.
- **Licences of others:** the hub ships the licence text of every package it contains (`/_hub/licenses.json`, written by the plugin of `@roedy/ui/vite`, [`licenses.ts`](packages/ui/src/vite/licenses.ts), which the apps use as well); a build with a package that has none fails. The crates join the list in `just web`, a part of `just dist`: cargo-about accepts the licences in [`about.toml`](about.toml), add one only if it is compatible with the AGPL. What no lockfile names, such as the C library, is in [`license-parts.ts`](packages/ui/src/vite/license-parts.ts) by hand, and [`vite.config.ts`](apps/web/vite.config.ts) names what of it the hub has; compare the texts after a new version of Rust or Zig.
- **Pinning:** GitHub Actions by full commit SHA, Docker images in Dockerfiles by tag and digest; Dependabot keeps them current. `scripts/action-pins.test.mjs` and `scripts/docker-pins.test.mjs` check it in `pnpm test`.
- **Plans and work notes:** they stay outside the repository; do not add planning documents, and do not cite plan items or their numbers in code, docs, commits or pull requests: say what the code does, not when it was built.
- **Origin of code:** code from [Roedy Mail](https://github.com/roedylabs/mail) (same project, same licence) may be taken over and adapted; say so in the module comment. Do not copy code from other projects.

## Commits and pull requests

- Branch from `main` with a short-lived branch, e.g. `feat/pairing` or `fix/cookie-filter`.
- Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/en/): `<type>(<scope>): <description>` with the types `feat fix perf refactor docs test build ci chore style revert` and the scopes `server gateway contract example web tokens ui ci deploy docs deps repo release`. The description starts lowercase and has no trailing period.
- Pull requests are squash-merged; the PR title becomes the commit and the changelog entry.
- Keep pull requests focused. Add tests, update the docs and include screenshots for UI changes (light and dark, desktop and mobile).
- CI, CodeQL and an automated review by CodeRabbit run on every pull request; a maintainer reviews and merges.

## License

Roedy Hub is licensed under the [GNU Affero General Public License v3.0 only](LICENSE). By submitting a contribution you agree that it is licensed under the same terms.
