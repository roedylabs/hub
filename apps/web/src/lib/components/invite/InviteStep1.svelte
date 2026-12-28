<!--
  Step 1 of the invitation: "Join Roedy Hub". A card with who invited
  (the inviter's initials on the accent, their name and "invited you to
  Roedy Hub", the chip "Invitation") and, under a hairline, what the
  invitation creates as read-only rows: the address it was sent to, the role
  and how long it is valid (smaller rows at the denser levels). Under it
  "Already have an account? Sign in". "Accept invitation" opens step 2 (no
  request); no Back on this step. While the invitation loads (`loading`) the
  heading stands (and, on desktop, the chip), the intro and the card are grey
  placeholders that pulse and "Accept invitation" is greyed out.

  Design: the "Roedy Hub" design canvas, page "Invitation", step 1.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { Icon, type IconName } from '@roedy/ui';
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import { deskLevels, mobLevels, setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import type { Look } from '#lib/auth-layout.ts';
  import type { InviteFlow } from '#lib/invite.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  let {
    flow,
    targets,
    loading = false,
    hidden = false,
  }: { flow: InviteFlow; targets: SetupTargets; loading?: boolean; hidden?: boolean } = $props();

  /** Per level: the rows' full size and the avatar's size in px (as the setup's account preview). */
  type Extra = { full: boolean; av: number };
  const DESK_X: Extra[] = [
    { full: true, av: 56 },
    { full: true, av: 54 },
    { full: true, av: 50 },
    { full: false, av: 48 },
    { full: false, av: 44 },
    { full: false, av: 42 },
    { full: false, av: 40 },
  ];
  const MOB_X: Extra[] = [
    { full: true, av: 52 },
    { full: true, av: 48 },
    { full: false, av: 44 },
    { full: false, av: 40 },
  ];
  /** In one column the card starts one section gap (`gap`) below the intro. */
  const desk = deskLevels(DESK_X).map((l) => ({ ...l, fieldsTop: l.gap }));
  const mob = mobLevels(MOB_X).map((l) => ({ ...l, fieldsTop: l.gap }));

  type Row = { key: 'email' | 'role' | 'until'; icon: IconName; label: string; value: string };
  const rows = $derived<Row[]>([
    { key: 'email', icon: 'ti-mail', label: m.invite_email(), value: flow.email },
    { key: 'role', icon: 'ti-user', label: m.invite_role(), value: flow.roleName },
    { key: 'until', icon: 'ti-calendar-time', label: m.invite_until(), value: flow.untilLabel },
  ]);
  /** A long address wraps after "@", ".", "-" and "_", not in the middle of a word. */
  const parts = (value: string) => value.split(/(?<=[@._-])/);
</script>

{#snippet intro(short: boolean)}
  {#if loading}
    <span class="ph-lines" aria-hidden="true">
      <span class="ph" style:width="92%"></span>{#if !short}<span class="ph" style:width="64%"></span>{/if}
    </span>
  {:else}
    {short ? m.invite_join_intro_short({ from: flow.inviter }) : m.invite_join_intro({ from: flow.inviter })}
  {/if}
{/snippet}

<AuthShell
  {...setupFrame(flow, 1)}
  docTitle={m.invite_doc_screen({ screen: m.invite_step_invite(), app: session.appName })}
  title={m.invite_join_title({ app: session.appName })}
  {intro}
  {desk}
  {mob}
  contentKey={loading ? 'loading' : ''}
  {hidden}
  primary={{ label: m.invite_accept(), icon: 'ti-arrow-right', disabled: loading }}
  onsubmit={() => flow.accept()}
  reg={targets.reg}
>
  {#snippet fields(look: Look, level: number)}
    {@const table = look.mobile ? mob : desk}
    {@const x = table[Math.min(level, table.length - 1)]!}
    <!-- Here, not in the intro: the densest level has none. -->
    {#if loading}<p class="sr-only">{m.invite_loading()}</p>{/if}
    <div
      class="inv"
      class:loading
      aria-busy={loading ? 'true' : undefined}
      style:--av="{x.av}px"
      style:--av-r="{Math.round(x.av * 0.34)}px"
      style:--av-fs="{Math.round(x.av * 0.4)}px"
      style:--row-h={x.full ? '54px' : '46px'}
      style:--tile={x.full ? '36px' : '30px'}
      style:--tile-r={x.full ? '12px' : '10px'}
      style:--tile-icon={x.full ? '18px' : '16px'}
    >
      <div class="who" style:padding={x.av >= 50 ? '16px 18px' : '12px 14px'}>
        <span class="avatar" aria-hidden="true">{loading ? '' : flow.inviterInitials}</span>
        <div class="who-text">
          {#if loading}
            <span class="ph" style:width="46%" style:height="16px" aria-hidden="true"></span>
            <span class="ph" style:width="70%" aria-hidden="true"></span>
          {:else}
            <span class="who-name">{flow.inviter}</span>
            <span class="who-to">{m.invite_invited_to({ app: session.appName })}</span>
          {/if}
          {#if look.mobile && !loading}{@render chip('in')}{/if}
        </div>
        {#if !look.mobile}{@render chip('top')}{/if}
      </div>
      {#if loading}
        <div class="rows" aria-hidden="true">
          {#each rows as row (row.key)}
            <div class="row">
              <span class="tile"></span>
              <span class="ph" style:width="34%"></span>
              <span class="ph" style:width="58%"></span>
            </div>
          {/each}
        </div>
      {:else}
        <!-- Each row holds only its term and value (a valid list); the tile sits in the term, placed at the row's start. -->
        <dl class="rows" aria-label={m.invite_details_label()}>
          {#each rows as row (row.key)}
            <div class="row">
              <dt><span class="tile" aria-hidden="true"><Icon name={row.icon} /></span>{row.label}</dt>
              <dd>
                {#if row.key === 'email'}{#each parts(row.value) as part, i (i)}{part}<wbr
                    />{/each}{:else}{row.value}{/if}
              </dd>
            </div>
          {/each}
        </dl>
      {/if}
    </div>
    <!-- Already have an account: straight to the sign-in (the invitation stays valid). -->
    <p class="have">
      <span>{m.invite_have_account()}</span>
      <a class="login" href={resolve('/login')}><span>{m.invite_login()}</span><Icon name="ti-arrow-right" /></a>
    </p>
  {/snippet}
</AuthShell>

{#snippet chip(where: 'top' | 'in')}
  <span class="chip {where}"><Icon name="ti-mail-opened" /><span>{m.invite_chip()}</span></span>
{/snippet}

<style>
  .inv {
    border-radius: 22px;
    background: var(--surface2);
    box-shadow: var(--sh-edge), var(--sh1);
    overflow: hidden;
    transition: background-color 300ms;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  /* The inviter's initials on the accent, tilted like the logo */
  .avatar {
    width: var(--av);
    height: var(--av);
    flex-shrink: 0;
    border-radius: var(--av-r);
    background: var(--acc);
    color: var(--accink);
    display: grid;
    place-items: center;
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transform: rotate(-4deg);
    font-family: var(--font-serif);
    font-size: var(--av-fs);
    line-height: 1;
    transition: background-color 300ms;
  }

  .who-text {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }

  .who-name {
    max-width: 100%;
    font-size: 16px;
    font-weight: 800;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .who-to {
    max-width: 100%;
    font-size: 13.5px;
    line-height: 1.4;
    color: var(--mfg);
    overflow-wrap: anywhere;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border-radius: 9999px;
    background: var(--accsoft);
    color: var(--deep);
    font-weight: 800;
  }

  .chip.top {
    flex-shrink: 0;
    height: 28px;
    padding: 0 11px 0 8px;
    font-size: 12.5px;
  }

  .chip.top :global(svg) {
    font-size: 15px;
  }

  .chip.in {
    margin-top: 5px;
    height: 24px;
    padding: 0 10px 0 7px;
    font-size: 12px;
  }

  .chip.in :global(svg) {
    font-size: 14px;
  }

  .rows {
    margin: 0;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-top: 1px solid var(--bd);
  }

  /* The tile at the row's start (8 px in), term and value beside it, 12 px apart */
  .row {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 1px;
    min-height: var(--row-h);
    padding: 4px 12px 4px calc(8px + var(--tile) + 12px);
    border-radius: 16px;
  }

  .tile {
    position: absolute;
    left: 8px;
    top: calc(50% - var(--tile) / 2);
    width: var(--tile);
    height: var(--tile);
    flex-shrink: 0;
    border-radius: var(--tile-r);
    background: var(--surface);
    color: var(--deep);
    display: grid;
    place-items: center;
    box-shadow: var(--sh-edge);
    transform: rotate(-4deg);
    font-size: var(--tile-icon);
    transition: background-color 300ms;
  }

  dt {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
  }

  dd {
    margin: 0;
    font-size: 14.5px;
    font-weight: 800;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  /* While loading: grey bars in the texts' places, an empty avatar and empty
     tiles, pulsing together as on the confirm email page */
  .ph-lines {
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding: 5px 0;
  }

  .ph {
    display: block;
    height: 12px;
    border-radius: 9999px;
    background: var(--bd);
  }

  .who-text .ph + .ph {
    margin-top: 6px;
  }

  /* With the row's gap 6 px apart */
  .row .ph + .ph {
    margin-top: 5px;
  }

  .loading .avatar {
    background: var(--bd);
    box-shadow: none;
  }

  .ph,
  .loading .avatar,
  .loading .tile {
    animation: siPulse 1.4s ease-in-out infinite;
  }

  @keyframes siPulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 1;
    }
  }

  .have {
    margin: var(--f-gap-m) 0 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 6px;
    padding: 0 4px;
    font-size: 14.5px;
    line-height: 1.4;
    color: var(--mfg);
  }

  .login {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 12px;
    margin: 0 -12px 0 -6px;
    border-radius: 9999px;
    font-weight: 800;
    color: var(--deep);
    transition: background-color 220ms;
  }

  .login :global(svg) {
    flex-shrink: 0;
    font-size: 17px;
  }

  :global([data-input='mouse']) .login:hover,
  .login:active {
    background: var(--hov);
  }
</style>
