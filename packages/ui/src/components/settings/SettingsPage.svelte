<!--
  A settings page in the panel (canvas "Settings › Account" and
  "Administration"): on the desktop centred up to 1520 px – an optional way
  back to the parent (crumb), the heading (h1, focused when the page opens
  from the sidebar) and its lead, beside them the page's main action
  (`action`; the phone shows it in its bar, `SettingsBar`) – then, on a wide
  desktop (`isWide`, without it `ui.isWide`: a window from COLS2 px on), the
  cards in two equal columns: each column a stack, so a short card never
  leaves a hole beside a tall one; full-width cards before or after them
  (`settingsStacks`). Below COLS2 px the desktop's page stands in one column
  up to `--panel-col`: beside the full sidebar, where two columns would be too
  narrow for the cards' words – the window decides, so a folded sidebar
  changes nothing here –, and on the narrow desktop (`isNarrow`, without it
  `ui.isNarrow`: a window under NARROW px, the sidebar a rail) with less room
  around it. On the phone one stack in the
  page's order, the heading for screen readers only (the bar above names the
  page). The cards come in one after another, in the page's order across both
  columns (`--card-delay`, which `SettingsCard` takes). A card that moves into
  another stack (another width) is built anew; the control that had the focus
  in it takes it back. When the card with the focus goes for good (a failed
  load, once "Try again" has brought the page), the heading takes the focus.
  The heading's ID, `st-h1`, may name a card that has no head of its own
  (`SettingsCard` with `labelledby`: the users' list).

  A page whose first card is a hero that carries the name (a person, an app)
  keeps its heading for screen readers on the desktop too (`titleHidden`); the
  cards then follow the crumb directly. While a bar lies over the page's
  bottom (`bar`: "Unsaved changes" or a selection) the phone leaves more room
  under the cards, and the page fills the panel, so that a bar placed after it
  sits at the panel's bottom edge on a short page as well.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { texts } from '../../i18n.ts';
  import {
    settingsStacks,
    type SettingsAction,
    type SettingsBottomBar,
    type SettingsCardSlot,
  } from '../../settings-frame.ts';
  import { SKELETON_DELAY, ui } from '../../state/ui.svelte.ts';

  const t = texts({
    en: { loading: 'Loading data …' },
    de: { loading: 'Daten werden geladen …' },
  });

  interface Props {
    title: string;
    /** What the page is for, under the title; a page with a hero has none. */
    lead?: string | undefined;
    cards: SettingsCardSlot[];
    /**
     * The cards are on their way, and nothing shows in their place: screen readers hear it once it takes a moment. A
     * page with a `Skeleton` leaves this out, as that says so itself.
     */
    loading?: boolean | undefined;
    crumb?: ({ label: string; href: string; onclick?: (event: MouseEvent) => void } | null) | undefined;
    /** The heading takes the focus (opened from the sidebar). */
    focusTitle?: boolean | undefined;
    /** The page's main action, beside the title on the desktop. */
    action?: SettingsAction | null | undefined;
    /** The heading is for screen readers on the desktop too: the page's hero carries the name. */
    titleHidden?: boolean | undefined;
    /** A bar lies over the page's bottom: more room under the cards on the phone. */
    bar?: SettingsBottomBar | null | undefined;
    isMobile: boolean;
    /** The narrow desktop: one column. Without it `ui.isNarrow` (a window under `NARROW`). */
    isNarrow?: boolean | undefined;
    /** The wide desktop: two columns. Without it `ui.isWide` (a window from `COLS2` on). */
    isWide?: boolean | undefined;
  }

  let {
    title,
    lead = '',
    cards,
    loading = false,
    crumb = null,
    focusTitle = false,
    action = null,
    titleHidden = false,
    bar = null,
    isMobile,
    isNarrow,
    isWide,
  }: Props = $props();

  const narrow = $derived(!isMobile && (isNarrow ?? ui.isNarrow));
  /** One column on the desktop: the narrow desktop, and a window under `COLS2` beside the full sidebar. */
  const single = $derived(!isMobile && (narrow || !(isWide ?? ui.isWide)));

  let h1 = $state<HTMLElement | undefined>();
  $effect(() => {
    if (focusTitle && h1 && !isMobile) h1.focus({ preventScroll: true });
  });

  /** Loading, for longer than a skeleton would wait. */
  let slow = $state(false);
  $effect(() => {
    if (!loading) return;
    const timer = setTimeout(() => (slow = true), SKELETON_DELAY);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });

  const stacks = $derived(isMobile || single ? [{ span: '1 / -1', cards }] : settingsStacks(cards));

  /** How long a card waits before it comes in: each a little after the one before it, from the sixth on all at once. */
  const delayOf = (card: SettingsCardSlot) => `${Math.min(cards.indexOf(card), 5) * 40}ms`;

  let grid = $state<HTMLElement | undefined>();
  /** The cards' cells in the stacks, each named by its card's key (`data-key`). */
  const cellsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(':scope > .stack > .cell')];
  /** A card's elements of a kind, without the options of its open lists: the card built anew has its lists closed. */
  const kinOf = (cell: Element, tag: string) =>
    [...cell.getElementsByTagName(tag)].filter((el) => !el.closest('[role="listbox"]'));

  // Another width (the narrow desktop, the phone, the zoom) or a card coming or going can move a card into another
  // stack, and Svelte builds a moved card anew: the control that had the focus is gone, the focus would fall back on
  // the page. So before the stacks change, the focused element is noted by its card and its place among the card's
  // elements of its kind – an option of an open list (`SettingsSelect`, `SettingsCode`) by the list's button, since the
  // card built anew starts with its lists closed, and for the same reason without counting the options of the card's
  // open lists (another list may be open before the focused control); after the change, that place in the card built
  // anew takes the focus back, or the page's heading where the card is gone – unless the focus went on elsewhere.
  $effect.pre(() => {
    void stacks;
    const focused = document.activeElement;
    const cell = grid && focused ? cellsOf(grid).find((c) => c.contains(focused)) : undefined;
    if (!focused || !cell) return;
    const list = focused.closest('[role="listbox"]');
    const active = list?.parentElement?.querySelector(':scope > [aria-haspopup]') ?? focused;
    const { key } = cell.dataset;
    const tag = active.tagName;
    const place = kinOf(cell, tag).indexOf(active);
    void tick().then(() => {
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected) return;
      const rebuilt = grid && cellsOf(grid).find((c) => c.dataset.key === key);
      if (!rebuilt) return h1?.focus({ preventScroll: true });
      const again = kinOf(rebuilt, tag)[place];
      if (again instanceof HTMLElement) again.focus();
    });
  });
