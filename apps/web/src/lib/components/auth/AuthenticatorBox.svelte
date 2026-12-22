<!--
  Authenticator box of the guest pages (setup step 4, invitation): the QR
  code of the `otpauth://` URI (always dark modules on white, in both themes,
  so every camera reads it) and the key for manual entry in groups of four
  with "Copy key"; the key column wraps under the QR code. While the key is
  being created the box shows a spinner above "Creating the key …"; a key
  that could not be created shows the error with "Try again" in the box
  (`failText` says what to do); after too many requests (`locked`, the
  invitation) the lock's sentence, with "Try again" greyed out until it ends.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/AuthenticatorBox.svelte`).
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Icon, ui } from '@roedy/ui';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import { Copied } from '#lib/clipboard.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { qrSymbol } from '#lib/qr.ts';

  interface Props {
    /** `otpauth://` URI and its key (Base32), once there. */
    uri: string;
    secret: string;
    state: 'loading' | 'ready' | 'failed' | 'locked';
    onretry: () => void;
    /** Under "Something went wrong." when the key could not be created: what to do. */
    failText: string;
    /** `locked`: the lock's sentence (it ticks) and what screen readers hear instead. */
    lockText?: string | undefined;
    lockSr?: string | undefined;
    /** Size of the QR code in px (from the level); the box gets slimmer below 120. */
    size: number;
    /** Mobile: a smaller key. */
    narrow?: boolean | undefined;
    /** Id of the message when the key could not be created. */
    alertId?: string | undefined;
    /** "Try again" (the page may move the focus there). */
    retryEl?: HTMLButtonElement | undefined;
  }

  let {
    uri,
    secret,
    state,
    onretry,
    failText,
    lockText,
    lockSr,
    size,
    narrow = false,
    alertId,
    retryEl = $bindable(),
  }: Props = $props();
  const locked = $derived(state === 'locked');

  const qr = $derived(state === 'ready' && uri ? qrSymbol(uri) : null);
  const secretLabel = $derived((secret.match(/.{1,4}/g) ?? []).join(' '));
  /** A key of 32 characters in groups of four: the room the key takes before it is there. */
  const DUMMY = Array.from({ length: 8 }, () => 'XXXX').join(' ');

  const copied = new Copied<'key'>();
  onDestroy(() => copied.stop());
  /** The key without spaces; "Copied" only if it worked. */
  async function copyKey() {
    if (secret && !(await copied.copy(secret, 'key'))) ui.toasts.error(m.error_copy());
  }
  const copyLabel = $derived(copied.key === 'key' ? m.invite_copied() : m.invite_key_copy());
</script>

<!-- Announces the key being created; outside the busy layer, so screen readers read it at once -->
<span class="sr-only" role="status">{state === 'loading' ? m.setup_mfa_key_loading() : ''}</span>
<!--
  The box keeps its size in all three states of the key, so the fields below never move: the layer with the QR code
  and the key is always laid out and only invisible until the key is there (with an empty tile and a dummy key); the
  other two states lie over it in the same grid cell.
