<!--
  Notifications (`/hub/start/notifications`): everything the hub and the apps
  have told the signed-in user, by Today and Earlier as in the header's bell –
  and the very list the bell shows (`#lib/state/inbox.svelte.ts`), so that both
  always agree. On top All and Unread with their numbers, "Mark all as read"
  and the way to the notification settings; on the phone this head stays while
  the rows scroll under it, with the last two as icons beside the title.

  A row opens what it is about and is read from then on (without a link it is
  only marked); × removes it, the focus goes on to the next one. What arrives
  meanwhile shows at once and leaves what is being read in its place
  (`#lib/keep-place.ts`).

  Loading: the list's skeleton; refused by the hub, or without an answer while
  the hub is there: the load card with "Try again"; without a connection "No
  connection" covers the page and fetches the list once the hub answers.
  Nothing there, or nothing unread: the empty card, the latter with "Show all".
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    api,
    ApiError,
    Icon,
    type IconName,
    LoadCard,
    loadFailText,
    network,
    NetworkError,
    radiogroup,
    Reconnect,
    Skeleton,
    SKELETON_DELAY,
    tooltip,
    ui,
  } from '@roedy/ui';
  import { BELL_MESSAGES } from '../../../../frame/messages.ts';
  import { ALL, byDay, newest, sourceOf, when, type NotificationItem } from '../../../../frame/notifications.ts';
  import { dateTime, onTimeFormat, timeFormat } from '../../../../frame/time.ts';
  import NoConnection from '#lib/components/auth/NoConnection.svelte';
  import { keepPlace } from '#lib/keep-place.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { inbox, type InboxFilter } from '#lib/state/inbox.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  /** Icons of the hub's own topics, as in the bell; an app's notification shows the app's icon. */
  const TOPIC_ICONS: Record<string, IconName> = {
    security: 'ti-shield-check',
    updates: 'ti-download',
    apps: 'ti-plug',
    users: 'ti-user-plus',
  };

  const uid = $props.id();
  const settingsHref = resolve('/hub/account/notifications');
  const isMobile = $derived(ui.isMobile);
  const locale = $derived(prefs.lang === 'de' ? 'de' : 'en');
  const t = $derived(BELL_MESSAGES[locale]);

  // ---- The list ----

  /** A failure from before the page opened says nothing about it: the list is fetched anew then. */
  const past = inbox.failure;
  onDestroy(inbox.connect({ rows: ALL, shown: () => true }));

  /**
   * The notifications, as many as the hub lists at once: what is older it deletes within a day. `null` until they are
   * here (the bell may know only the first few of them).
   */
  const items = $derived(newest(inbox.view, ALL));
  const failure = $derived(inbox.failure === past ? null : inbox.failure);
  /** The hub is there, only the list got no answer. */
  let alone = $state(false);
  /** Why there is no list, on its card: the hub's answer, or that it is `alone` without one. */
  const refused = $derived.by(() => {
    if (items || !failure) return null;
    if (failure.status !== null) return new ApiError(failure.status, failure.body);
    return alone ? new NetworkError(null) : null;
  });

  /** The account's time format for a row's day and time in full, from where the bell has it. */
  let format = $state(timeFormat());
  onMount(() => onTimeFormat(() => (format = timeFormat())));

  let now = $state(Date.now());
  onMount(() => {
    const clock = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(clock);
  });

  const groups = $derived.by(() => {
    const shown = (items ?? []).filter((n) => inbox.filter === 'all' || !n.read);
    const [today, older] = byDay(shown, now);
    return [
      { id: 'today', label: m.bell_today(), items: today },
      { id: 'earlier', label: m.bell_earlier(), items: older },
    ].filter((group) => group.items.length > 0);
  });

  /** The placeholders show only when it takes longer. */
  let slow = $state(false);
  const waiting = $derived(!items && !refused);
  $effect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => (slow = true), SKELETON_DELAY);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });

  let retrying = $state(false);
  /** "Try again": the card stays until the answer. */
  async function retry(): Promise<void> {
    retrying = true;
    await inbox.refresh();
    retrying = false;
  }

  // The session ended elsewhere: the account's check leads to the sign-in.
  $effect(() => {
    if (inbox.view.kind === 'signed-out') untrack(() => void session.refreshUser().catch(() => {}));
  });

  // ---- No connection ----

  /** An attempt of "No connection": any answer counts, an error too. */
  async function probe(signal: AbortSignal): Promise<boolean> {
    try {
      await api('GET', 'public/config', undefined, { signal });
      return true;
    } catch (error) {
      return !(error instanceof NetworkError);
    }
  }
  const net = new Reconnect({ probe, answered: () => void inbox.refresh() });
  /** The list got no answer the last time. */
  let unheard = false;
  // The list without an answer: there is no connection only if the hub gives none at all. Until that is known, what
  // showed before stays, also the card while its "Try again" runs. Once the list is answered, the hub is there:
  // `network` has to be told, the bell fetches the list without it.
  $effect(() => {
    const unanswered = failure?.status === null;
    let over = false;
    void untrack(async () => {
      if (unheard && !unanswered) network.record(location.origin, true);
      unheard = unanswered;
      const there = !unanswered || (await network.failed('/api/v1/notifications'));
      if (over) return;
      alone = unanswered && there;
      if (there) net.close();
      else net.show();
    });
    return () => (over = true);
  });
  onDestroy(() => net.close());

  // ---- What the user does ----

  let head = $state<HTMLElement | null>(null);
  let list = $state<HTMLElement | null>(null);
  /** The rows change because of something done here, not because something arrived. */
  let own = false;
  let settle: (() => void) | null = null;

  $effect.pre(() => {
    void groups;
    untrack(() => (settle = list && keepPlace(list, { head, hold: !own })));
  });
  $effect(() => {
    void groups;
    untrack(() => {
      settle?.();
      settle = null;
    });
  });

  function act(change: () => void): void {
    own = true;
    change();
    void tick().then(() => (own = false));
  }

  function filterBy(filter: InboxFilter): void {
    if (filter === inbox.filter) return;
    act(() => (inbox.filter = filter));
    // The phone's head stays in sight while the rows scroll: another list starts at its top.
    const scroller = list?.closest('main');
    if (isMobile && scroller) scroller.scrollTop = 0;
  }

  /** From the empty card, which goes with it: the focus moves to the choice it made. */
  async function showAll(): Promise<void> {
    filterBy('all');
    await tick();
    head?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
  }

  function readAll(): void {
    if (inbox.unread > 0) act(() => void inbox.markAll());
  }

  const choices = $derived([
    { id: 'all' as const, label: m.inbox_all(), count: items?.length ?? 0 },
    { id: 'unread' as const, label: m.bell_unread(), count: inbox.unread },
  ]);
