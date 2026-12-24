<!--
  A menu of a settings row (canvas "Settings › Account", `pick()`): a pill
  with the chosen value and the selector icon; its list opens under it
  (listbox) – or above it (`up`: the last menu of a dialog, which then does
  not grow). The chosen option takes the focus; arrows, Home and End move,
  Enter or a click picks, Escape closes back to the button, Tab closes, and so
  does a click or the focus beside it – on another menu too, so only one is
  open. A dialog laid over the page leaves it open.
  Disabled (`disabled`) the button is flat, an outline without the selector
  icon, and `aria-disabled`: its value stays legible, since it still says what
  applies (the time zone while it is automatic); it keeps the focus but opens
  nothing; an open list closes, and the focus returns from it to the button. A
  value that changes nothing (`muted`: "Unchanged" of the selection's app
  access) is muted on the button.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { beside } from '../../beside.ts';
  import Icon from '../Icon.svelte';

  interface Option {
    value: string;
    label: string;
    sub?: string | undefined;
  }

  interface Props {
    id: string;
    /** Id of the row's label. */
    labelledby: string;
    options: Option[];
    value: string;
    isMobile: boolean;
    /** Across the whole row (the phone). */
    wide?: boolean | undefined;
    disabled?: boolean | undefined;
    /** The list opens above the button. */
    up?: boolean | undefined;
    /** The value changes nothing ("Unchanged"): muted on the button. */
    muted?: boolean | undefined;
    onchange: (value: string) => void;
  }

  let {
    id,
    labelledby,
    options,
    value,
    isMobile,
    wide = false,
    disabled = false,
    up = false,
    muted = false,
    onchange,
  }: Props = $props();

  let open = $state(false);
  let root = $state<HTMLElement | undefined>();
  let button = $state<HTMLButtonElement | undefined>();
  let list = $state<HTMLElement | undefined>();
  const current = $derived(options.find((o) => o.value === value) ?? options[0]);

  function items(): HTMLElement[] {
    return [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  }

  // Disabled while its list is open (the setting was switched off elsewhere): the list goes. The focus goes
  // back to the button if it sits in the list – it would fall to the page with it; elsewhere it stays.
  $effect(() => {
    if (!disabled) return;
    untrack(() => {
      if (open && list?.contains(document.activeElement)) button?.focus();
      open = false;
    });
  });

  function toggle() {
    if (disabled) return;
    open = !open;
    if (open)
      queueMicrotask(() => {
        const all = items();
        const chosen = all.find((o) => o.getAttribute('aria-selected') === 'true') ?? all[0];
        chosen?.focus({ preventScroll: true });
        // Scrolled only as far as the option needs it: on focus alone a browser centres one that is out of the list's
        // view, and the page with it, until the row itself is gone. Measured where the list comes to rest, not at the
        // start of its animation (smaller and lower), which then begins.
        if (list) list.style.animation = 'none';
        chosen?.scrollIntoView?.({ block: 'nearest' });
        if (list) list.style.animation = '';
      });
  }

  function close() {
    open = false;
    button?.focus();
  }

  /** A click, the context menu or the focus beside the menu closes its list. */
  function leave(event: Event) {
    if (beside(root, event.target)) open = false;
  }

  /**
   * While a press moves the focus: that alone does not close the list, only what the press comes to, its click or the
   * context menu. An open list at the end of the page makes it longer, so closing sooner would move the page under the
   * pointer, and the click would miss its control or reach another one.
   */
  let pressing = false;

  function press() {
    pressing = true;
    // The focus moves right with the press. Its release is nothing to wait for: the page may never hear of it (a drag,
    // the context menu).
    setTimeout(() => (pressing = false));
  }

  function keydown(event: KeyboardEvent) {
    if (!open) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const n = all.length;
    let to: number | null = null;
    // From the list itself (no option focused): Down to the first, Up to the last.
    if (event.key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % n;
    else if (event.key === 'ArrowUp') to = at < 0 ? n - 1 : (at - 1 + n) % n;
    else if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = n - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    } else if (event.key === 'Tab') open = false;
    if (to === null) return;
    event.preventDefault();
    all[to]?.focus();
  }
</script>

<svelte:document
  onmousedowncapture={press}
  onclickcapture={leave}
  oncontextmenucapture={leave}
  onfocusin={(event: FocusEvent) => {
    if (!pressing) leave(event);
  }}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={root} class="pick" class:wide class:up onkeydown={keydown}>
  <button
    bind:this={button}
    id="{id}-b"
    type="button"
    class="btn"
    class:open
    class:mob={isMobile}
    class:off={disabled}
    class:muted
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-labelledby="{labelledby} {id}-v"
    aria-disabled={disabled ? 'true' : undefined}
    onclick={toggle}
  >
    <span id="{id}-v" class="val">{current?.label}</span><span class="sel" aria-hidden="true">
      <Icon name="ti-selector" />
    </span>
  </button>
  {#if open}
    <div bind:this={list} class="list" role="listbox" aria-labelledby={labelledby} tabindex="-1">
      {#each options as o (o.value)}
        <button
          type="button"
          class="opt"
          class:on={o.value === value}
          role="option"
          aria-selected={o.value === value}
          onclick={() => {
            if (o.value !== value) onchange(o.value);
            close();
          }}
        >
          <span class="otext">
            <span class="olbl">{o.label}</span>{#if o.sub}<span class="osub">{o.sub}</span>{/if}
          </span>
          <span class="check" aria-hidden="true">
            {#if o.value === value}<Icon name="ti-check" />{/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .pick {
    position: relative;
    flex-shrink: 0;
    display: flex;
    min-width: 0;
  }

  .pick.wide {
    flex: 1 1 auto;
  }

  .btn {
    flex: 1;
    min-width: 0;
    max-width: 100%;
    height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px 0 18px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 14px;
    font-weight: 700;
    transition:
      box-shadow 220ms,
      background-color 220ms,
      color 220ms;
  }

  .btn.mob {
    background: var(--surface2);
    box-shadow: none;
  }

  .btn.open {
    box-shadow:
      0 0 0 2px var(--acc),
      var(--sh1);
  }

  .btn.off {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--bd);
    color: var(--mfg);
    cursor: default;
  }

  /* Hidden, not gone: the button keeps its width while it is locked. */
  .off .sel {
    visibility: hidden;
  }

  @media (hover: hover) {
    .btn:not(.off):hover {
      background: var(--sunken);
    }
  }

  .val {
    flex: 1;
    min-width: 0;
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .muted .val {
    color: var(--mfg);
  }

  .sel {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--mfg);
    font-size: 17px;
  }

  .list {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    z-index: 60;
    min-width: 100%;
    width: max-content;
    max-width: min(360px, calc(100vw - 48px));
    max-height: 330px;
    overflow-y: auto;
    scrollbar-width: none;
    padding: 6px;
    border-radius: 22px;
    background: var(--pop);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    transform-origin: top right;
    animation: suPop 240ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .up .list {
    top: auto;
    bottom: calc(100% + 8px);
    transform-origin: bottom right;
  }

  .opt {
    width: 100%;
    min-height: 46px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px 6px 14px;
    border-radius: 16px;
    text-align: left;
  }

  .opt.on,
  .opt:hover,
  .opt:focus-visible {
    background: var(--hov);
  }

  .otext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .olbl {
    font-size: 14.5px;
    font-weight: 600;
  }

  .on .olbl {
    font-weight: 800;
  }

  .osub {
    font-size: 12.5px;
    color: var(--mfg);
  }

  .check {
    width: 17px;
    height: 17px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    color: var(--deep);
    font-size: 17px;
  }

  @keyframes suPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
</style>