-->
<div class="auth" style:padding={size >= 120 ? '16px 18px' : '12px 14px'}>
  <div class="layer ready" class:off={state !== 'ready'} aria-hidden={state === 'ready' ? undefined : 'true'}>
    {#if qr}
      <div
        class="qr"
        role="img"
        aria-label={m.invite_qr_label()}
        style:width="{size}px"
        style:height="{size}px"
        style:padding="{Math.round(size * 0.07)}px"
      >
        <svg viewBox="0 0 {qr.size} {qr.size}" shape-rendering="crispEdges" aria-hidden="true">
          <path d={qr.d} />
        </svg>
      </div>
    {:else}
      <div class="qr" style:width="{size}px" style:height="{size}px"></div>
    {/if}
    <div class="key">
      <span class="key-label">{m.invite_key_manual()}</span>
      <span class="key-value" style:font-size={narrow ? '13px' : '14px'}>
        {state === 'ready' ? secretLabel : DUMMY}
      </span>
      <button
        type="button"
        class="copy"
        class:done={copied.key === 'key'}
        aria-label={copyLabel}
        onclick={() => void copyKey()}
      >
        <Icon name={copied.key === 'key' ? 'ti-check' : 'ti-copy'} /><span>{copyLabel}</span>
      </button>
    </div>
  </div>

  {#if state === 'loading'}
    <!-- Being created: one message in the middle of the box, a spinner above "Creating the key …" -->
    <div class="layer wait" aria-busy="true">
      <span class="spin" aria-hidden="true"><Icon name="ti-loader-2" /></span>
      <span class="wait-text" aria-hidden="true">{m.setup_mfa_key_loading()}</span>
    </div>
  {:else if state === 'failed' || locked}
    <!--
      Not created: in the QR code's place an empty dashed tile (not on mobile), the error, what failed, "Try again".
      Locked: the lock's sentence, "Try again" greyed out until it has run out.
    -->
    <div class="layer fail" id={alertId} role="alert">
      {#if !narrow}
        <div class="qr-gone" aria-hidden="true" style:width="{size}px" style:height="{size}px">
          <Icon name="ti-key-off" />
        </div>
      {/if}
      <div class="fail-text" class:wide={narrow}>
        {#if locked}
          <MessageBox strong text={lockText ?? ''} sr={lockSr} />
        {:else}
          <MessageBox strong text={m.setup_server_error()} />
          <p>{failText}</p>
        {/if}
        <button
          type="button"
          class="retry"
          class:off={locked}
          aria-disabled={locked ? 'true' : undefined}
          bind:this={retryEl}
          onclick={() => {
            if (!locked) onretry();
          }}
        >
          <Icon name="ti-refresh" /><span>{m.error_retry()}</span>
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  /* Like the password check card: QR code and key, the key column wraps under the QR code */
  .auth {
    display: grid;
    border-radius: 22px;
    background: var(--surface2);
    box-shadow: var(--sh-edge), var(--sh1);
    transition: background-color 300ms;
  }

  /* White tile and dark modules in both themes (fixed values), so every app reads the code */
  .qr {
    flex-shrink: 0;
    border-radius: 16px;
    background: #ffffff;
    box-shadow: var(--sh1);
    transform: rotate(-2deg);
  }

  .qr svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .qr path {
    fill: #1b1612;
  }

  .key {
    flex: 1 1 150px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .key-label {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
  }

  .key-value {
    font-family: var(--font-mono);
    font-weight: 700;
    line-height: 1.55;
    letter-spacing: 0.02em;
    overflow-wrap: anywhere;
  }

  .copy {
    position: relative;
    height: 36px;
    margin-left: -10px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 12px 0 10px;
    border-radius: 9999px;
    font-size: 13.5px;
    font-weight: 800;
    color: var(--fg);
    transition:
      background-color 220ms,
      color 220ms;
  }

  .copy.done {
    color: var(--deep);
  }

  .copy :global(svg) {
    font-size: 17px;
  }

  .copy::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  :global([data-input='mouse']) .copy:hover,
  .copy:active {
    background: var(--hov);
  }

  /* The three states in one grid cell */
  .layer {
    grid-area: 1 / 1;
    min-width: 0;
  }

  /* A key that arrives after waiting fades in; one that is there on entering the step just stands (a transition, so
     nothing runs on entering) */
  .ready {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px 18px;
    transition: opacity 260ms ease-out;
  }

  .ready.off {
    visibility: hidden;
    opacity: 0;
    transition: none;
  }

  .wait {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    animation: suFade 200ms ease-out;
  }

  .spin {
    display: grid;
    font-size: 24px;
    color: var(--deep);
    animation: suSpin 800ms linear infinite;
  }

  .wait-text {
    font-size: 14.5px;
    font-weight: 700;
    line-height: 1.3;
    text-align: center;
    text-wrap: balance;
  }

  .fail {
    display: flex;
    align-items: center;
    gap: 18px;
    animation: suPop 340ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .qr-gone {
    flex-shrink: 0;
    border-radius: 16px;
    border: 2px dashed var(--bdhi);
    display: grid;
    place-items: center;
    color: var(--dim);
    font-size: 34px;
    transform: rotate(-2deg);
  }

  .fail-text {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }

  /* The sentence comes in with the box, not once more by itself */
  .fail-text :global(.plain) {
    padding: 0;
    font-size: 14.5px;
    line-height: 1.3;
    animation: none;
  }

  .fail-text :global(.plain-text) {
    text-wrap: balance;
  }

  /* The text and "Try again" start under the sentence's text, on mobile at the box's edge */
  .fail-text p {
    margin: 1px 0 0;
    padding-left: 25px;
    font-size: 13.5px;
    line-height: 1.4;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .fail-text.wide p {
    padding-left: 0;
  }

  .retry {
    position: relative;
    margin: 10px 0 0 25px;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 18px 0 14px;
    border-radius: 9999px;
    background: var(--surface);
    color: var(--fg);
    font-size: 14px;
    font-weight: 800;
    box-shadow: var(--sh-edge), var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms;
  }

  .fail-text.wide .retry {
    width: 100%;
    margin-left: 0;
    justify-content: center;
  }

  .retry :global(svg) {
    font-size: 17px;
  }

  /* Locked: greyed out until the lock has run out */
  .retry.off {
    opacity: 0.55;
    cursor: default;
    pointer-events: none;
  }

  :global([data-input='mouse']) .retry:hover {
    transform: translateY(-2px);
  }

  /* The lifted button keeps its hit area down to where it was */
  :global([data-input='mouse']) .retry:hover::after {
    content: '';
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
  }

  /* Pressed, it gives way under the mouse too: as strong as the hover rule */
  :global([data-input]) .retry:active {
    transform: scale(0.98);
  }

  @keyframes suFade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes suSpin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes suPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
</style>
