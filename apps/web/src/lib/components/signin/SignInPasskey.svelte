<!--
  The other way in on the sign-in's first two steps: a passkey alone signs in, without password and code. On the
  email step "or", then the pill "Sign in with a passkey" in the card's tone (`pill`); on the password step the quiet
  link "Use a passkey instead" under the buttons (`link`). Both ask the browser for any passkey of this site, so the
  page tells nobody whether an address has one. While the browser's dialog is open the button waits ("Waiting for
  your passkey …", Escape cancels as the dialog's Cancel does), then "Signing in …" while the server checks it. An
  unknown passkey, a failure, a lock, maintenance or a suspended account: one sentence under the button. Not shown
  where the browser has no WebAuthn.
-->
<script lang="ts">
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import { Icon, ui } from '@roedy/ui';
  import type { LoginFlow } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  let {
    flow,
    targets,
    look,
    mobile = false,
  }: { flow: LoginFlow; targets: SignInTargets; look: 'pill' | 'link'; mobile?: boolean } = $props();

  let button: HTMLButtonElement | undefined = $state();
  $effect(() => targets.hold('pk', button));

  const busy = $derived(flow.pk !== 'idle');
  const label = $derived(flow.pk === 'sign' ? m.login_submitting() : m.login_pk_wait());
  const note = $derived(flow.pkNoteText);
  /** Greyed out while another request runs or a lock applies (not while it waits itself: it shows why). */
  const off = $derived(flow.pkLocked || (flow.busy && !busy));

  function onclick() {
    if (!off && !busy) void flow.signInWithPasskey();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || flow.pk !== 'wait') return;
    event.preventDefault();
    flow.cancelPasskey();
  }
</script>

<svelte:window {onkeydown} />

{#if flow.pkSupported}
  <div class="pk {look}" class:mobile class:tight={ui.isTight}>
    {#if look === 'pill'}
      <div class="or" aria-hidden="true">
        <span class="line"></span><span>{m.login_or()}</span><span class="line"></span>
      </div>
    {/if}
    <button
      type="button"
      class="btn"
      class:off
      bind:this={button}
      {onclick}
      aria-disabled={off || busy ? 'true' : undefined}
      aria-busy={busy ? 'true' : undefined}
      aria-describedby={note ? 'si-pk-msg' : undefined}
    >
      {#if busy}
        <span class="spin"><Icon name="ti-loader-2" /></span><span class="ell">{label}</span>
      {:else}
        <span class="bi"><Icon name="ti-fingerprint" /></span>
        <span class="ell">{look === 'pill' ? m.login_pk_button() : m.login_pk_use()}</span>
      {/if}
    </button>
    {#if note}
      <MessageBox
        id="si-pk-msg"
        class="pk-msg"
        role="alert"
        text={note}
        sr={flow.pkLocked ? m.login_locked_sr() : undefined}
      />
    {/if}
  </div>
{/if}

<style>
  .pk {
    display: flex;
    flex-direction: column;
  }

  .pk.pill {
    gap: 12px;
  }

  .pk.pill.mobile {
    margin-top: 6px;
  }

  /* The password step: centred under the buttons, close to them */
  .pk.link {
    align-items: center;
    gap: 4px;
    margin-top: -6px;
  }

  .pk.link :global(.pk-msg) {
    align-self: stretch;
  }

  .or {
    display: flex;
    align-items: center;
    gap: 14px;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: var(--mfg);
  }

  .line {
    flex: 1;
    height: 1.5px;
    border-radius: 9999px;
    background: var(--bd);
  }

  .btn {
    position: relative;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
  }

  /* The second way in: a pill in the card's tone, like "Back" */
  .pill .btn {
    height: var(--f-ctl);
    gap: 10px;
    padding: 0 20px;
    border-radius: 9999px;
    font-size: 16px;
    background: var(--surface2);
    color: var(--fg);
    box-shadow: var(--sh-edge), var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms,
      opacity 220ms;
  }

  /* A quiet link in the accent's deep tone, like "Forgot password?" */
  .link .btn {
    display: inline-flex;
    gap: 8px;
    min-height: 44px;
    padding: 0 14px;
    border-radius: 9999px;
    font-size: 14.5px;
    color: var(--deep);
    transition: background-color 220ms;
  }

  .btn[aria-disabled='true'] {
    cursor: default;
  }

  .btn.off {
    opacity: 0.55;
  }

  .pill .btn:not([aria-disabled='true']):active {
    transform: scale(0.98);
  }

  :global([data-input='mouse']) .pill .btn:not([aria-disabled='true']):hover {
    transform: translateY(-2px);
  }

  /* The lifted pill keeps its hit area down to where it was */
  :global([data-input='mouse']) .pill .btn:not([aria-disabled='true']):hover::after {
    content: '';
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
  }

  :global([data-input='mouse']) .link .btn:not([aria-disabled='true']):hover,
  .link .btn:not([aria-disabled='true']):active {
    background: var(--hov);
  }

  .bi {
    display: grid;
    flex-shrink: 0;
    font-size: 20px;
  }

  .link .bi,
  .link .spin {
    font-size: 18px;
  }

  .ell {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* With little room by a large font the text takes the room beside it first, then a second line */
  .tight .btn {
    padding-inline: 6px;
  }

  .tight .ell {
    white-space: normal;
    text-wrap: balance;
  }

  .spin {
    display: grid;
    flex-shrink: 0;
    font-size: 20px;
    animation: pkSpin 800ms linear infinite;
  }

  @keyframes pkSpin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
