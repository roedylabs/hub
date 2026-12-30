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
`axe-core`, whatever a test takes from it. Tests in jsdom need `matchMedia` and
`ResizeObserver` stubs (see `vitest-setup.ts`).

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
the package's base (`@roedy/ui/base.css`: the utility classes `sr-only` and
`no-scrollbar`, and the focus ring); the components use the tokens' custom
properties for colours, fonts and motion, in light and dark.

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
  `DirtyBar` does.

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
| Components | `AccountMenu`, `AppIcon` (`logo`: an app's own, its plate's two colours and the shapes of its mark on a 48 × 48 grid; `src`: a paired app's icon), `CommandPalette`, `ConfirmDialog`, `DebugBar`, `DirtyBar`, `ErrorView`, `FirstLoad`, `Header`, `Icon`, `LicensesDialog` (see [The licences of an app](#the-licences-of-an-app)), `LoadCard`, `PickerList`, `SettingsNav`, `Sheet` (a × in its content lets it glide down with `sheetClose()`; `tall` keeps it as high as it may get while its content changes), `ShortcutsDialog`, `Skeleton`, `TimePicker`, `Toast` (with "Undo", which Tab reaches from an open dialog too, and swiping, above every dialog; its place above a page's bar – `bottomBar` –, a sheet's action – `sheetButtons` – or, on the desktop, a dialog's buttons that it would touch – `dialogButtons` – comes from `toastLift.bottom`), `Tooltip` |
| Attachments (`{@attach …}`, see [Attachments](#attachments)) | `focustrap`, `radiogroup`, `scrollbar`, `tablist`, `tooltip`, `closeOnOutside` (closes an open popup with a click outside it or once the focus moves on, but not under a dialog with `aria-modal` laid over the page), `dialogDrag` and the swipe gestures (`swipe.ts`: `dragSheet`, `closeSheet`, `stopClosing`, `swipeToast`; plain DOM without Svelte also as `@roedy/ui/swipe`) |
| Shell state | `ui` (layout by the window's width, `width` and `height` in the pixels of the zoomed page, `isTight` where a small window or a large font leaves less room than the layout is drawn for, dark theme and motion, menus, the page's dialog, confirmation, command palette and shortcuts help, toasts, tooltip), `Loading`, `network` (connection state: a request to the hub without an answer counts as a lost connection only if the hub does not answer `network`'s own question either; `appFetch`, which otherwise sends a `GET` once more and names the page's account; `pollVisible`), `devLog` (developer log) |
| Shared settings and account | `connectHub`, `hubPrefs`, `prefs` (choices, `REGION_FORMATS` and `resolveFormats`, `HubPrefs`, `readHubPrefs`, `applyDisplay`, `effectiveZone`), `account` (whose the page is: `pageAccount`, `ACCOUNT_HEADER`, `connectAccount`) |
| Helpers | `api` (the hub's browser API, `/api/v1`), `ago`, `waitText`/`clockText`, `zoomOf` and `rectOf` (`@roedy/ui/zoom`, plain DOM: from the window's pixels, in which pointers and rectangles count, to those of a zoomed page), `theme` (`themeOf`, `applyTheme`, `applyAccent`), `errors` (error pages, the gateway's codes), `keys`, `landmark`, `shell` (values of the shell components, command palette, shortcuts), `Reconnect` ("No connection" with retries, see [A lost connection](#a-lost-connection)), `DialogRoom` (a dialog in a window too low for it, see [Room for a dialog](#room-for-a-dialog)), `icons`, `undo` (`Toasts`: deferred actions with "Undo"), `date`, `time-picker`, `licenses` (the app's licence list), `developer` (debug bar), `AppWorker` (the app's service worker and new-build detection) |
| Texts and settings | `texts()` (the package's `en`/`de` tables), `connectSettings()` |
| Testing (`@roedy/ui/testing`, needs `axe-core`) | `pointer`/`swipe` gestures and a zoomed page (`zoomPage()`) in jsdom, WCAG contrast, whether an app's colour carries its texts (`accentProblems()`), axe-core (`violations()`) |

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

`LicensesDialog` shows the packages of others that an app ships, with their
licence texts, as the hub's page in Administration › Apps does. The app's build
writes the list, its server serves the file with the web app, and one store per
session loads it when the dialog opens for the first time:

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

On the desktop the page closes it on Escape (`lic.close`). The file:

```json
{
  "version": 1,
  "packages": [
    { "name": "a-package", "version": "2.1.1", "license": "MIT", "url": "https://example.com", "origin": "web", "texts": [0] },
    { "name": "a-crate", "version": "0.8.9", "license": "MIT OR Apache-2.0", "origin": "server", "texts": [1] }
  ],
  "texts": ["MIT License …", "Apache License …"]
}
```

`origin` is `web` or `server`; `texts` of a package are places in the file's
`texts`, which has each text once. How the hub's build collects them, from the
bundle and with `cargo about`, is in its `apps/web/vite/licenses.ts`.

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
answers; `Reconnect` is the "No connection" of a page and tries again by itself.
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
