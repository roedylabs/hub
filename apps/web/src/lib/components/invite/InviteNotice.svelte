<!--
  The invitation's pages beside the steps, on the sign-in's frame
  (`SignInShell`, a result screen): not the user's mistake, so a calm rose
  tile and a way back ("Back to sign-in" under the button). On mobile the
  content sits in the middle of the panel; the heading gets the focus.

  - `expired`: "Invitation expired" with the address and the expiry; "Request
    a new invitation" asks the inviter for a new one ("Sending …"). After 429
    the lock's sentence under the button (it ticks, the button greyed out),
    after any other failure "Something went wrong. Please try again.".
    Afterwards "Request sent": a sage check, that the request was recorded and where a new invitation will go (without
    a system mail: that an administrator passes its link on), no button.
  - `invalid`: "Invitation invalid" – an unknown, accepted or withdrawn link;
    only the way back.
  - `failed`: "Invitation not loaded" (a server error); "Try again" loads the
    invitation again ("Checking …"; failing again shakes the card).

  The frame stays while one of them takes the other's place: the card does
  not come in again, the tile changes its colour in place, and the focus goes
  to the new heading.

  Design: the "Roedy Hub" design canvas, page "Invitation" (Invitation
  expired, Invitation not loaded).
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { Icon, ui } from '@roedy/ui';
  import { isMobileWidth } from '#lib/auth-layout.ts';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import SignInShell from '#lib/components/signin/SignInShell.svelte';
  import type { InviteFlow } from '#lib/invite.svelte.ts';
  import { lockTime } from '#lib/login.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let {
    flow,
    kind,
    targets,
    hidden = false,
  }: { flow: InviteFlow; kind: 'expired' | 'invalid' | 'failed'; targets: SetupTargets; hidden?: boolean } = $props();

  const sent = $derived(kind === 'expired' && flow.requested);
  const title = $derived(
    kind === 'invalid'
      ? m.invite_invalid_title()
      : kind === 'failed'
        ? m.invite_load_title()
        : sent
          ? m.invite_requested_title()
          : m.invite_expired_title(),
  );
  const intro = $derived.by(() => {
    if (kind === 'invalid') return m.invite_invalid_text();
    if (kind === 'failed') return m.invite_load_text();
    const email = flow.email;
    if (sent) return session.systemMail ? m.invite_requested_text({ email }) : m.invite_requested_no_mail();
    return flow.info?.inviter
      ? m.invite_expired_text({ email, until: flow.untilLabel, from: flow.info.inviter })
      : m.invite_expired_text_admin({ email, until: flow.untilLabel });
  });
  /** The page's title stays while the request goes through ("Request sent" is the same page). */
  const docScreen = $derived(
    kind === 'invalid'
      ? m.invite_invalid_title()
      : kind === 'failed'
        ? m.invite_load_title()
        : m.invite_expired_title(),
  );
  /** Under the request button: the lock (it ticks) or the server error. */
  const note = $derived(
    kind !== 'expired' || sent
      ? ''
      : flow.reqLocked
        ? m.setup_locked_in({ time: lockTime(flow.reqLeft) })
        : flow.reqErr
          ? m.login_server_error()
          : '',
  );
  const primary = $derived(
    kind === 'failed'
      ? {
          label: m.error_retry(),
          icon: 'ti-refresh' as const,
          busy: flow.retrying,
          busyLabel: m.setup_checking(),
          onclick: () => flow.retry(),
        }
      : kind === 'expired' && !sent
        ? {
            label: m.invite_request(),
            icon: 'ti-send' as const,
            busy: flow.reqLoading,
            busyLabel: m.invite_requesting(),
            off: flow.reqLocked,
            onclick: () => void flow.request(),
          }
        : undefined,
  );

  /** The focus was on the heading already: its new text would pass unheard, so it is said. */
  let said = $state(false);
  const screen = $derived(`${kind}|${sent}`);
  let shown = untrack(() => screen);
  // Another page in the same frame: its heading gets the focus, as the first one's did (`SignInShell`).
  $effect(() => {
    // "No connection" keeps the focus until it closes.
    if (hidden || screen === shown) return;
    shown = screen;
    void tick().then(() => {
      const heading = targets.get('heading');
      said = heading === document.activeElement;
      if (!said) heading?.focus(isMobileWidth(ui.width) ? undefined : { preventScroll: true });
    });
  });
</script>

<SignInShell
  docTitle={m.invite_doc_screen({ screen: docScreen, app: session.appName })}
  {title}
  {intro}
  tile={kind === 'invalid'
    ? { icon: 'ti-link-off', bad: true }
    : kind === 'failed'
      ? { icon: 'ti-alert-circle', bad: true }
      : sent
        ? { icon: 'ti-check', ok: true }
        : { icon: 'ti-calendar-time', bad: true }}
  {hidden}
  form={false}
  center
  {primary}
  reg={targets.reg}
>
  {#snippet after()}
    {#if note}
      <div class="note">
        <MessageBox id="in-req-msg" role="alert" text={note} sr={flow.reqLocked ? m.login_locked_sr() : undefined} />
      </div>
    {/if}
    <div class="back">
      <a class="quiet" href={resolve('/login')}>
        <span class="qi"><Icon name="ti-arrow-left" /></span><span>{m.login_back()}</span>
      </a>
    </div>
    <p class="sr-only" role="status">{flow.failedAgain ? m.invite_load_text() : said ? title : ''}</p>
  {/snippet}
</SignInShell>

<style>
  .note {
    margin-top: 12px;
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
</style>
