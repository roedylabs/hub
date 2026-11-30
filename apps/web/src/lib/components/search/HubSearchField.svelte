<!--
  The search across apps in the desktop header (canvas "Startseite"): a 50 px
  pill with the magnifier, "Clear" while there is text and the scope button
  ("Search in: …", a dot while one app is chosen) at its end. Focus opens the
  popover under it (`SearchBody`); the field is a combobox over its listbox.
  A press outside closes it; "/" anywhere focuses the field (the layout).
  Flow and values in `#lib/search.svelte.ts`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { Icon, ui } from '@roedy/ui';
  import SearchBody from './SearchBody.svelte';
  import { fitQuery, searchKey, searchValues, type HubSearch, type SearchRow } from '#lib/search.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { myApps } from '#lib/state/my-apps.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  let { s, input = $bindable() }: { s: HubSearch; input?: HTMLInputElement | undefined } = $props();

  const uid = $props.id();
  const listId = `${uid}-list`;
  const idBase = `${uid}-o`;
  let box: HTMLDivElement | undefined = $state();

  const v = $derived(searchValues(s, { apps: myApps.apps, isAdmin: session.isAdmin, lang: prefs.lang }));

  // A list that arrives (or changes) after the text was typed: the search follows it.
  $effect(() => {
    void myApps.apps;
    untrack(() => s.appsChanged());
  });

  function openPop() {
    if (!s.open) {
      ui.closeMenu();
      s.loadRecent();
      void myApps.load();
    }
    s.open = true;
  }

  /** The field shows what the search keeps: at the limit only what fits of the typed text. */
  function onInput(event: Event & { currentTarget: HTMLInputElement }) {
    const field = event.currentTarget;
    const { q, caret } = fitQuery(s.q, field.value, field.selectionStart);
    s.setQuery(q);
    if (field.value !== q) {
      field.value = q;
      if (caret !== null) field.setSelectionRange(caret, caret);
    }
  }

  function activate(row: SearchRow, event: MouseEvent) {
    if (row.kind === 'recent') {
      event.preventDefault();
      s.setQuery(row.text);
      input?.focus();
      return;
    }
    s.remember();
    if (row.kind === 'page' && row.route) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      s.close();
      void goto(resolve(row.route));
    }
  }

  function onDown(event: PointerEvent) {
    if (s.open && box && event.target instanceof Node && !box.contains(event.target)) s.close();
  }
</script>

<svelte:document onpointerdown={onDown} />

<div class="field" bind:this={box} data-pop="1">
  <span class="mag" aria-hidden="true"><Icon name="ti-search" /></span>
  <input
    bind:this={input}
    type="search"
    autocomplete="off"
    spellcheck="false"
    role="combobox"
    aria-autocomplete="list"
    aria-controls={listId}
    aria-expanded={s.open}
    aria-activedescendant={s.open && v.active >= 0 ? `${idBase}-${v.active}` : undefined}
    aria-label={m.search_label()}
    aria-keyshortcuts="/"
    placeholder={m.search_placeholder({ app: session.appName })}
    class:has-q={!!s.q}
    value={s.q}
    oninput={onInput}
    onfocus={openPop}
    onclick={openPop}
    onkeydown={(e) => searchKey(e, s, v, idBase, false)}
  />
  {#if s.q}
    <button
      type="button"
      class="clear"
      aria-label={m.search_clear()}
      title={m.search_clear()}
      onclick={() => {
        s.clear();
        input?.focus();
      }}
    >
      <Icon name="ti-x" />
    </button>
    <span class="divider" aria-hidden="true"></span>
  {/if}
  <button
    type="button"
    class="scope"
    class:on={v.scoped || s.open}
    aria-label={v.scopeLabel}
    aria-expanded={s.open}
    title={m.search_scope_title()}
    onclick={() => {
      openPop();
      input?.focus();
    }}
  >
    <Icon name="ti-adjustments-horizontal" />
    {#if v.scoped}<span class="dot" aria-hidden="true"></span>{/if}
  </button>

  {#if s.open}
    <div class="pop no-scrollbar">
      <SearchBody
        {v}
        {listId}
        {idBase}
        pickScope={(key: string) => {
          s.setScope(key);
          input?.focus();
        }}
        {activate}
        hover={(row: SearchRow) => {
          if (s.idx !== row.n) s.idx = row.n;
        }}
        forget={(text: string) => s.forget(text)}
      />
    </div>
  {:else}
    <!-- The combobox's listbox, empty while closed -->
    <div id={listId} role="listbox" aria-label={m.search_label()} hidden></div>
  {/if}
</div>

<style>
  .field {
    position: relative;
    width: 100%;
    display: flex;
    align-items: center;
  }

  .mag {
    position: absolute;
    left: 20px;
    display: grid;
    font-size: 19px;
    color: var(--mfg);
    pointer-events: none;
  }

  input {
    width: 100%;
    height: 50px;
    border-radius: 9999px;
    border: 1px solid var(--bd);
    outline: none;
    padding: 0 52px 0 52px;
    font: inherit;
    font-size: 15px;
    color: var(--fg);
    background: var(--surface);
    box-shadow: var(--sh1);
    transition:
      box-shadow var(--dur, 220ms),
      border-color var(--dur, 220ms);
    -webkit-appearance: none;
    appearance: none;
  }

  input.has-q {
    padding-right: 96px;
  }

  input::placeholder {
    color: var(--mfg);
    opacity: 1;
  }

  input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  input:focus {
    border-color: var(--acc);
    box-shadow:
      0 0 0 5px var(--accsoft),
      var(--sh1);
  }

  .clear,
  .scope {
    position: absolute;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .clear {
    right: 54px;
    width: 34px;
    height: 34px;
    font-size: 17px;
  }

  .divider {
    position: absolute;
    right: 49px;
    width: 1px;
    height: 22px;
    background: var(--bd);
    pointer-events: none;
  }

  .scope {
    right: 6px;
    width: 38px;
    height: 38px;
    font-size: 19px;
  }

  .scope.on {
    background: var(--accsoft);
    color: var(--deep);
  }

  @media (hover: hover) {
    .clear:hover,
    .scope:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .dot {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 12px;
    height: 12px;
    border-radius: 9999px;
    background: var(--acc);
    box-shadow: 0 0 0 2.5px var(--surface);
  }

  .pop {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 10px);
    z-index: 60;
    max-height: min(640px, calc(100dvh - 120px));
    overflow-y: auto;
    border-radius: 26px;
    background: var(--pop);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    padding: 10px;
    transform-origin: top center;
    animation: snPop 260ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }
</style>
