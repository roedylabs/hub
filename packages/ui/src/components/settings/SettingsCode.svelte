<!--
  The code of a second step in a settings editor (canvas "Settings ›
  Account", `codeFld()`): two fields side by side – "Authenticator app", which
  app the code comes from (several: a menu, preselected the app used last,
  each option saying when it was used; one: the app as a fixed value), and
  the code as six boxes in two halves, as on the sign-in page. A click or the
  focus beside the menu closes it, a dialog laid over the page leaves it open.
  The real input lies invisibly on the boxes (paste, autofill "one-time-code",
  the phone's keyboard); the box being typed into lifts with the accent ring
  and a blinking caret, an error colours every box. A wrong code names the app.
  Without apps only the code: the code of an app being added, or when the
  apps could not be loaded (the server then checks it against every app).
  An app's name and what it says about its last use keep to one line each; with
  little room (`ui.isTight`) the latter takes a second one.
-->
<script lang="ts">
  import { closeOnOutside } from '../../beside.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import Icon from '../Icon.svelte';
  import type { SettingsCodeApp as CodeApp } from '../../settings-frame.ts';

  interface Props {
    /** Base of the ids (`<id>` the code, `<id>-app` the app). */
    id: string;
    codeLabel: string;
    /** The apps the code can come from, with the field's label, the app chosen and its change; none: only the code. */
    appLabel?: string | undefined;
    apps?: CodeApp[] | undefined;
    appId?: string | undefined;
    onapp?: ((id: string) => void) | undefined;
    value: string;
    oninput: (value: string) => void;
    error?: string | null | undefined;
    onenter?: (() => void) | undefined;
    focus?: boolean | undefined;
    isMobile: boolean;
  }

  let {
    id,
    codeLabel,
    appLabel = '',
    apps = [],
    appId = '',
    onapp,
    value,
    oninput,
    error = null,
    onenter,
    focus = false,
    isMobile,
  }: Props = $props();

  const current = $derived(apps.find((a) => a.id === appId) ?? apps[0]);
  const many = $derived(apps.length > 1);
  let open = $state(false);
  let focused = $state(false);
  let button = $state<HTMLButtonElement | undefined>();
  let list = $state<HTMLElement | undefined>();
  let input = $state<HTMLInputElement | undefined>();

  $effect(() => {
    if (focus && input) input.focus();
  });

  const digits = $derived(value.replace(/\D/g, '').slice(0, 6));
  const at = $derived(Math.min(digits.length, 5));
  const boxes = $derived(
    // With all six digits the last box keeps the focus ring.
    Array.from({ length: 6 }, (_, i) => ({
      d: digits[i] ?? '',
      cur: focused && i === at && (!digits[i] || digits.length === 6),
    })),
  );

  function toggle() {
    open = !open;
    if (open)
      queueMicrotask(() => {
        const options = [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
        (options.find((o) => o.getAttribute('aria-selected') === 'true') ?? options[0])?.focus();
      });
  }

  function close() {
    open = false;
    button?.focus();
  }

  function pick(app: CodeApp) {
    onapp?.(app.id);
    close();
  }

  function listKey(event: KeyboardEvent) {
    const options = [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const i = options.indexOf(document.activeElement as HTMLElement);
    const n = options.length;
    let to: number | null = null;
    if (event.key === 'ArrowDown') to = (i + 1) % n;
    else if (event.key === 'ArrowUp') to = (i - 1 + n) % n;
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
    options[to]?.focus();
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.isComposing && onenter) {
      event.preventDefault();
      onenter();
    }
  }
</script>

<!-- Without apps just the code. -->
{#if apps.length}
  <div class="field" class:mob={isMobile} class:tight={ui.isTight}>
    <div class="top"><span class="lbl" id="{id}-app-l">{appLabel}</span></div>
    {#if many}
      <div class="pick" {@attach closeOnOutside(() => (open = false))}>
        <button
          bind:this={button}
          id="{id}-app"
          type="button"
          class="app sel"
          class:open
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-describedby="{id}-app-l"
          onclick={toggle}
        >
          <span class="atile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
          <span class="atext">
            <span id="{id}-app-v" class="aname">{current?.name}</span><span id="{id}-app-s" class="asub">
              {current?.sub}
            </span>
          </span>
          <span class="chev" aria-hidden="true"><Icon name="ti-selector" /></span>
        </button>
        {#if open}
          <div
            bind:this={list}
            class="list"
            role="listbox"
            aria-labelledby="{id}-app-l"
            tabindex="-1"
            onkeydown={listKey}
          >
            {#each apps as app (app.id)}
              <button
                type="button"
                class="opt"
                class:on={app.id === appId}
                role="option"
                aria-selected={app.id === appId}
                onclick={() => pick(app)}
              >
                <span class="otile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
                <span class="atext"><span class="oname">{app.name}</span><span class="asub">{app.sub}</span></span>
                <span class="check" aria-hidden="true">
                  {#if app.id === appId}<Icon name="ti-check" />{/if}
                </span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <div id="{id}-app" class="app one" aria-labelledby="{id}-app-l {id}-app" role="group">
        <span class="atile" aria-hidden="true"><Icon name="ti-device-mobile" /></span>
        <span class="atext"><span class="aname">{current?.name}</span><span class="asub">{current?.sub}</span></span>
      </div>
    {/if}
  </div>
{/if}

<div class="field" class:mob={isMobile}>
  <div class="top"><label for={id}>{codeLabel}</label></div>
  <div class="boxes-wrap">
    <div class="boxes" aria-hidden="true">
      {#each boxes as b, i (i)}
        {#if i === 3}<span class="dash"></span>{/if}
        <span class="box" class:cur={b.cur} class:has={!!b.d} class:err={!!error}>
          {#if b.d}<span class="d">{b.d}</span>{:else if b.cur}<span class="caret"></span>{/if}
        </span>
      {/each}
    </div>
    <input
      bind:this={input}
      {id}
      type="text"
      value={digits}
      oninput={(e) => {
        // Digits only, at most six: a pasted "123 456" keeps all of them, typed letters leave nothing behind.
        const clean = e.currentTarget.value.replace(/\D/g, '').slice(0, 6);
        e.currentTarget.value = clean;
        oninput(clean);
      }}
      onkeydown={keydown}
      onfocus={() => (focused = true)}
      onblur={() => (focused = false)}
      autocomplete="one-time-code"
      inputmode="numeric"
      spellcheck="false"
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? `${id}-e` : undefined}
    />
  </div>
  {#if error}
    <span id="{id}-e" class="msg" role="alert"><Icon name="ti-x" /><span>{error}</span></span>
  {/if}
</div>

<style>
  .field {
    position: relative;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .top {
    display: flex;
    padding: 0 4px;
  }

  .lbl,
  label {
    font-size: 13.5px;
    font-weight: 700;
  }

  .pick {
    position: relative;
    display: flex;
  }

  .app {
    flex: 1;
    min-width: 0;
    height: 54px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px 0 9px;
    border-radius: 16px;
    text-align: left;
  }

  .app.sel {
    padding-right: 12px;
    border: 1.5px solid var(--bdhi);
    background: var(--surface);
    transition:
      border-color 220ms,
      box-shadow 220ms;
  }

  .mob .app.sel {
    background: var(--surface2);
  }

  .app.sel.open {
    border-color: var(--deep);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  /* Its own height in the field's column: `flex: 1` (for a menu's row) would shrink it to its content where nothing
     stretches the field (the phone's single column). */
  .app.one {
    flex: none;
    background: var(--sunken);
  }

  .atile,
  .otile {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    background: var(--accsoft);
    color: var(--deep);
  }

  .atile {
    width: 36px;
    height: 36px;
    border-radius: 12px;
    font-size: 19px;
    transform: rotate(-6deg);
  }

  .otile {
    width: 32px;
    height: 32px;
    border-radius: 11px;
    font-size: 17px;
  }

  .atext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .aname {
    font-size: 15px;
    font-weight: 800;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .asub {
    font-size: 12.5px;
    line-height: 1.3;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tight .app {
    height: auto;
    min-height: 54px;
    padding-block: 5px;
  }

  .tight :is(.aname, .asub) {
    white-space: normal;
  }

  .chev {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--mfg);
    font-size: 18px;
  }

  .list {
    position: absolute;
    left: 0;
    top: calc(100% + 8px);
    z-index: 60;
    min-width: 100%;
    width: max-content;
    max-width: min(340px, calc(var(--window-w) - 48px));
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

  .opt {
    width: 100%;
    min-height: 50px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px 6px 10px;
    border-radius: 16px;
    text-align: left;
  }

  .opt.on {
    background: var(--hov);
  }

  .opt:hover,
  .opt:focus-visible {
    background: var(--hov);
    outline-offset: calc(-1 * var(--ring-w));
  }

  .oname {
    font-size: 14.5px;
    font-weight: 600;
  }

  .opt.on .oname {
    font-weight: 800;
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

  .boxes-wrap {
    position: relative;
    display: flex;
    align-items: center;
    max-width: 380px;
  }

  .boxes {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr)) auto repeat(3, minmax(0, 1fr));
    align-items: center;
    gap: 6px;
  }

  .dash {
    width: 12px;
    height: 3px;
    border-radius: 2px;
    background: var(--dim);
  }

  .box {
    min-width: 0;
    height: 54px;
    border-radius: 14px;
    background: var(--surface);
    border: 1.5px solid var(--bdhi);
    display: grid;
    place-items: center;
    font-family: var(--font-mono);
    font-size: 20px;
    font-weight: 700;
    transition:
      transform 220ms,
      box-shadow 220ms,
      border-color 220ms;
  }

  .mob .box {
    background: var(--surface2);
  }

  .box.has,
  .box.cur {
    border-color: var(--deep);
  }

  .box.cur {
    background: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .field:not(.mob) .box.cur {
    transform: translateY(-2px);
  }

  .box.err {
    border-color: var(--errfg);
  }

  .d {
    animation: suPop 260ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .caret {
    width: 2px;
    height: 22px;
    border-radius: 2px;
    background: var(--deep);
    animation: suBlink 1s step-end infinite;
  }

  .boxes-wrap input {
    position: absolute;
    inset: 0;
    height: 100%;
    width: 100%;
    opacity: 0;
    border: 0;
    padding: 0;
    caret-color: transparent;
    cursor: text;
  }

  .msg {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    color: var(--errfg);
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .msg :global(svg) {
    font-size: 16px;
    flex-shrink: 0;
    margin-top: 1px;
    stroke-width: 2.6;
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

  @keyframes suBlink {
    50% {
      opacity: 0;
    }
  }
</style>
