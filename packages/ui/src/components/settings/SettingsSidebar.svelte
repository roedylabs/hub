<!--
  The settings' sidebar on the desktop (canvas "Settings › Account" and
  "Administration"): the title in the serif, then the groups – each a label in
  the serif and its settings as rows with a tile. The open setting sits on the
  surface with its tile in the accent, tilted (`aria-current`); hovering
  another tilts its tile. A row's hint (what needs a look, e.g. "Paused until
  08:00") sits under its label, in the error colour with a mark when it needs
  attention; a count (updates available) is a badge at the row's end, read as
  what it counts. Rows above the groups (`top`: the overview) follow the
  title directly, and so does a first group without a label (the
  administration's). At the bottom "Back to home" as a real button: the
  secondary pill over the bar's width with the arrow before the label; lifts
  on hover, presses in. Its sizes are those of Roedy Mail's settings
  navigation: rows of 44 px with 3 px between them (a row with a hint grows),
  tiles of 32 px, the group labels 14 px in from the edge.

  The narrow desktop (`isNarrow`, without it `ui.isNarrow`: a window under
  NARROW px; canvas notes "Settings · narrow desktop" and "Administration ·
  narrow desktop") shrinks it to the rail of its tiles (`--rail-w`): a page's
  name – with its hint, "Name · hint" – in the tooltip and for screen readers,
  no group labels but a line between the groups, a warning as a dot and a
  count on the tile, "Back to home" a round button with its tooltip. On top of
  the rail, in place of the title, a button lays the whole sidebar over the
  page – on the canvas colour, with a scrim behind it over the sidebar's
  positioned parent (the frame's body, under the header). The rail keeps its
  place, so the page does not move. Choosing a page (or another page opening),
  Escape (the focus back on the button), a click on the scrim, the focus going
  on outside it and leaving the narrow desktop close it again.
-->
<script lang="ts">
  import { tooltip } from '../../actions/tooltip.ts';
  import { texts } from '../../i18n.ts';
  import type { SettingsNavGroup, SettingsNavRow } from '../../settings-frame.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import Icon from '../Icon.svelte';

  const t = texts({
    en: { expand: 'Expand sidebar', collapse: 'Collapse sidebar' },
    de: { expand: 'Seitenleiste ausklappen', collapse: 'Seitenleiste einklappen' },
  });

  interface Props {
    label: string;
    backLabel: string;
    homeHref: string;
    goHome?: ((event: MouseEvent) => void) | undefined;
    /** Rows above the groups (the overview). */
    top?: SettingsNavRow[] | undefined;
    groups: SettingsNavGroup[];
    /** The narrow desktop: the rail of the tiles. Without it `ui.isNarrow` (a window under `NARROW`). */
    isNarrow?: boolean | undefined;
  }

  let { label, backLabel, homeHref, goHome, top = [], groups, isNarrow }: Props = $props();

  const navId = $props.id();
  const narrow = $derived(isNarrow ?? ui.isNarrow);
  /** The whole sidebar lies over the page (the narrow desktop only). */
  let open = $state(false);
  /** The rail: the tiles alone. */
  const rail = $derived(narrow && !open);
  let toggle = $state<HTMLButtonElement>();

  /** The open page's row: another one (chosen here, in the header or with the browser's Back) closes the sidebar. */
  const current = $derived([...top, ...groups.flatMap((group) => group.rows)].find((row) => row.current)?.id ?? null);
  // Another page, and leaving the narrow desktop (or coming to it), close it.
  $effect(() => {
    void current;
    void narrow;
    open = false;
  });

  /** The rail's tooltip: the name, with the hint after it. */
  const tipOf = (row: SettingsNavRow) => (row.hint ? `${row.label} · ${row.hint}` : row.label);

  function choose(row: SettingsNavRow, event: MouseEvent) {
    open = false;
    row.onclick?.(event);
  }

  /** Escape closes the sidebar laid over the page and puts the focus back on its button. */
  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
    // The layout leaves an Escape that is handled alone.
    event.preventDefault();
    open = false;
    toggle?.focus();
  }

  /**
   * The focus going on outside it – Tab past "Back to home" into the page under it, Shift+Tab into the header – closes
   * the sidebar laid over the page as a click beside it does: nothing focused lies hidden under it. Not the window
   * losing the focus, which leaves no target.
   */
  function focusout(event: FocusEvent & { currentTarget: HTMLElement }) {
    const next = event.relatedTarget;
    if (open && next instanceof Node && !event.currentTarget.contains(next)) open = false;
  }
</script>

{#snippet item(row: SettingsNavRow)}
  <a
    class="item"
    class:on={row.current}
    href={row.href}
    aria-current={row.current ? 'page' : undefined}
    onclick={(event) => choose(row, event)}
    use:tooltip={rail ? { text: tipOf(row), side: 'right' } : undefined}
  >
    <span class="tile" aria-hidden="true"><Icon name={row.icon} /></span>
    <span class="text" class:sr-only={rail}>
      <span class="lbl">{row.label}</span>
      {#if row.hint}<span class="hint" class:warn={row.warn}>{row.hint}</span>{/if}
    </span>
    {#if row.badge}
      <span class="badge" aria-hidden="true">{row.badge.count}</span><span class="sr-only">{row.badge.label}</span>
    {/if}
    {#if row.hint && row.warn}
      {#if rail}
        <span class="dot" aria-hidden="true"></span>
      {:else}
        <span class="mark" aria-hidden="true"><Icon name="ti-alert-circle" /></span>
      {/if}
    {/if}
  </a>
{/snippet}

<div class="slot" class:narrow class:open>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape anywhere in it closes the sidebar laid over the page) -->
  <nav
    id={navId}
    class="nav no-scrollbar"
    class:rail
    class:open
    aria-label={label}
    onkeydown={keydown}
    onfocusout={focusout}
  >
    {#if narrow}
      <div class="head">
        <button
          bind:this={toggle}
          type="button"
          class="toggle"
          aria-expanded={open}
          aria-controls={navId}
          aria-label={open ? t.collapse() : t.expand()}
          use:tooltip={{ text: open ? t.collapse() : t.expand(), side: 'right' }}
          onclick={() => (open = !open)}
        >
          <Icon name="ti-layout-sidebar" />
        </button>
        {#if open}<span class="head-title">{label}</span>{/if}
      </div>
    {:else}
      <span class="title">{label}</span>
    {/if}
    {#if top.length}
      <div class="rows">
        {#each top as row (row.id)}{@render item(row)}{/each}
      </div>
    {/if}
    {#each groups as group, gi (gi)}
      {#if group.label}
        <span class="glabel" class:first={gi === 0 && !top.length}>{group.label}</span>
      {/if}
      <div class="rows">
        {#each group.rows as row (row.id)}{@render item(row)}{/each}
      </div>
    {/each}
    <span class="gap" aria-hidden="true"></span>
    <a
      class="back"
      href={homeHref}
      onclick={goHome}
      use:tooltip={rail ? { text: backLabel, side: 'right' } : undefined}
    >
      <span class="bico" aria-hidden="true"><Icon name="ti-arrow-left" /></span>
      <span class="blbl" class:sr-only={rail}>{backLabel}</span>
    </a>
  </nav>
</div>
{#if open}
  <!-- A click beside the sidebar closes it; the keyboard has Escape and the focus going on outside it. -->
  <button type="button" class="scrim" tabindex="-1" aria-hidden="true" onclick={() => (open = false)}></button>
{/if}

<style>
  /* The sidebar's place in the frame. The bar lies in it, so that on the narrow desktop it can grow over the page. */
  .slot {
    position: relative;
    width: var(--sidebar-w);
    flex-shrink: 0;
    transition: width 220ms var(--ease-layout);
  }

  .slot.narrow {
    width: var(--rail-w);
  }

  /* Over the page and its bars (45), above the scrim. */
  .slot.open {
    z-index: 50;
  }

  .nav {
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    width: var(--sidebar-w);
    display: flex;
    flex-direction: column;
    padding: 4px 14px 16px 16px;
    overflow: hidden auto;
    transition:
      width 220ms var(--ease-layout),
      box-shadow 220ms,
      background-color 300ms;
  }

  .nav.rail {
    width: var(--rail-w);
  }

  /* The whole sidebar over the page */
  .nav.open {
    bottom: 16px;
    border-radius: 0 28px 28px 0;
    background: var(--cnv);
    box-shadow: var(--sh3);
  }

  /* Over the frame's body (the sidebar's positioned parent), under the header */
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 49;
    background: var(--scrim);
    animation: suFade 220ms ease-out;
  }

  .gap {
    flex: 0 0 16px;
  }

  .back {
    height: 48px;
    flex-shrink: 0;
    margin-top: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 20px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    box-shadow: var(--sh1);
    color: var(--fg);
    font-size: 14.5px;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    transition:
      transform 220ms,
      background-color 300ms;
  }

  /* The rail: a round button */
  .rail .back {
    width: 48px;
    align-self: center;
    padding: 0;
  }

  .back:hover {
    text-decoration: none;
    transform: translateY(-2px);
  }

  .back:active {
    transform: scale(0.98);
  }

  .bico {
    display: inline-flex;
    flex-shrink: 0;
    font-size: 18px;
  }

  .blbl {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title {
    padding: 16px 14px 14px;
    font-family: var(--font-serif);
    font-size: 26px;
    line-height: 1.2;
  }

  /* The narrow desktop: the button that lays the sidebar over the page, with the title beside it while it does */
  .head {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 0 12px;
  }

  /* In line with the rail's tiles: its middle over theirs */
  .toggle {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    margin-left: 4px;
    border-radius: var(--radius-item);
    display: grid;
    place-items: center;
    color: var(--fg);
    font-size: 21px;
    transition: background-color 220ms;
  }

  @media (hover: hover) {
    .toggle:hover {
      background: var(--hov);
    }
  }

  .toggle:active {
    background: var(--hov);
  }

  .head-title {
    min-width: 0;
    font-family: var(--font-serif);
    font-size: 22px;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .glabel {
    padding: 20px 14px 9px;
    font-family: var(--font-serif);
    font-size: 15px;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    transition: color 220ms;
  }

  .glabel.first {
    padding-top: 8px;
  }

  /* The rail: the label keeps its place (the tiles stay where they are when the sidebar opens), a line instead */
  .rail .glabel {
    color: transparent;
  }

  .rail .glabel:not(.first) {
    background: linear-gradient(var(--bd), var(--bd)) 12px 50% / 28px 1.5px no-repeat;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .item {
    --ring: var(--cnv);
    position: relative;
    min-height: 44px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 12px 4px 6px;
    border-radius: var(--radius-item);
    color: var(--mfg);
    font-size: 14.5px;
    font-weight: 600;
    transition:
      background-color 220ms,
      color 220ms,
      box-shadow 220ms,
      transform 220ms;
  }

  /* The tile in the middle of the rail */
  .rail .item {
    gap: 0;
    padding: 0 10px;
  }

  .item:hover {
    text-decoration: none;
  }

  .item.on {
    --ring: var(--surface);
    background: var(--surface);
    box-shadow: var(--sh1);
    color: var(--fg);
    font-weight: 800;
  }

  .tile {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    border-radius: 11px;
    display: grid;
    place-items: center;
    font-size: 18px;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms var(--ease-spring);
  }

  .on .tile {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
    box-shadow: var(--sh-edge);
  }

  @media (hover: hover) {
    .item:not(.on):hover {
      background: var(--hov);
      color: var(--fg);
    }

    .item:hover .tile {
      transform: rotate(-6deg);
    }
  }

  .item:active {
    transform: scale(0.985);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .lbl {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hint {
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hint.warn {
    color: var(--errfg);
  }

  .mark {
    display: grid;
    flex-shrink: 0;
    color: var(--errfg);
    font-size: 18px;
  }

  /* The rail's warning: a dot on the tile, ringed in the row's ground */
  .dot {
    position: absolute;
    top: 5px;
    right: 9px;
    width: 10px;
    height: 10px;
    border-radius: var(--radius-pill);
    background: var(--errfg);
    box-shadow: 0 0 0 2px var(--ring);
  }

  .badge {
    min-width: 22px;
    height: 22px;
    flex-shrink: 0;
    padding: 0 7px;
    border-radius: var(--radius-pill);
    display: grid;
    place-items: center;
    background: var(--accsoft);
    color: var(--deep);
    font-size: 11.5px;
    font-weight: 800;
  }

  /* The rail's count: on the tile, ringed in the row's ground */
  .rail .badge {
    position: absolute;
    top: 1px;
    right: 3px;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    box-shadow: 0 0 0 2px var(--ring);
  }

  @keyframes suFade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
