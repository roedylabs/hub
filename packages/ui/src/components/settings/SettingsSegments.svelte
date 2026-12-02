<!--
  Segments of a settings row (canvas "Settings › Account", `seg()`): a pill
  of choices on the sunken ground, the chosen one on the surface with the
  accent's ring. A radio group named by the row's label; arrow keys move and
  choose (`radiogroup`). On the phone it may fill the row (`wide`).
-->
<script lang="ts">
  import { radiogroup } from '../../actions/radiogroup.ts';

  interface Option {
    value: string;
    label: string;
  }

  interface Props {
    labelledby: string;
    options: Option[];
    value: string;
    wide?: boolean | undefined;
    onchange: (value: string) => void;
  }

  let { labelledby, options, value, wide = false, onchange }: Props = $props();
</script>

<div class="seg" class:wide role="radiogroup" aria-labelledby={labelledby} use:radiogroup>
  {#each options as o (o.value)}
    <button
      type="button"
      class="opt"
      class:on={o.value === value}
      role="radio"
      aria-checked={o.value === value}
      tabindex={o.value === value ? 0 : -1}
      onclick={() => {
        if (o.value !== value) onchange(o.value);
      }}
    >
      {o.label}
    </button>
  {/each}
</div>

<style>
  .seg {
    flex-shrink: 0;
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 9999px;
    background: var(--sunken);
    box-shadow: inset 0 0 0 1px var(--bd);
  }

  .opt {
    flex: 0 0 auto;
    min-width: 0;
    height: 38px;
    padding: 0 15px;
    border-radius: 9999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--mfg);
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color 220ms,
      color 220ms,
      box-shadow 220ms;
  }

  .wide .opt {
    flex: 1 1 0;
  }

  .opt.on {
    background: var(--surface);
    color: var(--fg);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in oklab, var(--acc) 70%, transparent),
      var(--sh1);
  }

  @media (hover: hover) {
    .opt:not(.on):hover {
      color: var(--fg);
    }
  }
</style>
