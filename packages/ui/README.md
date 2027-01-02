# @roedy/ui

Svelte 5 components, attachments and helpers that every Roedy app (the hub,
Mail, Calendar, Contacts …) shares, so that they look and behave the same. The
package brings its own English and German texts: apps need no message keys
for it. The hub's web app uses it from the workspace; the apps get it from npm.
It is released together with `@roedy/tokens` under one version of their own,
apart from the hub (what changed: `packages/CHANGELOG.md`), and needs a hub that
implements version 1 of the app contract (`docs/app-contract.md`).

```sh
npm install @roedy/ui @roedy/tokens
```

The package is published as Svelte source with type declarations
(`svelte-package`): the app's Svelte compiles the components. It needs
`svelte` 5.61.1 or newer as a peer dependency; `@roedy/ui/testing` needs
`axe-core`, whatever a test takes from it, and `@roedy/ui/vite` needs `vite`.
Tests in jsdom need `matchMedia` and `ResizeObserver` stubs (see
`vitest-setup.ts`).

What an app does not get here: the hub's frame (the app switcher, the
notification bell, the account menu and the notice bar) comes at run time from
the hub (`GET /api/v1/frame.js`, `docs/app-contract.md` § 5.5); the design
tokens are `@roedy/tokens`.

## Use

```ts
// Once at start: the package follows the user's shared settings in the hub.
import { connectHub } from '@roedy/ui';
connectHub();
```

