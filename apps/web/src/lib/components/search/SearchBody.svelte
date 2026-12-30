<!--
  The body of the search across apps, the same in the desktop popover and on
  the phone's search screen (`mobile`): where it looks (scopes as radio
  chips, with the logo of the hub's entry or the app's icon), then the listbox
  – without text the recent searches or a hint, with text the groups (the
  hub's entries and the apps, the pages of the hub, of Account and of Admin,
  then each app's hits), "No results" or nothing while the apps still answer –
  and the apps that did not answer; on the desktop the key hints at the foot.
  Rows are options of the field's combobox (`aria-activedescendant`) and no
  tab stops; their ids are `<idBase>-<n>`. The scopes are one tab stop: the
  arrow keys move between them, Space or Enter chooses.
-->
<script lang="ts">
  import { AppIcon, Icon, radiogroup } from '@roedy/ui';
  import { LOGOS } from '#lib/brand.ts';
  import type { SearchRow, SearchView } from '#lib/search.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  let {
    v,
    mobile = false,
    listId,
    idBase,
    pickScope,
    activate,
    hover,
    forget,
  }: {
    v: SearchView;
    mobile?: boolean;
    listId: string;
    idBase: string;
    pickScope: (key: string) => void;
    /** A click on a row: `event` is the click, which a row that navigates itself may prevent. */
    activate: (row: SearchRow, event: MouseEvent) => void;
    hover: (row: SearchRow) => void;
    forget: (text: string) => void;
  } = $props();
</script>

