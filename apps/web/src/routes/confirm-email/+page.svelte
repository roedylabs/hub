<!--
  Confirm email address (`/confirm-email?token=…`, the link of the mail
  "Confirm your new email address"; canvas "Settings › Account", artboard
  "Confirm email"), on the sign-in's frame (`SignInShell`, a result screen).
  Opening only checks the link: the heading, grey placeholders for the text
  and the addresses, the button greyed out – after too many tried links with
  the lock's sentence under it (the page checks again when it ends); if the
  server didn't answer, "Try again" (failing again shakes the card). A valid
  link: the new address (and, for the signed-in owner, the current one struck
  through), "Confirm email address" and what to do if it wasn't you; a failed
  confirmation says so under the button. Then "Email address confirmed" (or
  "Already confirmed") with "Continue to …"; "Address already in use" and
  "Link invalid or expired" lead to the profile and back to sign-in. Flow in
  `#lib/email-confirm.svelte.ts`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Icon, type IconName, waitText } from '@roedy/ui';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import { EmailConfirmFlow } from '#lib/email-confirm.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { shake } from '#lib/shake.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const token = $derived(page.url.searchParams.get('token') ?? '');
  const flow = new EmailConfirmFlow();

  const els: Partial<Record<'heading' | 'card' | 'tile', HTMLElement>> = {};
  const reg =
    (key: 'heading' | 'card' | 'tile'): Attachment<HTMLElement> =>
    (el) => {
      els[key] = el;
      return () => {
        if (els[key] === el) delete els[key];
      };
    };
  flow.onrefused = () => shake(els.card, els.tile, [-6, -15, 1, -10, -6]);

  // A new link: check it from the start.
  $effect(() => {
    const value = token;
    untrack(() => void flow.open(value));
  });
  $effect(() => () => flow.dispose());

  const app = $derived(session.appName);
  const left = $derived(flow.lock.left('check'));
  const loading = $derived(flow.phase === 'checking' || flow.phase === 'check-failed');
  const done = $derived(flow.phase === 'confirmed' || flow.phase === 'already');
  const dead = $derived(flow.phase === 'taken' || flow.phase === 'invalid');

  const title = $derived(
    flow.phase === 'confirmed'
      ? m.ce_ok_title()
      : flow.phase === 'already'
        ? m.ce_already_title()
        : flow.phase === 'taken'
          ? m.ce_taken_title()
          : flow.phase === 'invalid'
            ? m.ce_bad_title()
            : m.ce_title(),
  );
  const intro = $derived(
    flow.phase === 'confirmed'
      ? m.ce_ok_text({ email: flow.email })
      : flow.phase === 'already'
        ? m.ce_already_text({ email: flow.email })
        : flow.phase === 'taken'
          ? m.ce_taken_text({ email: flow.email })
          : flow.phase === 'invalid'
            ? m.ce_bad_text()
            : m.ce_intro({ app }),
  );
  interface Tile {
    icon: IconName;
    bad?: boolean;
    ok?: boolean;
    float?: boolean;
  }
  interface Primary {
    label: string;
    icon?: IconName;
    busy?: boolean;
    busyLabel?: string;
    off?: boolean;
    onclick?: () => void;
  }

  const tile: Tile = $derived(
    flow.phase === 'confirmed'
      ? { icon: 'ti-mail-check', ok: true }
      : flow.phase === 'already'
        ? { icon: 'ti-check', ok: true }
        : flow.phase === 'taken'
          ? { icon: 'ti-mail-x', bad: true }
          : flow.phase === 'invalid'
            ? { icon: 'ti-link-off', bad: true }
            : { icon: 'ti-mail-forward', float: true },
  );
  const primary: Primary = $derived(
    flow.phase === 'check-failed'
      ? {
          label: m.ce_retry(),
          icon: 'ti-refresh',
          busy: flow.busy,
          busyLabel: m.ce_checking(),
          onclick: () => flow.retry(),
        }
      : flow.phase === 'checking'
        ? { label: m.ce_confirm(), icon: 'ti-check', off: true }
        : flow.phase === 'ask'
          ? {
              label: m.ce_confirm(),
              icon: 'ti-check',
              busy: flow.busy,
              busyLabel: m.ce_confirming(),
              onclick: () => void flow.confirm(),
            }
          : done
            ? { label: m.ce_continue({ app }), onclick: () => void goto(resolve('hub/')) }
            : { label: m.ce_profile(), icon: 'ti-user', onclick: () => void goto(resolve('/hub/account/profile')) },
  );
  /** Under the button: the check failed, the lock, or the confirmation failed. */
  const note = $derived(
    flow.phase === 'check-failed'
      ? m.ce_check_failed()
      : flow.phase === 'checking' && left > 0
        ? m.ce_locked({ t: waitText(left) })
        : flow.phase === 'ask' && flow.failed
          ? m.ce_error()
          : '',
  );
