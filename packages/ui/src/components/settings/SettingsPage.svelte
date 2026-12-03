<!--
  A settings page in the panel (canvas "Settings › Account"): on the desktop
  centred up to 1520 px – an optional way back to the parent (crumb), the
  heading (h1, focused when the page opens from the sidebar) and its lead –
  then the cards in two equal columns: each column a stack, so a short card
  never leaves a hole beside a tall one; full-width cards before or after
  them (`settingsStacks`). On the phone one stack in the page's order, the
  heading for screen readers only (the bar above names the page).
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { settingsStacks, type SettingsCardSlot } from '../../settings-frame.ts';

  interface Props {
    title: string;
    lead: string;
    cards: SettingsCardSlot[];
    crumb?: ({ label: string; href: string; onclick?: (event: MouseEvent) => void } | null) | undefined;
    /** The heading takes the focus (opened from the sidebar). */
    focusTitle?: boolean | undefined;
    busy?: boolean | undefined;
    isMobile: boolean;
  }

  let { title, lead, cards, crumb = null, focusTitle = false, busy = false, isMobile }: Props = $props();

  let h1 = $state<HTMLElement | undefined>();
  $effect(() => {
    if (focusTitle && h1 && !isMobile) h1.focus({ preventScroll: true });
  });

  const stacks = $derived(isMobile ? [{ span: '1 / -1', cards }] : settingsStacks(cards));
</script>

<div class="page" class:mob={isMobile} aria-busy={busy ? 'true' : 'false'}>
  {#if crumb && !isMobile}
    <a class="crumb" href={crumb.href} onclick={crumb.onclick}>
      <Icon name="ti-arrow-left" /><span>{crumb.label}</span>
    </a>
  {/if}
  <h1 bind:this={h1} tabindex="-1" class:sr-only={isMobile}>{title}</h1>
  <p class="lead">{lead}</p>
  <div class="grid">
    {#each stacks as stack, i (i)}
      <div class="stack" style:grid-column={stack.span}>
        {#each stack.cards as slot (slot.key)}{@render slot.card(slot.arg)}{/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .page {
    width: 100%;
    max-width: 1520px;
    margin: 0 auto;
    padding: 40px 48px 120px;
    display: flex;
    flex-direction: column;
  }

  .page.mob {
    max-width: none;
    padding: 2px 14px 56px;
  }

  .crumb {
    align-self: flex-start;
    margin: 0 0 16px -14px;
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 16px 0 12px;
    border-radius: 9999px;
    font-size: 14.5px;
    font-weight: 800;
    color: var(--deep);
    transition: background-color 220ms;
  }

  .crumb:hover {
    background: var(--hov);
    text-decoration: none;
  }

  .crumb :global(svg) {
    font-size: 17px;
  }

  h1 {
    margin: 0;
    outline: none;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 36px;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }

  .lead {
    margin: 8px 0 0;
    font-size: 16px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .mob .lead {
    margin: 0 6px;
    font-size: 15px;
  }

  .grid {
    margin-top: 32px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
    align-items: start;
  }

  .mob .grid {
    margin-top: 20px;
    grid-template-columns: minmax(0, 1fr);
    gap: 30px;
  }

  .stack {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .mob .stack {
    gap: 30px;
  }
</style>
