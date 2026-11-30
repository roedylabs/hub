<!--
  "No connection" of the guest pages (`Reconnect`; the page passes its own
  probe: the setup status, or `public/config`): the screen behind blurs
  softly, the message sits centred in front of it and covers everything, so
  nothing behind it takes input. Calm, not alarming: a neutral tile inside a
  ring that runs empty towards the next attempt and spins while checking; a
  chip says nothing entered is lost; "Try now" attempts at once. The focus
  moves to the button and Tab stays on it; closing puts it back.

  The setup's variant (`scene`): it says what is going on. A small scene
  shows this device and the server with the line between them broken (a
  rose plug chip in the gap); while checking the line runs in the accent
  towards the server and the chip spins. A quiet green line says nothing
  entered is lost; a status panel counts down to the next attempt, its bar
  running empty (sweeping while checking). Panel and button never change
  size, so nothing moves between waiting and checking.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/NoConnection.svelte`).
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Icon, type Reconnect, ui, waitText } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';

  let {
    net,
    box = $bindable(),
    scene = false,
    text,
  }: {
    net: Reconnect;
    box?: HTMLDivElement | undefined;
    /** The setup's variant (see above). */
    scene?: boolean | undefined;
    /** Text under the title (default "Check your internet connection."). */
    text?: string | undefined;
  } = $props();

  let button: HTMLButtonElement | undefined = $state();

  /** Circumference of the ring (r = 42). */
  const C = 2 * Math.PI * 42;
  const busy = $derived(net.busy);
  const dash = $derived(busy ? `${(C * 0.22).toFixed(1)} ${C.toFixed(1)}` : `${C.toFixed(1)} ${C.toFixed(1)}`);
  const dashOff = $derived(busy ? '0' : (C * (1 - net.left / net.total)).toFixed(1));
  const ringTr = $derived(busy || net.left >= net.total || !ui.motion ? 'none' : 'stroke-dashoffset 1s linear');
  const status = $derived(busy ? m.net_checking() : m.net_next({ time: waitText(Math.max(1, net.left)) }));
  /** Scene: the bar of the status panel runs empty towards the next attempt. */
  const barW = $derived(
    busy ? '34%' : `${((100 * Math.min(net.left, net.total)) / Math.max(1, net.total)).toFixed(2)}%`,
  );
  const barTr = $derived(busy || net.left >= net.total || !ui.motion ? 'none' : 'width 1s linear');

  onMount(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => button?.focus({ preventScroll: true }));
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });

  /** Keys never reach the screen behind it (its Enter); Tab stays on "Try now". */
  function onKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      button?.focus();
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the layer only keeps the keys and the focus inside) -->
<div class="layer" class:scene onkeydown={onKey}>
  <div
    bind:this={box}
    class="box"
    class:scene
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="net-t"
    aria-describedby="net-d"
  >
    {#if scene}
      <!-- This device (accent, tilted like the logo) – the broken line – the server (card-coloured, tilted the other way) -->
      <div class="pic" class:busy aria-hidden="true">
        <span class="line"><span class="dash"></span><span class="dash far"></span></span>
        <span class="end here"><Icon name="ti-device-desktop" /></span>
        <span class="gap">
          <span class="gap-icon"><Icon name={busy ? 'ti-loader-2' : 'ti-plug-connected-x'} /></span>
        </span>
        <span class="end there"><Icon name="ti-server" /></span>
      </div>
      <h2 id="net-t" class="scene-h">{m.net_title()}</h2>
      <p id="net-d">{text ?? m.net_text()} <span class="sr-only">{m.net_kept()}</span></p>
      <span class="kept-line" aria-hidden="true"><Icon name="ti-circle-check" />{m.net_kept()}</span>
      <div class="panel">
        <span class="panel-status"><Icon name={busy ? 'ti-refresh' : 'ti-clock'} /><span>{status}</span></span>
        <span class="track-bar" aria-hidden="true">
          <span class="fill" class:sweep={busy} style:width={barW} style:transition={barTr}></span>
        </span>
      </div>
    {:else}
      <div class="ring" aria-hidden="true">
        <svg viewBox="0 0 96 96" width="96" height="96" class:spin={busy}>
          <circle cx="48" cy="48" r="42" class="track"></circle>
          <circle
            cx="48"
            cy="48"
            r="42"
            transform="rotate(-90 48 48)"
            class="arc"
            stroke-dasharray={dash}
            stroke-dashoffset={dashOff}
            style:transition={ringTr}
          ></circle>
        </svg>
        <span class="tile"><Icon name="ti-wifi-off" /></span>
      </div>
      <h2 id="net-t">{m.net_title()}</h2>
      <p id="net-d">{m.net_text()} <span class="sr-only">{m.net_kept()}</span></p>
      <span class="kept" aria-hidden="true"><Icon name="ti-circle-check" />{m.net_kept()}</span>
      <span class="status">{status}</span>
    {/if}
    <button
      bind:this={button}
      type="button"
      class="retry"
      aria-disabled={busy ? 'true' : 'false'}
      aria-busy={busy ? 'true' : 'false'}
      onclick={() => void net.attempt(true)}
    >
      {#if scene}
        <span class="bi" class:spinning={busy}><Icon name={busy ? 'ti-loader-2' : 'ti-refresh'} /></span><span>
          {busy ? m.net_checking() : m.net_retry()}
        </span>
      {:else}
        <span class="bi"><Icon name="ti-refresh" /></span><span>{m.net_retry()}</span>
      {/if}
    </button>
  </div>
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: color-mix(in oklab, var(--cnv) 30%, transparent);
    -webkit-backdrop-filter: blur(5px);
    backdrop-filter: blur(5px);
    animation: suFade 280ms ease-out;
  }

  .box {
    width: 100%;
    max-width: 380px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 30px 26px 22px;
    border-radius: 32px;
    background: var(--surface);
    color: var(--fg);
    font-family: var(--font-sans);
    box-shadow: var(--sh3);
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .ring {
    position: relative;
    width: 96px;
    height: 96px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
  }

  svg {
    position: absolute;
    inset: 0;
    overflow: visible;
  }

  svg.spin {
    animation: suSpin 900ms linear infinite;
  }

  /* The setup's variant */
  .layer.scene {
    background: color-mix(in oklab, var(--cnv) 55%, transparent);
    -webkit-backdrop-filter: blur(8px) saturate(0.75);
    backdrop-filter: blur(8px) saturate(0.75);
  }

  .box.scene {
    max-width: 400px;
    padding: 26px 24px 24px;
    /* fixed value (hairline) */
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
  }

  .pic {
    position: relative;
    width: 100%;
    max-width: 264px;
    height: 76px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .line {
    position: absolute;
    left: 64px;
    right: 64px;
    top: 50%;
    height: 4px;
    margin-top: -2px;
    display: flex;
    justify-content: space-between;
  }

  .dash {
    width: calc(50% - 24px);
    height: 100%;
    border-radius: 9999px;
    background-image: repeating-linear-gradient(90deg, var(--bdhi) 0 8px, transparent 8px 14px);
    background-size: 28px 100%;
    transition: opacity 300ms;
  }

  .dash.far {
    opacity: 0.55;
  }

  .pic.busy .dash {
    background-image: repeating-linear-gradient(90deg, var(--acc) 0 8px, transparent 8px 14px);
    animation: suFlow 700ms linear infinite;
  }

  .pic.busy .dash.far {
    opacity: 1;
  }

  .end {
    position: relative;
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: 19px;
    display: grid;
    place-items: center;
    font-size: 26px;
    transition: background-color 300ms;
  }

  .end.here {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .end.there {
    background: var(--surface2);
    color: var(--fg);
    transform: rotate(6deg);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  .gap {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 38px;
    height: 38px;
    margin: -19px 0 0 -19px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 19px;
    box-shadow: 0 0 0 5px var(--surface);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .gap-icon {
    display: grid;
  }

  .pic.busy .gap {
    background: var(--accsoft);
    color: var(--deep);
  }

  .pic.busy .gap-icon,
  .spinning {
    animation: suSpin 900ms linear infinite;
  }

  .scene-h {
    font-size: 27px;
  }

  .kept-line {
    margin-top: 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13.5px;
    font-weight: 800;
    line-height: 1.3;
    color: var(--okfg);
  }

  .kept-line :global(svg) {
    font-size: 17px;
  }

  .panel {
    margin-top: 20px;
    width: 100%;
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

  .fill.sweep {
    animation: suSweep 1100ms cubic-bezier(0.45, 0, 0.35, 1) infinite;
  }

  .box.scene .retry[aria-busy='true'] {
    opacity: 0.7;
  }

  @keyframes suFlow {
    to {
      background-position: 28px 0;
    }
  }

  @keyframes suSweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }

  .track {
    fill: none;
    stroke: var(--sunken);
    stroke-width: 5;
  }

  .arc {
    fill: none;
    stroke: var(--acc);
    stroke-width: 5;
    stroke-linecap: round;
  }

  .tile {
    width: 60px;
    height: 60px;
    border-radius: 20px;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--fg);
    font-size: 28px;
    transform: rotate(-6deg);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  h2 {
    margin: 16px 0 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 26px;
    line-height: 1.15;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  p {
    margin: 6px 0 0;
    font-size: 15px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .kept {
    margin-top: 14px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px 5px 8px;
    border-radius: 9999px;
    background: var(--accsoft);
    color: var(--deep);
    font-size: 13px;
    font-weight: 800;
    line-height: 1.3;
  }

  .kept :global(svg) {
    font-size: 16px;
  }

  .status {
    margin-top: 22px;
    min-height: 18px;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  .retry {
    position: relative;
    margin-top: 12px;
    width: 100%;
    height: 52px;
    border-radius: 9999px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    background: var(--acc);
    color: var(--accink);
    font-size: 16px;
    font-weight: 800;
    /* fixed value (button edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms,
      background-color 300ms,
      opacity 220ms;
  }

  .retry[aria-busy='true'] {
    opacity: 0.6;
    cursor: default;
  }

  @media (hover: hover) and (pointer: fine) {
    /* Hit area down to where the button was: no hover flicker at its lower edge. */
    .retry:not([aria-busy='true']):hover::after {
      content: '';
      position: absolute;
      inset: 0 0 -2px;
      border-radius: inherit;
    }

    .retry:not([aria-busy='true']):hover {
      transform: translateY(-2px);
      box-shadow:
        inset 0 -3px 0 rgba(0, 0, 0, 0.08),
        var(--sh2);
    }
  }

  .retry:not([aria-busy='true']):active {
    transform: scale(0.98);
  }

  .bi {
    display: grid;
    font-size: 19px;
  }

  @keyframes suFade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes suPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @keyframes suSpin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
