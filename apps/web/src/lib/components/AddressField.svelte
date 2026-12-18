<!--
  A field of "Add app" (Administration › Apps): an address in the fixed-width
  font – the path, with the hub's `/` before it (`prefix`), or the internal
  address. Under it the hint, or in its place the error, which says what to
  fix (announced as an alert). Enter sends the form.
-->
<script lang="ts">
  import { Icon } from '@roedy/ui';

  interface Props {
    id: string;
    label: string;
    value: string;
    oninput: (value: string) => void;
    /** What the hub puts before the value. */
    prefix?: string | undefined;
    placeholder: string;
    inputmode?: 'url' | undefined;
    hint: string;
    error: string | null;
    onenter: () => void;
  }

  let { id, label, value, oninput, prefix, placeholder, inputmode, hint, error, onenter }: Props = $props();

  function keydown(event: KeyboardEvent) {
    // While an input method composes, Enter ends the composition.
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    onenter();
  }
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="wrap">
    {#if prefix}<span class="prefix" aria-hidden="true">{prefix}</span>{/if}
    <input
      {id}
      type="text"
      class:prefixed={!!prefix}
      class:err={!!error}
      {inputmode}
      bind:value={() => value, oninput}
      {placeholder}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? `${id}-e` : `${id}-h`}
      autocomplete="off"
      autocapitalize="none"
      spellcheck="false"
      onkeydown={keydown}
    />
  </div>
  {#if error}
    <span id="{id}-e" class="msg" role="alert"><Icon name="ti-alert-circle" /><span>{error}</span></span>
  {:else}
    <span id="{id}-h" class="hint">{hint}</span>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  label {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .prefix {
    position: absolute;
    left: 16px;
    font-family: var(--font-mono);
    font-size: 15px;
    font-weight: 600;
    color: var(--mfg);
    pointer-events: none;
  }

  input {
    width: 100%;
    height: 50px;
    border-radius: 16px;
    border: 1.5px solid var(--bdhi);
    outline: none;
    padding: 0 16px;
    font-family: var(--font-mono);
    font-size: 15px;
    font-weight: 600;
    background: var(--surface2);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 220ms;
  }

  input.prefixed {
    padding-left: 30px;
  }

  input.err {
    border-color: var(--errfg);
  }

  input:focus {
    border-color: var(--deep);
    background-color: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .hint {
    padding: 0 4px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .msg {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    color: var(--errfg);
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 300ms var(--ease-pop);
  }

  .msg :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
    font-size: 16px;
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
</style>