</script>

<!-- No `aria-busy` while the cards load: screen readers may keep back what is said in them, that they load and why not. -->
<div
  class={[
    'page',
    { mob: isMobile, single, narrow, hero: titleHidden && !isMobile, bar: !!bar, sel: bar === 'selection' },
  ]}
>
  {#if crumb && !isMobile}
    <a class="crumb" href={crumb.href} onclick={crumb.onclick}>
      <Icon name="ti-arrow-left" /><span>{crumb.label}</span>
    </a>
  {/if}
  <div class="head">
    <div class="titles">
      <h1 bind:this={h1} id="st-h1" tabindex="-1" class={{ 'sr-only': isMobile || titleHidden }}>{title}</h1>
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
  <!-- There before its text: some screen readers miss what comes together with its region. -->
  <div class="sr-only" aria-live="polite">{slow ? t.loading() : ''}</div>
  <div class="grid" bind:this={grid}>
    {#each stacks as stack, i (i)}
      <div class="stack" style:grid-column={stack.span}>
        {#each stack.cards as slot (slot.key)}
          <div class="cell" data-key={slot.key} style:--card-delay={delayOf(slot)}>{@render slot.card(slot.arg)}</div>
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .page {
    width: 100%;
    max-width: var(--panel-max);
    margin: 0 auto;
    padding: 40px 48px 120px;
    display: flex;
    flex-direction: column;
  }

  /* One column, up to a column's width: under COLS2 px … */
  .page.single {
    max-width: var(--panel-col);
  }

  /* … and beside the rail with less room around it */
  .page.narrow {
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

  .single .grid {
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

  /* A card's cell only names it: the card lays itself out as the stack's own child. */
  .cell {
    display: contents;
  }
</style>
