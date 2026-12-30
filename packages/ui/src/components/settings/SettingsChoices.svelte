<!--
  Choices inside a value tile (canvas "Settings › Account", notifications:
  how long to pause, when the quiet hours start and end, the weekend, how
  emails arrive): a labelled row of pills per question, the chosen one in the
  accent with a check. 42 px high, 44 px to tap; arrow keys move between them
  (`radiogroup`).
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { radiogroup } from '../../actions/radiogroup.ts';

  interface Option {
    value: string;
    label: string;
  }

  interface Props {
    id: string;
    label: string;
    options: Option[];
    value: string;
    onchange: (value: string) => void;
  }

  let { id, label, options, value, onchange }: Props = $props();
</script>

<div class="group" role="radiogroup" aria-labelledby={id} {@attach radiogroup()}>
  <span {id} class="lbl">{label}</span>
  <div class="opts">
    {#each options as o (o.value)}
      <button
        type="button"
        id="{id}-{o.value}"
        class={['opt', { on: o.value === value }]}
        role="radio"
        aria-checked={o.value === value}
        tabindex={o.value === value ? 0 : -1}
        onclick={() => onchange(o.value)}
      >
        {#if o.value === value}<Icon name="ti-check" />{/if}<span>{o.label}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .lbl {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .opts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .opt {
    position: relative;
    height: 42px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 16px;
    border-radius: 9999px;
    background: transparent;
    color: var(--fg);
    box-shadow: inset 0 0 0 1.5px var(--bdhi);
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    transition:
      background-color 220ms,
      box-shadow 220ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .opt::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  .opt.on {
    padding: 0 16px 0 12px;
    background: var(--acc);
    color: var(--accink);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  .opt :global(svg) {
    font-size: 16px;
  }

  @media (hover: hover) {
    .opt:not(.on):hover {
      background: var(--hov);
    }
  }

  .opt:active {
    transform: scale(0.98);
  }
</style>
