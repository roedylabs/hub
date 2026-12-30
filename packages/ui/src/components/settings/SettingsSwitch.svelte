<!--
  A switch of a settings row (canvas "Settings › Account", `sw()`): 54 × 32
  px, the accent when on with a check on the knob, greyed out when it can't
  change. Named by the row's label and described by its description, or – in
  a list with a switch per row – named by `label`, with what its state means
  as the tooltip (`tip`).
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { tooltip } from '../../actions/tooltip.svelte.ts';

  interface Props {
    /** ID of the switch, for moving the focus to it. */
    id?: string | undefined;
    on: boolean;
    /** Ids of the row's label and description. */
    labelledby?: string | undefined;
    describedby?: string | undefined;
    /** The accessible name where no text on the page is the switch's label. */
    label?: string | undefined;
    tip?: string | undefined;
    disabled?: boolean | undefined;
    /** Its change is under way. */
    busy?: boolean | undefined;
    onchange: () => void;
  }

  let { id, on, labelledby, describedby, label, tip, disabled = false, busy = false, onchange }: Props = $props();
</script>

<button
  type="button"
  {id}
  class={['sw', { on, off: disabled }]}
  role="switch"
  aria-checked={on}
  aria-label={label}
  aria-labelledby={labelledby}
  aria-describedby={describedby}
  aria-disabled={disabled ? 'true' : undefined}
  aria-busy={busy ? 'true' : undefined}
  {@attach tooltip(() => tip)}
  onclick={() => {
    if (!disabled) onchange();
  }}
>
  <span class="knob" aria-hidden="true"><Icon name="ti-check" /></span>
</button>

<style>
  .sw {
    position: relative;
    flex-shrink: 0;
    width: 54px;
    height: 32px;
    border-radius: 9999px;
    background: var(--sunken);
    box-shadow: inset 0 0 0 1.5px var(--bdhi);
    transition:
      background-color 220ms,
      box-shadow 220ms,
      opacity 220ms;
  }

  /* 44 px to tap */
  .sw::after {
    content: '';
    position: absolute;
    inset: -6px -4px;
    border-radius: 9999px;
  }

  .sw.on {
    background: var(--acc);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  .sw.off {
    opacity: 0.5;
    cursor: default;
  }

  .knob {
    position: absolute;
    top: 4px;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--knob);
    color: var(--accink);
    box-shadow: var(--sh-knob);
    font-size: 14px;
    transition: transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .knob :global(svg) {
    opacity: 0;
    transition: opacity 220ms;
  }

  .on .knob {
    transform: translateX(22px);
  }

  .on .knob :global(svg) {
    opacity: 1;
  }
</style>
