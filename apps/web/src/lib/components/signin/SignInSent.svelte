<!--
  Check your inbox: after "Send link", still on `/login/forgot`, on the
  sign-in's frame. The open-mail tile floats; the intro names the address in
  bold (it may break anywhere) and never says a mail went out (the answer is
  the same whether or not an account exists); what the link allows as chips;
  a preview of the reset mail as it arrives (the hub's own texts; its button
  is only a picture); "Didn't get an email?" with "Resend", which counts
  down 30 s (`m:ss`) after each send. Under it one sentence: "Email sent
  again.", after a 429 the lock with its time (the countdown runs to
  `retry_after`), or "Something went wrong". The primary button, a link,
  leads back to the sign-in with the address (signed in: "Back to ‹app
  name›", to the home page); "Use a different email" (and "Back" in the
  mobile top bar) returns to "Reset password" with the address. The focus
  goes to the heading on entering. In a low window the card gets denser until
  all of it is in view (`fit` of `SignInShell`; `--f-tight` counts the
  levels).

  Taken over from Roedy Mail (`apps/web/src/lib/components/signin/SignInSent.svelte`).
-->
<script lang="ts">
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import { AppIcon, FieldMessage, Icon } from '@roedy/ui';
  import { LOGOS } from '#lib/brand.ts';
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

  const note = $derived(flow.resendNote);
  const resendIcon = $derived(
    flow.resendState === 'busy' ? 'ti-loader-2' : flow.resendState === 'wait' ? 'ti-hourglass' : 'ti-refresh',
  );
</script>

