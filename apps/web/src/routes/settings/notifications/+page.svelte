<!--
  Account › Notifications: per source – the hub first, then the user's apps
  with topics – the topics with a switch per channel (at the bell, by email,
  by push); locked channels (the hub's security topic: bell and email) show
  a lock. Below, "Delivery": how emails arrive (each on its own or as a
  digest), the quiet hours, and push on this device. Flows in
  `#lib/notification-settings.svelte.ts` (channels),
  `#lib/notification-delivery.ts` (digest, quiet hours, push row) and
  `#lib/push.svelte.ts` (this browser's subscription); layout, switch and
  segments like Account › General.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { FirstLoad, Icon, radiogroup, ui } from '@roedy/ui';
  import { deliveryValues } from '#lib/notification-delivery.ts';
  import {
    CHANNELS,
    NotificationSettings,
    type Channel,
    type NotificationSource,
    type NotificationTopic,
  } from '#lib/notification-settings.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { push } from '#lib/push.svelte.ts';
  import { pageOf } from '#lib/settings-nav.ts';
  import { isClock, prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const p = new NotificationSettings();
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/settings/notifications'));
  const onlyHub = $derived(p.sources.every((s) => s.app === null));

  const d = $derived(
    deliveryValues(
      { values: prefs.values, push: push.status, appName: session.appName },
      {
        set: (patch) => prefs.set(patch),
        pushOn: () => void push.request(),
        pushOff: () => void push.off(),
        pushTest: () => void push.test(),
        pushRetry: () => push.retry(),
      },
    ),
  );

  onMount(() => {
    p.start();
    // Is this browser subscribed for this session? Without an answer the browser's state stays.
    const user = session.user?.id;
    if (user) push.resume(user).catch(() => {});
    return () => p.dispose();
  });

  function sourceName(source: NotificationSource): string {
    return source.app?.name ?? session.appName;
  }

  const CHANNEL_NAMES: Record<Channel, () => string> = {
    app: () => m.notif_channel_app(),
    email: () => m.notif_channel_email(),
    push: () => m.notif_channel_push(),
  };

  function channelLabel(topic: NotificationTopic, channel: Channel): string {
    const labels = {
      app: m.notif_channel_label_app,
      email: m.notif_channel_label_email,
      push: m.notif_channel_label_push,
    };
    return labels[channel]({ topic: topic.name });
  }
</script>

{#snippet timeField(label: string, id: string, t: { value: string; onChange: (value: string) => void })}
  <label class="time" for={id}>
    <span class="time-label">{label}</span>
    <input
      {id}
      type="time"
      step="60"
      value={t.value}
      onchange={(e) => {
        const field = e.currentTarget;
        t.onChange(field.value);
        // A cleared or unreadable time is not taken: show the one that applies.
        if (!isClock(field.value)) field.value = t.value;
      }}
    />
  </label>
{/snippet}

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
              <span class="channels">
                {#each CHANNELS as channel (channel)}
                  <span class="channel">
                    <span class="channel-label" aria-hidden="true">{CHANNEL_NAMES[channel]()}</span>
                    {#if topic.locked.includes(channel)}
                      <span class="locked" role="img" aria-label="{channelLabel(topic, channel)}, {m.notif_always()}">
                        <Icon name="ti-lock" />
                      </span>
                    {:else}
                      <button
                        type="button"
                        role="switch"
                        class="switch"
                        class:on={NotificationSettings.has(topic, channel)}
                        aria-checked={NotificationSettings.has(topic, channel)}
                        aria-label={channelLabel(topic, channel)}
                        onclick={() => p.toggle(source.app?.slug ?? null, topic, channel)}
                      >
                        <span class="knob"></span>
                      </button>
                    {/if}
                  </span>
                {/each}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    {#if onlyHub}<p class="none">{m.notif_no_apps()}</p>{/if}
  </FirstLoad>

  <section class="sec" aria-labelledby="delivery">
    <h2 class="sec-title" id="delivery">{m.notif_delivery()}</h2>
    <p class="sec-desc">{m.notif_delivery_desc()}</p>
    <div class="box">
      <div class="row">
        <div class="row-text">
          <div class="row-label" id="digest-label">{m.notif_digest()}</div>
          <div class="row-desc">{m.notif_digest_desc()}</div>
        </div>
        <div role="radiogroup" use:radiogroup aria-labelledby="digest-label" class="seg">
          {#each d.digestOpts as o (o.value)}
            <button type="button" role="radio" aria-checked={o.on} class:on={o.on} onclick={o.onClick}>
              {o.label}
            </button>
          {/each}
        </div>
      </div>
      <div class="sep" aria-hidden="true"></div>
      <div class="row">
        <div class="row-text">
          <div class="row-label">{m.notif_quiet()}</div>
          <div class="row-desc">{m.notif_quiet_desc()}</div>
        </div>
        <button
          type="button"
          role="switch"
          class="switch"
          class:on={d.tgQuiet.on}
          aria-checked={d.tgQuiet.on}
          aria-label={m.notif_quiet()}
          onclick={d.tgQuiet.onClick}
        >
          <span class="knob"></span>
        </button>
      </div>
      {#if d.tgQuiet.on}
        <div class="row times">
          {@render timeField(m.notif_quiet_from(), 'quiet-from', d.quietFrom)}
          {@render timeField(m.notif_quiet_to(), 'quiet-to', d.quietTo)}
        </div>
      {/if}
      <div class="sep" aria-hidden="true"></div>
      <div class="row">
        <div class="row-text">
          <div class="row-label">{m.notif_push()}</div>
          <div class="row-desc" aria-live="polite">{d.pushDesc}</div>
        </div>
        {#if d.pushActions.length > 0}
          <span class="acts">
            {#each d.pushActions as a (a.label)}
              <button
                type="button"
                class={a.primary ? 'go' : 'soft'}
                aria-disabled={a.disabled}
                onclick={() => {
                  if (!a.disabled) a.onClick();
                }}
              >
                {a.label}
              </button>
            {/each}
          </span>
        {/if}
      </div>
    </div>
  </section>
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
    flex-wrap: wrap;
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

  .channels {
    display: flex;
    gap: 14px;
    flex-shrink: 0;
  }

  .channel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: 56px;
  }

  .channel-label {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .locked {
    width: 52px;
    height: 32px;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    background: var(--sunken);
    color: var(--mfg);
    font-size: 16px;
  }

  .seg {
    display: flex;
    gap: 2px;
    padding: 4px;
    border-radius: 9999px;
    background: var(--sunken);
  }

  .seg button {
    height: 36px;
    padding: 0 16px;
    border-radius: 9999px;
    background: transparent;
    color: var(--mfg);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .seg button:hover,
  .seg button.on {
    color: var(--fg);
  }

  .seg button.on {
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  .mobile .seg {
    flex: 1 1 100%;
  }

  .mobile .seg button {
    flex: 1;
    min-width: 0;
    padding: 0;
    font-size: 13.5px;
  }

  .times {
    justify-content: flex-start;
    padding-top: 0;
  }

  .time {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .time-label {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .time input {
    height: 44px;
    padding: 0 14px;
    border-radius: 14px;
    border: 1px solid var(--bd);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 15px;
  }

  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .mobile .acts {
    flex: 1 1 100%;
  }

  .go {
    height: 42px;
    padding: 0 20px;
    border-radius: 9999px;
    background: var(--acc);
    color: var(--accink);
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
  }

  .go[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }

  .soft {
    height: 42px;
    padding: 0 18px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
  }

  .mobile .go,
  .mobile .soft {
    flex: 1;
    height: 46px;
    font-size: 15px;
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
