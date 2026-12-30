<!--
  Confirmation before an action (`ui.ask()`), on desktop as a dialog in the
  center, on the phone as Roedy Webmail's bottom sheet: edge to edge
  (`--sheet-sh`), with a grab handle and the navigation bar's room under its
  buttons (`--sab`). Optionally with a word that must be typed to confirm.
  In a window too low for it everything scrolls but the buttons (`DialogRoom`).
  Cancel, Escape and the backdrop cancel: on the phone the sheet glides down
  first (`closeSheet`), and dragged down it follows the finger and closes past
  30 % or when flicked (`dragSheet`). Without "Cancel" none of them does, nor
  while the action runs. Escape is the dialog's own: a layout that listens on
  the window hears it only when the focus is not in the dialog, and then
  cancels at once.

  Taken over from Roedy Mail (`apps/web/src/lib/components/ConfirmDialog.svelte`).
-->
<script lang="ts">
  import { focustrap } from '../actions/focustrap.ts';
  import { dialogDrag } from '../dialog-drag.ts';
  import { DialogRoom } from '../dialog-room.svelte.ts';
  import type { ConfirmDialogValues } from '../shell.ts';
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { closeSheet, dragSheet } from '../swipe.ts';
  import { dialogButtons, sheetButtons } from '../toast-lift.svelte.ts';

  const t = texts({
    en: {
      cancel: 'Cancel',
      word: ({ word }: { word: string }) => `Type ${word} to continue.`,
      word_label: 'Confirmation word',
    },
    de: {
      cancel: 'Abbrechen',
      word: ({ word }) => `Geben Sie ${word} ein, um fortzufahren.`,
      word_label: 'Bestätigungswort',
    },
  });

  let {
    isMobile,
    cf,
    confirmIn,
    onConfirmIn,
    confirmKey,
    confirmOk,
    confirmCancel,
    onConfirmOverlay,
  }: ConfirmDialogValues = $props();

  const uid = $props.id();
  let dialog: HTMLDivElement | undefined = $state();
  /** The phone's backdrop. */
  let scrim: HTMLButtonElement | undefined = $state();
  const low = new DialogRoom();

  /**
   * On the phone a toast sits above all of the word's field and the buttons: they are side by side, the word is typed
   * right above them. On the desktop only where it would touch one of them. In a low window, where the field scrolls,
   * above the buttons and what shows of it.
   */
  const toastRow = $derived(isMobile ? sheetButtons(true) : dialogButtons);

  /** Whether Cancel, Escape, the backdrop and dragging close it: while the action runs `confirmCancel` would refuse. */
  const closes = () => cf.hasCancel && !ui.confirmBusy;

  /** Cancels the question that is open now, and none that replaces it (`ui.ask()`) while the sheet goes down. */
  function canceller() {
    const asked = ui.confirm;
    return () => {
      if (ui.confirm === asked) confirmCancel();
    };
  }

  /** Cancel, Escape and the phone's backdrop: there the sheet glides down first. */
  function dismiss() {
    if (closes()) closeSheet(isMobile ? dialog : null, scrim, ui.motion, canceller());
  }

  // Focus into the word field or onto the button; on close back to where it was. Without scrolling: the sheet still lies
  // below the edge, and the page would come up with it.
  $effect(() => {
    const before = document.activeElement;
    const target =
      dialog?.querySelector<HTMLElement>('[data-cf-focus]') ?? dialog?.querySelector<HTMLElement>('[data-cf-ok]');
    target?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  });
</script>

<!--
  On the desktop the layer around the dialog is the backdrop. The phone's lies next to the sheet, so that it fades while
  the sheet glides. A press on either keeps the focus in the dialog.
-->
<div
  class="layer"
  class:mobile={isMobile}
  role="presentation"
  onmousedown={(event) => {
    if (event.target === event.currentTarget) event.preventDefault();
    onConfirmOverlay(event);
  }}
