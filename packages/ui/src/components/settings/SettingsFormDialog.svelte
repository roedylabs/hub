<!--
  A form in a dialog (canvas "Administration": Invite people and its result,
  the selection's app access, Add app, the pairing code): a modal dialog on
  the desktop, on the phone Roedy Webmail's bottom sheet (edge to edge,
  `--sheet-sh`) with its grab handle. The head – a tilted tile, the title in
  the serif, the lead and, on the desktop, Close – and the buttons stay; the
  body between them holds the form (`children`) and scrolls where it does not
  fit. On the desktop it stays open at its edges as long as it fits, so that
  a menu can reach over them. Cancel stands before the action (phone: the
  action on top); `single` leaves the action alone ("Done"). Close, Cancel,
  Escape and the backdrop call `oncancel`, also while the action runs – on
  the phone the sheet glides down first (`closeSheet`); dragged down it
  follows the finger, the body scrolling first, and closes past 30 % or when
  flicked (`dragSheet`). The focus starts on `focus` (a field of the form),
  without it on Cancel or the only button, stays inside and returns to what
  opened the dialog (`focustrap`). The page renders it through
  `ui.pageDialog` (`bare`), above the header.
-->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { focustrap } from '../../actions/focustrap.ts';
  import { tooltip } from '../../actions/tooltip.svelte.ts';
  import { texts } from '../../i18n.ts';
  import type { IconName } from '../../icons.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import { closeSheet, dragSheet } from '../../swipe.ts';
  import { dialogButtons, sheetButtons } from '../../toast-lift.svelte.ts';

  const t = texts({
    en: { cancel: 'Cancel', close: 'Close', working: 'One moment …' },
    de: { cancel: 'Abbrechen', close: 'Schließen', working: 'Einen Moment …' },
  });

  interface Props {
    icon: IconName;
    title: string;
    /** The lead under the title. */
    text: string;
    /** The tile's colours as tokens; the accent without them. */
    tile?: { bg: string; fg: string } | undefined;
    /** The action's label. */
    ok: string;
    okIcon?: IconName | null | undefined;
    /** The action waits (nothing to send yet). */
    disabled?: boolean | undefined;
    busy?: boolean | undefined;
    /** The action's text while it runs; "One moment …" without it. */
    busyLabel?: string | undefined;
    /** Only the action, without Cancel (a result: "Done"). */
    single?: boolean | undefined;
    /** ID of the element of the form that takes the focus when the dialog opens. */
    focus?: string | undefined;
    onconfirm: () => void;
    oncancel: () => void;
    isMobile: boolean;
    children: Snippet;
  }

  let {
    icon,
    title,
    text,
    tile,
    ok,
    okIcon = null,
    disabled = false,
    busy = false,
    busyLabel,
    single = false,
    focus,
    onconfirm,
    oncancel,
    isMobile,
    children,
  }: Props = $props();

  let box = $state<HTMLElement | undefined>();
  let scrim = $state<HTMLElement | undefined>();
  let body = $state<HTMLElement | undefined>();
  let form = $state<HTMLElement | undefined>();
  /** The form is higher than its room: the body scrolls (the phone's always can). */
  let tight = $state(false);

  onMount(() => {
    const field = focus ? document.getElementById(focus) : null;
    const target =
      field && box?.contains(field) ? field : box?.querySelector<HTMLElement>(single ? '#st-fm-ok' : '#st-fm-c');
    const before = document.activeElement;
    const timer = setTimeout(() => {
      // Something in front of the dialog took the focus meanwhile (a message over everything): it stays there.
      const active = document.activeElement;
      if (active && active !== before && active !== document.body && !box?.contains(active)) return;
      target?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  });

  // An open menu lies over the form without being part of its height, so it never makes the body scroll.
  $effect(() => {
    if (!body || !form || typeof ResizeObserver !== 'function') return;
    const room = body;
    const content = form;
    const measure = () => {
      const style = getComputedStyle(room);
      const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      tight = content.offsetHeight + pad > room.clientHeight + 1;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  });

  /** Close, Cancel, Escape and the backdrop: on the phone the sheet glides down first. */
  function dismiss() {
    closeSheet(isMobile ? box : null, scrim, ui.motion, oncancel);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  }
</script>

<div class={['layer', { mob: isMobile }]}>
  <!-- A press keeps the focus in the dialog. -->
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
  <div
    bind:this={box}
    class="dlg"
    role="dialog"
    aria-modal="true"
    aria-labelledby="st-fm-t"
    aria-describedby="st-fm-d"
    tabindex="-1"
    onkeydown={keydown}
    {@attach focustrap}
    {@attach dragSheet(() => (isMobile ? { animations: ui.motion, scrim: scrim ?? null, close: oncancel } : null))}
  >
    <div class="head">
      {#if isMobile}
        <span class="grip" aria-hidden="true"><span></span></span>
      {:else}
        <button type="button" class="x" aria-label={t.close()} {@attach tooltip(() => t.close())} onclick={dismiss}>
          <Icon name="ti-x" />
        </button>
      {/if}
      <span class="tile" aria-hidden="true" style:background={tile?.bg} style:color={tile?.fg}>
        <Icon name={icon} />
      </span>
      <h2 id="st-fm-t">{title}</h2>
      <p id="st-fm-d">{text}</p>
    </div>
    <div bind:this={body} class={['body', { tight }]}>
      <div bind:this={form} class="form">{@render children()}</div>
    </div>
    <!--
      The sheet's action alone is where a toast sits: it moves above the foot. With Cancel under it, it stays there. On
      the desktop it moves where it would touch one of the buttons.
    -->
    <div class="foot" {@attach isMobile ? sheetButtons(single) : dialogButtons}>
      {#snippet cancel()}
        <SettingsButton
          id="st-fm-c"
          label={t.cancel()}
          tone="quiet"
          height={isMobile ? 52 : 46}
          fontSize={15}
          {isMobile}
          onclick={dismiss}
        />
      {/snippet}
      {#if !single && !isMobile}{@render cancel()}{/if}
      <SettingsButton
        id="st-fm-ok"
        label={ok}
        tone="primary"
        icon={okIcon}
        height={isMobile ? 52 : 46}
        fontSize={15}
        {disabled}
        {busy}
        busyLabel={busyLabel ?? t.working()}
        {isMobile}
        onclick={onconfirm}
      />
      {#if !single && isMobile}{@render cancel()}{/if}
    </div>
  </div>
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: var(--z-dialog);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .layer.mob {
    align-items: flex-end;
    padding: 0;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    animation: suFade 220ms ease-out;
  }

  .dlg {
    position: relative;
    width: 100%;
    max-width: 600px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-sheet);
    background: var(--pop);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    animation: suPop 320ms var(--ease-pop);
  }

  .mob .dlg {
    max-width: none;
    max-height: 94%;
    border-radius: 28px 28px 0 0;
    box-shadow: var(--sheet-sh);
    touch-action: pan-y;
    animation: suSheet 500ms var(--ease-glide);
  }

  .head {
    position: relative;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    padding: 26px 26px 6px;
  }

  .mob .head {
    padding: 16px 20px 4px;
  }

  .grip {
    align-self: stretch;
    height: 24px;
    margin: -12px -20px 10px;
    display: grid;
    place-items: center;
    touch-action: none;
    cursor: grab;
  }

  .grip span {
    width: 36px;
    height: 5px;
    border-radius: var(--radius-pill);
    background: var(--grab);
  }

  .x {
    position: absolute;
    right: 18px;
    top: 18px;
    width: 40px;
    height: 40px;
    border-radius: var(--radius-pill);
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color 220ms,
      color 220ms;
  }

  @media (hover: hover) {
    .x:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .x:active {
    background: var(--hov);
  }

  .tile {
    width: 54px;
    height: 54px;
    border-radius: 18px;
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: 26px;
    transform: rotate(-6deg);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  h2 {
    margin: 18px 0 0;
    padding-right: 44px;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 25px;
    line-height: 1.2;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }

  p {
    margin: 8px 0 0;
    font-size: 15px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .body {
    flex: 1 1 auto;
    min-height: 0;
    padding: 16px 26px 22px;
    scrollbar-width: none;
    /* The form's fields lie on the sunken surface (`SettingsField`). */
    --st-field-bg: var(--surface2);
  }

  .body.tight,
  .mob .body {
    overflow-y: auto;
  }

  .mob .body {
    padding: 14px 20px 18px;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }

  .foot {
    flex-shrink: 0;
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 4px 26px 26px;
  }

  /* More room under the buttons than at the sides. */
  .mob .foot {
    flex-direction: column;
    justify-content: flex-start;
    padding: 12px 20px calc(30px + var(--sab, 0px));
    box-shadow: inset 0 1px 0 var(--bd);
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

  @keyframes suSheet {
    from {
      transform: translateY(100%);
    }
    to {
      transform: none;
    }
  }
</style>