</script>

{#snippet introText()}
  {#if loading}
    <span class="sk" aria-hidden="true"><span style:width="94%"></span><span style:width="62%"></span></span>
    <span class="sr-only">{m.ce_checking()}</span>
  {:else}{intro}{/if}
{/snippet}

{#snippet fields()}
  {#if loading}
    <div class="skbox" aria-hidden="true"></div>
  {:else if flow.phase === 'ask'}
    <dl class="box">
      <div class="addr new">
        <dt>{m.ce_new()}</dt>
        <dd>{flow.email}</dd>
      </div>
      {#if flow.current}
        <div class="addr old">
          <dt>{m.ce_old()}</dt>
          <dd><s>{flow.current}</s></dd>
        </div>
      {/if}
    </dl>
  {/if}
{/snippet}

{#snippet after()}
  {#if note}
    <div class="note">
      <MessageBox id="ce-msg" role="alert" text={note} />
    </div>
  {/if}
  {#if flow.phase === 'ask'}<p class="fine">{m.ce_fine()}</p>{/if}
  {#if dead}
    <div class="back">
      <a class="quiet" href={resolve('/login')}>
        <span class="qi"><Icon name="ti-arrow-left" /></span><span>{m.ce_to_sign_in()}</span>
      </a>
    </div>
  {/if}
{/snippet}

<!-- A new result is a new screen: the heading gets the focus again. -->
{#key loading ? 'loading' : flow.phase}
  <SignInShell
    docTitle={m.ce_doc_title({ app })}
    {title}
    intro={introText}
    {tile}
    form={false}
    center
    {primary}
    {reg}
    {fields}
    {after}
  />
{/key}

<style>
  .sk {
    display: flex;
    flex-direction: column;
    gap: 9px;
    margin-top: 6px;
  }

  .sk > span,
  .skbox {
    display: block;
    border-radius: 9999px;
    background: var(--sunken);
    animation: siPulse 1.4s ease-in-out infinite;
  }

  .sk > span {
    height: 12px;
  }

  .skbox {
    margin-top: 24px;
    height: 112px;
    border-radius: 22px;
    background: var(--surface2);
  }

  @keyframes siPulse {
    50% {
      opacity: 0.55;
    }
  }

  .box {
    margin: 22px 0 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px;
    border-radius: 22px;
    background: var(--surface2);
    transition: background-color 300ms;
  }

  .addr {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    border-radius: 16px;
  }

  .addr.new {
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  dt {
    font-size: 12.5px;
    font-weight: 800;
    color: var(--mfg);
  }

  dd {
    margin: 0;
    font-weight: 800;
    overflow-wrap: anywhere;
  }

  .new dd {
    font-size: 17px;
  }

  .old dd {
    font-size: 15px;
    color: var(--mfg);
  }

  .note {
    margin-top: 12px;
  }

  .fine {
    margin: 14px 4px 0;
    font-size: 13.5px;
    line-height: 1.5;
    color: var(--mfg);
    text-align: center;
    text-wrap: pretty;
  }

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

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .sk > span,
    .skbox {
      animation: none;
    }
  }
</style>
