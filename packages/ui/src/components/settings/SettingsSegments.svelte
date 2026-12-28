<!--
  Segments of a settings row (canvas "Settings › Account", `seg()`): a pill
  of choices on the sunken ground, the chosen one on the surface with the
  accent's ring. A radio group named by the row's label; arrow keys move and
  choose (`radiogroup`). On the phone it may fill the row (`wide`) with options
  of one width; with little room (`ui.isTight`) a long label takes some of the
  others'. Disabled (`disabled`: the setting it belongs to is off) every option
  is `aria-disabled`, takes no click and no arrow key, and the group has no tab
  stop. An option that needs a look (`warn`: a language of the banner with a
  gap) carries a red dot after its label and is named with `warnLabel`
  ("German, text missing") – without one with the package's "needs
  attention", so the dot is never silent.
-->
<script lang="ts">
  import { radiogroup } from '../../actions/radiogroup.ts';
  import { texts } from '../../i18n.ts';
  import { ui } from '../../state/ui.svelte.ts';

  const t = texts({
    en: { warn: 'needs attention' },
    de: { warn: 'braucht Aufmerksamkeit' },
  });

  interface Option {
    value: string;
    label: string;
    /** Needs a look: a red dot after the label, named by `warnLabel`. */
    warn?: boolean | undefined;
  }

  interface Props {
    labelledby: string;
    options: Option[];
    value: string;
    wide?: boolean | undefined;
    disabled?: boolean | undefined;
    /** What an option's dot means, read after its label; without it the dot reads as "needs attention". */
    warnLabel?: string | undefined;
    onchange: (value: string) => void;
  }

  let { labelledby, options, value, wide = false, disabled = false, warnLabel, onchange }: Props = $props();
</script>

<div
  class="seg"
  class:wide
  class:tight={wide && ui.isTight}
  class:off={disabled}
  role="radiogroup"
  aria-labelledby={labelledby}
  use:radiogroup
>
  {#each options as o (o.value)}
    <button
      type="button"
      class="opt"
      class:on={o.value === value}
      role="radio"
      aria-checked={o.value === value}
      aria-disabled={disabled ? 'true' : undefined}
      aria-label={o.warn ? `${o.label}, ${warnLabel || t.warn()}` : undefined}
      tabindex={o.value === value && !disabled ? 0 : -1}
      onclick={() => {
        if (!disabled && o.value !== value) onchange(o.value);
      }}
    >
      {o.label}{#if o.warn}<span class="dot" aria-hidden="true"></span>{/if}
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

  .seg.wide {
    flex: 1 1 auto;
  }

  .wide .opt {
    flex: 1 1 0;
  }

  .tight .opt {
    min-width: min-content;
    padding-inline: 6px;
  }

  .opt.on {
    background: var(--surface);
    color: var(--fg);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in oklab, var(--acc) 70%, transparent),
      var(--sh1);
  }

  /* Its ring over the next segment, which is 2 px away */
  .opt:focus-visible {
    z-index: 1;
  }

  .off .opt {
    cursor: default;
  }

  .dot {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: 9999px;
    background: var(--errfg);
  }

  @media (hover: hover) {
    .seg:not(.off) .opt:not(.on):hover {
      color: var(--fg);
    }
  }
</style>
