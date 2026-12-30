<!--
  The phone's bottom bar: one button per tab with its icon on a tile and its
  label; the current tab's tile in the accent, tilted (`aria-current="page"`).
  A count shows on the tile's corner, and what it counts in the name
  ("Notifications 3 unread"). The bar has no ground of its own: it lies on the
  canvas under the page's panel, as Roedy Mail's. The tabs are equally wide;
  with little room (`ui.isTight`) a long label takes what it needs from the
  others instead of running into its neighbour's.

  Taken over from Roedy Mail (`apps/web/src/lib/components/TabBar.svelte`),
  in the design of the hub's home page (canvas "Startseite").
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from '../icons.ts';
  import type { SettingsNavBadge } from '../settings-frame.ts';
  import { ui } from '../state/ui.svelte.ts';

  export interface Tab {
    id: string;
    label: string;
    icon: IconName;
    current: boolean;
    onClick: () => void;
    /** A count on the tile (unread …) and what it counts, for the tab's name. */
    badge?: SettingsNavBadge;
  }

  let { label, tabs }: { label: string; tabs: Tab[] } = $props();
</script>

<nav aria-label={label} class={{ tight: ui.isTight }}>
  {#each tabs as tab (tab.id)}
    <button
      type="button"
      class={{ on: tab.current }}
      aria-current={tab.current ? 'page' : undefined}
      onclick={tab.onClick}
    >
      <span class="tile">
        <Icon name={tab.icon} />
        {#if tab.badge}<span class="n" aria-hidden="true">{tab.badge.count}</span>{/if}
      </span>
      <span class="label">{tab.label}</span>
      {#if tab.badge}<span class="sr-only">{tab.badge.label}</span>{/if}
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
    padding: 10px 6px;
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

  .tight button {
    min-width: min-content;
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
