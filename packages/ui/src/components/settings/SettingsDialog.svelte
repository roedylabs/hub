<!--
  Confirmation of the settings (canvas "Settings › Account" and
  "Administration", `dlgVals()`): a modal alert dialog for what can't be
  undone or signs devices out – on the phone Roedy Webmail's bottom sheet
  (edge to edge, `--sheet-sh`) with its grab handle. A red tile with the
  symbol, the question in the serif, what happens, and Cancel beside the red
  action (phone: the action on top). What is not dangerous (turning the
  banner on, a password link) asks in the accent instead (`tone="accent"`):
  the tile in the accent's soft tone, the action the primary button. Deleting
  asks to type a word first (`word`); the focus starts in that field,
  otherwise on Cancel. While the action runs it shows the spinner and
  `busyLabel` – "One moment …" unless the page names what happens. Escape,
  the backdrop and Cancel cancel, except while the action runs: on the phone
  the sheet glides down first (`closeSheet`), and dragged down it follows the
  finger and closes past 30 % or when flicked (`dragSheet`). The focus
  returns to the button that opened it (`focustrap`). Something in front of
  it that takes the focus first (the hub's "No connection") keeps it;
  focusing the dialog itself later puts the focus on its first target again.
  Not into the field once the word is typed: Enter confirms there, and may
  have been meant for what was in front (a toast's "Undo"). It then stays on
  the dialog, and Tab leads into the field. An Enter still held from elsewhere
  does not confirm either. In a window too low for it everything scrolls but
  the buttons (`DialogRoom`).
  The page renders it through `ui.pageDialog` (`bare`), above the header.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { focustrap } from '../../actions/focustrap.ts';
  import { DialogRoom } from '../../dialog-room.svelte.ts';
  import { texts } from '../../i18n.ts';
  import type { IconName } from '../../icons.ts';
  import { typedWord, type SettingsDialogTone } from '../../settings-frame.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import { closeSheet, dragSheet } from '../../swipe.ts';
  import { dialogButtons, sheetButtons } from '../../toast-lift.svelte.ts';

  const t = texts({
    en: { cancel: 'Cancel', working: 'One moment …' },
    de: { cancel: 'Abbrechen', working: 'Einen Moment …' },
  });

  interface Props {
    icon: IconName;
    title: string;
    text: string;
    /** The action's label. */
    ok: string;
    /** Danger (default), or the accent for what is not dangerous. */
    tone?: SettingsDialogTone | undefined;
    busy?: boolean | undefined;
    /** The action's text while it runs; "One moment …" without it. */
    busyLabel?: string | undefined;
    /** A word to type before the action becomes available, with the field's label. */
    word?: { word: string; label: string } | null | undefined;
    /** What is typed into the word's field, for a caller that checks the word itself (`ui.confirmIn`). */
    typed?: string | undefined;
    onconfirm: () => void;
    oncancel: () => void;
    isMobile: boolean;
  }

  let {
    icon,
    title,
    text,
    ok,
    tone = 'danger',
    busy = false,
    busyLabel,
    word = null,
    typed = $bindable(''),
    onconfirm,
    oncancel,
    isMobile,
  }: Props = $props();

  let field = $state<HTMLInputElement | undefined>();
  let box = $state<HTMLElement | undefined>();
  let scrim = $state<HTMLElement | undefined>();
  const low = new DialogRoom();
  const ready = $derived(!word || typedWord(typed, word.word));

  /**
   * The sheet has the action on top: a toast at its usual place covers Cancel only. On the desktop it sits above all of
   * the field and the buttons where it would touch one of them. In a low window, where the field scrolls, it keeps clear
   * of what shows of it, on the phone too, and of the action once that scrolls as well.
   */
  const toastRow = $derived(isMobile ? sheetButtons(false) : dialogButtons);

  /** Where the focus starts: the word's field, otherwise Cancel. */
  const first = (): HTMLElement | null | undefined => field ?? box?.querySelector<HTMLElement>('#st-dlg-c');

  $effect(() => {
    const target = first();
    const before = document.activeElement;
    const timer = setTimeout(() => {
      // Something in front of the dialog took the focus meanwhile (a message over everything): it stays there.
      const active = document.activeElement;
      if (active && active !== before && active !== document.body && !box?.contains(active)) return;
      target?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  });

  /** Cancel, Escape and the backdrop: on the phone the sheet glides down first; not while the action runs. */
  function dismiss() {
    if (!busy) closeSheet(isMobile ? box : null, scrim, ui.motion, oncancel);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'Enter' && !event.repeat && event.target === field && ready && !busy) {
      event.preventDefault();
      onconfirm();
    }
  }
</script>

<div class={['layer', { mob: isMobile, accent: tone === 'accent' }]}>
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
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="st-dlg-t"
    aria-describedby="st-dlg-d"
    tabindex="-1"
    onfocus={(event) => {
      if (event.target === box && !(word && ready)) first()?.focus({ preventScroll: true });
    }}
    onkeydown={keydown}
    {@attach focustrap}
    {@attach dragSheet(() =>
      isMobile && !busy ? { animations: ui.motion, scrim: scrim ?? null, close: oncancel } : null,
    )}
  >
    {#if isMobile}<span class="grip" aria-hidden="true"><span></span></span>{/if}
    <div class={['scroll', { tight: low.tight }]} {@attach low.room}>
      <div class="all">
        <span class="tile" aria-hidden="true"><Icon name={icon} /></span>
        <h2 id="st-dlg-t">{title}</h2>
        <p id="st-dlg-d">{text}</p>
        <div class="foot" {@attach toastRow}>
          {#if word}
            <div class="field">
              <label for="st-dlg-f">{word.label}</label>
              <input
                bind:this={field}
                id="st-dlg-f"
                type="text"
                bind:value={typed}
                readonly={busy}
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                {@attach low.field}
              />
            </div>
          {/if}
          <div class="btns" {@attach low.buttons}>
            {#snippet cancel()}
              <span class="cwrap">
                <SettingsButton
                  id="st-dlg-c"
                  label={t.cancel()}
                  tone="quiet"
                  grow={!isMobile}
                  height={isMobile ? 52 : 48}
                  fontSize={15}
                  {isMobile}
                  disabled={busy}
                  onclick={dismiss}
                />
              </span>
            {/snippet}
            {#if !isMobile}{@render cancel()}{/if}
            <SettingsButton
              label={ok}
              tone={tone === 'accent' ? 'primary' : 'danger'}
              {icon}
              grow={!isMobile}
              height={isMobile ? 52 : 48}
              fontSize={15}
              disabled={!ready}
              {busy}
              busyLabel={busyLabel ?? t.working()}
              {isMobile}
              onclick={onconfirm}
            />
            {#if isMobile}{@render cancel()}{/if}
          </div>
        </div>
      </div>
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
    --dlg-x: 28px;
    --dlg-end: 26px;
    position: relative;
    width: 100%;
    max-width: 460px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    border-radius: 30px;
    /* It can have the focus itself. */
    outline: none;
    background: var(--pop);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    animation: suPop 320ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  /* More room under the buttons than at the sides. */
  .mob .dlg {
    --dlg-x: 20px;
    --dlg-end: calc(34px + var(--sab, 0px));
    max-width: none;
    max-height: 94%;
    border-radius: 28px 28px 0 0;
    box-shadow: var(--sheet-sh);
    touch-action: pan-y;
    animation: suSheet 500ms var(--ease-glide);
  }

  .grip {
    flex-shrink: 0;
    height: 24px;
    margin-top: 8px;
    display: grid;
    place-items: center;
    touch-action: none;
    cursor: grab;
  }

  .grip span {
    width: 36px;
    height: 5px;
    border-radius: 9999px;
    background: var(--grab);
  }

  .scroll {
    min-height: 0;
  }

  .all {
    padding: 28px var(--dlg-x) var(--dlg-end);
  }

  .mob .all {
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
  .tight .btns {
    position: sticky;
    bottom: 0;
    margin-inline: calc(-1 * var(--dlg-x));
    padding: 0 var(--dlg-x) var(--dlg-end);
    border-radius: 0 0 30px 30px;
    background: var(--pop);
    box-shadow:
      0 -11px 0 var(--pop),
      0 -12px 0 var(--bd),
      0 -12px 0 var(--pop);
  }

  .mob .tight .btns {
    border-radius: 0;
  }

  /*
   * So low that the word's field would not show above them (a phone held sideways, with its keyboard): they scroll too,
   * and without a ground of their own, which would lie square over the dialog's round corners.
   */
  @media (max-height: 219px) {
    .tight .btns {
      position: static;
      background: none;
      box-shadow: none;
    }
  }

  /* One above the other on the phone. */
  @media (max-height: 299px) {
    .mob .tight .btns {
      position: static;
      background: none;
      box-shadow: none;
    }
  }

  .tile {
    width: 54px;
    height: 54px;
    border-radius: 18px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 26px;
    transform: rotate(-6deg);
    box-shadow: var(--sh1);
  }

  .accent .tile {
    background: var(--accsoft);
    color: var(--deep);
  }

  h2 {
    margin: 18px 0 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 24px;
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
    overflow-wrap: anywhere;
  }

  .field {
    margin-top: 18px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  label {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  input {
    width: 100%;
    height: 50px;
    border-radius: 16px;
    border: 1.5px solid var(--bdhi);
    outline: none;
    padding: 0 16px;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.08em;
    background: var(--surface2);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 220ms;
  }

  input:focus {
    border-color: var(--errfg);
    background-color: var(--surface);
    box-shadow: 0 0 0 4px var(--errsoft);
  }

  .accent input:focus {
    border-color: var(--deep);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .btns {
    margin-top: 24px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .mob .btns {
    flex-flow: column;
  }

  .cwrap {
    display: contents;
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
