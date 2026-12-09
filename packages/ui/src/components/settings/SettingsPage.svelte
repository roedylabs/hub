<!--
  A settings page in the panel (canvas "Settings › Account" and
  "Administration"): on the desktop centred up to 1520 px – an optional way
  back to the parent (crumb), the heading (h1, focused when the page opens
  from the sidebar) and its lead, beside them the page's main action
  (`action`; the phone shows it in its bar, `SettingsBar`) – then the cards in
  two equal columns: each column a stack, so a short card never leaves a hole
  beside a tall one; full-width cards before or after them (`settingsStacks`).
  The overview lays its cards out in pairs instead (`layout="pairs"`): two to
  a row, so the cards of a pair start on one line. On the phone one stack in
  the page's order, the heading for screen readers only (the bar above names
  the page). On the narrow desktop (`isNarrow`, without it `ui.isNarrow`: a
  window under NARROW px, the sidebar a rail) the desktop's page in one
  column up to `--panel-max`, the overview's pairs too.

  A page whose first card is a hero that carries the name (a person, an app)
  keeps its heading for screen readers on the desktop too (`titleHidden`); the
  cards then follow the crumb directly. While a bar lies over the page's
  bottom (`bar`: "Unsaved changes" or a selection) the phone leaves more room
  under the cards, and the page fills the panel, so that a bar placed after it
  sits at the panel's bottom edge on a short page as well.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import {
    settingsPairs,
    settingsStacks,
    type SettingsAction,
    type SettingsBottomBar,
    type SettingsCardSlot,
    type SettingsLayout,
  } from '../../settings-frame.ts';
  import { ui } from '../../state/ui.svelte.ts';

  interface Props {
    title: string;
    /** What the page is for, under the title; a page with a hero has none. */
    lead?: string | undefined;
    cards: SettingsCardSlot[];
    crumb?: ({ label: string; href: string; onclick?: (event: MouseEvent) => void } | null) | undefined;
    /** The heading takes the focus (opened from the sidebar). */
    focusTitle?: boolean | undefined;
    busy?: boolean | undefined;
    /** The page's main action, beside the title on the desktop. */
    action?: SettingsAction | null | undefined;
    /** The heading is for screen readers on the desktop too: the page's hero carries the name. */
    titleHidden?: boolean | undefined;
    /** A bar lies over the page's bottom: more room under the cards on the phone. */
    bar?: SettingsBottomBar | null | undefined;
    /** The desktop's layout of the cards: two columns of stacks (default) or pairs. */
    layout?: SettingsLayout | undefined;
    isMobile: boolean;
    /** The narrow desktop: one column. Without it `ui.isNarrow` (a window under `NARROW`). */
    isNarrow?: boolean | undefined;
  }

  let {
    title,
    lead = '',
    cards,
    crumb = null,
    focusTitle = false,
    busy = false,
    action = null,
    titleHidden = false,
    bar = null,
    layout = 'columns',
    isMobile,
    isNarrow,
  }: Props = $props();

  const narrow = $derived(!isMobile && (isNarrow ?? ui.isNarrow));

  let h1 = $state<HTMLElement | undefined>();
  $effect(() => {
    if (focusTitle && h1 && !isMobile) h1.focus({ preventScroll: true });
  });

  const stacks = $derived(
    isMobile || narrow
      ? [{ span: '1 / -1', cards }]
      : layout === 'pairs'
        ? settingsPairs(cards)
        : settingsStacks(cards),
  );
</script>

<div
  class="page"
  class:mob={isMobile}
  class:narrow
  class:hero={titleHidden && !isMobile}
  class:bar={!!bar}
  class:sel={bar === 'selection'}
  aria-busy={busy ? 'true' : 'false'}
>
  {#if crumb && !isMobile}
    <a class="crumb" href={crumb.href} onclick={crumb.onclick}>
      <Icon name="ti-arrow-left" /><span>{crumb.label}</span>
    </a>
  {/if}
  <div class="head">
    <div class="titles">
      <h1 bind:this={h1} tabindex="-1" class:sr-only={isMobile || titleHidden}>{title}</h1>
      {#if lead}<p class="lead">{lead}</p>{/if}
    </div>
    {#if action && !isMobile}
      <div class="acts">
        <SettingsButton
          main
          id={action.id}
          label={action.label}
          icon={action.icon}
          tone={action.tone ?? 'primary'}
          disabled={action.disabled}
          busy={action.busy}
          busyLabel={action.busyLabel}
          onclick={action.onclick}
        />
      </div>
    {/if}
  </div>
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

  /* The narrow desktop: one column, up to the panel's width */
  .page.narrow {
    max-width: var(--panel-max);
    padding: 32px 32px 120px;
  }

  .page.mob {
    max-width: none;
    padding: 2px 14px 56px;
  }

  /* A bar lies over the bottom: the page fills the panel (the bar after it sits at the panel's edge) … */
  .page.bar {
    box-sizing: border-box;
    min-height: 100%;
  }

  /* … and the phone leaves the bar's height free under the last card. */
  .page.mob.bar {
    padding-bottom: 110px;
  }

  .page.mob.sel {
    padding-bottom: 150px;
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

  .head {
    display: flex;
    align-items: center;
    gap: 18px;
  }

  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .acts {
    flex-shrink: 0;
    align-self: flex-start;
    margin-top: 2px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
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

  .narrow .grid {
    grid-template-columns: minmax(0, 1fr);
  }

  /* The hero carries the name: the cards follow the crumb directly. */
  .hero .grid {
    margin-top: 4px;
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
