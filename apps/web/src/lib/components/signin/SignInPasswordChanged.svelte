<!--
  Password changed: after "Save password", still on `/login/reset/‹token›`,
  on the sign-in's frame. The sage check tile floats; the text, and the chip
  "You’ve been signed out on all devices." (the reset ends every session;
  nobody is signed in by it, the page already forgot a session of this
  browser, `LoginHooks.passwordReset`). "Go to sign-in", a link, opens the
  sign-in with the field empty. On mobile the content sits in the middle of
  the panel; the focus goes to the heading on entering.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInPasswordChanged.svelte`).
-->
<script lang="ts">
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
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
</script>

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_done_title(), app: session.appName })}
  title={m.login_done_title()}
  intro={m.login_done_text()}
  tile={{ icon: 'ti-circle-check', ok: true, float: true }}
  {hidden}
  form={false}
  center
  primary={{
    label: m.login_to_login(),
    icon: 'ti-login-2',
    href: values.hrefs.login,
    onclick: () => flow.pwDoneLogin(),
  }}
  reg={targets.reg}
>
  {#snippet fields()}
    <div class="ended">
      <span class="chip"><span class="ci"><Icon name="ti-logout" /></span><span>{m.login_done_ended()}</span></span>
    </div>
  {/snippet}
</SignInShell>

<style>
  .ended {
    margin-top: 16px;
    display: flex;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px 6px 9px;
    border-radius: 9999px;
    background: var(--surface2);
    color: var(--fg);
    font-size: 13px;
    font-weight: 800;
    line-height: 1.3;
    transition: background-color 300ms;
  }

  .ci {
    display: grid;
    flex-shrink: 0;
    font-size: 16px;
  }
</style>
