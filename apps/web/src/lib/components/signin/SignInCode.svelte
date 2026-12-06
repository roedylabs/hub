<!--
  Sign-in, step 3 (`/login`): the 6-digit code from the authenticator app
  (`kind="otp"`) or one of the recovery codes (`kind="bc"`, `XXXX-XXXX`).
  Both share the layout, one lock and the answers; they differ in the code
  and the texts. Under the intro the account as a chip. Above the code from
  the app the authenticator app it comes from (`SignInAppField`: several
  apps a menu, preselected the one chosen last in this tab or else used
  last; one app a fixed value); choosing another clears the code and moves
  on to the boxes (on mobile back to the field, so the keyboard stays shut).
  One box per character in two halves; under them one plain sentence (wrong
  with the attempts left, already used – both naming the app –, the lock
  with its time, "Something went wrong"), then a quiet hint (a new code every
  30 seconds, or each code only once) and the link to the other kind of
  code. "Verify" stays greyed out until every box is filled and while
  locked. "Back" returns to the password.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInCode.svelte`).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import SignInAppField from '#lib/components/signin/SignInAppField.svelte';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import CodeField from '#lib/components/auth/CodeField.svelte';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import { Icon, ui } from '@roedy/ui';
  import { isMobileWidth } from '#lib/auth-layout.ts';
  import { appUsedText, type LoginFlow } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  interface Props {
    flow: LoginFlow;
    targets: SignInTargets;
    kind: 'otp' | 'bc';
    hidden?: boolean | undefined;
  }

  let { flow, targets, kind, hidden = false }: Props = $props();

  const rc = $derived(kind === 'bc');
  const locked = $derived(flow.codeLocked);
  const note = $derived(flow.codeNoteText);
  /** Red boxes for a rejected or used code; a server error rejected nothing (not for the lock either). */
  const red = $derived(!!flow.codeNote && flow.codeNote.kind !== 'server');

  let codeInput: HTMLInputElement | undefined = $state();
  let appButton: HTMLButtonElement | undefined = $state();
  $effect(() => targets.hold(kind, codeInput));

  /** The apps with when each was last used (as of opening the step; it lasts five minutes). */
  const now = Date.now();
  const apps = $derived(flow.apps.map((a) => ({ id: a.id, name: a.name, sub: appUsedText(a.last_used_at, now) })));

  /** Another app: the code is cleared; on to the boxes, on mobile back to the field (the keyboard stays shut). */
  function pickApp(id: string) {
    flow.pickApp(id);
    const mobile = isMobileWidth(ui.width);
    void tick().then(() => (mobile ? appButton : codeInput)?.focus({ preventScroll: true }));
  }
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: rc ? m.login_doc_bc() : m.login_doc_otp(), app: session.appName })}
  title={rc ? m.login_bc_title() : m.login_otp_title()}
  intro={rc ? m.login_bc_intro() : flow.manyApps ? m.login_otp_intro_many() : m.login_otp_intro()}
  tile={locked ? { icon: 'ti-lock', bad: true } : { icon: rc ? 'ti-lifebuoy' : 'ti-device-mobile' }}
  {hidden}
  back={() => flow.leaveOtp()}
  primary={{ label: m.login_verify(), busyLabel: m.login_checking(), busy: flow.codeLoading, off: !flow.codeReady }}
  onsubmit={() => void flow.submitCode()}
  onblocked={() => void flow.submitCode()}
  reg={targets.reg}
  formGap="14px"
>
  {#snippet head()}
    <div class="who">
      <span class="chip"><Icon name="ti-user" /><span>{flow.ident.trim()}</span></span>
    </div>
  {/snippet}
  {#snippet fields(mobile: boolean)}
    {#if !rc && apps.length}
      <SignInAppField
        label={m.login_app_label()}
        {apps}
        appId={flow.app?.id ?? ''}
        onpick={pickApp}
        {locked}
        busy={flow.codeLoading}
        {mobile}
        bind:button={appButton}
      />
    {/if}
    <div class="fld">
      <CodeField
        id="si-otp"
        name={rc ? 'recovery' : 'otp'}
        label={rc ? m.login_bc_label() : m.login_otp_label()}
        groups={rc ? [4, 4] : [3, 3]}
        filter={rc ? 'alnum' : 'digits'}
        value={rc ? flow.bc : flow.otp}
        inputmode={rc ? 'text' : 'numeric'}
        autocomplete="one-time-code"
        autocapitalize="characters"
        invalid={red}
        {locked}
        busy={flow.codeLoading}
        describedby={note ? 'si-otp-err si-otp-hint' : 'si-otp-hint'}
        height={mobile ? '52px' : '58px'}
        narrow={mobile}
        fontSize={rc ? 19 : 24}
        gap={rc ? (mobile ? 5 : 7) : mobile ? 7 : 10}
        radius={14}
        sep={12}
        ring={3}
        lockedOpacity={0.45}
        oninput={(value: string) => (rc ? flow.editBc(value) : flow.editOtp(value))}
        bind:input={codeInput}
      />
      {#if note}
        <MessageBox id="si-otp-err" role="alert" text={note} sr={locked ? flow.codeLockSr : undefined} />
      {/if}
      <div id="si-otp-hint" class="hint">
        <span class="hint-icon"><Icon name={rc ? 'ti-info-circle' : 'ti-clock'} /></span>
        <span>{rc ? m.login_bc_once() : m.login_otp_every()}</span>
      </div>
    </div>
    <div class="switch-row">
      <button
        type="button"
        class="switch"
        onclick={() => flow.switchCode()}
        aria-disabled={flow.busy ? 'true' : undefined}
      >
        <span class="switch-icon"><Icon name={rc ? 'ti-device-mobile' : 'ti-lifebuoy'} /></span>
        <span>{rc ? m.login_use_app() : m.login_use_bc()}</span>
      </button>
    </div>
  {/snippet}
</SignInShell>

<style>
  .who {
    margin-top: 14px;
    display: flex;
  }

  /* The account of the sign-in, quiet */
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 6px 12px 6px 9px;
    border-radius: 9999px;
    background: var(--surface2);
    color: var(--fg);
    font-size: 13px;
    font-weight: 800;
    line-height: 1.3;
    transition: background-color 300ms;
  }

  /* A very long address wraps inside the chip */
  .chip > span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .chip :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }

  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hint {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    color: var(--mfg);
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.45;
    text-wrap: pretty;
  }

  .hint-icon,
  .switch-icon {
    display: grid;
    flex-shrink: 0;
    font-size: 17px;
  }

  .hint-icon {
    margin-top: 1px;
  }

  .switch-row {
    display: flex;
  }

  .switch {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin: 0 0 0 -8px;
    padding: 0 10px;
    border-radius: 9999px;
    font-size: 14.5px;
    font-weight: 800;
    color: var(--deep);
    transition:
      background-color 220ms,
      color 220ms;
  }

  :global([data-input='mouse']) .switch:hover,
  .switch:active {
    background: var(--hov);
  }

  .switch[aria-disabled='true'] {
    cursor: default;
  }
</style>
