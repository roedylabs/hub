<!--
  Header of the shell: on the desktop the entry that is open (`entry`; decided
  on 2026-12-09, Account and Administration are entries of the hub as Mail,
  Calendar and Contacts are entries of the webmail) – Start's plate and name
  (its logo on honey and "Roedy Start", to the top of the home page; an entry
  of its own since 2026-12-22), Account's (its logo on orchid and "Roedy
  Account", to `accountHref`) or Administration's (its logo on lavender and
  "Roedy Admin", to `adminHref`; the logos since 2026-12-11, `AppIcon`), each
  plate tilted, the link named by the entry alone; where none is open
  (`null`) the brand, the hub's logo and the product's name, "Roedy Hub", to
  the home page –, in a frame with a
  sidebar (`toggleSidebar`) after ≡, which folds the sidebar or lays it over
  the page (`aria-expanded`, `aria-controls`, "[" as its shortcut); the search
  in the middle (`search`), the toolbar in one pill (`tools` first – the
  frame's notification bell –, the gear only where the open app has settings
  (`settingsHref`), the apps menu) and the avatar with its online dot
  and the account menu below it; on mobile Start's plate and name (or the
  brand), `tools` in a bordered
  circle and the avatar, which opens the account menu as a sheet. Account and
  apps menu come as popovers and follow the disclosure and the menu button
  pattern: toggle with `aria-expanded`, Escape in the popup puts focus back on
  the toggle before the layout closes it; the focus going on from it closes it.

  Taken over from Roedy Mail (`apps/web/src/lib/components/Header.svelte`),
  its sidebar toggle included (`data-sb-toggle`: the sidebar finds it by
  that), in the design of the hub's home page (canvas "Startseite") and of its
  entries (canvas "Account", "Administration").
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { tooltip } from '../actions/tooltip.ts';
  import { beside } from '../beside.ts';
  import AppIcon from './AppIcon.svelte';
  import AppsMenu from './AppsMenu.svelte';
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';
  import { plainClick } from '../links.ts';
  import type { HeaderActions, HeaderValues } from '../shell.ts';

  const t = texts({
    en: {
      settings: 'Settings',
      apps: 'Apps',
      expand: 'Expand sidebar',
      collapse: 'Collapse sidebar',
      start: 'Roedy Start',
      account: 'Roedy Account',
      admin: 'Roedy Admin',
    },
    de: {
      settings: 'Einstellungen',
      apps: 'Apps',
      expand: 'Seitenleiste ausklappen',
      collapse: 'Seitenleiste einklappen',
      start: 'Roedy Start',
      account: 'Roedy Account',
      admin: 'Roedy Admin',
    },
  });

  interface Props extends HeaderValues, HeaderActions {
    /** Popover of the account menu while it is open, with its `id` for the avatar's `aria-controls`. */
    accountPop?: Snippet<[string]>;
    /** Further buttons, first in the toolbar (mobile: before the avatar). */
    tools?: Snippet;
    /** Desktop: the search between the brand and the toolbar. */
    search?: Snippet;
    /** Address of the home page (the apps menu's Start). */
    homeHref?: string;
  }

  let props: Props = $props();
  const uid = $props.id();
  const accountId = `${uid}-account`;
  const appsId = `${uid}-apps`;
  let appsButton = $state<HTMLButtonElement>();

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
  The entry that is open (canvas "Roedy Hub", the header of startseite, konto-* and verwaltung-*): its plate – its
  logo, which is decoration – with its name, Account's and Administration's a link named by the entry alone. Start's
  leads to the top of its page, a button as the brand's, which stands where none of the entries is open (`null`: the
  administration is not the user's).
-->
{#snippet entry()}
  {#if props.entry === 'account'}
    <a class="brand desk" href={props.accountHref} onclick={plainClick(props.openAccount)}>
      <span class="logo plate"><AppIcon app="account" fill /></span>
      <span class="name">{t.account()}</span>
    </a>
  {:else if props.entry === 'admin' && props.adminHref}
    <a class="brand desk" href={props.adminHref} onclick={plainClick(props.openAdmin)}>
      <span class="logo plate"><AppIcon app="admin" fill /></span>
      <span class="name">{t.admin()}</span>
    </a>
  {:else}
    {@render home('desk')}
  {/if}
{/snippet}

{#snippet home(size: 'desk' | 'mobile')}
  {@const start = props.entry === undefined || props.entry === 'home'}
  <button type="button" class="brand {size}" onclick={props.goHome}>
    <span class="logo plate"><AppIcon app={start ? 'start' : 'hub'} fill /></span>
    <span class="name">{start ? t.start() : props.appName}</span>
  </button>
{/snippet}

{#if !props.isMobile}
  <header class="desk" class:tablet={props.isTablet}>
    <div class="start">
      {#if props.toggleSidebar}
        {@const sidebarName = props.sidebarExpanded ? t.collapse() : t.expand()}
        <button
          type="button"
          class="sb-toggle"
          data-sb-toggle
          onclick={props.toggleSidebar}
          aria-expanded={!!props.sidebarExpanded}
          aria-controls={props.sidebarId}
          aria-keyshortcuts="["
          aria-label={sidebarName}
          use:tooltip={sidebarName}
        >
          <Icon name="ti-menu-2" />
        </button>
      {/if}
      {@render entry()}
    </div>

    {#if props.search}<div class="middle">{@render props.search()}</div>{/if}

    <div class="end">
      <div class="tools">
        {@render props.tools?.()}
        {#if props.settingsHref}
          <a
            class="tool"
            class:on={props.settingsOn}
            href={props.settingsHref}
            onclick={plainClick(props.openSettingsBtn)}
            aria-label={t.settings()}
            aria-current={props.settingsOn ? 'page' : undefined}
            aria-keyshortcuts=","
            use:tooltip={t.settings()}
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
              class="tool"
              class:on={props.appsOpen}
              data-pop="1"
              bind:this={appsButton}
              onclick={props.toggleApps}
              aria-label={t.apps()}
              aria-haspopup="menu"
              aria-expanded={!!props.appsOpen}
              aria-controls={props.appsOpen ? appsId : undefined}
              use:tooltip={t.apps()}
            >
              <Icon name="ti-grid-dots" />
            </button>
            {#if props.appsOpen}
              <AppsMenu
                id={appsId}
                apps={props.apps}
                current={props.entry === undefined ? 'home' : props.entry}
                homeHref={props.homeHref ?? '/hub/start'}
                goHome={props.goHome}
                accountHref={props.accountHref}
                openAccount={props.openAccount}
                adminHref={props.adminHref}
                openAdmin={props.openAdmin}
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
          class="avatar"
          class:ring={props.accountOpen}
          style:background={props.avatarSoft}
          style:color={props.avatarSoftFg}
          data-pop="1"
          onclick={props.toggleAccount}
          aria-expanded={props.accountOpen}
          aria-controls={props.accountOpen ? accountId : undefined}
          use:tooltip={props.userName}
        >
          {@render avatarText()}
        </button>
        {#if props.accountOpen}{@render props.accountPop?.(accountId)}{/if}
      </div>
    </div>
  </header>
{:else}
  <header class="mobile">
    {@render home('mobile')}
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

  /* An entry's link: the header's ink, no underline (the page's links have both) */
  a.brand,
  a.brand:hover {
    color: inherit;
    text-decoration: none;
  }

  /* The brand's or an entry's plate: its logo fills it (`AppIcon`), tilted as every plate */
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
