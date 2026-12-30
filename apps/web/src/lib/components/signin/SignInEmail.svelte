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
  import type { SignInTargets } from '#lib/components/signin/targets.ts';
  import { TextField } from '@roedy/ui';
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
    <TextField
      id="si-login"
      {@attach targets.reg('id')}
      label={m.login_email_label()}
      icon="ti-mail"
      type="email"
      name="email"
      autocomplete="username webauthn"
      inputmode="email"
      maxlength={254}
      placeholder={m.login_email_placeholder()}
      value={flow.ident}
      oninput={(value: string) => flow.editIdent(value)}
      error={flow.idMsg}
    />
  {/snippet}
  {#snippet alt(mobile: boolean)}
    <SignInPasskey {flow} {targets} look="pill" {mobile} />
  {/snippet}
</SignInShell>