{#snippet tile(r: SearchRow)}
  <span class="ico" class:quiet={r.kind === 'page'} aria-hidden="true">
    {#if r.logo}<AppIcon logo={LOGOS[r.logo]} fill />{:else if r.appIcon}<img
        src={r.appIcon}
        alt=""
        width="34"
        height="34"
      />{:else if r.initials}<span>{r.initials}</span>{:else if r.icon}<Icon name={r.icon} />{/if}
  </span>
{/snippet}

<div class="body" class:mobile>
  <div
    class="scopes"
    role="radiogroup"
    aria-label={m.search_scope_title()}
    {@attach radiogroup(() => ({ select: false }))}
  >
    {#each v.scopes as sc (sc.key)}
      <button
        type="button"
        class="chip"
        class:on={sc.on}
        class:has-ico={sc.logo || sc.icon}
        role="radio"
        aria-checked={sc.on}
        onclick={() => pickScope(sc.key)}
      >
        {#if sc.logo || sc.icon}<span class="chip-ico" aria-hidden="true">
            {#if sc.logo}<AppIcon logo={LOGOS[sc.logo]} fill />{:else}<img
                src={sc.icon}
                alt=""
                width="24"
                height="24"
              />{/if}
          </span>{/if}<span>{sc.label}</span>
      </button>
    {/each}
  </div>

  <!-- Only rows in the listbox; the hint and "No results" are outside it (an empty listbox is hidden). -->
  <div id={listId} role="listbox" aria-label={m.search_label()} class="list" hidden={!v.rows.length}>
    {#if v.idle}
      {#if v.recent.length}
        <div role="group" aria-labelledby="{idBase}-recent" class="group recents">
          <span id="{idBase}-recent" role="presentation" class="label">{m.search_recent()}</span>
          {#each v.recent as r (r.text)}
            <div role="presentation" class="recent-row">
              <a
                id="{idBase}-{r.n}"
                role="option"
                tabindex="-1"
                aria-selected={r.selected}
                class="opt recent"
                class:sel={r.selected}
                aria-keyshortcuts="Delete"
                href="#{idBase}"
                onclick={(e) => activate(r, e)}
                onpointermove={() => hover(r)}
              >
                <span class="hist" aria-hidden="true"><Icon name="ti-history" /></span><span class="ell">{r.text}</span>
              </a>
              <button
                type="button"
                class="forget"
                tabindex="-1"
                aria-hidden="true"
                aria-label={m.search_forget_one({ q: r.text })}
                title={mobile ? undefined : m.search_forget()}
                onclick={(e) => {
                  e.stopPropagation();
                  forget(r.text);
                }}
              >
                <Icon name="ti-x" />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    {/if}

    {#each v.groups as g (g.key)}
      <div role="group" aria-labelledby="{idBase}-g-{g.key}" class="group">
        <span id="{idBase}-g-{g.key}" role="presentation" class="label">
          <span>{g.title}</span>{#if g.more}<span class="more">{g.more}</span>{/if}
        </span>
        {#each g.rows as r (r.n)}
          <!-- eslint-disable svelte/no-navigation-without-resolve -- an app's own address, or one the layout resolved -->
          <a
            id="{idBase}-{r.n}"
            role="option"
            tabindex="-1"
            aria-selected={r.selected}
            aria-current={r.here ? 'page' : undefined}
            class="opt hit"
            class:sel={r.selected}
            href={r.href}
            onclick={(e) => activate(r, e)}
            onpointermove={() => hover(r)}
          >
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
            {@render tile(r)}
            <span class="text">
              <span class="title">{r.pre}<mark>{r.hit}</mark>{r.post}</span>
              {#if r.meta}<span class="meta">{r.meta}</span>{/if}
            </span>
            {#if !mobile && r.kind !== 'hit'}<span class="go" aria-hidden="true">
                <Icon name="ti-arrow-right" />
              </span>{/if}
          </a>
        {/each}
      </div>
    {/each}
  </div>
  {#if v.idle && !v.recent.length}<p class="idle">{m.search_idle()}</p>{/if}
  {#if v.none}
    <div role="presentation" class="none">
      <span class="none-tile" aria-hidden="true"><Icon name="ti-search-off" /></span>
      <span role="status" class="none-title">{v.noneTitle}</span>
      <span class="none-text">{v.noneText}</span>
    </div>
  {/if}

  {#if v.late}<p class="late" role="status">{v.late}</p>{/if}

  {#if !mobile}
    <!-- Key hints (keyboard only) -->
    <div class="keys" aria-hidden="true">
      <span><span class="kbd">↑</span><span class="kbd">↓</span>{m.search_key_move()}</span>
      <span><span class="kbd">Enter</span>{m.search_key_open()}</span>
      <span><span class="kbd">Esc</span>{m.search_key_close()}</span>
    </div>
  {/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
  }

  .scopes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 4px 10px;
  }

  .mobile .scopes {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  /* Room for the focus ring, which reaches up to 5 px out */
  .mobile .scopes:has(:focus-visible) {
    margin: -2px;
    padding: 6px 6px 12px;
  }

  /* The name of an app that is longer than the popover is wide takes more lines */
  .chip {
    flex-shrink: 0;
    max-width: 100%;
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 14px;
    border-radius: 9999px;
    border: 1px solid var(--bd);
    background: var(--surface);
    color: var(--fg);
    font-size: 13.5px;
    font-weight: 800;
    text-align: left;
    overflow-wrap: anywhere;
    transition:
      background-color var(--dur, 220ms),
      border-color var(--dur, 220ms),
      color var(--dur, 220ms),
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .chip.has-ico {
    padding-left: 6px;
  }

  .mobile .chip {
    max-width: none;
    height: 40px;
    padding: 0 15px 0 14px;
    font-size: 14px;
  }

  .mobile .chip.has-ico {
    padding-left: 6px;
  }

  .chip.on {
    background: var(--accsoft);
    border-color: color-mix(in oklab, var(--acc) 60%, transparent);
    color: var(--deep);
  }

  .chip:active {
    transform: scale(0.98);
  }

  .chip-ico {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    border-radius: 9px;
    overflow: hidden;
    display: grid;
  }

  .mobile .chip-ico {
    width: 26px;
    height: 26px;
  }

  .chip-ico img {
    width: 100%;
    height: 100%;
  }

  /* An entry's logo fills the chip's and the row's tile, as in the apps menu without the plate's edge */
  .chip-ico :global(.app-icon),
  .ico :global(.app-icon) {
    box-shadow: none;
  }

  .list,
  .group {
    display: flex;
    flex-direction: column;
  }

  .list[hidden] {
    display: none;
  }

  .group {
    padding-bottom: 4px;
  }

  .mobile .group {
    padding-bottom: 6px;
  }

  .label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px 6px;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .mobile .label {
    padding: 12px 12px 6px;
    font-size: 13px;
  }

  /* The recent searches close under the scopes, without a group's space below */
  .recents,
  .mobile .recents {
    padding-bottom: 0;
  }

  .recents .label {
    padding-top: 8px;
  }

  .mobile .recents .label {
    padding-top: 10px;
  }

  .more {
    font-weight: 600;
  }

  .recent-row {
    position: relative;
    display: flex;
    align-items: center;
  }

  .opt {
    color: inherit;
    text-decoration: none;
    border-radius: 16px;
    transition: background-color 160ms;
  }

  .opt.sel {
    background: var(--hov);
  }

  /* The phone's screen lies on the canvas: the marked row in --surface, so its detail keeps 4.5:1 */
  .mobile .opt.sel {
    background: var(--surface);
  }

  .recent {
    flex: 1;
    min-width: 0;
    height: 46px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 52px 0 12px;
    font-size: 14.5px;
    font-weight: 600;
  }

  .mobile .recent {
    height: 52px;
    gap: 14px;
    border-radius: 18px;
    font-size: 15.5px;
  }

  .hist {
    display: grid;
    font-size: 18px;
    color: var(--mfg);
  }

  .mobile .hist {
    font-size: 20px;
  }

  .ell {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .forget {
    position: absolute;
    right: 6px;
    width: 34px;
    height: 34px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 16px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .mobile .forget {
    right: 4px;
    width: 44px;
    height: 44px;
    font-size: 18px;
  }

  @media (hover: hover) {
    .forget:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .idle {
    margin: 0;
    padding: 10px 12px 12px;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .mobile .idle {
    padding: 12px;
    font-size: 14.5px;
  }

  .hit {
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px;
  }

  .mobile .hit {
    min-height: 58px;
    gap: 14px;
    border-radius: 18px;
  }

  .ico {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 12px;
    overflow: hidden;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--fg);
    font-size: 18px;
    font-weight: 800;
  }

  .ico > span {
    font-size: 12.5px;
  }

  .mobile .ico {
    width: 38px;
    height: 38px;
    border-radius: 13px;
    font-size: 19px;
  }

  .mobile .ico > span {
    font-size: 13px;
  }

  /* A page's symbol */
  .ico.quiet {
    color: var(--mfg);
  }

  .ico img {
    width: 100%;
    height: 100%;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .mobile .text {
    gap: 2px;
  }

  .title,
  .meta {
    overflow: hidden;
    line-height: 1.35;
  }

  .title {
    font-size: 14.5px;
    font-weight: 600;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mobile .title {
    font-size: 15.5px;
  }

  mark {
    background: none;
    color: inherit;
    font-weight: 800;
    text-decoration: underline;
    text-decoration-color: var(--acc);
    text-decoration-thickness: 2px;
    text-underline-offset: 3px;
  }

  /* What a hit says about itself takes a second line where it needs one */
  .meta {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    font-size: 13px;
    text-wrap: pretty;
    color: var(--mfg);
  }

  .mobile .meta {
    font-size: 13.5px;
  }

  .go {
    display: grid;
    font-size: 17px;
    color: var(--mfg);
  }

  .none {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 22px 16px 18px;
  }

  .mobile .none {
    padding: 40px 20px;
  }

  .none-tile {
    width: 48px;
    height: 48px;
    border-radius: 17px;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--mfg);
    font-size: 23px;
    transform: rotate(-6deg);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  .mobile .none-tile {
    width: 56px;
    height: 56px;
    border-radius: 19px;
    font-size: 26px;
  }

  .none-title {
    margin-top: 14px;
    font-size: 15px;
    font-weight: 800;
  }

  .mobile .none-title {
    margin-top: 16px;
    font-size: 16px;
  }

  .none-text {
    margin-top: 4px;
    font-size: 14px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .mobile .none-text {
    font-size: 14.5px;
  }

  .late {
    margin: 0;
    padding: 6px 12px 8px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    margin-top: 6px;
    padding: 10px 12px 4px;
    border-top: 1px solid var(--bd);
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .keys > span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .kbd {
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 7px;
    display: inline-grid;
    place-items: center;
    background: var(--surface2);
    box-shadow: inset 0 -1.5px 0 var(--bdhi);
    font-size: 11.5px;
    font-weight: 800;
    color: var(--fg);
  }
</style>
