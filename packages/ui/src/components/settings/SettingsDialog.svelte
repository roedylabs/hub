<!--
  Confirmation of the settings (canvas "Settings › Account", `dlgVals()`): a
  modal alert dialog for what can't be undone or signs devices out – on the
  phone a sheet from the bottom with its grab handle. A red tile with the
  symbol, the question in the serif, what happens, and Cancel beside the red
  action (phone: the action on top). Deleting asks to type a word first
  (`word`); the focus starts in that field, otherwise on Cancel. Escape and the
  backdrop cancel; the focus returns to the button that opened it
  (`focustrap`). The page renders it through `ui.pageDialog` (`bare`), above
  the header.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import SettingsButton from './SettingsButton.svelte';
  import { focustrap } from '../../actions/focustrap.ts';
  import { texts } from '../../i18n.ts';
  import type { IconName } from '../../icons.ts';

  const t = texts({
    en: { cancel: 'Cancel' },
    de: { cancel: 'Abbrechen' },
  });

  interface Props {
    icon: IconName;
    title: string;
    text: string;
    /** The action's label. */
    ok: string;
    busy?: boolean | undefined;
    busyLabel?: string | undefined;
    /** A word to type before the action becomes available, with the field's label. */
    word?: { word: string; label: string } | null | undefined;
    onconfirm: () => void;
    oncancel: () => void;
    isMobile: boolean;
  }

  let { icon, title, text, ok, busy = false, busyLabel, word = null, onconfirm, oncancel, isMobile }: Props = $props();

  let typed = $state('');
  let field = $state<HTMLInputElement | undefined>();
  let box = $state<HTMLElement | undefined>();
  const ready = $derived(!word || typed.trim().toLocaleUpperCase() === word.word.toLocaleUpperCase());

  $effect(() => {
    const target = field ?? box?.querySelector<HTMLElement>('#st-dlg-c');
    setTimeout(() => target?.focus({ preventScroll: true }), 60);
  });

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) oncancel();
    } else if (event.key === 'Enter' && event.target === field && ready && !busy) {
      event.preventDefault();
      onconfirm();
    }
  }
</script>

<div class="layer" class:mob={isMobile}>
  <button type="button" class="scrim" data-scrim tabindex="-1" aria-hidden="true" onclick={() => !busy && oncancel()}
  ></button>
  <div
    bind:this={box}
    class="dlg"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="st-dlg-t"
    aria-describedby="st-dlg-d"
    tabindex="-1"
    onkeydown={keydown}
    use:focustrap
  >
    {#if isMobile}<span class="grab" aria-hidden="true"></span>{/if}
    <span class="tile" aria-hidden="true"><Icon name={icon} /></span>
    <h2 id="st-dlg-t">{title}</h2>
    <p id="st-dlg-d">{text}</p>
    {#if word}
      <div class="field">
        <label for="st-dlg-f">{word.label}</label>
        <input
          bind:this={field}
          id="st-dlg-f"
          type="text"
          bind:value={typed}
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
            {isMobile}
            disabled={busy}
            onclick={oncancel}
          />
        </span>
      {/snippet}
      {#if !isMobile}{@render cancel()}{/if}
      <SettingsButton
        label={ok}
        tone="danger"
        {icon}
        grow={!isMobile}
        height={isMobile ? 52 : 48}
        disabled={!ready}
        {busy}
        {busyLabel}
        {isMobile}
        onclick={onconfirm}
      />
      {#if isMobile}{@render cancel()}{/if}
    </div>
  </div>
</div>

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: 98;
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
    background: var(--pop);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    animation: suPop 320ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .mob .dlg {
    max-width: none;
    padding: 22px 20px calc(26px + var(--sab, 0px));
    border-radius: 30px 30px 0 0;
    animation: suSheet 340ms cubic-bezier(0.2, 1.1, 0.3, 1);
  }

  .grab {
    align-self: center;
    width: 40px;
    height: 5px;
    margin: -8px 0 14px;
    border-radius: 9999px;
    background: var(--bdhi);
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

  h2 {
    margin: 18px 0 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 24px;
    line-height: 1.2;
    text-wrap: balance;
  }

  p {
    margin: 8px 0 0;
    font-size: 15px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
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

  .btns {
    margin-top: 24px;
    display: flex;
    gap: 10px;
  }

  .mob .btns {
    flex-direction: column;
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
