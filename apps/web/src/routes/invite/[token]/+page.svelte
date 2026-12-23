<!--
  Invitation page at `/invite/[token]`: one route, the screen comes from the
  flow's state (`#lib/invite.svelte.ts`). The six steps share the setup's
  frame and its steps 3–6 (`#lib/components/setup/`): the invitation
  (placeholders while it loads), the account, the password, multi-factor
  authentication, the recovery codes and the review. Beside them, on the
  sign-in's frame: "Invitation expired" / "Request sent", "Invitation
  invalid" and "Invitation not loaded" (`InviteNotice`). Step 1 fills in
  where its placeholders were, and one of those pages takes the other's
  place in the same card: a frame comes in only once. After "Activate
  account" the page loads the signed-in session and opens the home page with
  "Welcome to Roedy Hub." ("Activating …" stays until then). "No
  connection" covers every screen when the window goes offline or a request
  gets no answer.

  Design: the "Roedy Hub" design canvas, page "Invitation". Taken over from
  Roedy Mail (`apps/web/src/routes/invite/[token]/+page.svelte`).
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { api, NetworkError, Reconnect, ui } from '@roedy/ui';
  import NoConnection from '#lib/components/auth/NoConnection.svelte';
  import InviteAccount from '#lib/components/invite/InviteAccount.svelte';
  import InviteNotice from '#lib/components/invite/InviteNotice.svelte';
  import InviteStep1 from '#lib/components/invite/InviteStep1.svelte';
  import StepCodes from '#lib/components/setup/StepCodes.svelte';
  import StepMfa from '#lib/components/setup/StepMfa.svelte';
  import StepPassword from '#lib/components/setup/StepPassword.svelte';
  import StepReview from '#lib/components/setup/StepReview.svelte';
  import { SetupTargets } from '#lib/components/setup/targets.ts';
  import { isMobileWidth } from '#lib/auth-layout.ts';
  import { InviteFlow } from '#lib/invite.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { shake } from '#lib/shake.ts';
  import { forgetAccount, loadSignedIn } from '#lib/state/account.ts';
  import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
  import type { Focus } from '#lib/wizard.svelte.ts';

  const token = $derived(page.params.token ?? '');

  const targets = new SetupTargets();
  /** Controls a user may have moved to while a step waits (see `refocus`). */
  const CONTROLS = 'a[href],button,input,select,textarea,[role="button"],[role="radio"],[role="alertdialog"]';
  /** Pending focus timers of entered steps (see `entered`); cleared when the page goes. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping only, no state
  const enterTimers = new Set<ReturnType<typeof setTimeout>>();
  let netBox: HTMLDivElement | undefined = $state();
  /**
   * Accounts created on this page (`accept`) and how many of them the last finished load covers. A load brings the
   * session as it is when it starts, so it covers exactly the accounts created before that; whichever invitation is
   * shown by then does not matter.
   */
  let created = 0;
  let covered = 0;
  /**
   * The loads run one after another: an older load's late answer (its settings) could otherwise land on top of a
   * newer account's.
   */
  let tail: Promise<unknown> = Promise.resolve();
  /** The page has gone: the account still loads, but no navigation follows. */
  let leaving = false;

  /**
   * Loads settings and account of the newest session after any load still running; `true` once the accounts
   * created so far are covered (without a request if a load in between did that).
   */
  function loadAccount(): Promise<boolean> {
    const run = tail.then(async () => {
      const upTo = created;
      if (upTo <= covered) return true;
      const done = await loadSignedIn();
      if (done) covered = Math.max(covered, upTo);
      return done;
    });
    tail = run.catch(() => {});
    return run;
  }

  /** Loads the newest created account unless a finished load covers it. */
  function adopt() {
    if (created > covered) void loadAccount();
  }

  const flow = new InviteFlow({
    fail: (field) => {
      void tick().then(() => {
        // Only the pages beside the steps have a tile: it rests at −6° and wobbles around it.
        shake(targets.get('card'), targets.get('tile'), [-6, -15, 2, -10, -6]);
        if (field) focus(field, false);
      });
    },
    focus: (field) => focus(field, false),
    entered: (_step, target) => {
      if (!target) return;
      // Only after the step has switched; if someone has chosen a field of the card themselves in the meantime (fast
      // typing, autofill), the focus stays there instead of jumping in the middle of the input.
      const before = document.activeElement;
      focusLater(target, (now) => now === before || !targets.get('card')?.contains(now));
    },
    // Same step: only while no control has the focus (the heading, the page; not after a Tab to Back meanwhile).
    refocus: (target) => focusLater(target, (now) => !now?.closest(CONTROLS)),
    error: (text) => ui.toasts.error(text),
    offline: () => net.show(),
    // A previous session of this browser has ended.
    accepted: (left) => {
      created++;
      if (session.authed) forgetAccount();
      // Page left in the meantime: the new session applies anyway.
      if (left) adopt();
    },
    signedIn: async () => {
      if (!(await loadAccount())) return false;
      if (!leaving) {
        await goto(resolve('/hub/start'), { replace: true });
        ui.toasts.show(m.invite_welcome({ app: session.appName }));
      }
      return true;
    },
    // No session (cookie rejected): the sign-in, as after the setup.
    toLogin: () => void goto(resolve('/login')),
  });

  /**
   * Focuses `target` 40 ms from now if `may` still allows it with the element that has the focus then. The latest
   * request wins (step 4: the heading on entering, the code field once the key is there).
   */
  function focusLater(target: Focus, may: (now: Element | null) => boolean) {
    for (const timer of enterTimers) clearTimeout(timer);
    enterTimers.clear();
    const timer = setTimeout(() => {
      enterTimers.delete(timer);
      if (may(document.activeElement)) focus(target);
    }, 40);
    enterTimers.add(timer);
  }

  /**
   * Entering a step (`entering`): desktop the step's target without scrolling; on mobile the heading instead of a
   * field, so the on-screen keyboard does not open at once, and instead of step 4's "Try again". A rejected field
   * gets the focus on mobile too.
   */
  function focus(target: Focus, entering = true) {
    // "No connection" keeps the focus until it closes.
    if (net.open) return;
    const mobile = isMobileWidth(ui.width);
    const keyboard = target !== 'heading';
    const el = targets.get(mobile && entering && keyboard ? 'heading' : target) ?? targets.get('heading');
    if (!el || (el instanceof HTMLInputElement && el.disabled)) return;
    el.focus(mobile ? undefined : { preventScroll: true });
  }

  /** An attempt of "No connection": any answer of `public/config` counts, a server error too. */
  async function probe(signal: AbortSignal): Promise<boolean> {
    try {
      await api<PublicConfig>('GET', 'public/config', undefined, { signal });
      return true;
    } catch (error) {
      return !(error instanceof NetworkError);
    }
  }
  const net = new Reconnect({
    probe,
    stayed: () => shake(netBox, undefined),
    // Loading the invitation or step 4's key asks again for what got no answer.
    answered: () => flow.online(),
  });

  onDestroy(() => {
    leaving = true;
    for (const timer of enterTimers) clearTimeout(timer);
    flow.dispose();
    net.close();
    // Page left after the account was created: the new session applies.
    adopt();
  });

  /** The page beside the steps to show, if any. */
  const notice = $derived(
    flow.status === 'invalid' || flow.status === 'failed'
      ? flow.status
      : flow.status === 'ready' && flow.expired
        ? 'expired'
        : null,
  );

  // New link (visit, switch between invitations): load from the start.
  $effect(() => {
    const value = token;
    untrack(() => {
      // Another invitation in the same page: the account just created still applies before the flow starts anew.
      adopt();
      void flow.open(value);
    });
  });
</script>

<svelte:window onoffline={() => net.show()} ononline={() => void net.attempt()} />

{#if notice}
  <InviteNotice {flow} kind={notice} {targets} hidden={net.open} />
{:else if flow.status === 'loading' || flow.step === 1}
  <InviteStep1 {flow} {targets} loading={flow.status === 'loading'} hidden={net.open} />
{:else if flow.step === 2}
  <InviteAccount {flow} {targets} hidden={net.open} />
{:else if flow.step === 3}
  <StepPassword {flow} {targets} hidden={net.open} />
{:else if flow.step === 4}
  <StepMfa {flow} {targets} hidden={net.open} />
{:else if flow.step === 5}
  <StepCodes {flow} {targets} hidden={net.open} />
{:else}
  <StepReview {flow} {targets} hidden={net.open} />
{/if}
{#if net.open}<NoConnection {net} text={m.net_text_invite()} bind:box={netBox} />{/if}
