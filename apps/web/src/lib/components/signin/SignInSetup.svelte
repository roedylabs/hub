<!--
  The sign-in's required second step (`#lib/mfa-setup.svelte.ts`): the
  organization requires multi-factor authentication and the account has no
  authenticator app yet. On the setup's frame, like the invitation's steps 4
  and 5, counted as steps 2 and 3 of three: the app (QR code and key, name,
  code; "Back" leaves for the password), then the recovery codes (no "Back";
  Continue opens the hub). Focus and the shake as on the invitation's page;
  "No connection" belongs to the sign-in's page, which says when it is open
  (`hidden`): once it closes, a key that got no answer is asked for again.

  Design: the "Roedy Hub" design canvas, page "Sign-in", artboards
  "Required: authenticator app" and "Required: recovery codes".
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { ui } from '@roedy/ui';
  import StepCodes from '#lib/components/setup/StepCodes.svelte';
  import StepMfa from '#lib/components/setup/StepMfa.svelte';
  import { SetupTargets } from '#lib/components/setup/targets.ts';
  import { isMobileWidth } from '#lib/auth-layout.ts';
  import type { LoginFlow } from '#lib/login.svelte.ts';
  import { MfaSetupFlow } from '#lib/mfa-setup.svelte.ts';
  import { shake } from '#lib/shake.ts';
  import type { Focus } from '#lib/wizard.svelte.ts';

  interface Props {
    /** The sign-in: back to the password, and loading the account once signed in. */
    login: LoginFlow;
    /** A request got no answer: "No connection". */
    offline: () => void;
    /** "No connection" covers the page. */
    hidden?: boolean;
  }

  let { login, offline, hidden = false }: Props = $props();

  const targets = new SetupTargets();
  /** Controls a user may have moved to while a step waits (see `refocus`). */
  const CONTROLS = 'a[href],button,input,select,textarea,[role="button"],[role="radio"],[role="alertdialog"]';
  /** Pending focus timer of an entered step (see `focusLater`); cleared when the step goes. */
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flow = new MfaSetupFlow(
    {
      fail: (field) => {
        void tick().then(() => {
          shake(targets.get('card'), targets.get('tile'));
          if (field) focus(field, false);
        });
      },
      focus: (field) => focus(field, false),
      entered: (_step, target) => {
        if (!target) return;
        // Only while nobody has chosen a field of the card in the meantime (fast typing, autofill).
        const before = document.activeElement;
        focusLater(target, (now) => now === before || !targets.get('card')?.contains(now));
      },
      // Same step: only while no control has the focus (the heading, the page; not after a Tab to Back meanwhile).
      refocus: (target) => focusLater(target, (now) => !now?.closest(CONTROLS)),
      error: (text) => ui.toasts.error(text),
      offline: () => offline(),
      leave: () => login.leaveSetup(),
      expired: () => login.setupExpired(),
      signedIn: () => login.setupSignedIn(),
      signOut: (account) => login.hooks.signOut?.(account),
    },
    // The account the password was for: it stays the same while this step is open.
    untrack(() => login.ident.trim()),
  );

  /** Focuses `target` 40 ms from now if `may` still allows it; the latest request wins. */
  function focusLater(target: Focus, may: (now: Element | null) => boolean) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (may(document.activeElement)) focus(target);
    }, 40);
  }

  /**
   * Entering a step (`entering`): desktop the step's target without scrolling; on mobile the heading instead of a
   * field, so the on-screen keyboard does not open at once. A rejected field gets the focus on mobile too.
   */
  function focus(target: Focus, entering = true) {
    // "No connection" keeps the focus until it closes.
    if (hidden) return;
    const mobile = isMobileWidth(ui.width);
    const keyboard = target !== 'heading';
    const el = targets.get(mobile && entering && keyboard ? 'heading' : target) ?? targets.get('heading');
    if (!el || (el instanceof HTMLInputElement && el.disabled)) return;
    el.focus(mobile ? undefined : { preventScroll: true });
  }

  // "No connection" closed: a key that got no answer is asked for again.
  let wasHidden = false;
  $effect(() => {
    if (wasHidden && !hidden) flow.online();
    wasHidden = hidden;
  });

  onMount(() => flow.start());
  onDestroy(() => {
    clearTimeout(timer);
    flow.dispose();
  });
</script>

{#if flow.step === 4}
  <StepMfa {flow} {targets} {hidden} />
{:else}
  <StepCodes {flow} {targets} {hidden} />
{/if}
