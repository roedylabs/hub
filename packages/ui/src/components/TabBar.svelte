<!--
  The phone's bottom bar: one button per tab with its icon on a tile and its
  label; the current tab's tile in the accent, tilted (`aria-current="page"`).
  A count shows on the tile's corner and in the name.

  Taken over from Roedy Mail (`apps/web/src/lib/components/TabBar.svelte`),
  in the design of the hub's home page (canvas "Startseite").
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from '../icons.ts';

  export interface Tab {
    id: string;
    label: string;
    icon: IconName;
    current: boolean;
    onClick: () => void;
    /** A count on the tile (unread …); left out at 0. */
    count?: number;
  }

  let { label, tabs }: { label: string; tabs: Tab[] } = $props();
</script>

<nav aria-label={label}>
  {#each tabs as tab (tab.id)}
    <button
      type="button"
      class:on={tab.current}
      aria-current={tab.current ? 'page' : undefined}
      aria-label={tab.count ? `${tab.label}, ${tab.count}` : tab.label}
      onclick={tab.onClick}
    >
      <span class="tile">
        <Icon name={tab.icon} />
        {#if tab.count}<span class="n" aria-hidden="true">{tab.count}</span>{/if}
      </span>
      <span class="label">{tab.label}</span>
    </button>
  {/each}
</nav>

<style>
  nav {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    display: flex;
    align-items: flex-end;
    padding: 12px 6px;
    border-radius: 26px 26px 0 0;
    background: var(--surface);
    box-shadow:
      0 -1px 0 var(--bd),
      0 -10px 28px -14px rgba(0, 0, 0, 0.35);
  }

  button {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    color: var(--mfg);
    font-size: 11.5px;
    font-weight: 600;
    transition: color var(--dur, 220ms);
  }

  button.on {
    color: var(--fg);
    font-weight: 800;
  }

  .tile {
    position: relative;
    width: 48px;
    height: 32px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    font-size: 21px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms),
      transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .on .tile {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .n {
    position: absolute;
    top: -4px;
    right: 2px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9999px;
    background: var(--acc);
    color: var(--accink);
    box-shadow: 0 0 0 2.5px var(--cnv);
    display: grid;
    place-items: center;
    font-size: 10.5px;
    font-weight: 800;
    line-height: 1;
  }

  .label {
    white-space: nowrap;
  }
</style>
