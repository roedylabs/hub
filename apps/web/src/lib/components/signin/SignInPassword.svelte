<!--
  Sign-in, step 2 (`/login`): the password for the address of step 1. Above
  the field the account (initial tile and the address as entered; "Change"
  goes back to step 1, like "Back"). Under the field the Caps Lock hint and
  its error, or that the intermediate step ran out; then "Stay signed in" (a
  real check box under its face, ticked by default) and "Forgot password?"
  side by side. The answer of an attempt is one plain sentence under them:
  wrong with the attempts left (it names both, as the address was never
  checked on its own), the lock with its time (the field and "Sign in"
  locked, the hero tile rose), maintenance, "Something went wrong", or
  that the account is suspended and to contact the administrator (after the
  right password). A fresh sign-in (`reauth=1`) starts here with the
  signed-in account and its own intro: the address cannot be changed (no
  "Change"), and "Back" is "Cancel", back to `next`. Under the buttons "Use a
  passkey instead" signs in with a passkey alone (`SignInPasskey`); on a fresh
  sign-in a passkey of the same account confirms it.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInPassword.svelte`),
  split from the address.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import SignInPasskey from '#lib/components/signin/SignInPasskey.svelte';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import { capsLockAt } from '#lib/components/auth/caps.svelte.ts';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import PasswordField from '#lib/components/auth/PasswordField.svelte';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import { Icon, ui } from '@roedy/ui';
  import { emailParts } from '#lib/email.ts';
  import type { LoginFlow } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let {
    flow,
    targets,
    reauth = false,
    oncancel,
    hidden = false,
  }: {
    flow: LoginFlow;
    targets: SignInTargets;
    reauth?: boolean;
    /** The fresh sign-in's "Cancel": back to where it was asked for (`next`). */
    oncancel?: (() => void) | undefined;
    hidden?: boolean;
  } = $props();

  let pwInput: HTMLInputElement | undefined = $state();
  $effect(() => targets.hold('pw', pwInput));
  /** The field Caps Lock shows under (physical keyboard only). */
  const capsAt = $derived(capsLockAt());

  const ident = $derived(flow.ident.trim());
  const initial = $derived((Array.from(ident)[0] ?? '').toUpperCase() || '?');
  const locked = $derived(flow.pwLocked);
  const note = $derived(flow.pwNoteText);

  /**
   * The fresh sign-in's "Cancel". Like "Back" (`flow.toEmail`) it waits while a request runs or the browser asks
   * for the passkey: leaving then would discard the answer, and the flow signs out a session whose answer it no
   * longer shows – here the session the person came with.
   */
  function cancel() {
    if (!flow.busy) oncancel?.();
  }

  function toForgot(event: MouseEvent) {
    event.preventDefault();
    flow.openForgot();
  }

  /** The check box follows the flow; while signing in it stays as sent. */
  function onStay(event: Event & { currentTarget: HTMLInputElement }) {
    flow.toggleRemember();
    event.currentTarget.checked = flow.remember;
  }
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_doc_password(), app: session.appName })}
  title={m.login_pw_title()}
  intro={reauth ? m.login_pw_intro_reauth() : m.login_pw_intro()}
  tile={locked ? { icon: 'ti-lock', bad: true } : { icon: 'ti-key' }}
  {hidden}
  back={reauth ? cancel : () => flow.toEmail()}
  backLabel={reauth ? m.login_cancel() : undefined}
  primary={{ label: m.login_submit(), busyLabel: m.login_submitting(), busy: flow.loading, off: locked }}
  onsubmit={() => void flow.submit()}
  reg={targets.reg}
  formTop="20px"
>
  {#snippet head(mobile: boolean)}
    <!-- The account from step 1: initial tile and the address as entered; "Change" goes back to step 1 -->
    <div class="acct" style:margin-top={mobile ? '22px' : '24px'}>
      <span class="initial" aria-hidden="true">{initial}</span>
      {#if ui.isTight}
        <span class="addr tight">
          {#each emailParts(ident) as part, i (i)}{part}<wbr aria-hidden="true" />{/each}
        </span>
      {:else}
        <span class="addr">{ident}</span>
      {/if}
      {#if !reauth}
        <button
          type="button"
          class="change"
          onclick={() => flow.toEmail()}
          aria-disabled={flow.busy ? 'true' : undefined}
        >
          {m.login_change()}
        </button>
      {/if}
    </div>
  {/snippet}
  {#snippet fields()}
    <!-- For password managers: the account the password belongs to -->
    <input
      type="text"
      name="username"
      autocomplete="username"
      value={ident}
      readonly
      hidden
      tabindex="-1"
      aria-hidden="true"
    />
    <!-- The Caps Lock hint for screen readers: a status region that stays mounted, so the change is announced -->
    <span class="sr-only" role="status">{capsAt ? m.setup_pw_caps() : ''}</span>
    <PasswordField
      id="si-pw"
      label={m.login_pw_label()}
      name="password"
      autocomplete="current-password"
      placeholder={m.login_pw_placeholder()}
      value={flow.pw}
      oninput={(value: string) => flow.editPw(value)}
      invalid={!!flow.pwErr || flow.pwNote?.kind === 'wrong'}
      error={flow.pwMsg}
      describedby={note ? 'si-form-msg' : undefined}
      disabled={locked}
      bind:input={pwInput}
    />
    <!-- Stay signed in (a real check box under its face) and the way to reset the password, side by side -->
    <div class="row">
      <label class="stay">
        <span class="cb-wrap">
          <input type="checkbox" name="remember" checked={flow.remember} onchange={onStay} disabled={locked} />
          <span class="cb" class:on={flow.remember} aria-hidden="true"><Icon name="ti-check" /></span>
        </span>
        <span class="stay-label">{m.login_remember()}</span>
      </label>
      <a
        class="forgot"
        href={resolve('/login/forgot')}
        onclick={toForgot}
        aria-disabled={flow.busy ? 'true' : undefined}
        inert={flow.busy}
      >
        {m.login_forgot_link()}
      </a>
    </div>
    {#if note}
      <MessageBox id="si-form-msg" top="-4px" role="alert" text={note} sr={locked ? m.login_locked_sr() : undefined} />
    {/if}
  {/snippet}
  {#snippet alt()}
    <SignInPasskey {flow} {targets} look="link" />
  {/snippet}
</SignInShell>

<style>
  /* The account row: a quiet tile with the initial, the address, "Change" */
  .acct {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 10px 10px 12px;
    border-radius: 22px;
    background: var(--surface2);
    box-shadow: var(--sh-edge), var(--sh1);
    transition: background-color 300ms;
  }

  .initial {
    width: 42px;
    height: 42px;
    flex-shrink: 0;
    border-radius: 15px;
    display: grid;
    place-items: center;
    background: var(--accsoft);
    color: var(--deep);
    font-family: var(--font-serif);
    font-size: 20px;
    transform: rotate(-4deg);
    transition: background-color 300ms;
  }

  .addr {
    flex: 1;
    min-width: 0;
    font-size: 15px;
    font-weight: 800;
    line-height: 1.35;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* With little room it takes a second line, "alex@" and "example.com". */
  .addr.tight {
    white-space: normal;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .change,
  .forgot {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    border-radius: 9999px;
    font-weight: 800;
    color: var(--deep);
    transition: background-color 220ms;
  }

  .change {
    flex-shrink: 0;
    padding: 0 12px;
    font-size: 14px;
  }

  .forgot {
    margin: 0 -8px 0 0;
    padding: 0 8px;
    font-size: 14.5px;
  }

  :global([data-input='mouse']) .change:hover,
  :global([data-input='mouse']) .forgot:hover,
  .change:active,
  .forgot:active {
    background: var(--hov);
  }

  .change[aria-disabled='true'] {
    cursor: default;
  }

  .row {
    margin-top: -6px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 16px;
  }

  .stay {
    display: flex;
    align-items: center;
    gap: 11px;
    min-height: 44px;
    padding-left: 4px;
    cursor: pointer;
  }

  .cb-wrap {
    position: relative;
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    display: grid;
  }

  /* The real check box lies invisibly over its face, with a 44 px target */
  .cb-wrap input {
    position: absolute;
    inset: -10px;
    z-index: 1;
    width: 44px;
    height: 44px;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .cb {
    width: 24px;
    height: 24px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: var(--fbg);
    color: var(--accink);
    font-size: 15px;
    box-shadow: inset 0 0 0 1.5px var(--fbd);
    transition:
      background-color 220ms,
      box-shadow 220ms;
  }

  .cb :global(svg) {
    opacity: 0;
    transform: scale(0.4);
    transition:
      opacity 180ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .cb.on {
    background: var(--acc);
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -2px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .cb.on :global(svg) {
    opacity: 1;
    transform: scale(1);
  }

  /* The focus ring of the check box shows on its face */
  .cb-wrap input:focus-visible + .cb {
    outline: var(--ring-w) solid var(--ring);
    outline-offset: 2px;
  }

  .stay-label {
    font-size: 14.5px;
    font-weight: 700;
  }
</style>
