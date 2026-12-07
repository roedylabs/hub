<!--
  The apps menu of the header (desktop): "Apps" over a grid of three columns,
  Roedy Hub first (its logo, marked as the current app: `aria-current="true"`,
  not "page", since the menu shows on every page of the hub), then the apps
  the user can open – of an app with entries its entries in its place – each
  with its icon and name; an offline app is pale. The
  hub's item runs `goHome`, an app's opens its address in this tab.

  Menu pattern (WAI-ARIA APG): the first item takes the focus when the menu
  opens; ←/→ move by one item, ↑/↓ by a row, Home/End go to the ends; Tab
  closes it (`close`), Escape is the header's (focus back to the button).

  Taken over from Roedy Mail (`apps/web/src/lib/components/AppsMenu.svelte`),
  in the design of the hub's home page (canvas "Startseite").
-->
<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import Logo from './Logo.svelte';
  import { texts } from '../i18n.ts';
  import type { LogoValues } from '../logo.ts';
  import type { AppsMenuItem } from '../shell.ts';
  import { plainClick } from '../links.ts';

  const t = texts({
    en: { title: 'Apps', offline: 'Offline' },
    de: { title: 'Apps', offline: 'Offline' },
  });

  interface Props {
    id: string;
    appName: string;
    logo: LogoValues;
    apps: AppsMenuItem[];
    homeHref: string;
    goHome?: (() => void) | undefined;
    close: () => void;
  }

  let { id, appName, logo, apps, homeHref, goHome, close }: Props = $props();
  const uid = $props.id();

  const COLUMNS = 3;

  /** Focus on the first item when the menu opens; arrow keys move between the items. */
  const menu: Attachment<HTMLElement> = (node) => {
    const items = () => [...node.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    items()[0]?.focus();
    function onkeydown(event: KeyboardEvent) {
      if (event.key === 'Tab') {
        close();
        return;
      }
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const last = all.length - 1;
      const to =
        event.key === 'ArrowRight'
          ? Math.min(last, at + 1)
          : event.key === 'ArrowLeft'
            ? Math.max(0, at - 1)
            : event.key === 'ArrowDown'
              ? Math.min(last, at + COLUMNS)
              : event.key === 'ArrowUp'
                ? Math.max(0, at - COLUMNS)
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? last
                    : null;
      if (to === null) return;
      event.preventDefault();
      all[to]?.focus();
    }
    node.addEventListener('keydown', onkeydown);
    return () => node.removeEventListener('keydown', onkeydown);
  };

  function home() {
    close();
    goHome?.();
  }
</script>

<div class="pop" data-pop="1" {id}>
  <div class="title" id="{uid}-title">{t.title()}</div>
  <div class="grid" role="menu" aria-labelledby="{uid}-title" tabindex="-1" {@attach menu}>
    <a
      class="item hub"
      role="menuitem"
      tabindex="-1"
      href={homeHref}
      aria-current="true"
      onclick={plainClick(goHome && home)}
    >
      <span class="tile hub-tile" aria-hidden="true"><Logo {logo} /></span>
      <span class="name">{appName}</span>
    </a>
    {#each apps as app (app.key)}
      <!-- eslint-disable svelte/no-navigation-without-resolve -- the app's own path, outside the hub's routes -->
      <a
        class="item"
        class:offline={app.offline}
        role="menuitem"
        tabindex="-1"
        href={app.url}
        aria-describedby={app.offline ? `${uid}-off` : undefined}
      >
        <span class="tile" aria-hidden="true"><img src={app.icon} alt="" width="44" height="44" /></span>
        <span class="name">{app.name}</span>
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {/each}
  </div>
  <span class="sr-only" id="{uid}-off">{t.offline()}</span>
</div>

<style>
  .pop {
    position: absolute;
    right: -6px;
    top: calc(100% + 14px);
    z-index: 60;
    width: 300px;
    max-width: calc(100vw - 24px);
    border-radius: 28px;
    background: var(--pop);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    padding: 18px;
    transform-origin: top right;
    animation: snPop 260ms cubic-bezier(0.2, 1.2, 0.3, 1);
    cursor: default;
  }

  .title {
    font-family: var(--font-serif);
    font-size: 18px;
    padding: 0 4px 14px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    outline: none;
  }

  .item {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    border-radius: 20px;
    padding: 14px 4px 12px;
    color: inherit;
    text-decoration: none;
    transition:
      background-color var(--dur, 220ms),
      transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .item[aria-current='true'] {
    background: var(--surface2);
  }

  @media (hover: hover) {
    .item:hover {
      background: var(--hov);
      transform: translateY(-2px);
    }

    .item[aria-current='true']:hover {
      background: var(--sunken);
    }
  }

  .item:active {
    transform: scale(0.985);
  }

  .tile {
    width: 44px;
    height: 44px;
    border-radius: 15px;
    overflow: hidden;
    display: grid;
    place-items: center;
    background: var(--surface2);
    box-shadow: var(--sh1);
  }

  .tile img {
    display: block;
    width: 100%;
    height: 100%;
  }

  .hub-tile {
    background: var(--logo-bg, var(--acc));
    color: var(--logo-ink, var(--accink));
    transform: rotate(calc(var(--logo-tilt, 1) * -4deg));
  }

  .offline .tile {
    filter: saturate(0.15);
    opacity: 0.6;
  }

  .name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    font-weight: 700;
  }
</style>
