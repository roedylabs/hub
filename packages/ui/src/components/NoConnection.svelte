<!--
  "No connection" over the whole page while the page's `Reconnect` is open (its
  `probe` is the page's own: a request that the server answers in any state):
  the screen behind blurs and pales, the message sits centred in front of it
  and covers everything, so nothing behind it takes input: the header, the tabs
  and an open sheet too, whichever part of the page shows it. Calm, not
  alarming, and it says what is going on: a small scene shows this device, the
  broken line and the server (`ConnectionScene`). Under the text, which says how
  the page's flow goes on, a quiet green line says nothing entered is lost; a
  status panel counts down to the next attempt (`RetryCountdown`); "Try now"
  attempts at once. Panel and button never change size, so nothing moves between
  waiting and checking. The focus moves to the button and stays there, with Tab,
  with a press beside it and when something behind takes it or drops it (a
  change of page that ends only now); closing puts it back, in a question onto
  the dialog, which then places it itself. In a window too low for all of it
  everything scrolls but the button (`DialogRoom`), with the arrow keys too.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/NoConnection.svelte`),
  in the setup's design.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import ConnectionScene from './ConnectionScene.svelte';
  import Icon from './Icon.svelte';
  import RetryCountdown from './RetryCountdown.svelte';
  import { connectionTexts } from '../connection-texts.ts';
  import { DialogRoom } from '../dialog-room.svelte.ts';
  import { ERRS } from '../errors.ts';
  import { texts } from '../i18n.ts';
  import type { Reconnect } from '../no-connection.svelte.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { errorTones } from '../theme.ts';

  const t = texts({
    en: { kept: 'Your details are kept.' },
    de: { kept: 'Ihre Angaben bleiben erhalten.' },
  });

  let {
    net,
    box = $bindable(),
    text,
    kept,
  }: {
    net: Reconnect;
    box?: HTMLDivElement | undefined;
    /** Text under the title: check the connection, and how the page's flow goes on. */
    text: string;
    /** The quiet green line: what is kept ("Your details are kept." unless given). */
    kept?: string | undefined;
  } = $props();

  let layer: HTMLDivElement | undefined = $state();
  let button: HTMLButtonElement | undefined = $state();
  const low = new DialogRoom();

  const busy = $derived(net.busy);
  /** What the green line says: the page's own words, or the message's. */
  const line = $derived(kept ?? t.kept());

  /** What has the focus: inside a custom element (the bell's panel) the document names only that element. */
  function focused(): HTMLElement | null {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el instanceof HTMLElement ? el : null;
  }

  /** Inside a part a modal dialog made inert (`focustrap`), also around a custom element: focus cannot go there. */
  function inert(el: HTMLElement): boolean {
    for (let cur: Node | null = el; cur; cur = cur instanceof ShadowRoot ? cur.host : cur.parentNode)
      if (cur instanceof HTMLElement && cur.inert) return true;
    return false;
  }

  /** Where the focus goes back to: what had it before, or has wanted it since. */
  let before: HTMLElement | null = null;

  /**
   * The focus goes onto "Try now", as the message opens and whenever something behind it takes or drops the focus: a
   * change of page as it ends, a menu that opens in the same moment. Once that is done, not in its midst.
   */
  function hold() {
    queueMicrotask(() => {
      const now = focused();
      // Of two messages the one in front has it: they would take it from each other for ever.
      const front = [...document.querySelectorAll('[data-over]')].at(-1);
      if (!button?.isConnected || now === button || front !== layer) return;
      if (now && now !== document.body) before = now;
      button.focus({ preventScroll: true });
    });
  }

  onMount(() => {
    before = focused();
    const own = box;
    const cover = layer;
    if (cover) {
      // Onto the body: an open sheet makes the page behind it inert, and the message with it if it stayed there.
      document.body.append(cover);
      // Into the top layer, above the header's panels, which are popovers; without popovers `z-index` has to do.
      if (typeof cover.showPopover === 'function') {
        cover.popover = 'manual';
        cover.showPopover();
      }
      // Here, not in the markup: Svelte would listen on the document, as an open sheet does for Escape.
      cover.addEventListener('keydown', onKey);
      cover.addEventListener('mousedown', onPress);
    }
    hold();
    return () => {
      cover?.remove();
      // Not onto a question's action or into its field: Enter, meant for "Try now", would answer it.
      const back = before?.closest<HTMLElement>('[role="alertdialog"]') ?? before;
      // `body` is no place to go back to: the focus had already left an opener that went inert.
      if (back && back !== document.body && back.isConnected && !inert(back)) {
        back.focus({ preventScroll: true });
        return;
      }
      // Came in front of a dialog before that had the focus (its opener lies inert behind it): back into the
      // dialog, which puts it on its first target.
      const under = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].findLast(
        (el) => el !== own && !inert(el),
      );
      under?.focus({ preventScroll: true });
    };
  });

  /** A press beside "Try now" leaves the focus on it: the keys would reach the screen behind ("/" its search). */
  function onPress(e: MouseEvent) {
    if (!button?.contains(e.target as Node)) e.preventDefault();
  }

  /** Keys never reach the screen behind it (its Enter); Tab stays on "Try now". */
  function onKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      // Anew while it has no ring: Firefox looks at the keyboard only when the focus moves.
      if (!button?.matches(':focus-visible')) button?.blur();
      button?.focus();
    }
  }
</script>

<svelte:window onfocus={hold} />
<svelte:document onfocusincapture={hold} onfocusoutcapture={hold} />

<!--
  The error tones (the rose plug chip) also outside the page's frame. `data-pop`: a press here is not one beside the
  shell's open menu, which waits behind it and gets the focus back. `data-over`: nor does a dialog that opens only now
  make it inert.
-->
<div bind:this={layer} class="layer" data-pop="1" data-over style={errorTones(ui.dark)}>
  <div
    bind:this={box}
    class="box"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="net-t"
    aria-describedby="net-d"
  >
    <div class={['scroll', { tight: low.tight }]} {@attach low.room}>
      <div class="all">
        <ConnectionScene checking={busy} />
        <h2 id="net-t">{ERRS.offline.title()}</h2>
        <p id="net-d">{text} <span class="sr-only">{line}</span></p>
        <span class="kept-line" aria-hidden="true"><Icon name="ti-circle-check" />{line}</span>
        <div class="wait"><RetryCountdown {net} checking={busy} /></div>
        <div class="foot">
          <button
            bind:this={button}
            type="button"
            class="retry"
            aria-disabled={busy ? 'true' : 'false'}
            aria-busy={busy ? 'true' : 'false'}
            onclick={() => void net.attempt(true)}
          >
            <span class={['bi', { spinning: busy }]}><Icon name={busy ? 'ti-loader-2' : 'ti-refresh'} /></span><span>
              {busy ? connectionTexts.checking() : connectionTexts.try_now()}
            </span>
          </button>
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    /* Undoes the browser's own style of a popover. */
    width: auto;
    height: auto;
    margin: 0;
    border: 0;
    overflow: visible;
    color: inherit;
    /* Above everything that takes input, a confirmation and a toast included: the message has the focus, the rest waits
       under it. */
    z-index: calc(var(--z-toast) + 1);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: color-mix(in oklab, var(--cnv) 55%, transparent);
    -webkit-backdrop-filter: blur(8px) saturate(0.75);
    backdrop-filter: blur(8px) saturate(0.75);
    animation: suFade 280ms ease-out;
  }

  .box {
    width: 100%;
    max-width: 400px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    text-align: center;
    border-radius: 32px;
    background: var(--surface);
    color: var(--fg);
    font-family: var(--font-sans);
    /* fixed value (hairline) */
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .scroll {
    min-height: 0;
  }

  .all {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 26px 24px 24px;
  }

  .foot {
    margin-top: 12px;
    width: 100%;
  }

  /* In a low window everything scrolls under the button, which stays. */
  .scroll.tight {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .tight .all {
    padding-bottom: 0;
  }

  /* As high as with the space above and below it otherwise, so that it does not fit again because of this. */
  .tight .foot {
    position: sticky;
    bottom: 0;
    margin: 0 -24px;
    width: calc(100% + 48px);
    padding: 12px 24px 24px;
    border-radius: 0 0 32px 32px;
    background: var(--surface);
    box-shadow: inset 0 1px 0 var(--bd);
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

  .wait {
    margin-top: 20px;
    width: 100%;
  }

  h2 {
    margin: 16px 0 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 27px;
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

  .retry {
    position: relative;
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
    opacity: 0.7;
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

  /* As fast as in every other button; the scene's chip takes its time */
  .bi.spinning {
    animation: suSpin 800ms linear infinite;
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