>
  {#if isMobile}
    <button
      bind:this={scrim}
      type="button"
      class="scrim"
      data-scrim
      tabindex="-1"
      aria-hidden="true"
      onmousedown={(event) => event.preventDefault()}
      onclick={dismiss}
    ></button>
  {/if}
  <div
    bind:this={dialog}
    class="dialog"
    role="alertdialog"
    aria-modal="true"
    tabindex="-1"
    onkeydown={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }}
    use:focustrap
    {@attach isMobile
      ? dragSheet(() => (closes() ? { animations: ui.motion, scrim: scrim ?? null, close: canceller() } : null))
      : dialogDrag(() => cf.hasCancel)}
    aria-labelledby="{uid}-t"
    aria-describedby="{uid}-d"
  >
    {#if isMobile}<span class="grip" aria-hidden="true"></span>{/if}
    <div class="scroll" class:tight={low.tight} {@attach low.room}>
      <div class="all">
        <span class="tile" class:danger={cf.danger}><Icon name={cf.icon} /></span>
        <div id="{uid}-t" class="title">{cf.title}</div>
        <div id="{uid}-d" class="text">{cf.text}</div>
        <div class="foot" {@attach toastRow}>
          {#if cf.hasWord}
            <label class="word">
              <span>{t.word({ word: cf.word })}</span>
              <input
                data-cf-focus="1"
                value={confirmIn}
                oninput={onConfirmIn}
                onkeydown={confirmKey}
                autocomplete="off"
                spellcheck="false"
                aria-label={t.word_label()}
                {@attach low.field}
              />
            </label>
          {/if}
          <div class="buttons" {@attach low.buttons}>
            {#if cf.hasCancel}<button class="cancel" onclick={dismiss}>{t.cancel()}</button>{/if}
            <button
              data-cf-ok="1"
              class="ok"
              class:danger={cf.danger}
              class:disabled={cf.okDis}
              aria-disabled={cf.okDis}
              onclick={confirmOk}
            >
              {cf.ok}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .layer {
    position: absolute;
    inset: 0;
    z-index: var(--z-dialog);
    background: var(--scrim);
    backdrop-filter: blur(4px);
    display: grid;
    /* As high as the window, not as the dialog, whose largest height is this row's. */
    grid-template-rows: minmax(0, 1fr);
    place-items: center;
    padding: 24px;
    animation: snFade 180ms ease-out;
  }

  /* Over the whole screen, also where the app ends above the phone's navigation bar. */
  .layer.mobile {
    position: fixed;
    background: none;
    backdrop-filter: none;
    place-items: end center;
    padding: 0;
    animation: none;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    animation: snFade 220ms ease-out;
  }

  .dialog {
    --dlg-x: 24px;
    --dlg-end: 22px;
    position: relative;
    width: 100%;
    max-width: 440px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    border-radius: 32px;
    background: var(--pop);
    box-shadow: var(--sh3);
    animation: snDlg 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .mobile .dialog {
    --dlg-x: 16px;
    --dlg-end: calc(16px + var(--sab, 0px));
    max-width: none;
    max-height: calc(100% - 48px);
    border-radius: 28px 28px 0 0;
    box-shadow: var(--sheet-sh);
    touch-action: pan-y;
    animation: glide 500ms var(--ease-glide);
  }

  .grip {
    position: absolute;
    top: 10px;
    left: 50%;
    width: 36px;
    height: 5px;
    margin-left: -18px;
    border-radius: 9999px;
    background: var(--grab);
  }

  .scroll {
    min-height: 0;
  }

  .all {
    padding: 26px var(--dlg-x) var(--dlg-end);
  }

  /* Under the grab handle, also what scrolls. */
  .mobile .scroll {
    margin-top: 22px;
  }

  .mobile .all {
    padding-top: 8px;
  }

  /* In a low window everything scrolls, the text and the word's field under the buttons, which stay. */
  .scroll.tight {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .tight .all {
    padding-bottom: 0;
  }

  /* No box of its own: the buttons could not leave it to stay at the lower edge. */
  .tight .foot {
    display: contents;
  }

  /*
   * The strip above them is a shadow, so that everything stays exactly as high as otherwise: it would fit again because
   * of this.
   */
  .tight .buttons {
    position: sticky;
    bottom: 0;
    margin-inline: calc(-1 * var(--dlg-x));
    padding: 0 var(--dlg-x) var(--dlg-end);
    border-radius: 0 0 32px 32px;
    background: var(--pop);
    box-shadow:
      0 -11px 0 var(--pop),
      0 -12px 0 var(--bd),
      0 -12px 0 var(--pop);
  }

  .mobile .tight .buttons {
    border-radius: 0;
  }

  /*
   * So low that the word's field would not show above them (a phone held sideways, with its keyboard): they scroll too,
   * and without a ground of their own, which would lie square over the dialog's round corners.
   */
  @media (max-height: 239px) {
    .tight .buttons {
      position: static;
      background: none;
      box-shadow: none;
    }
  }

  .tile {
    width: 52px;
    height: 52px;
    border-radius: 18px;
    background: var(--accsoft);
    color: var(--deep);
    display: grid;
    place-items: center;
    font-size: 25px;
    transform: rotate(-6deg);
  }

  .tile.danger {
    background: color-mix(in oklab, var(--danger) 14%, var(--surface));
    color: var(--danger);
  }

  .mobile .tile {
    margin-left: 4px;
  }

  .title {
    margin-top: 18px;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 23px;
    line-height: 1.2;
    text-wrap: balance;
  }

  .text {
    margin-top: 8px;
    font-size: 15px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }

  .mobile .title,
  .mobile .text {
    padding: 0 4px;
  }

  .mobile .title {
    font-size: 22px;
  }

  .mobile .text {
    font-size: 14.5px;
  }

  .word {
    display: block;
    margin-top: 18px;
  }

  .word span {
    display: block;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .mobile .word span {
    padding: 0 4px;
  }

  .word input {
    display: block;
    width: 100%;
    margin-top: 8px;
    height: 52px;
    padding: 0 18px;
    border-radius: 18px;
    border: 1px solid var(--bd);
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.06em;
    outline: none;
    transition:
      border-color var(--dur, 220ms),
      box-shadow var(--dur, 220ms);
  }

  .mobile .word input {
    height: 56px;
    border-radius: 20px;
    font-size: 16px;
  }

  .word input:focus {
    border-color: var(--deep);
    box-shadow: 0 0 0 3px var(--accsoft);
  }

  .buttons {
    margin-top: 22px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .cancel,
  .ok {
    height: 46px;
    border-radius: 9999px;
    font-size: 15px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .cancel {
    padding: 0 20px;
    font-weight: 700;
  }

  .cancel:hover {
    background: var(--hov);
  }

  .ok {
    padding: 0 22px;
    background: var(--ink);
    color: var(--inkfg);
    font-weight: 800;
    white-space: nowrap;
  }

  .ok.danger {
    background: var(--danger);
    color: var(--surface);
  }

  .ok.disabled {
    background: var(--sunken);
    color: var(--dim);
    cursor: default;
  }

  .mobile .buttons {
    justify-content: stretch;
  }

  .mobile .cancel,
  .mobile .ok {
    flex: 1;
    height: 50px;
    padding: 0;
  }

  .mobile .cancel {
    background: var(--surface2);
  }

  .mobile .cancel:hover {
    background: var(--hov);
  }

  @keyframes glide {
    from {
      transform: translateY(100%);
    }
    to {
      transform: none;
    }
  }
</style>
