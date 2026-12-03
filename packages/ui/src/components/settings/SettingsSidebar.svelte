<!--
  The settings' sidebar on the desktop (canvas "Settings › Account"): "Back to
  home" (the round arrow on the surface, as at the top of the
  administration's sidebar), "Settings" in the serif, then the groups – each
  a label in the serif and its settings as rows with a tile. The open setting
  sits on the surface with its tile in the accent, tilted (`aria-current`);
  hovering another tilts its tile. A count (accounts that need a sign-in)
  shows as a red badge.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { SettingsNavGroup } from '../../settings-frame.ts';

  interface Props {
    label: string;
    backLabel: string;
    homeHref: string;
    goHome?: ((event: MouseEvent) => void) | undefined;
    groups: SettingsNavGroup[];
  }

  let { label, backLabel, homeHref, goHome, groups }: Props = $props();
</script>

<nav class="nav no-scrollbar" aria-label={label}>
  <a class="back" href={homeHref} onclick={goHome}>
    <span class="bico" aria-hidden="true"><Icon name="ti-arrow-left" /></span>
    <span class="blbl">{backLabel}</span>
  </a>
  <span class="title">{label}</span>
  {#each groups as group, gi (group.label)}
    <span class="glabel" class:first={gi === 0}>{group.label}</span>
    <div class="rows">
      {#each group.rows as row (row.id)}
        <a
          class="item"
          class:on={row.current}
          href={row.href}
          aria-current={row.current ? 'page' : undefined}
          onclick={row.onclick}
        >
          <span class="tile" aria-hidden="true"><Icon name={row.icon} /></span>
          <span class="lbl">{row.label}</span>
          {#if row.badge}<span class="badge">
              <span aria-hidden={row.badgeLabel ? 'true' : undefined}>{row.badge}</span>{#if row.badgeLabel}<span
                  class="sr-only"
                >
                  {row.badgeLabel}
                </span>{/if}
            </span>{/if}
        </a>
      {/each}
    </div>
  {/each}
</nav>

<style>
  .nav {
    width: 270px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    padding: 4px 14px 16px 16px;
    overflow-y: auto;
  }

  .back {
    height: 50px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 16px 0 8px;
    border-radius: 9999px;
    color: var(--fg);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    transition: background-color 220ms;
  }

  .back:hover {
    background: var(--hov);
    text-decoration: none;
  }

  .bico {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 18px;
    transition: background-color 300ms;
  }

  .blbl {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title {
    padding: 16px 12px 14px;
    font-family: var(--font-serif);
    font-size: 26px;
    line-height: 1.2;
  }

  .glabel {
    padding: 22px 12px 8px;
    font-family: var(--font-serif);
    font-size: 15px;
    color: var(--mfg);
  }

  .glabel.first {
    padding-top: 4px;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .item {
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 12px 0 8px;
    border-radius: 18px;
    color: var(--mfg);
    font-size: 14.5px;
    font-weight: 600;
    transition:
      background-color 220ms,
      color 220ms,
      box-shadow 220ms,
      transform 220ms;
  }

  .item:hover {
    text-decoration: none;
  }

  .item.on {
    background: var(--surface);
    box-shadow: var(--sh1);
    color: var(--fg);
    font-weight: 800;
  }

  .tile {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 12px;
    display: grid;
    place-items: center;
    font-size: 19px;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .on .tile {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
    box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.08);
  }

  @media (hover: hover) {
    .item:not(.on):hover {
      background: var(--hov);
      color: var(--fg);
    }

    .item:hover .tile {
      transform: rotate(-6deg);
    }
  }

  .item:active {
    transform: scale(0.985);
  }

  .lbl {
    flex: 1;
    min-width: 0;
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
</style>
