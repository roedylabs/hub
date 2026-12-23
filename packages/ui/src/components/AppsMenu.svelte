<!--
  The apps menu, the same in every Roedy app (decided on 2026-12-09): on the
  desktop the popover under the header's button, on the phone the content of
  a sheet (`isMobile`). "Apps" over the hub's entries – Start (the home page),
  Account and, for administrators, Admin, each with its logo (`AppIcon`) and
  by its short name without "Roedy", the same in every language –, a line,
  then the apps the user can open – of an app with entries
  its entries in its place – each with its icon on a neutral plate and its
  name; an offline app is pale. Three columns. The entry that is open is
  marked (`aria-current="page"`), it alone is tilted (2026-12-10),
  and only closes the menu, the focus back on its button (`dismiss`); the
  others run their navigation (`goHome`, `openAccount`, `openAdmin`; without
  one the browser follows the link), an app opens its address in this tab.
  Where none of the entries is open (`current: null`, "Access denied") none is
  marked and each one navigates.

  The popover follows the menu pattern (WAI-ARIA APG): the first item takes
  the focus when the menu opens; ←/→ move by one item, ↑/↓ by a row (across
  the line too), Home/End go to the ends; Tab closes it (`close`), Escape is
  the header's (focus back to the button). In the sheet, a dialog of its own,
  they are plain links, larger for the finger and none tilted, and the open
  entry lets the sheet glide down (`sheetClose`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/AppsMenu.svelte`),
  in the design of the hub's home page (canvas "Startseite").
-->
<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import AppIcon from './AppIcon.svelte';
  import { texts } from '../i18n.ts';
  import type { AppsMenuItem, HubEntryKey } from '../shell.ts';
  import { sheetClose } from '../sheet-close.ts';
  import { plainClick } from '../links.ts';

  const t = texts({
    // The entries' names are names: Start, Account and Admin in German too.
    en: { title: 'Apps', offline: 'Offline', start: 'Start', account: 'Account', admin: 'Admin' },
    de: { title: 'Apps', offline: 'Offline', start: 'Start', account: 'Account', admin: 'Admin' },
  });

  interface Props {
    /** The popover's id, for its button's `aria-controls`; the sheet needs none. */
    id?: string | undefined;
    /** The phone: the content of a sheet (`Sheet`) instead of the popover. */
    isMobile?: boolean | undefined;
    apps: AppsMenuItem[];
    /** The hub's entry that is open: marked, and it only closes the menu; `null` where none of them is. */
    current: HubEntryKey | null;
    homeHref: string;
    goHome?: (() => void) | undefined;
    /** Account: its first page (Profile). */
    accountHref: string;
    openAccount?: (() => void) | undefined;
    /** Administration: its first page; `null` without administrator rights. */
    adminHref: string | null;
    openAdmin?: (() => void) | undefined;
    close: () => void;
    /** Closes the menu and puts the focus back on its button: the open entry leads nowhere, the focus would be lost. */
    dismiss: () => void;
  }

  let props: Props = $props();
  const uid = $props.id();
  const phone = $derived(!!props.isMobile);
  /** In a sheet: how it closes as by its backdrop, gliding down first; the focus goes back by itself. */
  const glide = sheetClose();

  const COLUMNS = 3;

  /** The hub's entries in their order, with where they lead and their navigation. */
  const hub = $derived(
    [
      { key: 'home' as const, name: t.start(), href: props.homeHref, open: props.goHome },
      { key: 'account' as const, name: t.account(), href: props.accountHref, open: props.openAccount },
      ...(props.adminHref
        ? [{ key: 'admin' as const, name: t.admin(), href: props.adminHref, open: props.openAdmin }]
        : []),
    ].map(({ open, ...entry }) => {
      const current = entry.key === props.current;
      // The open entry only closes the menu (focus back on its button); another one closes it and runs its navigation.
      const run = current
        ? (glide ?? props.dismiss)
        : open &&
          (() => {
            props.close();
            open();
          });
      return { ...entry, current, onclick: plainClick(run) };
    }),
  );

  /**
   * The item a row above or below `index` in the same column, the rows counted per grid (the hub's entries, then the
   * apps, each in rows of three); beyond the ends the first or last item.
   */
  function vertical(sizes: number[], index: number, step: 1 | -1): number {
    const rows: { start: number; length: number }[] = [];
    let start = 0;
    for (const size of sizes) {
      for (let at = 0; at < size; at += COLUMNS) rows.push({ start: start + at, length: Math.min(COLUMNS, size - at) });
      start += size;
    }
    const row = rows.findIndex((r) => index >= r.start && index < r.start + r.length);
    const from = rows[row];
    const to = rows[row + step];
    if (!from || !to) return step === 1 ? start - 1 : 0;
    return to.start + Math.min(index - from.start, to.length - 1);
  }

  /** The popover: focus on the first item when the menu opens; arrow keys move between the items. */
  const menu: Attachment<HTMLElement> = (node) => {
    const items = () => [...node.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const sizes = () => [...node.querySelectorAll<HTMLElement>('.grid')].map((g) => g.childElementCount);
    items()[0]?.focus();
    function onkeydown(event: KeyboardEvent) {
      if (event.key === 'Tab') {
        props.close();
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
              ? vertical(sizes(), at, 1)
              : event.key === 'ArrowUp'
                ? vertical(sizes(), at, -1)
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
</script>

{#snippet entries()}
  <div class="grid" role={phone ? undefined : 'none'}>
    {#each hub as entry (entry.key)}
      <a
        class="item"
        role={phone ? undefined : 'menuitem'}
        tabindex={phone ? undefined : -1}
        href={entry.href}
        aria-current={entry.current ? 'page' : undefined}
        onclick={entry.onclick}
      >
        <span class="tile" aria-hidden="true">
          <AppIcon app={entry.key === 'home' ? 'start' : entry.key} fill />
        </span>
        <span class="name">{entry.name}</span>
      </a>
    {/each}
  </div>
  {#if props.apps.length > 0}
    <div class="sep" role="separator"></div>
    <div class="grid" role={phone ? undefined : 'none'}>
      {#each props.apps as app (app.key)}
        <!-- eslint-disable svelte/no-navigation-without-resolve -- the app's own path, outside the hub's routes -->
        <a
          class="item"
          class:offline={app.offline}
          role={phone ? undefined : 'menuitem'}
          tabindex={phone ? undefined : -1}
          href={app.url}
          aria-describedby={app.offline ? `${uid}-off` : undefined}
        >
          <span class="tile" aria-hidden="true">
            <img src={app.icon} alt="" width={phone ? 48 : 44} height={phone ? 48 : 44} />
          </span>
          <span class="name">{app.name}</span>
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {/each}
    </div>
  {/if}
{/snippet}

<div class={phone ? 'phone' : 'pop'} data-pop={phone ? undefined : '1'} id={props.id}>
  <div class="title" id="{uid}-title">{t.title()}</div>
  {#if phone}
    {@render entries()}
  {:else}
    <div class="menu" role="menu" aria-labelledby="{uid}-title" tabindex="-1" {@attach menu}>
      {@render entries()}
    </div>
  {/if}
  {#if props.apps.some((app) => app.offline)}<span id="{uid}-off" hidden>{t.offline()}</span>{/if}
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

  .phone .title {
    padding: 4px 10px 14px;
    font-size: 20px;
    line-height: 1.3;
  }

  .menu {
    outline: none;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  /* The line between the hub's entries and the apps */
  .sep {
    height: 1.5px;
    margin: 10px 6px;
    border-radius: 2px;
    background: var(--bd);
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

  .phone .item {
    border-radius: 22px;
    padding: 16px 4px 14px;
  }

  .item[aria-current='page'] {
    background: var(--surface2);
  }

  @media (hover: hover) {
    .pop .item:hover {
      background: var(--hov);
      transform: translateY(-2px);
    }

    .pop .item[aria-current='page']:hover {
      background: var(--sunken);
    }
  }

  .pop .item:active {
    transform: scale(0.985);
  }

  .phone .item:active {
    transform: scale(0.98);
  }

  .tile {
    width: 44px;
    height: 44px;
    border-radius: 15px;
    overflow: hidden;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--fg);
    box-shadow: var(--sh1);
  }

  .phone .tile {
    width: 48px;
    height: 48px;
    border-radius: var(--radius-plate);
  }

  .tile img {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* The hub's entries: the logo fills its tile (`AppIcon`), here without the plate's edge */
  .tile :global(.app-icon) {
    box-shadow: none;
  }

  /* Only the open entry is tilted, as its plate in the header; in the sheet its ground alone marks it */
  .pop [aria-current='page'] .tile {
    transform: rotate(-4deg);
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

  .phone .name {
    font-size: 13px;
  }
</style>
