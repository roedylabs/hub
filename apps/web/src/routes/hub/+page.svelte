<!--
  Home page (canvas "Startseite"): greeting, the hint for administrators while
  apps wait for pairing, and the signed-in user's apps as tiles (icon on its
  box, name, description, "Offline") that open the app – on the desktop a
  grid, on the phone two columns. Loading: shimmering placeholders; failed:
  the load card with "Try again"; none: the empty card, for administrators
  with "Manage apps". Without a connection "No connection" covers the page
  and loads it again once the hub answers. The layout puts the shell's header
  with the search above it (on the phone also the tab bar below). Flow and
  values in `#lib/home.svelte.ts`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { api, Icon, LoadCard, NetworkError, plainClick, Reconnect, ui } from '@roedy/ui';
  import NoConnection from '#lib/components/auth/NoConnection.svelte';
  import { HomePage, homeValues } from '#lib/home.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  /** An attempt of "No connection": any answer of the apps counts, an error too. */
  async function probe(signal: AbortSignal): Promise<boolean> {
    try {
      await api('GET', 'apps', undefined, { signal });
      return true;
    } catch (error) {
      return !(error instanceof NetworkError);
    }
  }
  const net = new Reconnect({ probe, answered: () => void p.load() });
  const p = new HomePage({ offline: () => net.show() });
  const appsHref = resolve('/hub/admin/apps');
  const v = $derived(homeValues(p, { appsHref, openApps: () => void goto(appsHref) }));
  const isMobile = $derived(ui.isMobile);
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

  onMount(() => {
    p.start();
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
</script>

<svelte:window onoffline={() => net.show()} ononline={() => void net.attempt()} />

<div class="page" class:mobile={isMobile}>
  <h1>{v.greeting}</h1>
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

  {#if p.status === 'loading'}
    {#if p.loading.slow}
      <div class="tiles" role="status" aria-label={m.loading_data()}>
        {#each [0, 1, 2] as i (i)}<span class="ph"></span>{/each}
      </div>
    {/if}
  {:else if p.status === 'failed'}
    <div class="card-space">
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
  {:else}
    <h2 class="sr-only">{m.home_apps()}</h2>
    <ul class="tiles">
      {#each tiles as t, i (t.key)}
        <!-- The name is the link; it covers the whole tile (`::after`), the rest describes it. -->
        <li class="tile" class:offline={t.offline} style:animation-delay="{60 * i}ms">
          <span class="icon"><img src={t.icon} alt="" width="36" height="36" /></span>
          <span class="text">
            <!-- eslint-disable svelte/no-navigation-without-resolve -- the app's own path, outside the hub's routes -->
            <a class="name" href={t.url} aria-describedby={t.described}>{t.name}</a>
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
            <span class="desc" id={t.desc_id}>{t.desc}</span>
          </span>
          {#if t.offline}
            <span class="off" id={t.off_id}><Icon name="ti-plug-connected-x" />{m.home_tile_offline()}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

{#if net.open}<NoConnection {net} text={m.home_net_text()} kept={m.home_net_kept()} />{/if}

<style>
  .page {
    width: 100%;
    max-width: 1080px;
    margin: 0 auto;
    padding: 36px 40px 96px;
    display: flex;
    flex-direction: column;
  }

  .page.mobile {
    padding: 14px 18px 48px;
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
    font-size: 32px;
  }

  .lead {
    margin: 10px 0 0;
    font-size: 16px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .mobile .lead {
    font-size: 15px;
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
    margin-top: 24px;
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
    background: var(--surface);
    box-shadow: var(--sh1);
    animation: snPop 420ms cubic-bezier(0.2, 1.2, 0.3, 1) both;
    transition:
      box-shadow var(--dur, 220ms),
      transform var(--dur, 220ms);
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
    box-shadow: 0 0 0 3px var(--acc);
  }

  .name {
    color: inherit;
    text-decoration: none;
    outline: none;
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

  /* Placeholders while loading: they shimmer */
  .ph {
    display: block;
    min-height: 168px;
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
    background: var(--surface2);
  }

  .mobile .icon {
    width: 48px;
    height: 48px;
    border-radius: 16px;
  }

  .icon img {
    display: block;
    width: 36px;
    height: 36px;
    border-radius: 11px;
  }

  .mobile .icon img {
    width: 30px;
    height: 30px;
    border-radius: 9px;
  }

  .offline .icon img {
    opacity: 0.55;
  }

  .text {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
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
    background: var(--surface2);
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
</style>
