<!--
  Licenses dialog: all third-party packages of an app with search,
  segment "All | Web app | Server" and expandable rows with the license texts.
  Values `lic` from `licenseValues()` in `licenses.svelte.ts`. The layout
  shows the dialog via `ui.pageDialog`: on desktop the component draws
  backdrop and dialog, on mobile the layout renders it in the sheet (then only
  the content; `tall`, so that the sheet does not shrink with the matches).
  The head and the search stay above the list; in a window too low for that (a
  phone held sideways, its keyboard) everything scrolls, and the search field
  is in sight when the keyboard opens (`keepSearch`) and while one types. A new
  search or section starts at its first package. What failed without a
  connection loads by itself once that is back. Escape closes (layout), × in
  the sheet lets it glide down first (`sheetClose()`); the focus trap of the
  dialog or sheet handles returning to the row on close.

  Taken over from Roedy Mail (`apps/web/src/lib/components/LicensesDialog.svelte`)
  with its own texts.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { focustrap } from '../actions/focustrap.ts';
  import { radiogroup } from '../actions/radiogroup.ts';
  import { scrollbar } from '../actions/scrollbar.ts';
  import { tooltip } from '../actions/tooltip.svelte.ts';
  import { texts } from '../i18n.ts';
  import type { IconName } from '../icons.ts';
  import type { LicenseValues } from '../licenses.svelte.ts';
  import { sheetClose } from '../sheet-close.ts';
  import { network } from '../state/network.svelte.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { dialogButtons, sheetButtons } from '../toast-lift.svelte.ts';
  import Icon from './Icon.svelte';

  const t = texts({
    en: { close: 'Close', close_tip: 'Close (Esc)', origin: 'Origin', retry: 'Try again' },
    de: { close: 'Schließen', close_tip: 'Schließen (Esc)', origin: 'Herkunft', retry: 'Erneut versuchen' },
  });

  interface Props {
    lic: LicenseValues;
    mobile: boolean;
  }

  let { lic, mobile }: Props = $props();

  const uid = $props.id();
  let dialog: HTMLDivElement | undefined = $state();
  let heading: HTMLHeadingElement | undefined = $state();
  let search: HTMLInputElement | undefined = $state();
  let sections: HTMLDivElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();

  /** The sheet around it closes gliding down; without one `lic.close` at once. */
  const glide = sheetClose();

  /** Brings all of the search field into sight, with its ring; as one types, the browser brings only the caret. */
  const showSearch = () => search?.scrollIntoView?.({ block: 'nearest' });

  /**
   * On what scrolls around the search field: when the keyboard takes room from it, the field it is for stays in sight.
   * Once that room is back, or a package gets another height, nothing moves: the list may be scrolled far from there.
   * (`DialogRoom` brings a field back each time; that is for a form, all of it hardly higher than the window.)
   */
  const keepSearch: Attachment<HTMLElement> = (room) => {
    if (typeof ResizeObserver !== 'function') return;
    let height = room.clientHeight;
    const observer = new ResizeObserver(() => {
      const less = room.clientHeight < height;
      height = room.clientHeight;
      if (less && search?.matches(':focus')) showSearch();
    });
    observer.observe(room);
    return () => observer.disconnect();
  };

  /** In a sheet its body scrolls. */
  const inSheet: Attachment<HTMLElement> = (top) => keepSearch(top.parentElement!);

  // On open: on desktop to the dialog, on mobile to the heading (no keyboard).
  onMount(() => {
    (mobile ? heading : dialog)?.focus({ preventScroll: true });
    return network.onReturn(() => {
      if (lic.offline) lic.retry();
    });
  });

  // After "Try again" focus goes back there; the button disappears while loading.
  function retry() {
    lic.retry();
    (mobile ? heading : dialog)?.focus({ preventScroll: true });
  }

  /** Another search or section starts at its first package; in a sheet the list itself does not scroll. */
  function toStart() {
    if (!list) return;
    list.scrollTop = 0;
    if (mobile && sections && list.getBoundingClientRect().top < sections.getBoundingClientRect().bottom)
      list.scrollIntoView?.({ block: 'start' });
  }

  // On desktop once into the search field as soon as the list is loaded – unless focus is already on an element in the
  // dialog, or it would open the keyboard over the list (touch).
  let searched = false;
  $effect(() => {
    if (mobile || ui.isTablet || !search || searched) return;
    searched = true;
    const active = document.activeElement;
    if (!active || active === document.body || active === dialog) search.focus();
  });
