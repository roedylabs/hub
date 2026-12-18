<!--
  Reset password (`/login/forgot`) on the sign-in's frame: the key tile, one
  email address field, "Back" and "Send link". The answer never says whether
  an account exists ("Check your inbox" says "if an account exists"). Under
  the field one plain sentence: empty or malformed, "Something went wrong",
  or the request lock (429, per IP) with its time ("Send link" greyed out,
  the field stays editable; screen readers hear a still sentence). "Back"
  returns to the sign-in, or to the home page when the page was opened
  signed in. Without a system mail the hub cannot send a link: the intro says
  who can help instead, and "Send link" is greyed out.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInForgot.svelte`).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import { Icon } from '@roedy/ui';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import type { LoginFlow, LoginPageValues } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let {
    flow,
    values,
    targets,
    hidden = false,
  }: { flow: LoginFlow; values: LoginPageValues; targets: SignInTargets; hidden?: boolean } = $props();

  // The configuration is from the start of the web app, which may be long ago: the system mail may have come or gone.
  onMount(() => void session.refreshConfig());

  const err = $derived(flow.fgMsg);
  /** The sentence under the field: the lock, or "Something went wrong" (the field's own error has its own line). */
  const note = $derived(flow.fgLocked ? flow.fgLockText : flow.fgSrv ? m.login_server_error() : '');
  const described = $derived(
    [err ? 'si-fg-err' : '', note ? 'si-form-msg' : ''].filter(Boolean).join(' ') || undefined,
  );
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_forgot_title(), app: session.appName })}
  title={m.login_forgot_title()}
  intro={session.systemMail ? m.login_forgot_intro() : m.login_forgot_no_mail()}
  tile={{ icon: 'ti-key' }}
  {hidden}
  back={() => flow.fgBack(values.fgAuthed)}
  primary={{
    label: m.login_send(),
    busyLabel: m.login_sending(),
    busy: flow.fgLoading,
    off: flow.fgLocked || !session.systemMail,
    icon: 'ti-send',
  }}
  onsubmit={() => void flow.submitForgot()}
  reg={targets.reg}
>
  {#snippet fields()}
    <div class="fld">
      <label for="si-fg">{m.login_fg_label()}</label>
      <div class="ctl" class:bad={!!err}>
        <span class="icon"><Icon name="ti-mail" /></span>
        <input
          id="si-fg"
          {@attach targets.reg('fg')}
          type="email"
          name="email"
          autocomplete="email"
          inputmode="email"
          autocapitalize="none"
          spellcheck="false"
          maxlength={254}
          placeholder={m.login_email_placeholder()}
          value={flow.ident}
          oninput={(e) => flow.editEmail(e.currentTarget.value)}
          aria-invalid={err ? 'true' : 'false'}
          aria-describedby={described}
        />
      </div>
      {#if err}<MessageBox id="si-fg-err" role="alert" text={err} />{/if}
    </div>
    {#if note}
      <MessageBox
        id="si-form-msg"
        top="-4px"
        role="alert"
        text={note}
        sr={flow.fgLocked ? m.login_locked_sr() : undefined}
      />
    {/if}
  {/snippet}
</SignInShell>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  label {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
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
</style>
