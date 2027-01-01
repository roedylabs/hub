<!--
  Set a new password (`/login/reset/‹token›`, from the link in the "Reset
  password" mail, with or without a session) on the sign-in's frame. The
  link is checked on opening (`LoginFlow.checkLink`): an expired, used or
  unknown one opens "Link expired or invalid" instead, a valid one names its
  account for password managers (a hidden username field). The setup's
  password check card (strength, the three rules and "Passwords match" as
  chips, live while typing), the new password and its confirmation, each
  with its own eye out of the Tab order. Under a field one plain sentence:
  over 1024 bytes "too long" at once, a rule the server rejected, the
  confirmation that differs (after "Save password"), or the neutral Caps Lock
  hint under the focused field. Under the fields: "Something went wrong", or
  the save lock (429) with its time ("Save password" greyed out, the fields
  stay editable; screen readers hear a still sentence). "Save password"
  stays greyed out until everything is complete; Enter then moves to the
  field that is missing something (`LoginFlow.submitNp`). The passwords live
  in the flow's memory only. In a low window the card gets denser until "Save
  password" is in view (`fit` of `SignInShell`), the rules two by two.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInNewPassword.svelte`).
-->
<script lang="ts">
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import { FieldMessage } from '@roedy/ui';
  import PasswordCheck from '#lib/components/auth/PasswordCheck.svelte';
  import PasswordField from '#lib/components/auth/PasswordField.svelte';
  import { capsLockAt } from '#lib/components/auth/caps.svelte.ts';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import type { LoginFlow } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let { flow, targets, hidden = false }: { flow: LoginFlow; targets: SignInTargets; hidden?: boolean } = $props();

  let npInput: HTMLInputElement | undefined = $state();
  let np2Input: HTMLInputElement | undefined = $state();
  $effect(() => targets.hold('np', npInput));
  $effect(() => targets.hold('np2', np2Input));
  /** The field Caps Lock shows under (physical keyboard only). */
  const capsAt = $derived(capsLockAt());

  const npErr = $derived(flow.npMsg ?? '');
  const np2Err = $derived(flow.np2Msg ?? '');
  const match = $derived(flow.npMatch && !np2Err);
  /** Under the fields: the lock, or "Something went wrong". */
  const note = $derived(flow.npLocked ? flow.npLockText : flow.npSrv ? m.login_server_error() : '');
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_doc_newpw(), app: session.appName })}
  title={m.login_newpw_title()}
  intro={m.login_newpw_intro()}
  tile={{ icon: 'ti-lock' }}
  {hidden}
  primary={{
    label: m.login_save(),
    busyLabel: m.login_saving(),
    busy: flow.npLoading,
    off: !flow.npReady,
    icon: 'ti-check',
  }}
  onsubmit={() => void flow.submitNp()}
  onblocked={() => void flow.submitNp()}
  reg={targets.reg}
  fit
  contentKey={[npErr, np2Err, capsAt, flow.npLocked ? m.login_locked_sr() : note].join('|')}
>
  {#snippet fields()}
    <!-- Password check, live while typing (it says what "Save password" waits for) -->
    <PasswordCheck password={flow.np} confirm={flow.np2} rulesId="si-np-rules" tile={40} compact failed={flow.npBad} />
    <!-- For password managers: the account the link is for (known once the link is checked) -->
    <input
      type="text"
      name="username"
      autocomplete="username"
      value={flow.npEmail}
      readonly
      hidden
      tabindex="-1"
      aria-hidden="true"
    />
    <!-- The Caps Lock hint for screen readers: a status region that stays mounted, so the change is announced -->
    <span class="sr-only" role="status">{capsAt ? m.setup_pw_caps() : ''}</span>
    <!-- The eyes are out of the Tab order (password → confirm → Save password); each field has its own -->
    <PasswordField
      id="si-np"
      label={m.login_newpw_label()}
      name="new-password"
      autocomplete="new-password"
      placeholder={m.login_newpw_label()}
      value={flow.np}
      oninput={(value: string) => flow.editNp(value)}
      invalid={!!npErr}
      error={npErr}
      describedby={npErr ? 'si-np-err si-np-rules' : 'si-np-rules'}
      bind:input={npInput}
    />
    <PasswordField
      id="si-np2"
      label={m.setup_pw2_label()}
      icon="ti-lock-check"
      name="confirm-password"
      autocomplete="new-password"
      placeholder={m.setup_pw2_placeholder()}
      value={flow.np2}
      oninput={(value: string) => flow.editNp2(value)}
      invalid={!!np2Err}
      error={np2Err}
      describedby={np2Err ? 'si-np2-err si-np2-ok' : 'si-np2-ok'}
      showLabel={m.setup_pw2_show()}
      hideLabel={m.setup_pw2_hide()}
      bind:input={np2Input}
    />
    <span id="si-np2-ok" class="sr-only" aria-live="polite">{match ? m.setup_pw_match() : ''}</span>
    {#if note}
      <FieldMessage
        id="si-form-msg"
        top="-4px"
        role="alert"
        text={note}
        sr={flow.npLocked ? m.login_locked_sr() : undefined}
      />
    {/if}
  {/snippet}
</SignInShell>
