<!--
  Account › Notifications: per source – the hub first, then the user's apps
  with topics – the topics with a switch for the bell. The hub's security
  topic is always on ("Always on" with a lock). Email and push come with
  milestone 10.2 as further channels per row. Flow in
  `#lib/notification-settings.svelte.ts`; layout and switch like Account ›
  General.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { FirstLoad, Icon, ui } from '@roedy/ui';
  import { NotificationSettings, type NotificationSource } from '#lib/notification-settings.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { pageOf } from '#lib/settings-nav.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const p = new NotificationSettings();
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/account/notifications'));
  const onlyHub = $derived(p.sources.every((s) => s.app === null));

  onMount(() => {
    p.start();
    return () => p.dispose();
  });

  function sourceName(source: NotificationSource): string {
    return source.app?.name ?? session.appName;
  }
</script>

<div class="page" class:mobile={isMobile}>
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
    title={m.notif_load_failed()}
    text={p.failure}
    onRetry={() => p.retry()}
    {isMobile}
  >
    {#each p.sources as source, i (source.app?.slug ?? '')}
      <section class="sec" class:first={i === 0} aria-labelledby="src-{i}">
        <div class="sec-head">
          <span class="tile" aria-hidden="true">
            {#if source.app?.icon}<img src={source.app.icon} alt="" width="22" height="22" />{:else}<Icon
                name="ti-bell"
              />{/if}
          </span>
          <div>
            <h2 class="sec-title" id="src-{i}">{sourceName(source)}</h2>
            <p class="sec-desc">
              {source.app ? m.notif_app_desc({ app: source.app.name }) : m.notif_hub_desc()}
            </p>
          </div>
        </div>
        <ul class="box">
          {#each source.topics as topic, j (topic.id)}
            {#if j > 0}<li class="sep" aria-hidden="true"></li>{/if}
            <li class="row">
              <div class="row-text">
                <div class="row-label">{topic.name}</div>
                {#if topic.description}<div class="row-desc">{topic.description}</div>{/if}
              </div>
              {#if topic.locked.includes('app')}
                <span class="always"><Icon name="ti-lock" />{m.notif_always()}</span>
              {:else}
                <span class="channel">
                  <span class="channel-label" aria-hidden="true">{m.notif_channel_app()}</span>
                  <button
                    type="button"
                    role="switch"
                    class="switch"
                    class:on={NotificationSettings.atBell(topic)}
                    aria-checked={NotificationSettings.atBell(topic)}
                    aria-label={m.notif_channel_label({ topic: topic.name })}
                    onclick={() => p.toggle(source.app?.slug ?? null, topic)}
                  >
                    <span class="knob"></span>
                  </button>
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    {#if onlyHub}<p class="none">{m.notif_no_apps()}</p>{/if}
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

  .sec {
    margin-top: 40px;
  }

  .sec.first {
    margin-top: 36px;
  }

  .mobile .sec {
    margin-top: 32px;
  }

  .mobile .sec.first {
    margin-top: 28px;
  }

  .sec-head {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .tile {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 15px;
    display: grid;
    place-items: center;
    background: var(--surface);
    box-shadow: var(--sh1);
    color: var(--mfg);
    font-size: 22px;
  }

  .tile img {
    display: block;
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
    margin: 4px 0 0;
    font-size: 14.5px;
    color: var(--mfg);
  }

  .mobile .sec-desc {
    font-size: 14px;
    line-height: 1.5;
  }

  .box {
    list-style: none;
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

  .sep {
    height: 1px;
    margin: 0 18px;
    background: var(--bd);
  }

  .mobile .sep {
    margin: 0 14px;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px 24px;
    padding: 16px 18px;
  }

  .mobile .row {
    gap: 16px;
    padding: 14px;
  }

  .row-text {
    flex: 1 1 220px;
    min-width: 0;
  }

  .row-label {
    font-size: 15.5px;
    font-weight: 700;
  }

  .mobile .row-label {
    font-size: 15px;
  }

  .row-desc {
    margin-top: 3px;
    font-size: 14px;
    color: var(--mfg);
  }

  .mobile .row-desc {
    margin-top: 2px;
    font-size: 13.5px;
  }

  .channel {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
  }

  .channel-label {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .mobile .channel-label {
    display: none;
  }

  .always {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .none {
    margin: 28px 0 0;
    font-size: 14.5px;
    color: var(--mfg);
  }

  /* Switch (as Account › General) */
  .switch {
    width: 52px;
    height: 32px;
    border-radius: 9999px;
    background: var(--sunken);
    position: relative;
    flex-shrink: 0;
    transition: background-color var(--dur, 220ms);
  }

  .switch.on {
    background: var(--acc);
  }

  .knob {
    position: absolute;
    top: 4px;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 9999px;
    /* fixed values (switch) */
    background: #fff;
    box-shadow: 0 2px 4px rgba(60, 35, 10, 0.25);
    transition: transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .switch.on .knob {
    transform: translateX(20px);
  }
</style>
