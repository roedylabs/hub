<!--
  Filter chips with counts (canvas "Settings › Account", the log's categories,
  and "Administration", the audit log's areas): a row of pills under a row's
  label, each with its icon, its name and how many entries it holds. Several
  can be on at once; "All" comes first, is on while none is picked and clears
  the others – and picking every one of them is "All" again. Each chip is a
  checkbox named "‹label›, ‹count›" (`countLabel`, e.g. "3 entries"); the
  group takes its name from the row's label (`labelledby`).

  One at a time (`single`, canvas "Administration › Users", the status): a
  radio group of slightly larger chips with the keyboard of `radiogroup`,
  "All" one of its choices (none picked), without icons on the phone; where
  no element names the group, `label` does.
-->
<script lang="ts" generics="T extends string">
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../Icon.svelte';
  import { radiogroup } from '../../actions/radiogroup.ts';
  import type { IconName } from '../../icons.ts';
  import type { SettingsFilterChip } from '../../settings-frame.ts';

  interface Props {
    /** ID of the element that names the group (the row's label, `st-l-<id>`). */
    labelledby?: string | undefined;
    /** The group's name where no element names it. */
    label?: string | undefined;
    /** "All": its count is that of every entry. */
    all: { label: string; icon: IconName; count: number; countLabel: string };
    chips: SettingsFilterChip<T>[];
    /** The chips that are on; none means all. One at most with `single`. */
    value: T[];
    onchange: (value: T[]) => void;
    /** One at a time: a radio group, "All" one of its choices. */
    single?: boolean | undefined;
    /** Phone: the chips that are off lie on the second surface. */
    isMobile: boolean;
  }

  let { labelledby, label, all, chips, value, onchange, single = false, isMobile }: Props = $props();

  function pick(chip: T) {
    if (single) {
      onchange([chip]);
      return;
    }
    const next = value.includes(chip) ? value.filter((v) => v !== chip) : [...value, chip];
    onchange(chips.every((c) => next.includes(c.value)) ? [] : next);
  }

  /** The keyboard of the radio group. */
  const keys = $derived.by((): Attachment<HTMLElement> | undefined =>
    single ? (group) => radiogroup(group).destroy : undefined,
  );
</script>

{#snippet pill(chip: Omit<SettingsFilterChip, 'value'>, on: boolean, onclick: () => void)}
  <button
    type="button"
    class="chip"
    class:on
    role={single ? 'radio' : 'checkbox'}
    aria-checked={on}
    aria-label="{chip.label}, {chip.countLabel}"
    {onclick}
  >
    {#if !single || !isMobile}<Icon name={chip.icon} />{/if}
    <span>{chip.label}</span><span class="n" aria-hidden="true">{chip.count}</span>
  </button>
{/snippet}

<div
  class="chips"
  class:mob={isMobile}
  class:single
  role={single ? 'radiogroup' : 'group'}
  aria-labelledby={labelledby}
  aria-label={labelledby ? undefined : label}
  {@attach keys}
>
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

  /* One at a time: the canvas' slightly larger chips, beside or under a search rather than under a label. */
  .single {
    margin: 0;
  }

  .single .chip {
    padding-right: 6px;
    font-size: 14px;
  }

  .single.mob .chip {
    padding-left: 14px;
  }

  .single .chip :global(svg) {
    flex-shrink: 0;
    font-size: 17px;
  }

  .single .n {
    min-width: 26px;
    height: 26px;
    padding: 0 8px;
    font-size: 12.5px;
  }
</style>
