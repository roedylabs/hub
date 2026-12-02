<!--
  Chips next to a row's label (canvas "Settings › Account", `chip()`): small
  pills with an icon, in the accent's soft tone, ok (sage), error, quiet or on
  the surface.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { SettingsChip } from '../../settings-frame.ts';

  let { chips }: { chips: SettingsChip[] } = $props();
</script>

{#each chips as chip, i (i)}
  <span class="chip {chip.tone ?? 'quiet'}"><Icon name={chip.icon ?? 'ti-circle-check'} />{chip.label}</span>
{/each}

<style>
  .chip {
    height: 24px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 10px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 800;
    white-space: nowrap;
  }

  .chip :global(svg) {
    font-size: 13px;
  }

  .acc {
    background: var(--accsoft);
    color: var(--deep);
  }

  .ok {
    background: color-mix(in oklab, var(--sage) 26%, var(--surface));
    color: var(--okfg);
  }

  .err {
    background: var(--errsoft);
    color: var(--errfg);
  }

  .quiet {
    background: var(--sunken);
    color: var(--mfg);
  }

  .surf {
    background: var(--surface);
    color: var(--fg);
  }
</style>
