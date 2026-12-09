<!--
  Step 4: multi-factor authentication with the administrator's authenticator
  app. A box with the QR code of the `otpauth://` URI from `setup/totp`
  (always dark modules on white, in both themes, so every camera reads it)
  and the key for manual entry in groups of four with "Copy key"; while the
  key is being created the box shows a spinner, a key that could not be
  created the error with "Try again" (the box keeps its size).
  Below it the app's name (mandatory, at most 64 characters with a counter
  from 50; letters, digits, spaces, hyphens and apostrophes): more apps can
  be added later under Settings › Security, and the name tells them apart.
  Then the code in six boxes (one invisible input on top: digits only,
  pasting "123 456" works). The sixth digit confirms by itself
  (`setup/totp/verify` with the name); Confirm is never greyed out for an
  incomplete code or a missing name. Under the fields plain sentences: a
  missing or invalid name, a wrong code with the attempts left, the lock
  with its countdown, the server error. Key, code and recovery codes live in
  the wizard's memory only. Where the flow offers it (the invitation, when
  the organization does not require multi-factor authentication for the
  role: `canSkipMfa`), "Set up later" under the code leads to the review
  without steps 4 and 5; it is locked while a code is checked. The setup and
  the sign-in's required setup never offer it.

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepMfa.svelte`).
-->
<script lang="ts">
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import AuthenticatorBox from '#lib/components/auth/AuthenticatorBox.svelte';
  import CodeField from '#lib/components/auth/CodeField.svelte';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import { Icon, waitText } from '@roedy/ui';
  import { deskLevels, mobLevels, setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import type { Look } from '#lib/auth-layout.ts';
  import { APP_NAME_WARN, MAX_APP_NAME, nameLength } from '#lib/name.ts';
  import { lockTime } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { MFA_TITLE_CQI } from '#lib/setup-heads.ts';
  import { errorText, type WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets, hidden = false }: { flow: WizardFlow; targets: SetupTargets; hidden?: boolean } = $props();

  /** Per level: size of the QR code in px and height of the code boxes. */
  const x = (qr: number, otH: number) => ({ qr, otH: `${otH}px` });
  const DESK_X = [x(136, 60), x(124, 56), x(112, 52), x(104, 50), x(96, 48), x(92, 46), x(88, 44)];
  const MOB_X = [x(120, 52), x(112, 50), x(100, 48), x(92, 46)];
  /** In one column the authenticator box starts one section gap (`gap`) below the intro. */
  const desk = deskLevels(DESK_X).map((l) => ({ ...l, fieldsTop: l.gap }));
  const mob = mobLevels(MOB_X).map((l) => ({ ...l, fieldsTop: l.gap }));

  const status = $derived(flow.keyStatus);
  let otpInput: HTMLInputElement | undefined = $state();
  let retryEl: HTMLButtonElement | undefined = $state();
  $effect(() => targets.hold('otp', otpInput));
  $effect(() => targets.hold('retry', retryEl));
  const err = $derived(flow.otpErr);
  /** The sentence under the code: a wrong code, the server error or the lock. */
  const note = $derived(flow.codeLocked ? 'locked' : err === 'invalid' || err === 'server' ? err : null);
  const left = $derived(flow.codeLeft);
  /** "Too many attempts – try again in 15 min." (whole minutes, rounded up; seconds under a minute). */
  const lockText = $derived(lockTime(left));
  const remaining = $derived(flow.otpRemaining);
  const noteText = $derived(
    note === 'locked'
      ? m.setup_locked_in({ time: lockText })
      : note === 'server'
        ? m.setup_server_error()
        : remaining === null
          ? m.setup_code_invalid()
          : remaining === 1
            ? m.setup_code_invalid_one()
            : m.setup_code_invalid_left({ n: remaining }),
  );
  const described = $derived(err === 'short' ? 'su-otp-err' : note ? 'su-code-alert' : undefined);

  const appErr = $derived(errorText(flow.err.app));
  const appLen = $derived(nameLength(flow.app));
  const counted = $derived(appLen >= APP_NAME_WARN);
  const full = $derived(appLen >= MAX_APP_NAME);
  const appDescribed = $derived([appErr ? 'su-app-err' : '', counted ? 'su-app-count' : ''].join(' ').trim());
</script>

{#snippet intro(short: boolean)}{short ? flow.copy.mfaIntroShort() : flow.copy.mfaIntro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 4)}
  docTitle={flow.copy.docTitle(m.setup_review_app())}
  title={m.setup_mfa_title()}
  titleCqi={MFA_TITLE_CQI}
  {intro}
  {desk}
  {mob}
  contentKey={[status, note ?? '', err === 'short' ? 's' : '', appErr ? 'a' : ''].join('|')}
  {hidden}
  primary={{
    label: m.login_confirm(),
    icon: 'ti-arrow-right',
    busy: flow.loading,
    busyLabel: m.setup_checking(),
    disabled: flow.otpOff,
  }}
  onsubmit={() => void flow.submitOtp()}
  reg={targets.reg}
>
  {#snippet fields(look: Look, level: number)}
    {@const lv = (look.mobile ? mob : desk)[Math.min(level, (look.mobile ? mob : desk).length - 1)]!}
    {@const narrow = look.mobile}
    <AuthenticatorBox
      uri={flow.keyNow?.uri ?? ''}
      secret={flow.keyNow?.secret ?? ''}
      state={status}
      onretry={() => flow.retryKey()}
      failText={flow.copy.keyError()}
      lockText={m.setup_locked_in({ time: lockTime(flow.keyLeft) })}
      lockSr={`${m.limit_title()} ${m.limit_text({ wait: waitText(Math.max(1, flow.keyLeft)) })}`}
      size={lv.qr}
      {narrow}
      alertId="su-key-alert"
      bind:retryEl
    />

    <div class="flds">
      <!-- The app's name comes first: the sixth digit confirms by itself -->
      <div class="fld">
        <div class="label-row">
          <label for="su-app">{m.setup_app_label()}</label>
          <span id="su-app-count" class="count" class:on={counted} class:full aria-live="polite">
            {appLen} / {MAX_APP_NAME}
          </span>
        </div>
        <div class="ctl" class:bad={!!appErr}>
          <span class="icon"><Icon name="ti-device-mobile" /></span>
          <input
            id="su-app"
            {@attach targets.reg('app')}
            type="text"
            name="app"
            autocomplete="off"
            spellcheck="false"
            placeholder={m.setup_app_placeholder()}
            value={flow.app}
            readonly={flow.loading}
            oninput={(e) => {
              const el = e.currentTarget;
              flow.edit('app', el.value);
              if (el.value !== flow.app) el.value = flow.app;
            }}
            aria-required="true"
            aria-invalid={appErr ? 'true' : 'false'}
            aria-describedby={appDescribed || undefined}
          />
        </div>
        {#if appErr}<MessageBox id="su-app-err" role="alert" text={appErr} />{/if}
      </div>

      <div class="fld">
        <CodeField
          id="su-otp"
          name="otp"
          label={m.invite_otp_label()}
          groups={[3, 3]}
          filter="digits"
          value={flow.otp}
          inputmode="numeric"
          autocomplete="one-time-code"
          invalid={!!err}
          locked={flow.otpOff}
          busy={flow.loading}
          describedby={described}
          height={lv.otH}
          {narrow}
          oninput={(value: string) => flow.editOtp(value)}
          bind:input={otpInput}
        />
        {#if note}
          <MessageBox
            id="su-code-alert"
            role="alert"
            strong
            text={noteText}
            sr={note === 'locked'
              ? `${m.limit_title()} ${m.limit_text({ wait: waitText(Math.max(1, left)) })}`
              : undefined}
          />
        {/if}
        {#if err === 'short'}
          <MessageBox id="su-otp-err" role="alert" text={m.invite_otp_short()} />
        {/if}
      </div>

      {#if flow.canSkipMfa}
        <!-- The app can be added later under Settings › Security; the review says so -->
        <div class="later-row">
          <button
            type="button"
            class="later"
            aria-disabled={flow.loading ? 'true' : 'false'}
            onclick={() => flow.skipMfa()}
          >
            <Icon name="ti-clock" />
            <span>{m.invite_mfa_later()}</span>
          </button>
        </div>
      {/if}
    </div>
  {/snippet}
</AuthShell>

<style>
  .flds {
    margin-top: var(--f-gap-m);
    display: flex;
    flex-direction: column;
    gap: var(--f-gap-f);
  }

  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .label-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 0 4px;
  }

  label {
    font-size: 13.5px;
    font-weight: 700;
  }

  .count {
    display: none;
    font-size: 12.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--mfg);
    transition: color 220ms;
  }

  .count.on {
    display: inline;
  }

  .count.full {
    font-weight: 800;
    color: var(--errfg);
  }

  .ctl {
    position: relative;
    display: flex;
    align-items: center;
  }

  .icon {
    position: absolute;
    left: 19px;
    display: grid;
    font-size: 19px;
    color: var(--fbd);
    pointer-events: none;
    transition: color 220ms;
  }

  .ctl:focus-within .icon {
    color: var(--deep);
  }

  .ctl.bad .icon {
    color: var(--errfg);
  }

  input {
    width: 100%;
    height: var(--f-ctl);
    border-radius: 18px;
    border: 1.5px solid var(--fbd);
    outline: none;
    padding: 0 18px 0 50px;
    font: inherit;
    font-size: 15.5px;
    color: var(--fg);
    background: var(--fbg);
    box-shadow: var(--sh1);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 300ms;
  }

  /* Red border on an error; the focus style wins while the field has the focus */
  .bad input {
    border-color: var(--err);
  }

  input:focus {
    border-color: var(--deep);
    background-color: var(--surface);
    box-shadow:
      0 0 0 5px var(--accsoft),
      var(--sh1);
  }

  .later-row {
    display: flex;
  }

  /* A quiet text button in the accent's text colour, its touch target 44 px high */
  .later {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin-left: -8px;
    padding: 0 10px;
    border-radius: 9999px;
    font-size: 14.5px;
    font-weight: 800;
    color: var(--deep);
    transition:
      background-color 220ms,
      color 220ms;
  }

  .later :global(svg) {
    flex-shrink: 0;
    font-size: 17px;
  }

  .later[aria-disabled='true'] {
    pointer-events: none;
    cursor: default;
  }

  :global([data-input='mouse']) .later:hover,
  .later:active {
    background: var(--hov);
  }
</style>
