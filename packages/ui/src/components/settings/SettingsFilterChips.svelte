<!--
  Filter chips with counts (canvas "Settings › Account", the log's categories,
  and "Administration", the audit log's areas): a row of pills under a row's
  label, each with its icon, its name and how many entries it holds. Several
  can be on at once; "All" comes first, is on while none is picked and clears
  the others – and picking every one of them is "All" again. Each chip is a
  checkbox named "‹label›, ‹count›" (`countLabel`, e.g. "3 entries"); the
  group takes its name from the row's label (`labelledby`).
-->
<script lang="ts" generics="T extends string">
  import Icon from '../Icon.svelte';
  import type { IconName } from '../../icons.ts';
  import type { SettingsFilterChip } from '../../settings-frame.ts';

  interface Props {
    /** ID of the element that names the group (the row's label, `st-l-<id>`). */
    labelledby: string;
    /** "All": its count is that of every entry. */
    all: { label: string; icon: IconName; count: number; countLabel: string };
    chips: SettingsFilterChip<T>[];
    /** The chips that are on; none means all. */
    value: T[];
    onchange: (value: T[]) => void;
    /** Phone: the chips that are off lie on the second surface. */
    isMobile: boolean;
  }

  let { labelledby, all, chips, value, onchange, isMobile }: Props = $props();

  function pick(chip: T) {
    const next = value.includes(chip) ? value.filter((v) => v !== chip) : [...value, chip];
    onchange(chips.every((c) => next.includes(c.value)) ? [] : next);
  }
</script>

{#snippet pill(chip: Omit<SettingsFilterChip, 'value'>, on: boolean, onclick: () => void)}
  <button
    type="button"
    class="chip"
    class:on
    role="checkbox"
    aria-checked={on}
    aria-label="{chip.label}, {chip.countLabel}"
    {onclick}
  >
    <Icon name={chip.icon} /><span>{chip.label}</span><span class="n" aria-hidden="true">{chip.count}</span>
  </button>
{/snippet}

<div class="chips" class:mob={isMobile} role="group" aria-labelledby={labelledby}>
  {@render pill(all, value.length === 0, () => onchange([]))}
  {#each chips as chip (chip.value)}
    {@render pill(chip, value.includes(chip.value), () => pick(chip.value))}
  {/each}
</div>

<style>
  .chips {
    position: relative;
    z-index: 2;
    margin: 10px 0 2px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    position: relative;
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 8px 0 11px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--bd);
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms var(--ease-spring);
  }

  .mob .chip {
    background: var(--surface2);
  }

  .chip :global(svg) {
    font-size: 16px;
  }

  .chip::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: var(--radius-pill);
  }

  .chip.on {
    background: var(--acc);
    color: var(--accink);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  @media (hover: hover) {
    .chip:not(.on):hover {
      background: var(--hov);
    }
  }

  .chip:active {
    transform: scale(0.98);
  }

  .n {
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border-radius: var(--radius-pill);
    display: inline-grid;
    place-items: center;
    background: var(--sunken);
    font-size: 11.5px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .chip.on .n {
    background: color-mix(in oklab, var(--accink) 14%, transparent);
  }
</style>
