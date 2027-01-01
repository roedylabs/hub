<!--
  Header of the shell: on the desktop the brand (`brand`) – the logo of the
  app, or of its entry that is open, on its tilted plate and the name, which
  alone names it: a link with `href`, otherwise a button. The hub's are
  "Roedy Start" (a button, to the top of the home page), "Roedy Account" and
  "Roedy Admin" (links, to their first pages; entries of the hub as Mail,
  Calendar and Contacts are entries of the webmail, decided on 2026-12-09)
  and, where none of them is open, "Roedy Hub" (a button, to the home page).
  In a frame with a sidebar (`toggleSidebar`) the brand stands after ≡, which
  folds the sidebar or lays it over the page (`aria-expanded`,
  `aria-controls`, "[" as its shortcut); the search in the middle (`search`),
  the toolbar in one pill (`tools` first – the frame's notification bell –,
  the gear only where the open app has settings (`settingsHref`), the apps
  menu with the app's own `entries` first) and the avatar with its online dot
  and the account menu below it; on mobile the brand, `tools` in a bordered
  circle and the avatar, which opens the account menu as a sheet. Account and
  apps menu come as popovers and follow the disclosure and the menu button
  pattern: toggle with `aria-expanded`, Escape in the popup puts focus back on
  the toggle before the layout closes it; the focus going on from it closes it.
  On the smallest desktop the search has too little room beside the brand's
  name: there it is the plate alone, the name its tooltip and for screen
  readers. On the desktop it makes way for a field of the page that is typed
  into where the window is too low for both, as on a phone held sideways with
  its keyboard (`makeWay`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/Header.svelte`),
  its sidebar toggle included (`data-sb-toggle`: the sidebar finds it by
  that), in the design of the hub's home page (canvas "Startseite") and of its
  entries (canvas "Account", "Administration").
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { makeWay } from '../actions/make-way.ts';
  import { tooltip } from '../actions/tooltip.svelte.ts';
  import { beside } from '../beside.ts';
  import AppIcon from './AppIcon.svelte';
  import AppsMenu from './AppsMenu.svelte';
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';
  import { plainClick } from '../links.ts';
  import type { HeaderActions, HeaderValues } from '../shell.ts';
  import { ui } from '../state/ui.svelte.ts';

  const t = texts({
    en: {
      settings: 'Settings',
      apps: 'Apps',
      expand: 'Expand sidebar',
      collapse: 'Collapse sidebar',
    },
    de: {
      settings: 'Einstellungen',
      apps: 'Apps',
      expand: 'Seitenleiste ausklappen',
      collapse: 'Seitenleiste einklappen',
    },
  });

  interface Props extends HeaderValues, HeaderActions {
    /** Popover of the account menu while it is open, with its `id` for the avatar's `aria-controls`. */
    accountPop?: Snippet<[string]>;
    /** Further buttons, first in the toolbar (mobile: before the avatar). */
    tools?: Snippet;
    /** Desktop: the search between the brand and the toolbar. */
    search?: Snippet;
  }

  let props: Props = $props();
  const uid = $props.id();
  const accountId = `${uid}-account`;
  const appsId = `${uid}-apps`;
  let appsButton = $state<HTMLButtonElement>();
  /** The brand without its name in sight: beside it the search had hardly room for what is typed. */
  const plateOnly = $derived(!!props.search && ui.isSmallDesktop);

  /**
   * Escape in an open popup: focus first back to its toggle, then the
   * layout closes the popup – otherwise focus would fall to `body` with it.
   */
  const escapeToTrigger: Attachment<HTMLElement> = (anchor) => {
    function onkeydown(event: KeyboardEvent) {
      const trigger = anchor.querySelector<HTMLElement>(':scope > button');
      const from = event.target;
      if (event.key !== 'Escape' || !trigger || !(from instanceof Node) || !anchor.contains(from) || from === trigger)
        return;
      trigger.focus();
    }
    anchor.addEventListener('keydown', onkeydown);
    return () => anchor.removeEventListener('keydown', onkeydown);
  };

  /**
   * The focus goes on from an open popup and its toggle to something else on the page (Tab): the popup closes, else it
   * would stay beside the next menu and over what has the focus. Not when it goes nowhere, as with another window.
   */
  function leave(event: FocusEvent & { currentTarget: HTMLElement }, toggle: (() => void) | undefined) {
    if (beside(event.currentTarget, event.relatedTarget)) toggle?.();
  }
</script>

<!-- Initials as decoration, name only for screen readers: it then contains what is visible (WCAG 2.5.3). The dot is decoration. -->
{#snippet avatarText()}
  {#if props.avatarPhoto}<img class="photo" src={props.avatarPhoto} alt="" />{:else}<span aria-hidden="true">
      {props.initials}
    </span>{/if}<span class="sr-only">{props.userName}</span><span class="online" aria-hidden="true"></span>
{/snippet}

<!--
  The brand (canvas "Roedy Hub", the header of startseite, konto-* and verwaltung-*): its plate – the logo, which is
  decoration – with its name. With an address a link, otherwise a button, as Start's to the top of its page.
-->
{#snippet brand(size: 'desk' | 'mobile')}
  {#if props.brand.href}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the app resolves its brand's address itself -->
    <a
      class={['brand', size, { 'plate-only': plateOnly }]}
      href={props.brand.href}
      onclick={plainClick(props.brand.open)}
      {@attach tooltip(() => (plateOnly ? props.brand.name : undefined))}
    >
      {@render plate()}
    </a>
  {:else}
    <button
      type="button"
      class={['brand', size, { 'plate-only': plateOnly }]}
      onclick={props.brand.open}
      {@attach tooltip(() => (plateOnly ? props.brand.name : undefined))}
    >
      {@render plate()}
    </button>
  {/if}
{/snippet}

{#snippet plate()}
  <span class="logo plate"><AppIcon logo={props.brand.logo} fill /></span>
  <span class={['name', { 'sr-only': plateOnly }]}>{props.brand.name}</span>
{/snippet}

{#if !props.isMobile}
  <header class={['desk', { tablet: props.isTablet }]} {@attach makeWay}>
    <div class="start">
      {#if props.toggleSidebar}
        {const sidebarName = $derived(props.sidebarExpanded ? t.collapse() : t.expand())}
        <button
          type="button"
          class="sb-toggle"
          data-sb-toggle
          onclick={props.toggleSidebar}
          aria-expanded={!!props.sidebarExpanded}
          aria-controls={props.sidebarId}
          aria-keyshortcuts="["
          aria-label={sidebarName}
          {@attach tooltip(() => sidebarName)}
        >
          <Icon name="ti-menu-2" />
        </button>
      {/if}
      {@render brand('desk')}
    </div>

    {#if props.search}<div class="middle">{@render props.search()}</div>{/if}

    <div class="end">
      <div class="tools">
        {@render props.tools?.()}
        {#if props.settingsHref}
          <a
            class={['tool', { on: props.settingsOn }]}
            href={props.settingsHref}
            onclick={plainClick(props.openSettingsBtn)}
            aria-label={t.settings()}
            aria-current={props.settingsOn ? 'page' : undefined}
            aria-keyshortcuts=","
            {@attach tooltip(() => t.settings())}
          >
            <Icon name="ti-settings" />
          </a>
        {/if}
        {#if props.apps}
          <div
            class="anchor"
            {@attach escapeToTrigger}
            onfocusout={(event) => {
              if (props.appsOpen) leave(event, props.toggleApps);
            }}
          >
            <button
              type="button"
              class={['tool', { on: props.appsOpen }]}
              data-pop="1"
              bind:this={appsButton}
              onclick={props.toggleApps}
              aria-label={t.apps()}
              aria-haspopup="menu"
              aria-expanded={!!props.appsOpen}
              aria-controls={props.appsOpen ? appsId : undefined}
              {@attach tooltip(() => t.apps())}
            >
              <Icon name="ti-grid-dots" />
            </button>
            {#if props.appsOpen}
              <AppsMenu
                id={appsId}
                entries={props.entries}
                apps={props.apps}
                close={() => props.toggleApps?.()}
                dismiss={() => {
                  // Focus first, as with Escape: it would fall to `body` with the menu.
                  appsButton?.focus();
                  props.toggleApps?.();
                }}
              />
            {/if}
          </div>
        {/if}
      </div>
      <div
        class="anchor"
        {@attach escapeToTrigger}
        onfocusout={(event) => {
          if (props.accountOpen) leave(event, props.toggleAccount);
        }}
      >
        <button
          type="button"
          class={['avatar', { ring: props.accountOpen }]}
          style:background={props.avatarSoft}
          style:color={props.avatarSoftFg}
          data-pop="1"
          onclick={props.toggleAccount}
          aria-expanded={props.accountOpen}
          aria-controls={props.accountOpen ? accountId : undefined}
          {@attach tooltip(() => props.userName)}
        >
          {@render avatarText()}
        </button>
        {#if props.accountOpen}{@render props.accountPop?.(accountId)}{/if}
      </div>
    </div>
  </header>
{:else}
  <header class="mobile">
    {@render brand('mobile')}
    {#if props.tools}<span class="m-tools">{@render props.tools()}</span>{/if}
    <button
      type="button"
      class="avatar mobile-avatar"
      style:background={props.avatarSoft}
      style:color={props.avatarSoftFg}
      data-pop="1"
      aria-haspopup="dialog"
      onclick={props.openAccountSheet}
    >
      {@render avatarText()}
    </button>
  </header>
{/if}

<style>
  header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }

  /* The header's sizes: on `header` alone, the brand's own `desk` and `mobile` must not take them (as on the canvas) */
  header.desk {
    position: relative;
    z-index: 40;
    height: 76px;
    gap: 16px;
    padding: 0 20px 0 16px;
  }

  /* Made way: no height of its own, and still within reach of the keyboard, which brings it back */
  header.desk:global([data-away]) {
    height: 0;
    overflow: hidden;
  }

  header.mobile {
    height: 60px;
    gap: 8px;
    padding: 0 14px 0 16px;
  }

  .start {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: max-content;
  }

  /* ≡ of the sidebar: round, in the muted ink as the toolbar's buttons, 44 px in every width (Roedy Mail's toggle) */
  .sb-toggle {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 21px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  @media (hover: hover) {
    .sb-toggle:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .sb-toggle:active {
    background: var(--hov);
  }

  /* The search: up to 640 px between brand and toolbar */
  .middle {
    position: relative;
    flex: 0 1 640px;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .brand {
    display: flex;
    align-items: center;
    min-width: 0;
    text-align: left;
  }

  .brand.desk {
    gap: 12px;
    padding: 4px 14px 4px 4px;
    border-radius: 9999px;
    transition: background-color var(--dur, 220ms);
  }

  @media (hover: hover) {
    .brand.desk:hover {
      background: var(--hov);
    }
  }

  .brand.desk:active {
    background: var(--hov);
  }

  .brand.plate-only {
    padding-right: 4px;
  }

  .brand.mobile {
    flex: 1;
    gap: 11px;
  }

  .logo {
    overflow: hidden;
    width: 40px;
    height: 40px;
    border-radius: 14px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .brand.mobile .logo {
    width: 38px;
    height: 38px;
    border-radius: 13px;
  }

  /* The brand as a link: the header's ink, no underline (the page's links have both) */
  a.brand,
  a.brand:hover {
    color: inherit;
    text-decoration: none;
  }

  /* The brand's plate: its logo fills it (`AppIcon`), tilted as every plate */
  .plate {
    transform: rotate(-4deg);
  }

  .name {
    font-family: var(--font-serif);
    font-size: 21px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brand.mobile .name {
    font-size: 20px;
  }

  .end {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    border-radius: 9999px;
    background: var(--surface);
    border: 1px solid var(--bd);
    box-shadow: var(--sh1);
  }

  .anchor {
    position: relative;
  }

  .tool {
    text-decoration: none;
    width: 40px;
    height: 40px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  /* Tablet: larger touch targets in the toolbar */
  .tablet .tool {
    width: 44px;
    height: 44px;
  }

  .tool.on {
    background: var(--accsoft);
    color: var(--deep);
  }

  /*
   * Hover after `.on`: an active button also shows `--hov` and `--fg`. Only with
   * a pointer, so that it does not stick after a tap and hide the active state.
   */
  @media (hover: hover) {
    .tool:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  /* Pressed, by a finger too */
  .tool:active {
    background: var(--hov);
  }

  .avatar {
    position: relative;
    width: 46px;
    height: 46px;
    flex-shrink: 0;
    border-radius: 9999px;
    background: var(--accsoft);
    color: var(--deep);
    display: grid;
    place-items: center;
    font-size: 14px;
    font-weight: 800;
    transition:
      box-shadow var(--dur, 220ms),
      transform var(--dur, 220ms);
  }

  @media (hover: hover) {
    .desk .avatar:hover {
      transform: scale(1.05);
    }
  }

  .photo {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-fit: cover;
    display: block;
  }

  /* "Online": always with the ring of the canvas, never the status on its own */
  .online {
    position: absolute;
    right: 1px;
    bottom: 1px;
    width: 12px;
    height: 12px;
    border-radius: 9999px;
    background: var(--online);
    border: 2.5px solid var(--cnv);
  }

  .mobile-avatar .online {
    right: 0;
    bottom: 0;
  }

  .avatar.ring {
    box-shadow:
      0 0 0 4px var(--cnv),
      0 0 0 6px var(--acc);
  }

  .mobile-avatar {
    width: 44px;
    height: 44px;
  }

  /* Mobile: the bell in a bordered circle that keeps its look under the open sheet, its count on the corner */
  .m-tools {
    display: flex;
    flex-shrink: 0;
  }

  .m-tools :global(roedy-notification-bell::part(button)) {
    width: 44px;
    height: 44px;
    background: var(--surface);
    border: 1px solid var(--bd);
    box-shadow: var(--sh1);
    color: var(--mfg);
  }

  .m-tools :global(roedy-notification-bell::part(badge)) {
    top: -3px;
    right: -3px;
    box-shadow: 0 0 0 2.5px var(--cnv);
    animation: none;
  }
</style>
