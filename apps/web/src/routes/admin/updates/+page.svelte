<!--
  Administration › Updates: the state of the update check with "Check now",
  and per item – the hub, then the paired apps – the installed and the newest
  version with links to the release notes and the releases. Flow in
  `#lib/admin-updates.svelte.ts`.

  - Until the first response only the header, after a short time the
    skeleton; on failure the card with "Try again" (`FirstLoad`).
  - The status announces itself politely (checking, the result); the toast
    says whether something new turned up.
  - With `ROEDY_UPDATE_CHECK=off` the status says so and there is no button.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/updates/+page.svelte`)
  without the schedule, the source's token and the display setting, with the
  apps' versions.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { ago, FirstLoad, Icon, Logo, ui } from '@roedy/ui';
  import { intervalText, itemState, nextText, statusOf, UpdatesPage } from '#lib/admin-updates.svelte.ts';
  import { textIn } from '#lib/apps.ts';
  import AppIcon from '#lib/components/AppIcon.svelte';
  import { whenText } from '#lib/datetime-input.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { scrollToSection } from '#lib/sections.ts';
  import { pageOf } from '#lib/settings-nav.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const p = new UpdatesPage();
  const uid = $props.id();
  let root: HTMLElement | undefined = $state();
  let now = $state(Date.now());
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/admin/updates'));

  const tabs = $derived([
    { key: 'status', label: m.up_tab_status() },
    { key: 'versions', label: m.up_tab_versions() },
  ]);
  const st = $derived(p.view ? statusOf(p.view, p.checking) : null);
  const rows = $derived.by(() => {
    const v = p.view;
    if (!v) return [];
    return [
      { k: m.up_row_checked(), v: v.checked_at ? ago(Date.parse(v.checked_at), now) : m.up_never() },
      { k: m.up_row_next(), v: nextText(v, now, whenText) },
      { k: m.up_row_interval(), v: intervalText(v.interval_hours) },
    ];
  });
  const items = $derived(
    (p.view?.items ?? []).map((item) => ({
      item,
      key: item.slug ?? '',
      name: textIn(item.name, item.slug ?? ''),
      state: itemState(item),
      // GitHub has a page of releases; a feed is data, not a page to link.
      releases: item.source && 'github' in item.source ? item.source_url : null,
    })),
  );

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (now = Date.now()), 30_000);
    return () => {
      clearInterval(clock);
      p.dispose();
    };
  });
</script>

<div bind:this={root} class="page" class:mobile={isMobile}>
  {#if !isMobile}
    <h1 class="title">{info?.label}</h1>
    <p class="lead">{info?.desc}</p>
  {:else}
    <h1 class="m-title">{info?.label}</h1>
    <p class="m-lead">{info?.desc}</p>
  {/if}

  <FirstLoad
    status={p.status}
    slow={p.loading.slow}
    title={m.up_load_failed()}
    text={p.failure}
    onRetry={() => void p.retry()}
    {isMobile}
  >
    {#if p.view && st}
      <div class="tabs no-scrollbar">
        {#each tabs as t (t.key)}
          <button type="button" class="tab" onclick={() => scrollToSection(root, t.key, ui.motion)}>{t.label}</button>
        {/each}
      </div>

      <section data-sec="status" class="sec first" aria-labelledby="{uid}-status">
        <h2 class="sec-title" id="{uid}-status">{m.up_tab_status()}</h2>
        <div class="status st-{st.kind}">
          <span class="st-tile" class:spin={st.kind === 'busy'}><Icon name={st.icon} /></span>
          <div class="st-text" role="status" aria-live="polite">
            <div class="st-title">{st.title}</div>
            <div class="st-sub">{st.sub}</div>
          </div>
          {#if p.view.enabled}
            <button
              type="button"
              class="check"
              class:busy={p.checking}
              aria-disabled={p.checking}
              aria-busy={p.checking}
              onclick={() => void p.check()}
            >
              <span class="busy-icon" class:spin={p.checking}>
                <Icon name={p.checking ? 'ti-loader-2' : 'ti-refresh'} />
              </span>{p.checking ? m.up_check_busy() : m.up_check()}
            </button>
          {/if}
        </div>
        <dl class="box rows">
          {#each rows as r (r.k)}
            <div class="kv">
              <dt class="kv-k">{r.k}</dt>
              <dd class="kv-v">{r.v}</dd>
            </div>
          {/each}
        </dl>
      </section>

      <section data-sec="versions" class="sec" aria-labelledby="{uid}-versions">
        <h2 class="sec-title" id="{uid}-versions">{m.up_tab_versions()}</h2>
        <p class="sec-desc">{m.up_versions_desc()}</p>
        <ul class="box list">
          {#each items as row (row.key)}
            {@const item = row.item}
            <li class="item">
              {#if item.kind === 'hub'}
                <span class="hub-logo" aria-hidden="true"><Logo logo={session.logo} /></span>
              {:else}
                <AppIcon src={item.icon} size={isMobile ? 40 : 44} />
              {/if}
              <div class="item-text">
                <div class="item-head">
                  <span class="item-name">{row.name}</span>
                  <span class="pill pill-{row.state.kind}"><span class="dot"></span>{row.state.label}</span>
                </div>
                <div class="item-sub">{m.up_installed({ version: item.version })}</div>
                {#if row.state.desc}
                  <div class="item-desc" class:bad={!!item.reason}>
                    {#if item.reason}<Icon name="ti-alert-circle" />{/if}{row.state.desc}
                  </div>
                {/if}
                {#if (item.available && item.notes_url) || row.releases}
                  <!-- eslint-disable svelte/no-navigation-without-resolve -- external release pages -->
                  <div class="links">
                    {#if item.available && item.notes_url && item.latest}
                      <a
                        class="link"
                        href={item.notes_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={m.up_notes_label({ name: row.name, version: item.latest })}
                      >
                        <Icon name="ti-external-link" />{m.up_notes()}
                      </a>
                    {/if}
                    {#if row.releases}
                      <a
                        class="link"
                        href={row.releases}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={m.up_source_label({ name: row.name })}
                      >
                        <Icon name="ti-external-link" />{m.up_source()}
                      </a>
                    {/if}
                  </div>
                  <!-- eslint-enable svelte/no-navigation-without-resolve -->
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </FirstLoad>
</div>

<style>
  .title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 40px;
    line-height: 1.1;
  }

  .lead {
    margin: 10px 0 0;
    color: var(--mfg);
    font-size: 16px;
  }

  .m-title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 32px;
    line-height: 1.1;
  }

  .m-lead {
    margin: 8px 0 0;
    font-size: 15px;
    line-height: 1.5;
    color: var(--mfg);
  }

  /* Section tabs */
  .tabs {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 22px;
  }

  .mobile .tabs {
    flex-wrap: nowrap;
    margin: 20px -18px 0;
    padding: 0 18px;
    overflow-x: auto;
  }

  .tab {
    height: 40px;
    padding: 0 18px;
    border-radius: 9999px;
    background: var(--surface2);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    transition: background-color var(--dur, 220ms);
  }

  .tab:hover {
    background: var(--sunken);
  }

  .mobile .tab {
    height: 38px;
    flex-shrink: 0;
    padding: 0 16px;
    font-size: 13.5px;
  }

  /* Sections */
  .sec {
    margin-top: 44px;
  }

  .sec.first {
    margin-top: 36px;
  }

  .mobile .sec {
    margin-top: 34px;
  }

  .mobile .sec.first {
    margin-top: 28px;
  }

  .sec-title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 24px;
  }

  .mobile .sec-title {
    font-size: 22px;
  }

  .sec-desc {
    margin: 6px 0 0;
    font-size: 14.5px;
    color: var(--mfg);
  }

  .mobile .sec-desc {
    margin-top: 5px;
    font-size: 14px;
  }

  .box {
    margin: 18px 0 0;
    border-radius: 26px;
    background: var(--surface2);
    padding: 6px;
  }

  .mobile .box {
    margin-top: 16px;
    border-radius: 24px;
    padding: 4px;
  }

  /* A line between two rows, inset like the other pages' separators */
  .kv + .kv,
  .item + .item {
    position: relative;
  }

  .kv + .kv::before,
  .item + .item::before {
    content: '';
    position: absolute;
    top: 0;
    left: 18px;
    right: 18px;
    height: 1px;
    background: var(--bd);
  }

  .mobile .kv + .kv::before,
  .mobile .item + .item::before {
    left: 14px;
    right: 14px;
  }

  /* Status card */
  .status {
    margin-top: 18px;
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 18px 20px 18px 18px;
    border-radius: 26px;
    background: var(--surface);
    box-shadow: var(--sh1);
    flex-wrap: wrap;
  }

  .mobile .status {
    gap: 14px;
    padding: 16px;
    border-radius: 24px;
  }

  .st-tile {
    width: 52px;
    height: 52px;
    flex-shrink: 0;
    border-radius: 18px;
    background: var(--surface2);
    display: grid;
    place-items: center;
    font-size: 24px;
  }

  .st-avail .st-tile {
    background: var(--acc);
    color: var(--accink);
  }

  .st-failed .st-tile {
    color: var(--danger);
  }

  .st-off .st-tile {
    color: var(--mfg);
  }

  .st-text {
    flex: 1 1 220px;
    min-width: 0;
  }

  .st-title {
    font-size: 17px;
    font-weight: 800;
  }

  .st-sub {
    margin-top: 3px;
    font-size: 14px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .check {
    height: 42px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    padding: 0 18px 0 14px;
    border-radius: 9999px;
    background: var(--surface2);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    transition: background-color var(--dur, 220ms);
  }

  .check:hover {
    background: var(--sunken);
  }

  .check.busy {
    cursor: progress;
  }

  .mobile .check {
    width: 100%;
    height: 46px;
    padding: 0;
    font-size: 15px;
  }

  .busy-icon {
    display: grid;
    font-size: 18px;
  }

  .spin :global(svg),
  .busy-icon.spin {
    animation: snSpin 900ms linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .spin :global(svg),
    .busy-icon.spin {
      animation: none;
    }
  }

  /* Rows of the status */
  .kv {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 18px;
  }

  .mobile .kv {
    padding: 13px 14px;
  }

  .kv-k {
    font-size: 14.5px;
    font-weight: 700;
  }

  .kv-v {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
    color: var(--mfg);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  /* Versions */
  .list {
    list-style: none;
    margin-bottom: 0;
  }

  .item {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 12px 18px 12px 10px;
  }

  .mobile .item {
    gap: 12px;
    padding: 10px 14px 10px 10px;
  }

  .hub-logo {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
  }

  .mobile .hub-logo {
    width: 40px;
    height: 40px;
  }

  .item-text {
    flex: 1;
    min-width: 0;
    padding-top: 2px;
  }

  .item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px 14px;
    flex-wrap: wrap;
  }

  .item-name {
    font-size: 15.5px;
    font-weight: 700;
  }

  .item-sub {
    margin-top: 2px;
    font-size: 13.5px;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  .item-desc {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
    font-size: 13.5px;
    line-height: 1.4;
    color: var(--mfg);
  }

  .item-desc.bad {
    color: var(--danger);
    font-weight: 600;
  }

  .item-desc :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 700;
    white-space: nowrap;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: var(--mfg);
  }

  .pill-avail {
    padding: 3px 10px 3px 8px;
    border-radius: 9999px;
    background: var(--acc);
    color: var(--accink);
  }

  .pill-avail .dot {
    background: var(--accink);
  }

  /* fixed value as for "Active" users */
  .pill-ok .dot {
    background: #94c48d;
  }

  .pill-failed {
    color: var(--danger);
  }

  .pill-failed .dot {
    background: var(--danger);
  }

  .pill-none,
  .pill-off,
  .pill-pending,
  .pill-no_release {
    color: var(--mfg);
  }

  .pill-none .dot,
  .pill-off .dot,
  .pill-pending .dot,
  .pill-no_release .dot {
    background: transparent;
    box-shadow: inset 0 0 0 2px var(--mfg);
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    margin: 6px 0 0 -10px;
  }

  .link {
    height: 34px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 9999px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--fg);
    text-decoration: none;
  }

  .link:hover {
    background: var(--hov);
  }

  .link :global(svg) {
    font-size: 16px;
  }
</style>
