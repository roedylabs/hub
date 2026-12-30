<!--
  The phone's bar of the settings (canvas "Settings › Account" and
  "Administration", as Mail's sub-screens): Back, the screen's title and the
  page's main action. On the list of settings Back leads home (a link), on a
  setting back to the list or to its parent. The main action (`action`, e.g.
  "Invite" on Users) is a tilted tile in the accent, named by its label
  (`aria-label` and the tooltip): hidden while the action is disabled; busy,
  it shows the spinner, is named by the busy label and ignores taps.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { tooltip } from '../../actions/tooltip.svelte.ts';
  import type { SettingsAction } from '../../settings-frame.ts';

  interface Props {
    title: string;
    backLabel: string;
    /** A link (home) or a button (back to the list). */
    backHref?: string | null | undefined;
    onback: (event: MouseEvent) => void;
    /** The page's main action, at the bar's end. */
    action?: SettingsAction | null | undefined;
  }

  let { title, backLabel, backHref = null, onback, action = null }: Props = $props();

  const actLabel = $derived(action?.busy && action.busyLabel ? action.busyLabel : (action?.label ?? ''));

  function act(event: MouseEvent) {
    if (!action?.busy) action?.onclick(event);
  }
</script>

<header class="bar">
  {#if backHref}
    <a class="back" href={backHref} aria-label={backLabel} onclick={onback}><Icon name="ti-arrow-left" /></a>
  {:else}
    <button type="button" class="back" aria-label={backLabel} onclick={onback}><Icon name="ti-arrow-left" /></button>
  {/if}
  <span class="title">{title}</span>
  {#if action && !action.disabled}
    <button
      type="button"
      id={action.id}
      class={['act', { busy: action.busy }]}
      aria-label={actLabel}
      aria-busy={action.busy ? 'true' : undefined}
      aria-disabled={action.busy ? 'true' : undefined}
      {@attach tooltip(() => actLabel)}
      onclick={act}
    >
      <span class={['ico', { spin: action.busy }]}><Icon name={action.busy ? 'ti-loader-2' : action.icon} /></span>
    </button>
  {/if}
</header>

<style>
  .bar {
    flex-shrink: 0;
    height: 60px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 0 6px;
  }

  .back {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--fg);
    font-size: 22px;
    transition: background-color 220ms;
  }

  @media (hover: hover) {
    .back:hover {
      background: var(--hov);
    }
  }

  .back:active {
    background: var(--hov);
  }

  .title {
    flex: 1;
    min-width: 0;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .act {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 15px;
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: 21px;
    transform: rotate(-6deg);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms;
  }

  .act:not(.busy):active {
    transform: rotate(-6deg) scale(0.98);
  }

  .act.busy {
    cursor: default;
  }

  .ico {
    display: grid;
  }

  .spin {
    animation: var(--spin);
  }
</style>
