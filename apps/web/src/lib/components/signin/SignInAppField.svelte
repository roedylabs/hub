<!--
  Sign-in, code step: "Authenticator app", which of the account's apps the
  code comes from (canvas "Sign-in", board "Multi-factor authentication").
  Several apps: a button with the chosen app (its name and when it was last
  used, both part of the button's name after the label: what is visible is
  in the name, WCAG 2.5.3) that opens a menu (listbox) under the field, the
  chosen app ticked;
  opening focuses it, ↑/↓ move round, Home and End jump to the ends, Enter
  (or a click) chooses, Escape closes back to the button, Tab or a click
  elsewhere closes it. One app: the app as a fixed value. Locked (a running
  lock): disabled and faded like the boxes; while a code is checked the
  menu does not open. When the app was last used keeps to one line; with
  little room (`ui.isTight`) it takes a second one.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { Icon, ui } from '@roedy/ui';

  /** An app as the field shows it: its name and when it was last used. */
  export interface AppOption {
    id: string;
    name: string;
    sub: string;
  }

  interface Props {
    label: string;
    apps: readonly AppOption[];
    /** The chosen app (otherwise the first). */
    appId: string;
    onpick: (id: string) => void;
    locked?: boolean | undefined;
    busy?: boolean | undefined;
    /** Narrow layout: lower, a thin ring and no shadow (as the code boxes). */
    mobile?: boolean | undefined;
    /** The menu's button (several apps). */
    button?: HTMLButtonElement | undefined;
  }

  let {
    label,
    apps,
    appId,
    onpick,
    locked = false,
    busy = false,
    mobile = false,
    button = $bindable(),
  }: Props = $props();

  const current = $derived(apps.find((a) => a.id === appId) ?? apps[0]);
  let open = $state(false);
  let list: HTMLElement | undefined = $state();

  // A lock closes the menu.
  $effect(() => {
    if (locked) open = false;
  });

  const options = () => [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];

  function focusOption(i: number) {
    const el = options()[i];
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'nearest' });
  }

  /** Opens the menu with the focus on the chosen app. */
  async function openMenu() {
    if (locked || busy) return;
    open = true;
    await tick();
    focusOption(
      Math.max(
        0,
        apps.findIndex((a) => a.id === current?.id),
      ),
    );
  }

  /** Closes the menu; `back`: the focus returns to the button. */
  function closeMenu(back: boolean) {
    open = false;
    if (back) button?.focus({ preventScroll: true });
  }

  function pick(id: string) {
    open = false;
    onpick(id);
  }

  const MOVES = ['ArrowDown', 'ArrowUp', 'Home', 'End'];

  /** Keys of the button and the menu: arrows open it, then move round; Escape closes back to the button. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      open = false;
      return;
    }
    if (!MOVES.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (!open) {
      void openMenu();
      return;
    }
    const opts = options();
    const n = opts.length;
    const at = opts.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    focusOption(event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : at < 0 ? 0 : (at + step + n) % n);
  }

  /** The focus left the field (a click elsewhere, Tab): the menu closes. */
  function onfocusout(event: FocusEvent) {
    const to = event.relatedTarget;
    if (open && !(to instanceof Node && (event.currentTarget as HTMLElement).contains(to))) open = false;
  }
</script>

<div
  class="fld"
  class:mobile
  class:tight={ui.isTight}
  style:--app-h={mobile ? '52px' : '58px'}
  style:--app-op={locked ? 0.45 : 1}
