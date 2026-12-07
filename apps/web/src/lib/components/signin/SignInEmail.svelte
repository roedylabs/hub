<!--
  Sign-in, step 1 (`/login`): only the email address; the password follows
  on the next step. "Continue" checks the address here only: the server
  never says whether an account exists (every address goes on to the
  password, a wrong combination is reported there). An empty or malformed
  address shows a plain sentence under the field.

  A passkey signs in without the address: the field offers this site's
  passkeys in the browser's autofill list (`autocomplete="username webauthn"`,
  the flow keeps a conditional request running while this step shows), and
  "Sign in with a passkey" opens the browser's dialog (`SignInPasskey`).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import SignInPasskey from '#lib/components/signin/SignInPasskey.svelte';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import { Icon } from '@roedy/ui';
  import type { LoginFlow } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let { flow, targets, hidden = false }: { flow: LoginFlow; targets: SignInTargets; hidden?: boolean } = $props();

  // The autofill request runs while this step shows (the field must exist when it starts).
  onMount(() => {
    flow.autofill(true);
    return () => flow.autofill(false);
  });
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_doc_signin(), app: session.appName })}
  title={m.login_title()}
  intro={m.login_intro({ app: session.appName })}
  tile={{ icon: 'ti-login-2' }}
  {hidden}
  primary={{ label: m.login_continue(), busyLabel: m.login_continue(), busy: false, off: false }}
  onsubmit={() => flow.submitEmail()}
  reg={targets.reg}
>
  {#snippet fields()}
    <div class="fld">
      <label for="si-login">{m.login_email_label()}</label>
      <div class="ctl" class:bad={!!flow.idErr}>
        <span class="icon"><Icon name="ti-mail" /></span>
        <input
          id="si-login"
          {@attach targets.reg('id')}
          type="email"
          name="email"
          autocomplete="username webauthn"
          autocapitalize="none"
          spellcheck="false"
          inputmode="email"
          maxlength={254}
          placeholder={m.login_email_placeholder()}
          value={flow.ident}
          oninput={(e) => flow.editIdent(e.currentTarget.value)}
          aria-invalid={flow.idErr ? 'true' : 'false'}
          aria-describedby={flow.idErr ? 'si-login-err' : undefined}
        />
      </div>
      {#if flow.idMsg}<MessageBox id="si-login-err" role="alert" text={flow.idMsg} />{/if}
    </div>
  {/snippet}
  {#snippet alt(mobile: boolean)}
    <SignInPasskey {flow} {targets} look="pill" {mobile} />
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
