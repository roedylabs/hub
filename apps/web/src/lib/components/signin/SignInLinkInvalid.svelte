<!--
  Link expired or invalid: the link behind "Set a new password" is expired,
  used, replaced or unknown (checked on opening, or `422 invalid_token` when
  saving, without a difference), still on `/login/reset/‹token›`, on the
  sign-in's frame; typed passwords are discarded. Not the user's mistake: a
  calm rose tile with the broken link and a way back. "Request a new link",
  a link, opens "Reset password" with an empty field; "Back to sign-in"
  keeps the address. On mobile the content sits in the middle of the panel;
  the focus goes to the heading on entering.

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInLinkInvalid.svelte`).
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
  docTitle={m.login_doc_title({ screen: m.login_doc_linkbad(), app: session.appName })}
  title={m.login_link_bad_title()}
  intro={m.login_link_bad_text()}
  tile={{ icon: 'ti-link-off', bad: true }}
  {hidden}
  form={false}
  center
  primary={{
    label: m.login_new_link(),
    icon: 'ti-refresh',
    href: values.hrefs.forgot,
    onclick: () => flow.reqNewLink(),
  }}
  reg={targets.reg}
>
  {#snippet after()}
    <div class="back">
      <button type="button" class="quiet" onclick={() => flow.backToLogin()}>
        <span class="qi"><Icon name="ti-arrow-left" /></span><span>{m.login_back()}</span>
      </button>
    </div>
  {/snippet}
</SignInShell>

<style>
  .back {
    margin-top: 10px;
    display: flex;
    justify-content: center;
  }

  .quiet {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 12px;
    border-radius: 9999px;
    font-size: 14.5px;
    font-weight: 800;
    color: var(--deep);
    transition: background-color 220ms;
  }

  :global([data-input='mouse']) .quiet:hover,
  .quiet:active {
    background: var(--hov);
  }

  .qi {
    display: grid;
    flex-shrink: 0;
    font-size: 17px;
  }
</style>