`connectHub()` reads the hub's shared settings (`docs/app-contract.md` ›
`GET /api/v1/session`, `prefs`): first the copy in
`localStorage["roedy.hub.prefs"]`, so that nothing flashes, then
`GET /api/v1/session`, and changes: in another tab (`storage` events) and in
the frame's account menu of the same page (its event `change`). From then on
the package's texts follow the language, `ui.dark` the colour scheme,
`<html>` gets `data-font-size`, `data-density` and `data-animations`
(`@roedy/tokens`; the font size zooms the whole page), `ui.motion`,
`ui.undoMs`, `ui.confirmDelete`, `ui.shortcuts` and `ui.developer` follow the
settings, and `formatDate`, `formatShortDate`, `formatTime`, `formatNumber` and
`firstDayOfWeek` use the user's formats and time zone (with "automatic" the
device's). `hubPrefs()` returns the values, e.g. the region. The accent is not a
setting: an app sets its own colour in its style sheet or passes it to
`themeOf()` (`@roedy/tokens` › An app's colour). The app still decides what the
settings mean for its own features: it skips `ask()` while `ui.confirmDelete` is
off, ignores its shortcuts while `ui.shortcuts` is off and shows its developer
page only with `ui.developer`.

It also makes the account of that session the page's
(`docs/app-contract.md` › The account of a page). `appFetch` and `api` name it
in every request to the page's own origin, the app's API as well as the hub's.
Until the hub has said whose the page is they wait, so an app that has that
answer already passes it on: `connectHub({ session })`. Once someone else has
signed in in another tab, the hub refuses them: nothing happens, and the sender
gets the 409 `account_mismatch`. The package then asks who is signed in and
loads the page anew. An app that may have something unsaved asks first:

```ts
connectHub({
  // `now` is who is signed in instead, `null` for nobody. If the hub had not said
  // yet whose the page is, it can be the person the page was opened for.
  accountChanged: async (now) => {
    if (!hasDraft() || (await mayDiscardDraft(now))) location.reload();
  },
});
```

A request sent without `appFetch` names the account itself, with
`ACCOUNT_HEADER` and `pageAccount()`; `EventSource` and `WebSocket` cannot (the
contract says what to do instead).

The hub's own web app connects its state instead:
`connectSettings({ lang: () => prefs.lang, mode: () => prefs.values.mode, … })`
and `connectAccount({ id, refused })`.

```svelte
<script lang="ts">
  import { ConfirmDialog, Icon, Sheet, Toast, ui } from '@roedy/ui';
</script>
```

The app's page loads the tokens' style sheet (`@roedy/tokens/tokens.css`) and
the package's base (`@roedy/ui/base.css`), which the components build on: the
page's ground and font, buttons and fields without the browser's look, links,
the utility classes `sr-only` and `no-scrollbar`, and the focus ring. The
components use the tokens' custom properties for colours, fonts and motion, in
light and dark.

`base.css` rings whatever the keyboard has reached, in the app's own markup too.
A component styles `:focus-visible` only where it differs:

- In a menu or a list, which cuts off what is over its edge, the ring goes
  inside: `outline-offset: calc(-1 * var(--ring-w))`. A line that scrolls
  sideways gets room for it instead, 6 px all round.
- In a row of flex items closer than 5 px the next one would lie over it:
  `z-index: 1`. The options of a radio group have that from `base.css`.
- A tile or a row that is one link has it around the whole, wider:
  `outline: var(--ring-w-l) solid var(--ring)`.
- A field shows the focus with its border in `--deep` instead.
- A bar that floats over the page says how much of its foot it takes, so that
  what gets the focus stays clear of it: `scroll-padding-bottom`. One that comes
  later can cover the field that has the focus already: it scrolls it clear, as
  `DirtyBar` and `SettingsSelectionBar` do.

What is off or busy (`aria-disabled`, `aria-busy`) has a ring in the text's
colour, `--fg`, which stands out even where the control fades to half its
strength. On `--ink` it would not show: a bar there gives such a control
`outline-color: var(--inkfg)` itself, as `DirtyBar` does.

What only a script focuses has no ring: a dialog with `aria-modal`, and whatever
has `tabindex="-1"` and is neither a control nor has a `role`, such as a heading
or `<main>`. A `role` may stand for a control, so it keeps the ring, except for
`role="status"`.

What scrolls is a stop of the keyboard too, in Firefox always, and has its ring
inside; where there is room around it, put the ring back outside
(`outline-offset: 2px`), so that nothing which scrolls lies over it. With a
`tabindex="0"` of its own it has the ring outside, as a control does; where its
panel would cut that off, put it inside, as `ShortcutsDialog` does. The ring's
tokens: README of `@roedy/tokens` › Focus ring.

## Contents

| Area | Modules |
|---|---|
| Components | `AccountMenu`, `AppIcon` (`logo`: an app's own, its plate's two colours and the shapes of its mark on a 48 × 48 grid; `src`: a paired app's icon, which fills the tile), `AppsMenu`, `CommandPalette`, `ConfirmDialog`, `DebugBar`, `DirtyBar`, `ErrorView`, `FirstLoad`, `Header` (on the desktop, above a page that scrolls, it makes way for a field that is typed into where the window is too low for both), `Icon`, `LicensesDialog` (see [The licences of an app](#the-licences-of-an-app)), `LoadCard`, `NoConnection` (over the whole page, see [A lost connection](#a-lost-connection)), `PickerList`, `Sheet` (a × in its content lets it glide down with `sheetClose()`; `tall` keeps it as high as it may get while its content changes), `ShortcutsDialog`, `Skeleton`, `TabBar`, `TimePicker`, `Toast` (with "Undo", which Tab reaches from an open dialog too, and swiping, above every dialog; its place above a page's bar – `bottomBar` –, a sheet's action – `sheetButtons` – or, on the desktop, a dialog's buttons that it would touch – `dialogButtons` – comes from `toastLift.bottom`), `Tooltip` |
| Settings pages | `SettingsPage` (the heading and the cards, in two columns on a wide desktop; the cards come in one after another by themselves, and when the one with "Try again" goes, the heading takes the focus); the way to it: `SettingsSidebar` on the desktop, `SettingsIndex` (the list of all settings) and `SettingsBar` (back, the title, the page's main action) on the phone, or `SettingsNav` (a simpler sidebar and list in one, with the app's logo); on it `SettingsHero` (the banner at the top), `SettingsCard` (when its banner with "Try again" goes, its title takes the focus), `SettingsRow` and `SettingsEmpty` (nothing there, or not loaded); in a row `SettingsSwitch`, `SettingsSegments`, `SettingsSelect`, `SettingsButton`, `SettingsChips` (facts beside the label), `SettingsChoices` (a question with its answers), `SettingsFilterChips` (each with its count) and `SettingsCodeSlots` (the recovery codes that are left); in the editor under a row, or in a dialog, `SettingsField` and `SettingsCode` (the code of a second step); over it `SettingsDialog` (asks before something is done), `SettingsFormDialog`, `SettingsSelectionBar` (what can be done with all that is selected) and `DirtyBar` with `pill` |
| Attachments (`{@attach …}`, see [Attachments](#attachments)) | `focustrap`, `radiogroup`, `scrollbar`, `tablist`, `tooltip`, `closeOnOutside` (closes an open popup with a click outside it or once the focus moves on, but not under a dialog with `aria-modal` laid over the page), `dialogDrag` and the swipe gestures (`swipe.ts`: `dragSheet`, `closeSheet`, `stopClosing`, `swipeToast`; plain DOM without Svelte also as `@roedy/ui/swipe`) |
| Shell state | `ui` (layout by the window's width, `width` and `height` in the pixels of the zoomed page, `isTight` where a small window or a large font leaves less room than the layout is drawn for, dark theme and motion, menus, the page's dialog, confirmation, command palette and shortcuts help, toasts, tooltip), `Loading`, `network` (connection state: a request to the hub without an answer counts as a lost connection only if the hub does not answer `network`'s own question either; `appFetch`, which otherwise sends a `GET` once more and names the page's account; `pollVisible`), `devLog` (developer log) |
| Shared settings and account | `connectHub`, `hubPrefs`, `prefs` (choices, `REGION_FORMATS` and `resolveFormats`, `HubPrefs`, `readHubPrefs`, `applyDisplay`, `effectiveZone`), `account` (whose the page is: `pageAccount`, `ACCOUNT_HEADER`, `connectAccount`) |
| Helpers | `api` (the hub's browser API, `/api/v1`), `ago`, `waitText`/`clockText`, `zoomOf` and `rectOf` (`@roedy/ui/zoom`, plain DOM: from the window's pixels, in which pointers and rectangles count, to those of a zoomed page), `theme` (`themeOf`, `applyTheme`, `applyAccent`), `errors` (error pages, the gateway's codes), `keys`, `landmark`, `shell` (values of the shell components, command palette, shortcuts), `Reconnect` (when "No connection" shows, with its retries, see [A lost connection](#a-lost-connection)), `shake` (a card, and its tile with it, that takes no input or gets no answer), `keepFocus` (called from an `$effect.pre`: if a change takes away the element with the focus, such as a card with "Try again", the heading or text you name takes it), `DialogRoom` (a dialog in a window too low for it, see [Room for a dialog](#room-for-a-dialog)), `icons`, `undo` (`Toasts`: deferred actions with "Undo"), `date`, `time-picker`, `licenses` (the app's licence list), `developer` (debug bar), `AppWorker` (the app's service worker and new-build detection) |
| Texts and settings | `texts()` (the package's `en`/`de` tables), `connectSettings()`, `textLang()` (the language the texts are in: the chosen one, except while a setup is measured in the other one) |
| A setup (see [The setup of an app](#the-setup-of-an-app)) | `SetupShell` (a step), `CardFrame` (the card alone), `TextField`, `FieldMessage`, `SetupSummary`; for the sizes `deskLevels()`, `mobLevels()`, `SETUP_FIT`, `stepLook()` and `isSetupMobile()` |
| Testing (`@roedy/ui/testing`, needs `axe-core`) | `pointer`/`swipe` gestures and a zoomed page (`zoomPage()`) in jsdom, WCAG contrast, whether an app's colour carries its texts (`accentProblems()`), axe-core (`violations()`) |
| Build (`@roedy/ui/vite`, needs `vite`) | `licenses()`, a Vite plugin that writes the list of what others wrote in the app (see [The licences of an app](#the-licences-of-an-app)), and `SERVER_PARTS`, what no tool finds in its server |

`Icon` takes the name of a registered icon (`ti-…`, `icons.ts`: names in data –
the apps' manifests, the audit log – mean the same icon everywhere) or
a Tabler component for an app's own icons.

## Attachments

```svelte
<button aria-label={t.close()} {@attach tooltip(() => t.close())}>…</button>
<div role="dialog" aria-modal="true" aria-label="Rename" tabindex="-1" {@attach focustrap}>…</div>
<div role="radiogroup" aria-label="Colour" {@attach radiogroup()}>…</div>
<div role="radiogroup" aria-label="Account" {@attach radiogroup(() => ({ select: false }))}>…</div>
<div role="tablist" aria-label="Folders" {@attach tablist}>…</div>
<div class="scroll no-scrollbar" {@attach scrollbar}>…</div>
```

Closed, `focustrap` gives the focus back to what opened the dialog. Give that an
`id` where the page may build it anew meanwhile, as `SettingsPage` does with its
cards in another width: then its successor gets the focus.

What can change while the element stays goes in as a function, a text because of
the language: only that is then read again. A value that changes would set the
whole element up anew. The tooltip itself is in the app's layout, once:
`{#if ui.tip}<Tooltip tip={ui.tip} onplace={(tip) => (ui.tip = tip)} />{/if}`.

## Room for the text

A text wraps where there is no room for it, at every font size, rather than
being cut off or broken in the middle of a word:

- `ui.isSmallDesktop` is a window from 640 to under 760 px. `Header` with a
  search field shows the brand's logo alone there (its name stays the link's
  name and its tooltip), and a list with columns has the phone's rows.
- `ui.isTight` says that the page has less width than the layout in use starts
  at, in a small window as well as with a large font, which zooms the page. What
  keeps to one line elsewhere takes a second one there.
- `emailParts()` gives the parts of an address or a link between which it may
  go on in the next line, after "@", ".", "-" and "_". Put
  `<wbr aria-hidden="true" />` between them. Without Svelte it also comes from
  `@roedy/ui/email`.

## Room for a dialog

In a window too low for them – a phone on its side or with its keyboard open, a
small window, large text – the package's dialogs scroll, and their buttons stay
at the lower edge. `DialogRoom` does that for a dialog of your own:

```svelte
<script lang="ts">
  import { DialogRoom } from '@roedy/ui';

  const low = new DialogRoom();
</script>

<!-- `.dialog`: a flex column with a `max-height`, in a layer as high as the window. -->
<div class={['scroll', { tight: low.tight }]} {@attach low.room}>
  <div>
    <label>Name <input {@attach low.field} /></label>
    <div class="buttons" {@attach low.buttons}>…</div>
  </div>
</div>
```

While it is `tight`, `.scroll` scrolls (`overflow-y: auto`) and the buttons are
`position: sticky; bottom: 0` on the dialog's ground. Neither may change how
high everything in it is, or it would fit again because of that. A field that
has the focus stays in sight above the buttons, also while the keyboard opens.
In windows so low that the buttons would leave no room above them, let them
scroll as well (`position: static`): the one with the focus ring then stays in
sight instead.

## The licences of an app

The hub shows the packages of others that an app ships, with their licence
texts, on the app's page in Administration › Apps. The app's build writes the
list, and its server hands it over (`docs/app-contract.md` § 7.3, with the
format). For an app with a server in Rust and a web app built with Vite:

1. The plugin goes into the web app's `vite.config.ts`:

   ```ts
   import { licenses, SERVER_PARTS } from '@roedy/ui/vite';
   import adapter from '@sveltejs/adapter-static';
   import { sveltekit } from '@sveltejs/kit/vite';
   import { defineConfig } from 'vite';

   const { rust, musl, libunwind } = SERVER_PARTS;

   export default defineConfig({
     plugins: [
       sveltekit({ adapter: adapter({ fallback: 'index.html' }) }),
       licenses({
         fileName: 'licenses.json',
         // The app's own packages and crates, here all of Roedy's. Without it they are in the list like any other.
         own: /^(@roedy\/|roedy-)/,
         server: { about: process.env.SERVER_LICENSES, parts: [rust, musl, libunwind] },
       }),
     ],
   });
   ```

   It finds the npm packages in the bundle. An app without anything by others in
   its server says `server: false` instead.

2. `cargo about generate` ([cargo-about](https://github.com/EmbarkStudios/cargo-about))
   lists the crates, before the web app is built:

   ```sh
   mkdir -p target
   cargo about generate -c about.toml --manifest-path server/Cargo.toml \
     --locked --fail --format json -o target/licenses-server.json
   SERVER_LICENSES="$PWD/target/licenses-server.json" npm run build
   ```

   Where the variable is not set, as in most builds on a developer's machine,
   the list has the web app's packages only and says so (`incomplete`).
   `about.toml` says which licences the app accepts:

   ```toml
   accepted = ["Apache-2.0", "BSD-3-Clause", "ISC", "MIT", "Unicode-3.0", "Zlib"]
   ignore-build-dependencies = true
   ignore-dev-dependencies = true
   private = { ignore = true }
   targets = ["x86_64-unknown-linux-musl", "aarch64-unknown-linux-musl"]

   # The hub's crate with the contract, if the server uses it.
   [roedy-hub-contract]
   accepted = ["AGPL-3.0-only"]
   ```

3. The server answers `GET /<slug>/_roedy/v1/licenses` with the file, as
   `application/json`.
4. The manifest names the app's own code and says that there is a list:

   ```json
   "source": { "url": "https://github.com/roedylabs/mail", "license": "AGPL-3.0" },
   "licenses": {}
   ```

What the server or its image contains and no lockfile names goes into `parts`.
`SERVER_PARTS` has the usual ones, with the texts of Rust 1.101.0 and Zig
0.17.0:

| Part | Belongs in the list if |
|---|---|
| `rust` | the server is written in Rust: its standard library is in every binary |
| `musl`, `libunwind` | the binary is linked statically (the targets that end in `-musl`) |
| `zig` | `cargo zigbuild` links it |
| `caCertificates` | the image has the certificates of Alpine's `ca-certificates` |

Anything else, such as a database in the image, is a part of the app's own:

```ts
{ name: 'Example DB', version: '2.1.0', license: 'MIT', url: 'https://db.example',
  texts: [new URL('./licenses/example-db.txt', import.meta.url)] }
```

Every package needs its licence text: the build stops at one without, and names
it. The app then has a file with the text and says so in `texts`, for a crate in
the `texts` of `server`:

```ts
texts: { 'some-package': [new URL('./licenses/some-package.txt', import.meta.url)] }
```

The plugin sees what the app's JavaScript imports, and every file of a package
beside it in the output. What else gets into the build needs its package's name
in `include`:

- code from elsewhere than `node_modules`, such as the runtime that Paraglide
  writes into the app,
- styles that CSS takes in with `@import` (or import them from JavaScript),
- files so small that Vite embeds them (`build.assetsInlineLimit`), unless
  JavaScript imports them,
- code that only a Web Worker imports.

`LicensesDialog` is the dialog the hub shows a list in. An app that wants to
show its list itself, too, serves the same file with its web app, and one store
per session loads it when the dialog opens for the first time:

```svelte
<script module lang="ts">
  import { appFetch, LicenseDialogState, LicensesDialog, LicenseStore, Sheet, ui } from '@roedy/ui';

  const licenses = new LicenseStore({ url: '/mail/licenses.json', fetch: appFetch });
</script>

<script lang="ts">
  const dialog = new LicenseDialogState(licenses);
  const lic = $derived(dialog.values('Roedy Mail'));
</script>

<button onclick={dialog.show}>Licenses</button>
{#if dialog.open && ui.isMobile}
  <Sheet label={lic.title} onclose={lic.close} tall><LicensesDialog {lic} mobile /></Sheet>
{:else if dialog.open}
  <LicensesDialog {lic} mobile={false} />
{/if}
```

On the desktop the page closes it on Escape (`lic.close`).

## Texts

Each module keeps its texts next to its code:

```ts
const t = texts({
  en: { close: 'Close', minutes: ({ n }: { n: number }) => `${n} minutes` },
  de: { close: 'Schließen', minutes: ({ n }) => `${n} Minuten` },
});
```

The German table must have the English keys and parameters (checked by the
type). A text reads the language on every call, so templates follow a change.

## A lost connection

`network` knows from the requests of `api` and `appFetch` whether the hub
answers. `Reconnect` opens "No connection" and tries again by itself;
`NoConnection` is the message, over the whole page. An app shows it from its
layout, over all of its pages:

```svelte
<script lang="ts">
  import { api, network, NetworkError, NoConnection, Reconnect, shake } from '@roedy/ui';
  import { untrack, type Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  let box = $state<HTMLDivElement>();
  const net = new Reconnect({
    probe: (signal) =>
      api('GET', 'session', undefined, { signal }).then(
        () => true,
        (error) => !(error instanceof NetworkError),
      ),
    stayed: () => shake(box),
  });
  $effect(() => {
    if (network.offline) untrack(() => net.show());
  });
  $effect(() => () => net.close());
</script>

<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

{@render children()}
{#if net.open}
  <NoConnection
    {net}
    text="Check your internet connection. Your boards load again as soon as you’re back online."
    kept="Your changes are kept."
    bind:box
  />
{/if}
```

- **`probe`** asks for something the hub answers in any state. Every answer
  counts: also that nobody is signed in, or a server error. `GET /api/v1/session`
  suits every app, sent with `api`, which does not wait until it is known whose
  the page is.
- **`text`** says what to do and how this page goes on afterwards, `kept` what is
  not lost ("Your details are kept." without it). The rest comes with the message,
  in both languages.
- **Focus.** While it is open, the message has the focus and the keys: the page
  leaves the focus alone as long as `net.open` is true. When it closes, it puts the
  focus back where it was. Nothing there may be `inert` any more by then, so what
  `net.open` makes `inert` stands before the message in the markup.
- **`close()`** belongs to the end of the page: `Reconnect` keeps trying otherwise.

For everything to recover without a reload:

- Open the message (`show()`) on the window's `offline` event and once
  `network.offline` is true, and call `online()` on its `online` event: that
  attempts at once, also in place of an attempt that still hangs.
- What failed meanwhile loads again in `network.onReturn()`. It runs once per
  outage, whoever got the first answer, and also if only the browser had
  reported the outage. The message's own `answered` is for what belongs to the
  message alone; what loads in both loads twice.
- What is still on its way then goes out anew by itself: a `GET` of `api` or
  `appFetch` that fails only after the return. Not once a deadline of its own
  (`signal`) is over, nor if the body of an `appFetch` breaks off, which the
  caller reads: whoever has to load again after these as well compares
  `network.returns`.

## The setup of an app

An app that needs a setup before its first use shows it in the same frame as the
hub does its own: one `SetupShell` per step, with `TextField`, `FieldMessage`
and, on the last step, `SetupSummary`. Two steps of Roedy Board, an example,
from the pairing code (`docs/app-contract.md` › Pairing) to the end:

```svelte
<script lang="ts">
  import {
    api,
    appFetch,
    applyTheme,
    connectSettings,
    FieldMessage,
    network,
    NetworkError,
    NoConnection,
    Reconnect,
    settings,
    SetupShell,
    SetupSummary,
    shake,
    SUMMARY_DESK,
    SUMMARY_MOB,
    TextField,
    texts,
    themeOf,
    ui,
    type AppLogo,
    type Lang,
    type ModeName,
  } from '@roedy/ui';
  import { untrack } from 'svelte';

  const logo: AppLogo = {
    key: 'board',
    plate: { base: '#8fb8de', ink: '#0d2438' },
    mark: [
      { layer: 'back', d: 'M18 6h24v26H18z' },
      { layer: 'front', d: 'M6 16h24v26H6z' },
    ],
  };

  const en = {
    step: ({ n }: { n: number }) => `Step ${n} of 2`,
    steps: 'Setup steps',
    back: 'Back',
    pair: 'Set up Roedy Board',
    pair_intro: 'Pair Board with Roedy Hub. The hub then looks after sign-in, users, and access.',
    code: 'Pairing code',
    code_hint: 'It’s valid for 15 minutes and works once.',
    show: 'Show pairing code',
    hide: 'Hide pairing code',
    next: 'Continue',
    review: 'All set?',
    review_intro: 'Review the details.',
    data: 'Database',
    by_app: 'Created by Roedy Board',
    finish: 'Finish setup',
    wrong_code: 'This code is wrong or has expired.',
    no_answer: 'Something went wrong.',
    offline: 'Check your internet connection. Setup continues as soon as you’re back online.',
  };
  const de: typeof en = {
    step: ({ n }) => `Schritt ${n} von 2`,
    steps: 'Ablauf der Einrichtung',
    back: 'Zurück',
    pair: 'Roedy Board einrichten',
    pair_intro: 'Koppeln Sie Board mit Roedy Hub. Der Hub kümmert sich dann um Anmeldung, Benutzer und Zugriff.',
    code: 'Kopplungscode',
    code_hint: 'Er gilt 15 Minuten und nur einmal.',
    show: 'Kopplungscode anzeigen',
    hide: 'Kopplungscode verbergen',
    next: 'Weiter',
    review: 'Alles bereit?',
    review_intro: 'Prüfen Sie die Angaben.',
    data: 'Datenbank',
    by_app: 'Von Roedy Board angelegt',
    finish: 'Einrichtung abschließen',
    wrong_code: 'Dieser Code ist falsch oder abgelaufen.',
    no_answer: 'Etwas ist schiefgelaufen.',
    offline: 'Prüfen Sie Ihre Internetverbindung. Die Einrichtung geht weiter, sobald die Verbindung wieder steht.',
  };
  const t = texts({ en, de });
  const heads = [en, de].flatMap((x) => [
    { title: x.pair, long: x.pair_intro },
    { title: x.review, long: x.review_intro },
  ]);

  // Language and colour scheme chosen here hold for this page, everything else as the app has connected it.
  const app = settings();
  let lang = $state<Lang>();
  let mode = $state<ModeName>();
  connectSettings({ ...app, lang: () => lang ?? app.lang(), mode: () => mode ?? app.mode() });
  $effect(() => () => connectSettings(app));
  $effect.pre(() => {
    document.documentElement.lang = lang ?? app.lang();
    applyTheme(document.documentElement, themeOf({ mode: mode ?? app.mode() }, ui.systemDark.current));
  });

  /** Whether the hub answers: that nobody is signed in and a server error are answers too. */
  const probe = (signal: AbortSignal) =>
    api('GET', 'session', undefined, { signal }).then(
      () => true,
      (error) => !(error instanceof NetworkError),
    );
  let box = $state<HTMLDivElement>();
  const net = new Reconnect({ probe, stayed: () => shake(box) });
  $effect(() => {
    if (network.offline) untrack(() => net.show());
  });
  $effect(() => () => net.close());

  let step = $state(1);
  let code = $state('');
  let busy = $state(false);
  /** What went wrong, not its text: that follows the language. */
  let failed = $state<'wrong_code' | 'no_answer'>();
  let field = $state<HTMLInputElement>();
  let paired = '';
  let moved = false;

  function go(to: number) {
    busy = false;
    failed = undefined;
    moved = true;
    step = to;
  }

  /**
   * To the app's own server, which pairs with the code (`POST /internal/v1/pair`) and stores what it gets. After a
   * success the page stays busy until what follows is there: the next step, or the app in place of the setup.
   */
  async function send(path: string, body?: object) {
    let done = false;
    busy = true;
    failed = undefined;
    try {
      const headers = { 'content-type': 'application/json' };
      const answer = await appFetch(path, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
      done = answer.ok;
      if (!done) failed = answer.status === 422 ? 'wrong_code' : 'no_answer';
    } catch {
      // If the connection is lost, "No connection" says so, and the same can be sent again after it.
      if (!network.offline) failed = 'no_answer';
    }
    busy = done;
    return done;
  }

  async function pair() {
    // A code works once: back on this step, the same one is not sent again.
    if (code !== paired) {
      if (!(await send('setup/pair', { code }))) {
        // "No connection" keeps the focus, and gives it back.
        if (!net.open) field?.focus();
        return;
      }
      paired = code;
    }
    go(2);
  }

  async function finish() {
    // In place of the setup, so that the browser's "Back" does not lead into it again.
    if (await send('setup/finish')) location.replace('.');
  }

  const frame = $derived({
    logo,
    appName: 'Roedy Board',
    onlang: (to: Lang) => void (lang = to),
    onmode: (to: ModeName) => void (mode = to),
    bars: { n: step, total: 2, label: t.step({ n: step }) },
    overview: { label: t.steps(), items: [t.pair(), t.review()], current: step },
    heads,
    contentKey: failed,
    hidden: net.open,
    // After "Continue" and "Back" the focus goes to the new step's heading, which a screen reader then reads: once, and
    // if "No connection" lies over it, after that.
    reg: (key: 'heading' | 'card') => (el: HTMLElement) => {
      if (key !== 'heading' || !moved || net.open) return;
      moved = false;
      el.focus();
    },
  });
</script>

<svelte:head><title>{t.step({ n: step })} · Roedy Board</title></svelte:head>
<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

{#if step === 1}
  <SetupShell
    {...frame}
    title={t.pair()}
    intro={t.pair_intro()}
    primary={{ label: t.next(), busy, disabled: !code.trim() }}
    onsubmit={pair}
    onblocked={() => field?.focus()}
  >
    {#snippet fields()}
      <TextField
        id="setup-code"
        name="pairing-code"
        label={t.code()}
        icon="ti-key"
        mono
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autocomplete="off"
        readonly={busy}
        secret={{ show: t.show(), hide: t.hide() }}
        hint={t.code_hint()}
        error={failed && t[failed]()}
        value={code}
        oninput={(value) => {
          code = value;
          failed = undefined;
        }}
        bind:input={field}
      />
    {/snippet}
  </SetupShell>
{:else}
  <SetupShell
    {...frame}
    title={t.review()}
    intro={t.review_intro()}
    desk={SUMMARY_DESK}
    mob={SUMMARY_MOB}
    back={{ label: t.back(), onback: () => go(1) }}
    primary={{ label: t.finish(), icon: 'ti-check', busy, long: true }}
    onsubmit={finish}
  >
    {#snippet fields(look, level)}
      <SetupSummary
        rows={[
          { key: 'hub', icon: 'ti-plug-connected', label: 'Roedy Hub', value: location.host, onchange: () => go(1) },
          { key: 'data', icon: 'ti-database', label: t.data(), value: '/data', done: t.by_app() },
        ]}
        {look}
        {level}
        {busy}
      />
      {#if failed}<FieldMessage role="alert" text={t[failed]()} top={look.gapM} />{/if}
    {/snippet}
  </SetupShell>
{/if}
{#if net.open}<NoConnection {net} text={t.offline()} bind:box />{/if}
```

What the frame does by itself, and what is up to the app:

- **Width.** Below 520 px the page has the phone's layout, from 1000 px (in a low
  window from 800 px) two columns, with the overview on the left. These are not
  the widths of the app's other pages: ask `isSetupMobile(ui.width)`, not
  `ui.isMobile`, and in `fields` `look.mobile` and `look.two`.
- **Height.** A step that is too high for the window gets denser by itself, level
  by level: smaller type and gaps, then the short intro and no hints, at last no
  intro. What a step has of its own goes along with it, by `look` (`look.gapM`,
  `look.hint` …) or by `level`. `deskLevels()` and `mobLevels()` add values of its
  own to each level, for `desk` and `mob`. What else makes a step higher, such as
  an error, belongs in `contentKey`: the frame then measures again.
- **One height for all steps.** `SETUP_FIT` holds the heights of the hub's own
  steps. Where an app's highest step is another, it passes a table of its own to
  every step: `fit={{ ...SETUP_FIT, wide: { need: […], card: […] } }}`. Per width
  (`SetupFitTable`) `need` is the height of the window from which each level fits
  the highest step, and `card` the height of the card there, both in px, in the
  language with the longer texts and at the narrowest window of that width.
- **Both languages** get the same level, so that nothing jumps when the language
  changes: the frame measures in one, then in the other. The texts have to follow
  that. `texts()` does; an app with Paraglide calls `overwriteGetLocale(textLang)`
  once. `heads` keeps the room for the heading and intro of every step in every
  language: the overview below them stays where it is.
- **Language and colour scheme.** The two buttons show what the connected settings
  say and hand the choice to `onlang` and `onmode`. Setting the scheme on the page
  is up to the app too, as in the example (`applyTheme()`): without it the page
  stays dark. Until it is paired the app's server does not know who is there, but
  the page does, from the browser (`connectHub()`): the example starts with that
  and keeps what is chosen for as long as the page is open.
- **Focus.** `reg` gives an attachment for the heading and the card, which the frame
  runs once as each of them appears. The example moves the focus to the new step's
  heading with it.
- **A lost connection.** The setup has no layout around it, so it shows "No
  connection" itself (see [A lost connection](#a-lost-connection)); `hidden` keeps
  the focus and screen readers out of the step behind it. If a request got no answer
  because the connection is lost, the message comes in place of an error. The step
  stays as it was, and "Continue" sends the same once more. The first request may
  have arrived all the same, so the app's server accepts the code again that it has
  just paired with.
- **Busy.** `primary.busy` locks the button and "Back", `busy` of the summary its
  "Change". Leave both on after "Finish setup" until the app has loaded, as the
  example does: there is nothing left to send or to change.
- **The page around it.** The frame is a whole page with its own `<main>`, so it
  does not go into a layout that has one. Fields take their border and fill from
  `--field-bd` and `--field-bg`, if the app sets these, else from its accent. A page
  that reaches under the phone's bars (`viewport-fit=cover`) sets `--sat` and
  `--sab`, the insets at the top and the bottom divided by `--zoom`.

`CardFrame` is the card with its top row alone, for a page that is no form, as the
hub's sign-in is.

## Development

Imports inside the package are relative, with the file extension (`.ts`; the
published build rewrites it to `.js`). Checks: `pnpm --filter @roedy/ui check`
and `pnpm --filter @roedy/ui test` (Vitest with jsdom and Testing Library;
component tests include axe). `pnpm pack` builds `dist/` and the published
exports; how the packages are versioned, checked and released is in
CONTRIBUTING.md › Releases and › Packages and crates.

## Origin

The modules come from the hub's web app (`apps/web/src/lib`), which took most
of them over from Roedy Mail standalone, and from Roedy Mail standalone
directly: the command palette, shortcuts, licences and debug dialogs, the time
picker, undo, network state, developer log, app worker and date. Roedy Mail
standalone is `roedylabs/mail` (archived as `mail-standalone`, same project
and licence) at commit `d5bdf14` (v0.5.0); each module names its origin in its
comment.