{#snippet intro()}
  {m.login_sent_before()}<strong class="addr">{flow.sentTo}</strong>{m.login_sent_after()}
{/snippet}

<SignInShell
  docTitle={m.login_doc_title({ screen: m.login_doc_sent(), app: session.appName })}
  title={m.login_sent_title()}
  {intro}
  tile={{ icon: 'ti-mail-opened', float: true }}
  {hidden}
  back={() => flow.otherEmail()}
  form={false}
  primary={values.fgAuthed
    ? { label: values.fgBackLabel, icon: 'ti-home', href: values.hrefs.home, onclick: () => flow.fgBack(true) }
    : { label: m.login_back(), icon: 'ti-login-2', href: values.hrefs.login, onclick: () => flow.fgBack(false) }}
  actionsTop="calc(var(--f-gap) - 6px)"
  reg={targets.reg}
  fit
  contentKey={note?.sr ?? note?.text}
>
  {#snippet fields()}
    <ul class="chips" aria-label={m.login_link_about()}>
      <li><span class="ci"><Icon name="ti-clock" /></span><span>{m.login_link_valid()}</span></li>
      <li><span class="ci"><Icon name="ti-link" /></span><span>{m.login_link_once()}</span></li>
    </ul>
    <!-- The reset mail as it arrives; its button is only a picture -->
    <figure class="mail" aria-labelledby="si-mail-note">
      <div class="card">
        <div class="from">
          <span class="logo" aria-hidden="true"><AppIcon logo={LOGOS.hub} fill /></span>
          <span class="sender">{session.appName}</span>
          <span class="when">{m.login_sent_pv_now()}</span>
        </div>
        <div class="body">
          <span class="subject">{m.login_sent_pv_subject({ app: session.appName })}</span>
          <span class="text">{m.login_sent_pv_text({ app: session.appName })}</span>
          <span class="fake" aria-hidden="true">
            <span>{m.login_sent_pv_button()}</span><span class="fi"><Icon name="ti-arrow-up-right" /></span>
          </span>
        </div>
      </div>
      <figcaption id="si-mail-note">{m.login_sent_pv_note()}</figcaption>
    </figure>
    <!-- Resend: counts down first (m:ss), then sends once more; one sentence under it says how it went -->
    <div class="resend">
      <span class="ask">{m.login_no_mail()}</span>
      <button
        type="button"
        class="rs"
        aria-disabled={flow.resendBlocked ? 'true' : 'false'}
        aria-busy={flow.resending ? 'true' : 'false'}
        onclick={() => void flow.resend()}
      >
        <span class={['ri', { spin: flow.resending }]}><Icon name={resendIcon} /></span>
        <span>{flow.resendLabel}</span>
      </button>
    </div>
    {#if note}
      <FieldMessage
        id="si-sent"
        role={note.tone === 'ok' ? 'status' : 'alert'}
        tone={note.tone}
        text={note.text}
        sr={note.sr}
      />
    {/if}
  {/snippet}
  {#snippet after()}
    <div class="other">
      <button type="button" class="quiet" onclick={() => flow.otherEmail()}>
        <span class="qi"><Icon name="ti-pencil" /></span><span>{m.login_other_email()}</span>
      </button>
    </div>
  {/snippet}
</SignInShell>

<style>
  .addr {
    font-weight: 800;
    color: var(--fg);
    overflow-wrap: anywhere;
  }

  .chips {
    margin: calc(14px - 2px * var(--f-tight)) 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .chips li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px 6px 9px;
    border-radius: 9999px;
    background: var(--accsoft);
    color: var(--deep);
    font-size: 13px;
    font-weight: 800;
    line-height: 1.3;
    transition: background-color 300ms;
  }

  .ci,
  .qi {
    display: grid;
    flex-shrink: 0;
    font-size: 16px;
  }

  .qi {
    font-size: 17px;
  }

  .mail {
    margin: var(--f-gap) 0 0;
    display: flex;
    flex-direction: column;
  }

  .card {
    position: relative;
    border-radius: 22px;
    background: var(--surface2);
    box-shadow: var(--sh-edge), var(--sh1);
    overflow: hidden;
    transition: background-color 300ms;
  }

  .from {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: calc(10px - 1px * var(--f-tight)) 14px;
    border-bottom: 1px solid var(--bd);
  }

  .logo {
    overflow: hidden;
    width: 26px;
    height: 26px;
    flex-shrink: 0;
    border-radius: 9px;
    display: grid;
    place-items: center;
    transform: rotate(-4deg);
  }

  .sender {
    min-width: 0;
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .when {
    margin-left: auto;
    flex-shrink: 0;
    font-size: 12.5px;
    color: var(--mfg);
  }

  .body {
    padding: calc(14px - 2px * var(--f-tight)) 16px calc(16px - 2px * var(--f-tight));
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .subject {
    font-size: 15px;
    font-weight: 800;
    line-height: 1.35;
  }

  .text {
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .fake {
    align-self: flex-start;
    margin-top: calc(10px - 1px * var(--f-tight));
    height: calc(44px - 3px * var(--f-tight));
    padding: 0 18px;
    border-radius: 9999px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: var(--acc);
    color: var(--accink);
    font-size: 14.5px;
    font-weight: 800;
    /* fixed value (button edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transition: background-color 300ms;
  }

  .fi {
    display: grid;
    flex-shrink: 0;
    font-size: 17px;
  }

  figcaption {
    margin: calc(8px - 1px * var(--f-tight)) 4px 0;
    font-size: 12.5px;
    color: var(--mfg);
  }

  .resend {
    margin-top: max(0px, 14px - 4px * var(--f-tight));
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding-left: 4px;
  }

  .ask {
    font-size: 14.5px;
    color: var(--mfg);
  }

  /* A quiet text button; counting down or running it is inert and in the muted ink */
  .rs,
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
    transition:
      background-color 220ms,
      color 220ms;
  }

  .rs {
    margin-right: -12px;
    font-variant-numeric: tabular-nums;
  }

  .rs[aria-disabled='true'] {
    color: var(--mfg);
    cursor: default;
  }

  :global([data-input='mouse']) .rs:not([aria-disabled='true']):hover,
  .rs:not([aria-disabled='true']):active,
  :global([data-input='mouse']) .quiet:hover,
  .quiet:active {
    background: var(--hov);
  }

  .ri {
    display: grid;
    flex-shrink: 0;
    font-size: 17px;
  }

  .ri.spin {
    animation: rsSpin 800ms linear infinite;
  }

  .other {
    margin-top: calc(8px - 2px * var(--f-tight));
    display: flex;
    justify-content: center;
  }

  @keyframes rsSpin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