</script>

{#snippet head()}
  <div class={['head', { m: mobile }]}>
    <div class="head-text">
      {#if mobile}
        <h2 class="title m" tabindex="-1" bind:this={heading}>{lic.title}</h2>
      {:else}
        <h2 id="{uid}-t" class="title">{lic.title}</h2>
      {/if}
      <div class={['sub', { m: mobile }]}>{lic.sub}</div>
    </div>
    {#if mobile}
      <button type="button" class="close m" aria-label={t.close()} onclick={() => (glide ?? lic.close)()}>
        <Icon name="ti-x" />
      </button>
    {:else}
      <button
        type="button"
        class="close"
        aria-label={t.close()}
        {@attach tooltip(() => t.close_tip())}
        onclick={lic.close}
      >
        <Icon name="ti-x" />
      </button>
    {/if}
  </div>
{/snippet}

{#snippet tools()}
  <div class={['search', { m: mobile }]}>
    <input
      bind:this={search}
      value={lic.q}
      oninput={(e) => {
        lic.onQ(e.currentTarget.value);
        toStart();
        showSearch();
      }}
      placeholder={lic.ph}
      aria-label={lic.ph}
      autocomplete="off"
      autocapitalize="none"
      spellcheck="false"
    />
    <span class="search-icon"><Icon name="ti-search" /></span>
  </div>
  <div
    bind:this={sections}
    class={['segs', { m: mobile }]}
    role="radiogroup"
    aria-label={t.origin()}
    {@attach radiogroup()}
  >
    {#each lic.segs as g (g.id)}
      <button
        type="button"
        class={['seg', { on: g.on === 'true' }]}
        role="radio"
        aria-checked={g.on}
        onclick={() => {
          g.onClick();
          toStart();
        }}
      >
        {g.label} <span class="n">{g.n}</span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet card(alert: boolean, icon: IconName, title: string, text: string)}
  <div class={['card', { m: mobile, fail: alert }]} role={alert ? 'alert' : 'status'}>
    <span class="tile" aria-hidden="true"><Icon name={icon} /></span>
    <div class="card-title">{title}</div>
    {#if text}<div class="card-text">{text}</div>{/if}
    {#if alert}
      <button type="button" class="act" onclick={retry}><Icon name="ti-refresh" />{t.retry()}</button>
    {/if}
  </div>
{/snippet}

{#snippet body()}
  {#if lic.busy}
    <div class="sr-only" role="status">{lic.loading}</div>
    {#each lic.skel as k, i (i)}
      <div class="skel" aria-hidden="true">
        <span class="bar" style:width={k.w}></span>
        <span class="pill"></span>
      </div>
    {/each}
  {/if}
  {#if lic.fail}{@render card(true, 'ti-cloud-off', lic.failTitle, lic.failText)}{/if}
  {#if lic.note}{@render card(false, lic.noteIcon, lic.noteTitle, lic.noteText)}{/if}
  {#each lic.rows as r (r.key)}
    <div class={['row', { on: r.on }]}>
      <button type="button" class="toggle" aria-expanded={r.exp} onclick={r.toggle}>
        <span class="pkg">
          <span class="name">{r.name}</span>
          {#if r.version}<span class="ver">{r.version}</span>{/if}
        </span>
        <span class="tag">{r.lic}</span>
        <span class="chev"><Icon name="ti-chevron-down" /></span>
      </button>
      {#if r.on}
        <div class="detail">
          <div class="expr"><span class="expr-label">{r.exprLabel}</span> <span class="expr-value">{r.lic}</span></div>
          {#if r.hasUrl}
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the package's project page -->
            <a class="site" href={r.url} target="_blank" rel="noopener noreferrer">
              {r.site}<Icon name="ti-arrow-up-right" />
            </a>
          {/if}
          {#each r.texts as x, i (i)}
            <!-- Scrollable and reachable via Tab; `region`, because `aria-label` on `pre` (generic) is not allowed. -->
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <pre class="text" role="region" tabindex="0" aria-label={x.label}>{x.t}</pre>
          {/each}
          {#if r.noText}<div class="no-text">{r.noTextLabel}</div>{/if}
        </div>
      {/if}
    </div>
  {/each}
{/snippet}

{#if !mobile}
  <div class="layer">
    <!-- A press keeps the focus in the dialog. -->
    <button
      type="button"
      class="scrim"
      data-scrim
      tabindex="-1"
      aria-hidden="true"
      onmousedown={(event) => event.preventDefault()}
      onclick={lic.close}
    ></button>
    <div
      bind:this={dialog}
      class="dialog"
      role="dialog"
      aria-modal="true"
      {@attach focustrap}
      aria-labelledby="{uid}-t"
      tabindex="-1"
    >
      <div class="room" {@attach keepSearch}>
        <div class="all">
          {@render head()}
          {#if lic.ready}<div class="tools" {@attach dialogButtons}>{@render tools()}</div>{/if}
          <div bind:this={list} class="scroll no-scrollbar" {@attach scrollbar}>{@render body()}</div>
        </div>
      </div>
    </div>
  </div>
{:else}
  <div class="m-top" {@attach sheetButtons(false)} {@attach inSheet}>
    {@render head()}
    {#if lic.ready}{@render tools()}{/if}
  </div>
  <div bind:this={list} class="m-list">{@render body()}</div>
{/if}

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: var(--z-dialog);
    display: grid;
    place-items: center;
    padding: 24px;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    animation: snFade 220ms ease-out;
  }

  .dialog {
    position: relative;
    outline: none;
    width: 100%;
    max-width: 720px;
    height: 100%;
    max-height: 720px;
    border-radius: var(--radius-sheet);
    background: var(--pop);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    overflow: hidden;
    animation: snDlg 300ms var(--ease-pop);
  }

  .room {
    height: 100%;
  }

  .all {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  /* Head */
  .head {
    flex-shrink: 0;
    display: flex;
    align-items: flex-start;
    gap: 16px;
    padding: 24px 18px 16px 26px;
  }

  /* Above the packages that scroll under it, with the space below the sections */
  .m-top {
    display: flow-root;
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--pop);
  }

  .head.m {
    align-items: center;
    gap: 12px;
    padding: 4px 2px 12px 10px;
  }

  .head-text {
    flex: 1;
    min-width: 0;
  }

  .title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 24px;
    line-height: 1.2;
  }

  .title.m {
    font-size: 20px;
    line-height: normal;
  }

  .sub {
    margin-top: 5px;
    font-size: 14px;
    color: var(--mfg);
  }

  .sub.m {
    margin-top: 2px;
    font-size: 13px;
  }

  .close {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    margin-top: -6px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .close:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .close.m {
    width: 44px;
    height: 44px;
    margin-top: 0;
    transition: none;
  }

  .close.m:hover {
    background: none;
    color: var(--mfg);
  }

  .close.m:active {
    background: var(--hov);
  }

  /* Search and segment */
  .tools {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px 12px;
  }

  /* The symbol lies on the field. */
  .search {
    flex: 1;
    min-width: 0;
    display: grid;
    align-items: center;
  }

  .search-icon,
  input {
    grid-area: 1 / 1;
  }

  .search-icon {
    justify-self: start;
    margin-left: 16px;
    display: grid;
    font-size: 18px;
    color: var(--mfg);
    pointer-events: none;
  }

  /* Scrolled into sight with its ring */
  input {
    scroll-margin: 6px;
    width: 100%;
    height: 44px;
    padding: 0 18px 0 44px;
    border: 1.5px solid var(--bdhi);
    border-radius: 9999px;
    background: var(--surface2);
    font-size: 14.5px;
    font-weight: 600;
    outline: none;
    transition:
      border-color var(--dur, 220ms),
      box-shadow var(--dur, 220ms),
      background-color var(--dur, 220ms);
  }

  .search.m input {
    height: 48px;
    font-size: 16px;
    transition: none;
  }

  input:focus {
    border-color: var(--deep);
    background: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .segs {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 9999px;
    background: var(--sunken);
    box-shadow: inset 0 0 0 1px var(--bd);
    flex-shrink: 0;
  }

  .segs.m {
    margin: 10px 0;
  }

  /* `lic.segs[].bg`, `.fg`, `.sh` from `on` */
  .seg {
    height: 38px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 14px;
    border-radius: 9999px;
    background: transparent;
    color: var(--mfg);
    box-shadow: none;
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms),
      box-shadow var(--dur, 220ms);
  }

  .seg.on {
    background: var(--surface);
    color: var(--fg);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in oklab, var(--acc) 70%, transparent),
      var(--sh1);
  }

  @media (hover: hover) {
    .seg:not(.on):hover {
      color: var(--fg);
    }
  }

  .segs.m .seg {
    flex: 1 1 0;
    min-width: max-content;
    height: 44px;
    justify-content: center;
    padding: 0 5px;
    font-size: 14px;
    transition: none;
  }

  .n {
    font-size: 12px;
    font-weight: 800;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  .segs.m .n {
    font-size: 12.5px;
  }

  /* List */
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 12px 16px;
  }

  .m-list {
    padding-bottom: 6px;
  }

  /* What takes the focus is scrolled clear of the head and the search above. */
  .m-list,
  .m-list :is(.toggle, .site, .text, .act) {
    scroll-margin-top: 216px;
  }

  .skel {
    height: 52px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 16px;
    /* Only once it takes longer (`SKELETON_DELAY`). */
    animation: snFade 200ms 150ms backwards;
  }

  .m-list .skel {
    height: 56px;
    padding: 0 12px;
  }

  .bar,
  .pill {
    border-radius: 9999px;
    background: var(--sunken);
    animation: var(--shim, none);
  }

  /* Width from `lic.skel[].w` */
  .bar {
    height: 12px;
  }

  .pill {
    margin-left: auto;
    width: 72px;
    height: 24px;
  }

  .m-list .pill {
    width: 64px;
  }

  /* Cards: failed (`lic.fail`) and hint (`lic.note`) */
  .card {
    margin: 4px 4px 0;
    padding: 34px 24px;
    border-radius: 26px;
    background: var(--surface2);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  .card.fail {
    padding: 40px 24px;
    animation: snFade 200ms ease-out;
  }

  .card.m {
    margin: 0;
    padding: 30px 20px;
    border-radius: 24px;
    animation: none;
  }

  .card.m.fail {
    padding: 34px 20px;
  }

  /* Above packages (`lic.note` under "All") */
  .card:not(:last-child) {
    margin-bottom: 10px;
  }

  .tile {
    width: 56px;
    height: 56px;
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--sh1);
    display: grid;
    place-items: center;
    transform: rotate(-6deg);
    font-size: 26px;
    color: var(--mfg);
  }

  .fail .tile {
    color: var(--danger);
  }

  .card.m .tile {
    width: 52px;
    height: 52px;
    border-radius: 17px;
    font-size: 24px;
  }

  .card-title {
    margin-top: 16px;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.2;
    text-wrap: balance;
  }

  .card.m .card-title {
    margin-top: 14px;
    font-size: 19px;
  }

  .card-text {
    margin-top: 6px;
    max-width: 440px;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .fail .card-text {
    margin-top: 8px;
    font-size: 14.5px;
  }

  .card.m .card-text {
    max-width: none;
    font-size: 14px;
  }

  .act {
    margin-top: 20px;
    height: 44px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 18px 0 14px;
    border-radius: 9999px;
    background: var(--surface);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    box-shadow: var(--sh1);
    transition: background-color var(--dur, 220ms);
  }

  .act :global(svg) {
    font-size: 17px;
  }

  .act:hover {
    background: var(--sunken);
  }

  .card.m .act {
    margin-top: 18px;
    height: 48px;
    padding: 0 20px 0 16px;
    font-size: 15px;
    white-space: normal;
    transition: none;
  }

  .card.m .act :global(svg) {
    font-size: 18px;
  }

  .card.m .act:hover {
    background: var(--surface);
  }

  .card.m .act:active {
    background: var(--sunken);
  }

  /*
   * Rows; `lic.rows[].bg` and `.rot` from `on`. Those out of sight are neither laid out nor painted: there are some
   * hundred of them, and a phone would stumble over that at every change.
   */
  .row {
    content-visibility: auto;
    contain-intrinsic-height: auto 52px;
    border-radius: 18px;
    background: transparent;
    transition: background-color var(--dur, 220ms);
  }

  .row.on {
    background: var(--surface2);
  }

  .m-list .row {
    contain-intrinsic-height: auto 56px;
    transition: none;
  }

  .toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 8px 12px 8px 16px;
    border-radius: 18px;
    text-align: left;
    transition: background-color var(--dur, 220ms);
  }

  /* Inside: the list cuts off what is over its edge */
  .toggle:focus-visible {
    outline-offset: calc(-1 * var(--ring-w));
  }

  .toggle:hover {
    background: var(--hov);
  }

  .m-list .toggle {
    gap: 10px;
    min-height: 56px;
    padding: 8px 8px 8px 12px;
    transition: none;
  }

  .m-list .toggle:hover {
    background: none;
  }

  .m-list .toggle:active {
    background: var(--hov);
  }

  .pkg {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    column-gap: 8px;
  }

  .m-list .pkg {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    gap: 2px;
  }

  .name {
    font-size: 14.5px;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .m-list .name {
    font-size: 15px;
  }

  .ver {
    font-size: 12.5px;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  /* SPDX tag, truncated with ellipsis (line height of the pill, not 1). */
  .tag {
    flex-shrink: 0;
    max-width: 220px;
    height: 26px;
    padding: 0 10px;
    border-radius: 9999px;
    background: var(--sunken);
    display: block;
    font-size: 12px;
    font-weight: 800;
    line-height: 26px;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m-list .tag {
    max-width: 140px;
  }

  .chev {
    display: grid;
    font-size: 17px;
    color: var(--dim);
    transform: none;
    transition: transform var(--dur, 220ms);
  }

  .row.on .chev {
    transform: rotate(180deg);
  }

  .m-list .chev {
    transition: none;
  }

  .detail {
    padding: 0 12px 14px 16px;
  }

  .m-list .detail {
    padding: 0 10px 12px 12px;
  }

  /* Full SPDX expression, not truncated; wraps. */
  .expr {
    display: flex;
    flex-wrap: wrap;
    column-gap: 6px;
    font-size: 13.5px;
    line-height: 1.5;
  }

  .m-list .expr {
    font-size: 14px;
  }

  .expr-label {
    color: var(--mfg);
  }

  .expr-value {
    min-width: 0;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .site {
    margin-top: 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 13px 0 11px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 13px;
    font-weight: 700;
    color: var(--fg);
    text-decoration: none;
  }

  .site:hover {
    text-decoration: none;
  }

  .site :global(svg) {
    font-size: 15px;
    color: var(--mfg);
  }

  .m-list .site {
    height: 44px;
    padding: 0 16px 0 14px;
    font-size: 14px;
  }

  .text {
    margin: 10px 0 0;
    max-height: 260px;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 14px 16px;
    border-radius: 14px;
    background: var(--surface);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.6;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }

  /* At its ends the finger goes on scrolling the packages. Its lines are too short for the texts' indents. */
  .m-list .text {
    max-height: 240px;
    overscroll-behavior: auto;
    padding: 12px 14px;
    font-size: 11.5px;
    white-space: pre-line;
  }

  .no-text {
    margin-top: 10px;
    font-size: 13.5px;
    color: var(--mfg);
  }

  .m-list .no-text {
    font-size: 14px;
  }

  /* Too low for a list under the head and the search: everything scrolls, the license texts with it. */
  @media (max-height: 419px) {
    .room {
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: none;
    }

    .all {
      display: block;
      height: auto;
    }

    .scroll {
      overflow: visible;
    }

    .m-top {
      position: static;
    }

    .m-list,
    .m-list :is(.toggle, .site, .text, .act) {
      scroll-margin-top: 8px;
    }

    .text,
    .m-list .text {
      max-height: none;
    }
  }
</style>
