<!--
  Toast: notice at the bottom center, with "Undo" for actions with deferred
  execution (`../undo.ts`). One line, as in the settings' design: a tilted
  tile with the symbol of what happened (`ToastItem.icon`, the check without
  one), a longer text ends in "…", on a phone with little room (`ui.isTight`)
  not before the end of a second line. The error toast shows a warning icon and
  announces itself as `alert`, the others as `status`. Swiping sideways or down
  closes it and sends a pending action immediately, a short drag springs back;
  only where the app passes `swipe` (in the shell on mobile and on tablets,
  `toastSwipe()`), not in the desktop layout. If the page shows the bar "Unsaved
  changes", it sits 12 px above it (`lift`, `toast-lift.svelte.ts`), and above
  the buttons of a dialog that it would touch; the change glides with `--dur`.

  It lies above every dialog (`--z-toast`): it often says what became of the
  dialog's action. A press on it then reaches neither the backdrop nor the
  sheet, and leaves the focus, and with it Escape and the phone's keyboard, in
  the dialog. With the keyboard Tab leads from the dialog's last element to
  "Undo" and back to its first; Escape there is the dialog's too
  (`focustrap`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/Toast.svelte`)
  with the toast as one prop instead of Mail's `ToastValues` and without the
  place above Mail's tab bar (an app with one passes it as `lift`).
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { swipeToast, type ToastSwipe } from '../swipe.ts';
  import { toastLift } from '../toast-lift.svelte.ts';
  import type { ToastItem } from '../undo.ts';

  const t = texts({
    en: { undo: 'Undo' },
    de: { undo: 'Rückgängig' },
  });

  interface Props {
    toast: ToastItem;
    isMobile: boolean;
    /** Distance from the bottom edge in px above a bar or a dialog's buttons (`toastLift`); `null` at its usual place. */
    lift?: number | null;
    /** "Undo"; without it `ui.toasts.undo()`. */
    onundo?: () => void;
    /** Swiping the toast away (`toastSwipe()`); `null` where it cannot be swiped (desktop layout, pages without a shell). */
    swipe?: ToastSwipe | null;
  }

  let { toast, isMobile, lift = null, onundo = () => ui.toasts.undo(), swipe = null }: Props = $props();

  /**
   * It appears where it belongs. The place above a dialog that opens along with it is known only once both are there:
   * it is not to glide up to it, only what changes later glides.
   */
  function settle(el: HTMLElement) {
    el.style.transition = 'none';
    const frame = requestAnimationFrame(() => {
      void el.offsetHeight;
      el.style.transition = '';
    });
    return () => cancelAnimationFrame(frame);
  }

  /** A press moves the focus to what it hits, or to nothing: not out of an open dialog. */
  function keepFocus(event: MouseEvent) {
    if (document.activeElement?.closest('[aria-modal="true"]')) event.preventDefault();
  }
</script>

<div
  class="toast"
  class:mobile={isMobile}
  class:tight={isMobile && ui.isTight}
  role={toast.error ? 'alert' : 'status'}
  data-g="toast"
  style:bottom={lift === null ? undefined : `${lift}px`}
  onmousedown={keepFocus}
  {@attach swipeToast(() => swipe)}
  {@attach settle}
  {@attach (el: HTMLElement) => toastLift.addToast(el)}
>
  {#if toast.error}
    <span class="tile err"><Icon name="ti-alert-triangle" /></span>
  {:else}
    <span class="tile"><Icon name={toast.icon ?? 'ti-check'} /></span>
  {/if}
  <span class="text">{toast.text}</span>
  {#if toast.undo && !toast.error}
    <button type="button" class="undo" onclick={onundo}>{t.undo()}</button>
  {/if}
</div>

<style>
  .toast {
    position: absolute;
    left: 50%;
    bottom: 32px;
    z-index: var(--z-toast);
    /* above the bar "Unsaved changes" and back; without motion --dur is 0 */
    transition: bottom var(--dur, 220ms) ease;
    /* like the end of snToast, so that the toast is centered without animations too */
    transform: translateX(-50%);
    /* as wide as the text, at most the window: long texts (e.g. server names) wrap */
    width: max-content;
    max-width: calc(100% - 32px);
    touch-action: none;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 20px 10px 10px;
    border-radius: 9999px;
    background: var(--ink);
    color: var(--inkfg);
    box-shadow: 0 20px 40px -12px rgba(43, 34, 28, 0.5);
    animation: snToast 420ms cubic-bezier(0.2, 1.4, 0.3, 1) both;
  }

  /* on mobile at the bottom, above the safe area */
  .toast.mobile {
    bottom: 24px;
    max-width: calc(100% - 24px);
  }

  /* The tilted tile of the new design, with the symbol of what happened */
  .tile {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    border-radius: 11px;
    transform: rotate(-6deg);
    background: var(--acc);
    color: var(--accink);
    display: grid;
    place-items: center;
    font-size: 17px;
  }

  .tile.err {
    background: var(--danger);
    color: var(--inkfg);
  }

  /* One line, as in the design; a longer text ends in "…" (the whole text stays in the live region). */
  .text {
    min-width: 0;
    font-size: 14.5px;
    font-weight: 700;
    line-height: normal;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tight .text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 1.3;
    white-space: normal;
    text-wrap: balance;
  }

  .undo {
    height: 34px;
    flex-shrink: 0;
    padding: 0 14px;
    border-radius: 9999px;
    font-size: 14px;
    font-weight: 800;
    /* light the accent, dark a dark accent on the light pill */
    color: var(--toastacc);
  }

  .undo:hover {
    background: color-mix(in oklab, var(--inkfg) 8%, transparent);
  }

  .mobile .undo {
    height: 32px;
    padding: 0 12px;
    font-size: 13.5px;
  }

  .mobile .undo:hover {
    background: none;
  }
</style>
