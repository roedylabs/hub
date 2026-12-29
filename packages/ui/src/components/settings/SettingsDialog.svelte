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
  does not confirm either.
  The page renders it through `ui.pageDialog` (`bare`), above the header.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { focustrap } from '../../actions/focustrap.ts';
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
  const ready = $derived(!word || typedWord(typed, word.word));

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

<div class="layer" class:mob={isMobile} class:accent={tone === 'accent'}>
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
    use:focustrap
    {@attach dragSheet(() =>
      isMobile && !busy ? { animations: ui.motion, scrim: scrim ?? null, close: oncancel } : null,
    )}
  >
    {#if isMobile}<span class="grip" aria-hidden="true"><span></span></span>{/if}
    <span class="tile" aria-hidden="true"><Icon name={icon} /></span>
    <h2 id="st-dlg-t">{title}</h2>
    <p id="st-dlg-d">{text}</p>
    <!--
      The sheet has the action on top: a toast at its usual place covers Cancel only. On the desktop it sits above all of
      it where it would touch one of the buttons or the field.
    -->
    <div class="foot" class:typing={word} {@attach isMobile ? sheetButtons(false) : dialogButtons}>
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
          />
        </div>
      {/if}
      <div class="btns">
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
    max-width: 460px;
    display: flex;
    flex-direction: column;
    padding: 28px 28px 26px;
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
    max-width: none;
    padding: 22px 20px calc(34px + var(--sab, 0px));
    border-radius: 28px 28px 0 0;
    box-shadow: var(--sheet-sh);
    touch-action: pan-y;
    animation: suSheet 500ms var(--ease-glide);
  }

  .grip {
    align-self: stretch;
    height: 24px;
    margin: -14px -20px 8px;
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

  .foot {
    margin-top: 24px;
  }

  .foot.typing {
    margin-top: 18px;
  }

  .field {
    margin-bottom: 24px;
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
