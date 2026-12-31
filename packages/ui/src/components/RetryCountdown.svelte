<!--
  The countdown of a lost connection, for "No connection" over a page and the
  offline page (`NoConnection`, `ErrorView`; not exported): the time until the
  next attempt of `net`, and a bar that runs empty towards it. While an attempt
  runs (`checking`) it says so and the bar sweeps. Its height never changes, so
  nothing below it moves. No live region: it changes every second. Without a
  margin, which is the page's.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/NoConnection.svelte`).
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import { connectionTexts as t } from '../connection-texts.ts';
  import type { Reconnect } from '../no-connection.svelte.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { waitText } from '../wait.ts';

  interface Props {
    net: Reconnect;
    checking: boolean;
  }

  let { net, checking }: Props = $props();

  const status = $derived(checking ? t.checking() : t.next({ time: waitText(Math.max(1, net.left)) }));
  const width = $derived(
    checking ? '34%' : `${((100 * Math.min(net.left, net.total)) / Math.max(1, net.total)).toFixed(2)}%`,
  );
  /** The bar glides from second to second; full again for the next wait, and without motion, it jumps. */
  const transition = $derived(checking || net.left >= net.total || !ui.motion ? 'none' : 'width 1s linear');
</script>

<div class="panel">
  <span class="panel-status"><Icon name={checking ? 'ti-refresh' : 'ti-clock'} /><span>{status}</span></span>
  <span class="track-bar" aria-hidden="true">
    <span class={['fill', { sweep: checking }]} style:width style:transition></span>
  </span>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding: 12px 14px 13px;
    border-radius: 18px;
    background: var(--surface2);
    text-align: left;
    transition: background-color 300ms;
  }

  .panel-status {
    min-height: 18px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  .panel-status :global(svg) {
    font-size: 16px;
  }

  .track-bar {
    position: relative;
    height: 6px;
    border-radius: 9999px;
    background: var(--sunken);
    overflow: hidden;
  }

  .fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 9999px;
    background: var(--acc);
  }

  .sweep {
    animation: netSweep 1100ms cubic-bezier(0.45, 0, 0.35, 1) infinite;
  }

  @keyframes netSweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }
</style>