>
  <span id="si-app-l" class="lbl">{label}</span>
  {#if apps.length > 1}
    <div class="pop" class:open {onfocusout}>
      <button
        bind:this={button}
        id="si-app"
        type="button"
        class="pick"
        class:open
        aria-haspopup="listbox"
        aria-expanded={open ? 'true' : 'false'}
        aria-labelledby="si-app-l si-app-v si-app-s"
        aria-disabled={busy ? 'true' : undefined}
        disabled={locked}
        onclick={() => (open ? closeMenu(true) : void openMenu())}
        {onkeydown}
      >
        <span class="tile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
        <span class="text">
          <span id="si-app-v" class="name">{current?.name}</span>
          <span id="si-app-s" class="sub">{current?.sub}</span>
        </span>
        <span class="sel" aria-hidden="true"><Icon name="ti-selector" /></span>
      </button>
      {#if open}
        <!-- A click on the menu keeps the focus where it is (the option's click chooses). -->
        <div
          bind:this={list}
          class="list"
          role="listbox"
          aria-labelledby="si-app-l"
          tabindex="-1"
          {onkeydown}
          onmousedown={(e) => e.preventDefault()}
        >
          {#each apps as app, i (app.id)}
            {@const on = app.id === current?.id}
            <button
              id="si-app-o-{i}"
              type="button"
              class="opt"
              class:on
              role="option"
              tabindex="-1"
              aria-selected={on ? 'true' : 'false'}
              onclick={() => pick(app.id)}
            >
              <span class="otile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
              <span class="text">
                <span class="oname">{app.name}</span>
                <span class="osub">{app.sub}</span>
              </span>
              <span class="check" aria-hidden="true">
                {#if on}<Icon name="ti-check" />{/if}
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {:else if current}
    <div class="one" role="group" aria-labelledby="si-app-l">
      <span class="tile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
      <span class="text">
        <span class="name">{current.name}</span>
        <span class="sub">{current.sub}</span>
      </span>
    </div>
  {/if}
</div>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .lbl {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  /* Over the code boxes while open */
  .pop {
    position: relative;
    z-index: 1;
    display: flex;
  }

  .pop.open {
    z-index: 30;
  }

  /* The field: fill --fbg, border --fbd like the code boxes; open with the surface, --deep and the accent ring */
  .pick,
  .one {
    flex: 1;
    min-width: 0;
    height: var(--app-h);
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 14px 0 10px;
    border-radius: 16px;
    text-align: left;
    opacity: var(--app-op);
  }

  .pick {
    border: 1.5px solid var(--fbd);
    background: var(--fbg);
    box-shadow: var(--sh1);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 300ms,
      opacity 220ms;
  }

  .mobile .pick {
    box-shadow: none;
  }

  .pick.open {
    background: var(--surface);
    border-color: var(--deep);
    box-shadow:
      0 0 0 4px var(--accsoft),
      var(--sh1);
  }

  .mobile .pick.open {
    box-shadow: 0 0 0 3px var(--accsoft);
  }

  .pick:disabled,
  .pick[aria-disabled='true'] {
    cursor: default;
  }

  /* A mouse lifts the border to --deep (not while open) */
  :global([data-input='mouse']) .pick:not(:disabled):not(.open):hover {
    border-color: var(--deep);
  }

  /* One app: a fixed value on the sunken fill */
  .one {
    background: var(--sunken);
    transition:
      background-color 300ms,
      opacity 220ms;
  }

  .tile,
  .otile {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    background: var(--accsoft);
    color: var(--deep);
  }

  /* The app's tile, tilted like the hero tile */
  .tile {
    width: 36px;
    height: 36px;
    border-radius: 12px;
    font-size: 19px;
    transform: rotate(-6deg);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .name {
    font-size: 15px;
    font-weight: 800;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sub,
  .osub {
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--mfg);
  }

  .sub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tight :is(.pick, .one) {
    height: auto;
    min-height: var(--app-h);
    padding-block: 4px;
  }

  .tight .sub {
    white-space: normal;
  }

  .sel {
    display: inline-flex;
    flex-shrink: 0;
    font-size: 18px;
    color: var(--mfg);
  }

  /* The menu under the field, as wide as the field */
  .list {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 8px);
    z-index: 60;
    max-height: 300px;
    overflow-y: auto;
    scrollbar-width: none;
    padding: 6px;
    border-radius: 22px;
    background: var(--pop);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    transform-origin: top left;
    animation: suPop 240ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .list::-webkit-scrollbar {
    display: none;
  }

  .list:focus {
    outline: none;
  }

  .opt {
    width: 100%;
    min-height: 54px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px 6px 10px;
    border-radius: 16px;
    text-align: left;
    background: transparent;
    transition: background-color 160ms;
  }

  .opt:focus-visible {
    outline-offset: calc(-1 * var(--ring-w));
  }

  .opt.on {
    background: var(--accsoft);
  }

  :global([data-input='mouse']) .opt:hover {
    background: var(--hov);
  }

  .otile {
    width: 32px;
    height: 32px;
    border-radius: 11px;
    font-size: 17px;
  }

  .oname {
    font-size: 14.5px;
    font-weight: 700;
    line-height: 1.3;
  }

  .opt.on .oname {
    font-weight: 800;
  }

  .opt.on .osub {
    color: var(--softmfg);
  }

  .check {
    width: 17px;
    height: 17px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    font-size: 17px;
    color: var(--deep);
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