</script>

<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />
<svelte:document onvisibilitychange={() => (now = Date.now())} />

{#snippet filters()}
  <div class="filters no-scrollbar" role="radiogroup" use:radiogroup aria-label={m.nav_notifications()}>
    {#each choices as choice (choice.id)}
      {@const on = choice.id === inbox.filter}
      <button type="button" class="chip" class:on role="radio" aria-checked={on} onclick={() => filterBy(choice.id)}>
        {choice.label} <span class="count">{choice.count}</span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet settings()}
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `href` comes from resolve() -->
  <a class="icon-btn" href={settingsHref} aria-label={m.bell_settings()} use:tooltip={m.bell_settings()}>
    <Icon name="ti-settings" />
  </a>
{/snippet}

{#snippet content(n: NotificationItem)}
  {@const source = sourceOf(n, t)}
  <span class="tile" class:danger={!n.app && n.topic === 'security'} aria-hidden="true">
    {#if n.app?.icon}
      <img src={n.app.icon} alt="" width="28" height="28" decoding="async" />
    {:else}
      <Icon name={(!n.app && TOPIC_ICONS[n.topic]) || 'ti-bell'} />
    {/if}
    {#if !n.read}<span class="dot"></span>{/if}
  </span>
  <span class="text">
    {#if !n.read}<span class="sr-only">{m.bell_unread()}: </span>{/if}
    <span class="title">{n.title}</span>
    {#if n.body}<span class="body">{n.body}</span>{/if}
    <span class="meta">
      {source ? `${source} · ` : ''}<time
        datetime={new Date(n.createdAt).toISOString()}
        title={dateTime(n.createdAt, locale, 'full', format)}
      >
        {when(n.createdAt, now, t, locale)}
      </time>
    </span>
  </span>
{/snippet}

<div class="page" class:mobile={isMobile} class:narrow={ui.isNarrow} class:tight={isMobile && ui.isTight}>
  <div class="head" bind:this={head}>
    <div class="line">
      <h1>{m.nav_notifications()}</h1>
      {#if isMobile}
        <span class="icons">
          {#if items}
            <button
              type="button"
              class="icon-btn"
              aria-label={m.bell_mark_all()}
              aria-disabled={inbox.unread === 0}
              use:tooltip={m.bell_mark_all()}
              onclick={readAll}
            >
              <Icon name="ti-checks" />
            </button>
          {/if}
          {@render settings()}
        </span>
      {/if}
    </div>
    <p class="lead">{m.inbox_lead()}</p>
    {#if !isMobile}
      <div class="controls">
        {#if items}
          {@render filters()}
          <button type="button" class="read-all" aria-disabled={inbox.unread === 0} onclick={readAll}>
            <Icon name="ti-checks" />{m.bell_mark_all()}
          </button>
        {/if}
        {@render settings()}
      </div>
    {:else if items}
      {@render filters()}
    {/if}
  </div>

  <div class="list" bind:this={list}>
    {#if refused}
      <LoadCard
        title={m.inbox_load_failed()}
        text={loadFailText(refused)}
        onRetry={() => void retry()}
        busy={retrying}
      />
    {:else if !items}
      {#if slow}<div class="loading"><Skeleton set="list" {isMobile} /></div>{/if}
    {:else}
      {#each groups as group (group.id)}
        <section>
          <div class="group">
            <h2 id="{uid}-{group.id}">{group.label}</h2>
            {#if isMobile}<span class="number">{group.items.length}</span>{/if}
          </div>
          <ul aria-labelledby="{uid}-{group.id}">
            {#each group.items as n (n.id)}
              <li data-row={n.id}>
                {#if n.link}
                  <!-- eslint-disable svelte/no-navigation-without-resolve -- an address of the hub or of an app, as the notification came with it -->
                  <a class="open" class:unread={!n.read} href={n.link} onclick={() => act(() => inbox.markRead(n.id))}>
                    {@render content(n)}
                  </a>
                  <!-- eslint-enable svelte/no-navigation-without-resolve -->
                {:else}
                  <button
                    type="button"
                    class="open"
                    class:unread={!n.read}
                    onclick={() => act(() => inbox.markRead(n.id))}
                  >
                    {@render content(n)}
                  </button>
                {/if}
                <button
                  type="button"
                  class="icon-btn remove"
                  aria-label="{m.bell_remove()}: {n.title}"
                  use:tooltip={m.bell_remove()}
                  onclick={() => act(() => void inbox.remove(n.id))}
                >
                  <Icon name="ti-x" />
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {:else}
        <div class="empty" data-empty tabindex="-1">
          <LoadCard
            icon="ti-bell-check"
            title={items.length ? m.inbox_none_unread_title() : m.inbox_none_title()}
            text={items.length ? m.inbox_none_unread_text() : m.inbox_none_text()}
            status
            action={items.length ? { label: m.inbox_show_all(), onClick: () => void showAll() } : null}
          />
        </div>
      {/each}
    {/if}
  </div>
</div>

{#if net.open}
  <NoConnection
    {net}
    text={m.inbox_net_text()}
    kept={m.home_net_kept()}
    device={isMobile ? 'ti-device-mobile' : 'ti-device-desktop'}
  />
{/if}

<style>
  .page {
    --section: 28px;
    --load-card-top: var(--section);

    container-type: inline-size;
    width: 100%;
    max-width: 860px;
    margin: 0 auto;
    padding: 40px 48px 96px;
    /* Rows keep their place by `keepPlace` */
    overflow-anchor: none;
  }

  .page.narrow {
    padding: 32px 32px 96px;
  }

  .page.mobile {
    --section: 14px;

    padding: 0;
  }

  /* The phone's head: it stays while the rows scroll under it */
  .mobile .head {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 18px 16px 12px;
    background: var(--surface);
    transition: background-color 300ms;
  }

  h1 {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 36px;
    line-height: 1.1;
  }

  .mobile .line {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mobile h1 {
    flex: 1;
    min-width: 0;
    font-size: 24px;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The smallest phones, with less room than one of 390 px, whose page is 26 px narrower: "Benachrichtigungen" stays
     whole beside the two icons. */
  @container (width < 364px) {
    .mobile h1 {
      font-size: 21px;
    }
  }

  /* On a narrower one, or with a large font, there is still less */
  @container (width < 328px) {
    .tight .line {
      gap: 4px;
    }

    .tight h1 {
      font-size: 18px;
    }
  }

  .icons {
    display: flex;
    margin-right: -8px;
  }

  .lead {
    margin: 8px 0 0;
    font-size: 16px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .mobile .lead {
    margin-top: 1px;
    font-size: 14.5px;
  }

  .controls {
    margin-top: 24px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
  }

  .filters {
    display: flex;
    gap: 6px;
    margin-right: auto;
  }

  .mobile .filters {
    margin: 12px 0 0;
    overflow-x: auto;
  }

  /* Room for the focus ring, which reaches up to 5 px out */
  .mobile .filters:has(:focus-visible) {
    margin: 6px -6px -6px;
    padding: 6px;
  }

  .chip {
    height: 40px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px 0 16px;
    border: 1px solid var(--bdhi);
    border-radius: 9999px;
    color: var(--fg);
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color var(--dur, 220ms),
      border-color var(--dur, 220ms),
      color var(--dur, 220ms),
      transform 260ms var(--ease-spring);
  }

  .chip.on {
    border-color: color-mix(in oklab, var(--acc) 60%, transparent);
    background: var(--accsoft);
    color: var(--deep);
  }

  .chip:active,
  .read-all:active {
    transform: scale(0.98);
  }

  .count {
    min-width: 22px;
    height: 22px;
    padding: 0 7px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--sunken);
    color: var(--mfg);
    font-size: 11.5px;
    font-weight: 800;
  }

  .on .count {
    background: var(--acc);
    color: var(--accink);
  }

  .read-all {
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 16px 0 13px;
    border-radius: 9999px;
    background: var(--surface2);
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    transition: transform 260ms var(--ease-spring);
  }

  .read-all :global(svg) {
    font-size: 17px;
  }

  [aria-disabled='true'] {
    opacity: 0.45;
    cursor: default;
  }

  [aria-disabled='true']:focus-visible {
    opacity: 0.55;
  }

  .icon-btn {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  @media (hover: hover) {
    .icon-btn:not([aria-disabled='true']):hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .icon-btn:not([aria-disabled='true']):active {
    background: var(--hov);
  }

  .mobile .list {
    padding: 4px 12px 28px;
  }

  section,
  .loading {
    margin-top: var(--section);
  }

  .group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 0 10px 10px;
  }

  h2 {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 15px;
    line-height: 1.3;
    color: var(--mfg);
  }

  .number {
    font-size: 12.5px;
    font-weight: 800;
    color: var(--mfg);
  }

  ul {
    margin: 0;
    padding: 6px;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-radius: 26px;
    background: var(--surface2);
    transition: background-color 300ms;
  }

  li {
    display: flex;
    align-items: center;
    border-radius: 20px;
    transition: background-color var(--dur, 220ms);
  }

  li:focus-within {
    background: var(--hov);
  }

  @media (hover: hover) {
    li:hover {
      background: var(--hov);
    }
  }

  .open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 12px 4px 12px 12px;
    border-radius: 20px;
    color: inherit;
    text-align: left;
    text-decoration: none;
  }

  /* With the keyboard: not under the phone's head, which stays at the top */
  .mobile .open,
  .mobile .remove {
    scroll-margin: 180px 0 12px;
  }

  .tile {
    position: relative;
    width: 42px;
    height: 42px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--sh1);
    color: var(--mfg);
    font-size: 21px;
  }

  .tile.danger {
    color: var(--danger);
  }

  .tile img {
    display: block;
    width: 28px;
    height: 28px;
  }

  .dot {
    position: absolute;
    top: -2px;
    right: -2px;
    width: 11px;
    height: 11px;
    border-radius: 9999px;
    background: var(--acc);
    box-shadow: 0 0 0 2px var(--surface2);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-wrap: anywhere;
  }

  .title {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.35;
  }

  .unread .title {
    font-weight: 800;
  }

  .body {
    font-size: 14px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .meta {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .remove {
    margin-right: 4px;
    font-size: 18px;
  }

  .empty {
    animation: snFade 200ms ease-out;
  }
</style>
