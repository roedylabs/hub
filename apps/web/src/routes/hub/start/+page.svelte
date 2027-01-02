<!--
  Home page: greeting, the hint for administrators while apps wait for
  pairing, and the tiles (icon on its box, name, description, "Offline") – on
  the desktop a grid, on the phone two columns. The hub's entries Account and,
  for administrators, Admin come first and are there in every state; the
  signed-in user's apps follow. While these load, shimmering placeholders
  stand in their places; failed: the load card with "Try again"; none: the
  empty card, for administrators with "Manage apps". Without a connection "No
  connection" covers the page and loads it again once the hub answers. The
  layout puts it on the hub's panel, beside the sidebar on the desktop, over
  the tabs on the phone. Flow and values in `#lib/home.svelte.ts`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { AppIcon, Icon, keepFocus, LoadCard, NoConnection, plainClick, Reconnect, ui } from '@roedy/ui';
  import { LOGOS } from '#lib/brand.ts';
  import { HomePage, homeValues } from '#lib/home.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { probe } from '#lib/probe.ts';
  import { sectionEntry } from '#lib/settings-nav.ts';
  import { myApps } from '#lib/state/my-apps.svelte.ts';

  // The apps themselves load after an attempt with an answer, once.
  const net = new Reconnect({ probe, answered: () => void p.load() });
  const p = new HomePage({ offline: () => net.show() });
  const appsHref = resolve('/hub/admin/apps');
  const isMobile = $derived(ui.isMobile);
  const v = $derived(
    homeValues(p, {
      accountHref: resolve(sectionEntry('account', isMobile)),
      adminHref: resolve(sectionEntry('admin', isMobile)),
      appsHref,
      openApps: () => void goto(appsHref),
    }),
  );
  /** Placeholders only once it takes longer, so that a quick answer does not flicker. */
  const placeholders = $derived(p.status === 'loading' && p.loading.slow);
  const uid = $props.id();
  /** Tiles with the ids of what describes the link: the description and "Offline" (by position). */
  const tiles = $derived(
    v.tiles.map((t, i) => ({
      ...t,
      desc_id: `${uid}-desc-${i}`,
      off_id: `${uid}-off-${i}`,
      described: t.offline ? `${uid}-desc-${i} ${uid}-off-${i}` : `${uid}-desc-${i}`,
    })),
  );

  let heading = $state<HTMLElement | undefined>();
  let failed = $state<HTMLElement | undefined>();
  // The card goes once the apps are there, with "Try again" on it.
  $effect.pre(() => {
    void p.status;
    keepFocus(failed, () => heading);
  });

  onMount(() => {
    void p.load();
    const visible = () => {
      if (document.visibilityState === 'visible') p.refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      p.dispose();
      net.close();
    };
  });
  // In another language they load again here, for the header and the search as well.
  onMount(() => myApps.loadedBy(() => void p.load()));
</script>

<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

