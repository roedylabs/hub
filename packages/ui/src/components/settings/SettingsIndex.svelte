<!--
  The phone's list of settings (canvas "Account" and "Administration"): on
  top the account card (avatar, name, address; opens the profile; the
  administration's list has none), then the groups as grouped lists – each
  setting with its symbol, its name and what is set right now or what its page
  is for (a count as a badge, read as what it counts; a mark when it needs
  attention) – and at the bottom the hub's version. The line of what is set
  stays free while it is not known yet, so that the name does not move. What
  has no room in one line takes a second one, an address as a whole where the
  line holds it; with little room (`ui.isTight`) a long word breaks at its soft
  hyphens. A group's label is a heading; it may come without one. The page's is
  for screen readers; the bar above names the area ("Account",
  "Administration").
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { emailParts } from '../../email.ts';
  import type { SettingsNavGroup } from '../../settings-frame.ts';
  import { ui } from '../../state/ui.svelte.ts';

  interface Account {
    name: string;
    email: string;
    initials: string;
    photo?: string | null | undefined;
    /** Avatar colours (tokens). */
    bg: string;
    fg: string;
    href: string;
    onclick?: ((event: MouseEvent) => void) | undefined;
  }

  interface Props {
    label: string;
    /** The account card on top; without it the list starts with the groups. */
    account?: Account | null | undefined;
    groups: SettingsNavGroup[];
    version?: string | undefined;
  }

  let { label, account = null, groups, version }: Props = $props();
</script>

{#snippet address(value: string)}
  {#each emailParts(value) as part, i (i)}{#if i}<wbr aria-hidden="true" />{/if}{part}{/each}
{/snippet}

<div class={['index', { tight: ui.isTight }]}>
  <h1 class="sr-only">{label}</h1>
  {#if account}
    <a class="acct" href={account.href} onclick={account.onclick}>
      <span class="av" aria-hidden="true" style:background={account.bg} style:color={account.fg}>
        {#if account.photo}<img src={account.photo} alt="" />{:else}<span>{account.initials}</span>{/if}
      </span>
      <span class="who">
        <span class="name">{account.name}</span>
        <span class="mail">{@render address(account.email)}</span>
      </span>
      <span class="chev" aria-hidden="true"><Icon name="ti-chevron-right" /></span>
    </a>
  {/if}
  {#each groups as group, gi (gi)}
    <div class={['group', { plain: !group.label }]}>
      {#if group.label}<h2 class="glabel">{group.label}</h2>{/if}
      <div class="box">
        {#each group.rows as row (row.id)}
          <a class="row" href={row.href} onclick={row.onclick}>
            <span class="tile" aria-hidden="true"><Icon name={row.icon} /></span>
            <span class="text">
              <span class="lbl">{row.label}</span>
              {#if row.sub}
                <!-- "Alex Example · alex@example.com" -->
                {const at = $derived(row.sub.search(/\S+@/))}
                <span class="sub">
                  {#if at < 0}{row.sub}{:else}{row.sub.slice(0, at)}<span class="addr">
                      {@render address(row.sub.slice(at))}
                    </span>{/if}
                </span>
              {:else if row.sub === null}
                <span class="sub" aria-hidden="true">&nbsp;</span>
              {/if}
            </span>
            {#if row.badge}
              <span class="badge" aria-hidden="true">{row.badge.count}</span><span class="sr-only">
                {row.badge.label}
              </span>
            {/if}
            {#if row.warn}<span class="mark" aria-hidden="true"><Icon name="ti-alert-circle" /></span>{/if}
            <span class="go" aria-hidden="true"><Icon name="ti-chevron-right" /></span>
          </a>
        {/each}
      </div>
    </div>
  {/each}
  {#if version}<span class="version">{version}</span>{/if}
</div>

<style>
  .index {
    padding: 4px 14px 40px;
    display: flex;
    flex-direction: column;
    gap: 24px;
    animation: suFade 200ms ease-out;
  }

  .acct {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 18px 16px 18px 18px;
    border-radius: 28px;
    background: var(--accsoft);
    color: var(--fg);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms;
  }

  .acct:hover {
    text-decoration: none;
  }

  .acct:active {
    transform: scale(0.98);
  }

  .av {
    width: 58px;
    height: 58px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 20px;
    display: grid;
    place-items: center;
    font-size: 20px;
    font-weight: 800;
    transform: rotate(-6deg);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .av img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .who {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .name {
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.25;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .mail {
    font-size: 14px;
    color: var(--deep);
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .chev {
    display: inline-flex;
    font-size: 20px;
    color: var(--deep);
  }

  .group {
    display: flex;
    flex-direction: column;
  }

  /* Without a label the box keeps the label's gap above it. */
  .group.plain {
    padding-top: 10px;
  }

  .glabel {
    margin: 0;
    padding: 0 10px 10px;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 15px;
    color: var(--mfg);
  }

  .box {
    display: flex;
    flex-direction: column;
    padding: 6px;
    border-radius: 26px;
    background: var(--surface);
    box-shadow: var(--sh1);
    transition: background-color 300ms;
  }

  .row {
    min-height: 62px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 6px 10px;
    border-radius: 20px;
    color: var(--fg);
    transition:
      background-color 220ms,
      transform 220ms;
  }

  .row:hover {
    text-decoration: none;
  }

  @media (hover: hover) {
    .row:hover {
      background: var(--hov);
    }
  }

  .row:active {
    background: var(--hov);
    transform: scale(0.985);
  }

  .tile {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 14px;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--fg);
    font-size: 20px;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .lbl {
    font-size: 15.5px;
    font-weight: 700;
    line-height: 1.35;
  }

  .sub {
    font-size: 13.5px;
    line-height: 1.35;
    color: var(--mfg);
    overflow-wrap: break-word;
    text-wrap: pretty;
    hyphens: none;
  }

  .tight .sub {
    hyphens: manual;
  }

  .addr {
    display: inline-block;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .mark {
    display: grid;
    flex-shrink: 0;
    color: var(--errfg);
    font-size: 19px;
  }

  .badge {
    min-width: 22px;
    height: 22px;
    flex-shrink: 0;
    padding: 0 7px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--accsoft);
    color: var(--deep);
    font-size: 11.5px;
    font-weight: 800;
  }

  .go {
    display: inline-flex;
    font-size: 19px;
    color: var(--dim);
  }

  .version {
    align-self: center;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  @keyframes suFade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
