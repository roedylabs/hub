<!--
  The phone's list of settings (canvas "Settings › Account"): on top the
  account card (avatar, name, address; opens the profile), then the groups as
  grouped lists – each setting with its symbol, its name and what is set right
  now – and at the bottom the hub's version. The heading is for screen
  readers; the bar above says "Settings".
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { SettingsNavGroup } from '../../settings-frame.ts';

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
    account: Account;
    groups: SettingsNavGroup[];
    version?: string | undefined;
  }

  let { label, account, groups, version }: Props = $props();
</script>

<div class="index">
  <h1 class="sr-only">{label}</h1>
  <a class="acct" href={account.href} onclick={account.onclick}>
    <span class="av" aria-hidden="true" style:background={account.bg} style:color={account.fg}>
      {#if account.photo}<img src={account.photo} alt="" />{:else}<span>{account.initials}</span>{/if}
    </span>
    <span class="who">
      <span class="name">{account.name}</span>
      <span class="mail">{account.email}</span>
    </span>
    <span class="chev" aria-hidden="true"><Icon name="ti-chevron-right" /></span>
  </a>
  {#each groups as group (group.label)}
    <div class="group">
      <span class="glabel">{group.label}</span>
      <div class="box">
        {#each group.rows as row (row.id)}
          <a class="row" href={row.href} onclick={row.onclick}>
            <span class="tile" aria-hidden="true"><Icon name={row.icon} /></span>
            <span class="text">
              <span class="lbl">{row.label}</span>
              {#if row.sub}<span class="sub">{row.sub}</span>{/if}
            </span>
            {#if row.badge}<span class="badge">
                <span aria-hidden={row.badgeLabel ? 'true' : undefined}>{row.badge}</span>{#if row.badgeLabel}<span
                    class="sr-only"
                  >
                    {row.badgeLabel}
                  </span>{/if}
              </span>{/if}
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
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mail {
    font-size: 14px;
    color: var(--deep);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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
    background: var(--hov);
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
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .badge {
    min-width: 22px;
    height: 22px;
    padding: 0 7px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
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
