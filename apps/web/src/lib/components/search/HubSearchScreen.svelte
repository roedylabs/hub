<!--
  The phone's search screen (canvas "Startseite", tab "Search"): it takes the
  place of header, page and tab bar. "Back" and the field at the top, then the
  same body as the desktop popover with larger rows and without the key
  hints; the keyboard comes up with the field, Enter opens the first hit.
  Flow and values in `#lib/search.svelte.ts`.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { Icon } from '@roedy/ui';
  import SearchBody from './SearchBody.svelte';
  import {
    escapeAround,
    fitQuery,
    openRow,
    searchKey,
    searchValues,
    type HubLinks,
    type HubSearch,
    type SearchRow,
  } from '#lib/search.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { myApps } from '#lib/state/my-apps.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  let {
    s,
    hub,
    go,
  }: {
    s: HubSearch;
    hub: HubLinks;
    /** Opens an address of the hub in place. */
    go: (href: string) => void;
  } = $props();

  const uid = $props.id();
  const listId = `${uid}-list`;
  const idBase = `${uid}-o`;
  let input: HTMLInputElement | undefined = $state();

  const v = $derived(searchValues(s, { apps: myApps.apps, hub, lang: prefs.lang }));

  // Apps that arrive (or change) after the text was typed, or another role: the search follows.
  $effect(() => {
    void myApps.apps;
    void session.isAdmin;
    untrack(() => s.accessChanged());
  });

  // Once, as it opens: the account read again, as after a change in another tab, must not take the focus back here.
  onMount(() => {
    s.loadRecent();
    void myApps.load();
    input?.focus();
  });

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

  const focus = () => input?.focus();
  const close = () => s.closeScreen();
</script>

<!-- The screen is the page while it is open (in the layout's `main`), with its own heading. -->
<div class="screen" {@attach escapeAround(s, () => input, close)}>
  <h1 class="sr-only">{m.search_label()}</h1>
  <div class="bar">
    <button type="button" class="back" aria-label={m.search_back()} onclick={close}>
      <Icon name="ti-arrow-left" />
    </button>
    <div class="wrap">
      <input
        bind:this={input}
        type="search"
        autocomplete="off"
        spellcheck="false"
        role="combobox"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded="true"
        aria-activedescendant={v.active >= 0 ? `${idBase}-${v.active}` : undefined}
        aria-label={m.search_label()}
        placeholder={v.placeholder}
        enterkeyhint="search"
        class={{ 'has-q': !!s.q }}
        value={s.q}
        oninput={onInput}
        onkeydown={(e) => searchKey(e, s, v, idBase, true)}
      />
      {#if s.q}
        <button
          type="button"
          class="clear"
          aria-label={m.search_clear()}
          onclick={() => {
            s.clear();
            focus();
          }}
        >
          <Icon name="ti-x" />
        </button>
      {/if}
    </div>
  </div>
  <div class="scroll no-scrollbar">
    <SearchBody
      {v}
      mobile
      {listId}
      {idBase}
      pickScope={(key: string) => {
        s.setScope(key);
        focus();
      }}
      activate={(row: SearchRow, event: MouseEvent) => openRow(row, event, s, { focus, close, go })}
      hover={() => {}}
      forget={(text: string) => s.forget(text)}
    />
  </div>
</div>

<style>
  .screen {
    height: 100%;
    display: flex;
    flex-direction: column;
    animation: snFade 200ms ease-out;
  }

  .bar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px 8px 6px;
  }

  .back {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--fg);
    font-size: 22px;
  }

  /* Its ring over the glow of the field beside it */
  .back:focus-visible {
    z-index: 1;
  }

  .back:active {
    background: var(--hov);
  }

  .wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  input {
    width: 100%;
    height: 50px;
    border-radius: 9999px;
    border: 1.5px solid var(--deep);
    outline: none;
    padding: 0 20px;
    font: inherit;
    font-size: 16px;
    color: var(--fg);
    background: var(--surface);
    box-shadow:
      0 0 0 4px var(--accsoft),
      var(--sh1);
    -webkit-appearance: none;
    appearance: none;
  }

  input.has-q {
    padding-right: 48px;
  }

  input::placeholder {
    color: var(--mfg);
    opacity: 1;
  }

  /* The placeholder with the name of an app, which can be long: cut with an ellipsis */
  input:placeholder-shown {
    text-overflow: ellipsis;
  }

  input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  .clear {
    position: absolute;
    right: 6px;
    width: 38px;
    height: 38px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 18px;
  }

  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 10px 16px;
  }

  /* Room for the focus ring of the scopes at its top */
  .scroll:has(:global(:focus-visible)) {
    margin-top: -2px;
    padding-top: 2px;
  }
</style>
