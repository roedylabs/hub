<!--
  The bell in the header of the hub's own pages on the phone: a link to the
  page Notifications, which shows there what the bell's panel does elsewhere
  (`frame/bell.ts`). It looks like that bell in the phone's header (`Header`),
  has the number of unread ones on its corner and in its name, and says
  politely what arrives, as that one does.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Icon, plainClick } from '@roedy/ui';
  import { notifications } from '../../frame/notifications.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    /** Address of the page, and how it opens in place. */
    href: string;
    open: () => void;
    /** The page is the one that is open. */
    current: boolean;
    /** How many notifications are unread. */
    unread: number;
  }

  let { href, open, current, unread }: Props = $props();

  /** What is said of the latest arrivals: a new object each time, so that the same words are said again too. */
  let arrived = $state.raw({ text: '' });
  onMount(() =>
    notifications.listen(({ fresh = [] }) => {
      const [first] = fresh;
      if (!first) return;
      const count = fresh.length;
      arrived = { text: count === 1 ? m.bell_announce({ title: first.title }) : m.bell_announce_many({ count }) };
    }),
  );
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- `href` comes from resolve() -->
<a
  {href}
  aria-label={unread > 0 ? m.bell_toggle_unread({ count: unread }) : m.bell_toggle()}
  aria-current={current ? 'page' : undefined}
  onclick={plainClick(open)}
>
  <!-- eslint-enable svelte/no-navigation-without-resolve -->
  <Icon name="ti-bell" />
  {#if unread > 0}<span class="badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>{/if}
</a>
<span class="sr-only" role="status">
  {#key arrived}{arrived.text}{/key}
</span>

<style>
  a {
    position: relative;
    width: 44px;
    height: 44px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--surface);
    border: 1px solid var(--bd);
    box-shadow: var(--sh1);
    color: var(--mfg);
    font-size: 20px;
  }

  a:hover {
    text-decoration: none;
  }

  .badge {
    position: absolute;
    top: -3px;
    right: -3px;
    min-width: 19px;
    height: 19px;
    padding: 0 5px;
    border-radius: 9999px;
    background: var(--acc);
    color: var(--accink);
    box-shadow: 0 0 0 2.5px var(--cnv);
    display: grid;
    place-items: center;
    font-size: 11px;
    font-weight: 800;
    line-height: 1;
  }
</style>