<div class={['page', { mobile: isMobile, tight: isMobile && ui.isTight }]}>
  <h1 bind:this={heading}>{v.greeting}</h1>
  <p class="lead">{v.lead}</p>

  {#if v.pendingHint}
    <div role="note" class="hint">
      <span class="hint-icon"><Icon name="ti-plug" /></span>
      <span class="hint-text">{v.pendingHint.text}</span>
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `href` comes from resolve() -->
      <a class="ink-btn" href={v.pendingHint.href} onclick={plainClick(v.pendingHint.onClick)}>
        {v.pendingHint.label}<Icon name="ti-arrow-right" />
      </a>
    </div>
  {/if}

  <h2 class="sr-only">{m.home_apps()}</h2>
  <ul class="tiles">
    {#each tiles as t, i (t.key)}
      <!-- The name is the link; it covers the whole tile (`::after`), the rest describes it. -->
      <li class={['tile', { offline: t.offline }]} style:animation-delay="{60 * i}ms">
        <span class="icon">
          {#if 'app' in t.icon}
            <span class="mark"><AppIcon logo={LOGOS[t.icon.app]} size="100%" /></span>
          {:else}
            <img class="mark" src={t.icon.src} alt="" width="36" height="36" />
          {/if}
        </span>
        <span class="text">
          <!-- eslint-disable svelte/no-navigation-without-resolve -- an entry's `url` comes from resolve(), an app's is its own path, outside the hub's routes -->
          <a class="name" href={t.url} aria-describedby={t.described}>{t.name}</a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
          <span class="desc" id={t.desc_id}>{t.desc}</span>
        </span>
        {#if t.offline}
          <span class="off" id={t.off_id}><Icon name="ti-plug-connected-x" />{m.home_tile_offline()}</span>
        {/if}
      </li>
    {/each}
    {#if placeholders}
      {#each [0, 1, 2] as i (i)}<li class="ph" aria-hidden="true"></li>{/each}
    {/if}
  </ul>
  <!-- No `aria-busy` around it: screen readers may keep back what is said there, and the tiles that are there. -->
  {#if placeholders}<p class="sr-only" role="status">{m.loading_data()}</p>{/if}

  {#if p.status === 'failed'}
    <div bind:this={failed} class="card-space">
      <LoadCard title={m.home_load_failed()} text={p.failure} onRetry={() => void p.retry()} busy={p.retrying} />
    </div>
  {:else if v.empty}
    <div class="card-space">
      <LoadCard icon="ti-grid-dots" title={v.emptyTitle} text={v.emptyText} status />
      {#if v.emptyAction}
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `href` comes from resolve() -->
        <a class="ink-btn" href={v.emptyAction.href} onclick={plainClick(v.emptyAction.onClick)}>
          <Icon name="ti-settings" />{v.emptyAction.label}
        </a>
      {/if}
    </div>
  {/if}
</div>

{#if net.open}
  <NoConnection {net} text={m.home_net_text()} kept={m.home_net_kept()} />
{/if}

<style>
  /* A size container: on a small phone, or a larger one with a large font, there is less room than drawn. On the phone
     it is 56 px narrower than the window, by the panel's edges and its own padding. */
  .page {
    container-type: inline-size;
    width: 100%;
    max-width: 1080px;
    margin: 0 auto;
    padding: 36px 40px 96px;
    display: flex;
    flex-direction: column;
  }

  .page.mobile {
    padding: 27px 16px 28px;
  }

  h1 {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 40px;
    line-height: 1.1;
    animation: snPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .mobile h1 {
    font-size: 24px;
  }

  /* A phone under 390 px */
  @container (width < 334px) {
    .mobile h1 {
      font-size: 21px;
    }
  }

  .lead {
    margin: 10px 0 0;
    font-size: 16px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .mobile .lead {
    font-size: 14.5px;
  }

  /* Hint for administrators: apps wait for pairing */
  .hint {
    margin-top: 28px;
    display: flex;
    align-items: center;
    gap: 12px 16px;
    flex-wrap: wrap;
    padding: 14px 14px 14px 20px;
    border-radius: 24px;
    background: var(--accsoft);
    transition: background-color 300ms;
  }

  .hint-icon {
    display: grid;
    font-size: 22px;
    color: var(--deep);
  }

  .hint-text {
    flex: 1 1 240px;
    min-width: 0;
    font-size: 14.5px;
    line-height: 1.5;
  }

  .ink-btn {
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 18px;
    border-radius: 9999px;
    background: var(--ink);
    color: var(--inkfg);
    text-decoration: none;
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    transition: transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .ink-btn :global(svg) {
    font-size: 16px;
  }

  .card-space .ink-btn :global(svg) {
    font-size: 17px;
  }

  .ink-btn:active {
    transform: scale(0.98);
  }

  .card-space {
    --load-card-top: 0;
    margin-top: 32px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }

  .card-space > :global(*:first-child) {
    align-self: stretch;
    animation: snFade 200ms ease-out;
  }

  /* Tiles: a grid on the desktop, two columns on the phone */
  .tiles {
    margin: 32px 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 18px;
  }

  .mobile .tiles {
    margin-top: 20px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
    padding: 22px;
    border-radius: 28px;
    background: var(--surface2);
    animation: snPop 420ms cubic-bezier(0.2, 1.2, 0.3, 1) both;
    transition:
      box-shadow var(--dur, 220ms),
      transform var(--dur, 220ms),
      background-color 300ms;
  }

  .mobile .tile {
    gap: 14px;
    padding: 16px;
    border-radius: 24px;
  }

  @media (hover: hover) {
    .tile:hover {
      box-shadow: var(--sh2);
      transform: translateY(-2px);
    }
  }

  .tile:has(.name:focus-visible) {
    outline: var(--ring-w-l) solid var(--ring);
  }

  .name {
    color: inherit;
    text-decoration: none;
    outline: none;
    /* The tile around it: the icon above, the description below */
    scroll-margin: 100px 0;
    font-size: 17px;
    font-weight: 800;
  }

  /* The link covers the tile */
  .name::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }

  /* Placeholders while loading: they shimmer; as high as a tile with one line of description, so the row does not grow */
  .ph {
    min-height: 163px;
    border-radius: 28px;
    background: linear-gradient(90deg, var(--surface2) 0%, var(--sunken) 40%, var(--surface2) 80%);
    background-size: 300% 100%;
    animation: hmShim 1.4s ease-in-out infinite;
  }

  .mobile .ph {
    min-height: 150px;
    border-radius: 24px;
  }

  @keyframes hmShim {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -50% 0;
    }
  }

  .icon {
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 18px;
    background: var(--surface);
  }

  .mobile .icon {
    width: 48px;
    height: 48px;
    border-radius: 16px;
  }

  .mark {
    display: block;
    width: 36px;
    height: 36px;
    overflow: hidden;
    border-radius: 11px;
  }

  .mobile .mark {
    width: 30px;
    height: 30px;
    border-radius: 9px;
  }

  /* The hub's logos lie flat in their box, without the plate's edge */
  .mark :global(.app-icon) {
    box-shadow: none;
  }

  .offline .mark {
    opacity: 0.55;
  }

  /* A word longer than the tile breaks rather than being cut off at its edge */
  .text {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow-wrap: anywhere;
  }

  .desc {
    font-size: 14px;
    line-height: 1.45;
    color: var(--mfg);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* A phone with little room: what fits two lines on the others takes three */
  .tight .desc {
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .off {
    position: absolute;
    top: 18px;
    right: 18px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border-radius: 9999px;
    background: var(--surface);
    color: var(--danger);
    font-size: 12.5px;
    font-weight: 800;
  }

  .off :global(svg) {
    font-size: 15px;
  }

  .mobile .off {
    top: 14px;
    right: 14px;
  }

  /* Beside the icon there is room for the word alone, on the narrowest phones not even for that: below the text */
  @container (width < 356px) {
    .off {
      padding: 0 10px;
    }

    .off :global(svg) {
      display: none;
    }
  }

  @container (width < 290px) {
    .off {
      position: static;
      align-self: flex-start;
    }
  }
</style>
