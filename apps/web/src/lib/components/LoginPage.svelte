<!--
  Sign-in page for `/login`, `/login/forgot` and `/login/reset/[token]`: one persistent page whose screens come from the
  flow (`#lib/login.svelte.ts`), so switching between the routes keeps what
  was typed and running locks. The route comes in as `route`, screen changes
  report it back via `navigate`. Every screen is on the shared guest-page
  shell, one component per screen in `signin/`. "No connection" covers the
  page when a request gets no answer, the window goes offline or the page
  opens without a connection; everything typed stays.

  The sign-in itself has three steps in the new design (`SignInShell`):
  email, password, code or recovery code. An account the organization
  requires multi-factor for without an authenticator app sets one up after
  the password (`SignInSetup`, on the setup's frame). After it the step stays busy until
  `next` (`#lib/next.ts`) shows; with `reauth=1` it starts at the password of
  the signed-in account and keeps the session (docs/app-contract.md ›
  Signing in and out); "Cancel" there leads back to `next`.

  Taken over from Roedy Mail (`apps/web/src/lib/components/LoginPage.svelte`)
  with `next` and `reauth`, without the sign-in title and text from Mail's branding.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import SignInCode from '#lib/components/signin/SignInCode.svelte';
  import SignInEmail from '#lib/components/signin/SignInEmail.svelte';
  import SignInForgot from '#lib/components/signin/SignInForgot.svelte';
  import SignInLinkInvalid from '#lib/components/signin/SignInLinkInvalid.svelte';
  import SignInNewPassword from '#lib/components/signin/SignInNewPassword.svelte';
  import SignInPassword from '#lib/components/signin/SignInPassword.svelte';
  import SignInPasswordChanged from '#lib/components/signin/SignInPasswordChanged.svelte';
  import SignInSent from '#lib/components/signin/SignInSent.svelte';
  import SignInSetup from '#lib/components/signin/SignInSetup.svelte';
  import { SignInTargets } from '#lib/components/signin/targets.ts';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { isSetupMobile, network, NoConnection, Reconnect, shake, ui } from '@roedy/ui';
  import { LoginFlow, type Field, type LoginPageValues, type LoginRoute } from '#lib/login.svelte.ts';
  import { leaveTo } from '#lib/navigate.ts';
  import { isReauth, nextOf } from '#lib/next.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { probe } from '#lib/probe.ts';
  import { forgetAccount, loadSession, signOut } from '#lib/state/account.ts';
  import { session } from '#lib/state/session.svelte.ts';

  interface Props {
    route: LoginRoute;
    /** Step of another route (`/login` or `/login/forgot`). */
    navigate: (to: 'login' | 'forgot') => void;
    /** Start page ("Back to ‹app name›"). */
    home: () => void;
  }

  let { route, navigate, home }: Props = $props();

  const targets = new SignInTargets();
  let netBox: HTMLDivElement | undefined = $state();

  /** Fields of the screens on the shared shell: on mobile entering one focuses the heading (no on-screen keyboard). */
  const SHELL_FIELDS: readonly Field[] = ['id', 'pw', 'otp', 'bc', 'fg', 'np', 'np2'];
  /** Code boxes: on mobile a rejected code leaves the focus where it is. */
  const CODE_FIELDS: readonly Field[] = ['otp', 'bc'];

  /**
   * Moves the focus to `field` once the screen is there. `entering` a shell screen: desktop the field without
   * scrolling, mobile the heading instead. A rejected or missing field gets the focus on mobile too, except the code
   * boxes, unless the user asked for it (`asked`: "Verify" with too few characters).
   */
  function focus(field: Field, entering: boolean, asked = false) {
    void tick().then(() => {
      // "No connection" keeps the focus until it closes.
      if (net.open) {
        held = () => focus(field, entering, asked);
        return;
      }
      const shell = SHELL_FIELDS.includes(field);
      const mobile = isSetupMobile(ui.width);
      if (mobile && !entering && !asked && CODE_FIELDS.includes(field)) return;
      const el = targets.get(shell && mobile && entering ? 'heading' : field);
      if (!el || (el instanceof HTMLInputElement && el.disabled)) return;
      el.focus(shell && !mobile ? { preventScroll: true } : undefined);
    });
  }

  /** The focus asked for last while "No connection" had it. */
  let held: (() => void) | null = null;
  /** "No connection" has closed: on a page that opened with it there was no focus to give back, so the field gets it. */
  function release() {
    const wanted = held;
    held = null;
    void tick().then(() => {
      if (document.activeElement === document.body) wanted?.();
    });
  }

  const flow = new LoginFlow({
    fail: (field) => {
      void tick().then(() => {
        // The sign-in's hero tile rests at −6° and wobbles around it.
        shake(targets.get('card'), targets.get('tile'), [-6, -15, 2, -10, -6]);
        if (field) focus(field, false);
      });
    },
    focus: (field) => focus(field, true),
    // "Save password" on an incomplete screen, "Verify" with too few characters: the field, without the shake, on mobile
    // too (an explicit action, unlike a rejected code).
    missing: (field) => focus(field, false, true),
    // Only with a pointer and keyboard: on mobile the focus stays where it is.
    unlocked: (field) => {
      if (!isSetupMobile(ui.width)) focus(field, true);
    },
    navigate: (to) => navigate(to),
    home: () => home(),
    signedIn: async () => {
      // Afterwards the layout leads on to `next`; without an account (cookie rejected) the step stays.
      const state = await loadSession();
      if (state !== 'in') return state === 'out' ? 'out' : false;
      // A fresh sign-in (`reauth=1`) and the steps of the other routes leave by themselves: the layout leaves them be.
      if (reauth || route.kind !== 'login') leaveTo(nextOf(page.url));
      return true;
    },
    signOut: (account) => void signOut(account),
    // The reset ends all sessions, including one in this browser.
    passwordReset: () => {
      if (session.authed) forgetAccount();
    },
    offline: () => net.show(),
  });

  const net = new Reconnect({
    probe,
    stayed: () => shake(netBox),
    answered: () => {
      flow.online();
      release();
    },
  });
  // Also without a request of the page's own: it opened without a connection (the browser's "Back"), or one beside it shows that.
  $effect(() => {
    if (network.offline) untrack(() => net.show());
  });

  /** A fresh sign-in for a sensitive action (docs/app-contract.md › Fresh sign-in): signed in, the password again. */
  const reauth = $derived(isReauth(page.url));

  onMount(() => {
    // A fresh sign-in starts at the password of the signed-in account.
    if (reauth && session.user && route.kind === 'login') flow.reauth(session.user.email);
    // Entering the sign-in: the address, or the password (mobile: the heading).
    if (flow.view === 'email') focus('id', true);
    else if (flow.view === 'login') focus('pw', true);
  });
  onDestroy(() => {
    flow.dispose();
    net.close();
  });

  // Route changed (call, back in the browser): open the matching step.
  $effect(() => {
    const to = route;
    untrack(() => flow.route(to));
  });

  // ---- Values of the page ----

  const fgAuthed = $derived(session.authed && route.kind === 'forgot');
  /** "No connection" says how the open flow goes on: the sign-in, or "Reset password" with its steps. */
  const RESET_VIEWS: readonly string[] = ['forgot', 'sent', 'newpw', 'pwdone', 'linkbad'];
  const netText = $derived(RESET_VIEWS.includes(flow.view) ? m.net_text_reset() : m.net_text_signin());
  const values: LoginPageValues = $derived({
    fgAuthed,
    fgBackLabel: fgAuthed ? m.login_back_app({ app: session.appName }) : m.login_back(),
    // As `navigate` and `home` go: the query (`next`, `reauth`) goes along to the sign-in.
    hrefs: {
      login: resolve('/login') + page.url.search,
      forgot: resolve('/login/forgot') + page.url.search,
      home: resolve('/hub/start'),
    },
  });
</script>

<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

{#if flow.view === 'email'}
  <SignInEmail {flow} {targets} hidden={net.open} />
{:else if flow.view === 'login'}
  <SignInPassword
    {flow}
    {values}
    {targets}
    reauth={reauth && session.authed}
    oncancel={() => leaveTo(nextOf(page.url))}
    hidden={net.open}
  />
{:else if flow.view === 'otp'}
  <SignInCode {flow} {targets} kind="otp" hidden={net.open} />
{:else if flow.view === 'backup'}
  <SignInCode {flow} {targets} kind="bc" hidden={net.open} />
{:else if flow.view === 'setup'}
  <SignInSetup login={flow} offline={() => net.show()} hidden={net.open} />
{:else if flow.view === 'forgot'}
  <SignInForgot {flow} {values} {targets} hidden={net.open} />
{:else if flow.view === 'sent'}
  <SignInSent {flow} {values} {targets} hidden={net.open} />
{:else if flow.view === 'newpw'}
  <SignInNewPassword {flow} {targets} hidden={net.open} />
{:else if flow.view === 'pwdone'}
  <SignInPasswordChanged {flow} {values} {targets} hidden={net.open} />
{:else}
  <SignInLinkInvalid {flow} {values} {targets} hidden={net.open} />
{/if}
{#if net.open}<NoConnection {net} text={netText} bind:box={netBox} />{/if}
