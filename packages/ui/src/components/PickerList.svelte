<!--
  Picker list: on mobile it fills the sheet (values `pick`, built like the
  shell's `mkSel`); on desktop the pages show the same list as a popover.
  Keyboard as in the listbox pattern of the WAI-ARIA Authoring Practices: one
  tab stop on the chosen option (or the first), ↑/↓ move the focus, Home and
  End jump to the ends; Enter and Space choose. In a sheet its × lets the
  sheet glide down before it closes (`sheetClose`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/PickerList.svelte`).
-->
<script lang="ts">
  import { tooltip } from '../actions/tooltip.svelte.ts';
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';
  import { sheetClose } from '../sheet-close.ts';
  import type { PickerListValues } from '../shell.ts';

  const t = texts({
    en: {
      close: 'Close',
    },
    de: {
      close: 'Schließen',
    },
  });

  let { pick, closeSheet }: PickerListValues = $props();

  /** The sheet around the list closes gliding down; without one `closeSheet` at once. */
  const glide = sheetClose();

  /** The option with the tab stop: the chosen one, otherwise the first. */
  const stop = $derived(
    Math.max(
      0,
      pick.opts.findIndex((o) => o.on),
    ),
  );

  let list = $state<HTMLElement>();

  /** Arrow keys, Home and End move the focus on from option `i`; choosing stays with Enter, Space and a click. */
  function onkeydown(event: KeyboardEvent, i: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !list) return;
    const opts = list.querySelectorAll<HTMLElement>('[role="option"]');
    const targets: Record<string, number> = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: opts.length - 1 };
    const to = targets[event.key];
    if (to === undefined) return;
    event.preventDefault();
    opts[Math.max(0, Math.min(opts.length - 1, to))]?.focus();
  }
</script>

<div class="head">
  <span class="title">{pick.title}</span>
  <button
    class="close"
    onclick={() => (glide ?? closeSheet)()}
    {@attach tooltip(() => t.close())}
    aria-label={t.close()}
  >
    <Icon name="ti-x" />
  </button>
</div>
<div role="listbox" aria-label={pick.title} class="opts" bind:this={list}>
  {#each pick.opts as o, i (o.key ?? o.label)}
    <button
      role="option"
      aria-selected={o.on}
      tabindex={i === stop ? 0 : -1}
      class={['opt', { on: o.on }]}
      onclick={o.onClick}
      onkeydown={(event) => onkeydown(event, i)}
    >
      <span class="text">
        <span class="label" style:font-weight={o.fw}>{o.label}</span>
        {#if o.hasSub}<span class="sub">{o.sub}</span>{/if}
      </span>
      <span class="check"><Icon name="ti-check" /></span>
    </button>
  {/each}
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 2px 12px 10px;
  }

  .title {
    flex: 1;
    font-family: var(--font-serif);
    font-size: 20px;
  }

  .close {
    width: 40px;
    height: 40px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 19px;
  }

  .close:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .opts {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .opt {
    min-height: 54px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 8px 12px 8px 16px;
    border-radius: 18px;
    text-align: left;
    transition: background-color var(--dur, 220ms);
  }

  .opt.on {
    background: var(--accsoft);
  }

  /* Its ring over the next one */
  .opt:focus-visible {
    z-index: 1;
  }

  .opt:active {
    background: var(--hov);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .label {
    font-size: 15.5px;
  }

  .sub {
    font-size: 13px;
    color: var(--mfg);
  }

  .on .sub {
    color: var(--softmfg);
  }

  .check {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    border-radius: 9999px;
    border: 2px solid var(--bdcheck);
    display: grid;
    place-items: center;
    font-size: 14px;
    color: var(--inkfg);
    transition: background-color var(--dur, 220ms);
  }

  .check :global(svg) {
    opacity: 0;
  }

  .on .check {
    border: 0;
    background: var(--ink);
  }

  .on .check :global(svg) {
    opacity: 1;
  }
</style>
