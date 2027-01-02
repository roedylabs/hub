<!--
  A field of a settings editor (canvas "Settings › Account", `fld()`): the
  label (with an optional link on the right, e.g. "Forgot password?", or an
  action that looks like one, e.g. "Default text"), the input, and under it a
  hint, the password rules or the error – plain red text after a red X,
  announced as an alert. A password field has the eye that shows and hides it
  (`bind:shown`: a page hides it again once it is saved). Enter runs `onenter`
  (the editor's main button).
  Besides text, email, password and search it takes an address (`url`) and a
  date with its time (`datetime-local`, the browser's own picker). A longer
  text is a text area (`multiline`: three lines, taller with its text or by
  dragging); there Enter starts a new line. A field that may stay empty says so after its
  label (`optional`); a greyed-out one (`disabled`) takes no input. Inside a
  form dialog it lies on the sunken surface (`--st-field-bg`).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from '../Icon.svelte';
  import { texts } from '../../i18n.ts';
  import type { IconName } from '../../icons.ts';

  const t = texts({
    en: { show: 'Show password', hide: 'Hide password', optional: 'optional' },
    de: { show: 'Passwort anzeigen', hide: 'Passwort verbergen', optional: 'optional' },
  });

  interface Rule {
    label: string;
    ok: boolean;
  }

  interface Link {
    label: string;
    /** Without it the link is a button: it changes the field instead of leading somewhere. */
    href?: string | undefined;
    /** The accessible name where the label alone says too little; it contains the label's words. */
    name?: string | undefined;
    onclick?: ((event: MouseEvent) => void) | undefined;
  }

  interface Props {
    id: string;
    label: string;
    value: string;
    /**
     * `bad` while the date field holds an incomplete entry, which its value shows as empty (`validity.badInput`);
     * reported again when the field is left.
     */
    oninput: (value: string, bad?: true) => void;
    type?: 'text' | 'email' | 'password' | 'search' | 'url' | 'datetime-local' | undefined;
    /** A text area instead of the input; `type`, `autocomplete`, `inputmode`, `mono` and `onenter` do not apply. */
    multiline?: boolean | undefined;
    autocomplete?: HTMLInputElement['autocomplete'] | undefined;
    inputmode?: 'text' | 'email' | 'numeric' | 'search' | 'url' | null | undefined;
    placeholder?: string | undefined;
    /** Language of the value where it is not the page's (the banner's German text in an English interface). */
    lang?: string | undefined;
    maxlength?: number | undefined;
    mono?: boolean | undefined;
    error?: string | null | undefined;
    hint?: string | undefined;
    rules?: Rule[] | undefined;
    link?: Link | null | undefined;
    /** Spans the editor's grid (`1 / -1`). */
    span?: boolean | undefined;
    /** Takes the focus when it appears. */
    focus?: boolean | undefined;
    /** The field may stay empty: "(optional)" after the label. */
    optional?: boolean | undefined;
    /** Greyed out, takes no input (an invitation's name while it has more than one address). */
    disabled?: boolean | undefined;
    onenter?: (() => void) | undefined;
    /** Whether the password shows (the eye). */
    shown?: boolean | undefined;
    isMobile: boolean;
  }

  let {
    id,
    label,
    value,
    oninput,
    type = 'text',
    multiline = false,
    autocomplete = 'off',
    inputmode = null,
    placeholder = '',
    lang,
    maxlength,
    mono = false,
    error = null,
    hint,
    rules,
    link = null,
    span = false,
    focus = false,
    optional = false,
    disabled = false,
    onenter,
    shown = $bindable(false),
    isMobile,
  }: Props = $props();

  let input = $state<HTMLInputElement | HTMLTextAreaElement | undefined>();
  const password = $derived(type === 'password' && !multiline);
  const described = $derived(
    [error ? `${id}-e` : null, hint ? `${id}-h` : null, rules?.length ? `${id}-r` : null].filter(Boolean).join(' ') ||
      undefined,
  );

  $effect(() => {
    if (focus && input) untrack(() => input?.focus());
  });

  /** The last report was of an incomplete date. */
  let incomplete = false;

  function typed(event: Event & { currentTarget: HTMLInputElement }) {
    const { value: text, validity } = event.currentTarget;
    incomplete = validity.badInput;
    if (incomplete) oninput(text, true);
    else oninput(text);
  }

  /** A date begun in an empty field, or removed again, leaves the value empty: browsers send no `input` for it. */
  function left(event: FocusEvent & { currentTarget: HTMLInputElement }) {
    if (incomplete || event.currentTarget.validity.badInput) typed(event);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.isComposing && onenter) {
      event.preventDefault();
      onenter();
    }
  }

  const ruleIcon = (ok: boolean): IconName => (ok ? 'ti-circle-check' : 'ti-circle-dashed');
</script>

<div class={['field', { span, mob: isMobile, off: disabled }]}>
  <div class="top">
    <label for={id}>
      {#if optional}{`${label} `}<span class="opt">({t.optional()})</span>{:else}{label}{/if}
    </label>
    {#if link?.href}
      <a class="link" href={link.href} aria-label={link.name} onclick={link.onclick}>{link.label}</a>
    {:else if link}
      <button type="button" class="link" aria-label={link.name} onclick={link.onclick}>{link.label}</button>
    {/if}
  </div>
  <div class={['wrap', { multi: multiline }]}>
    {#if multiline}
      <textarea
        bind:this={input}
        {id}
        rows="3"
        {value}
        oninput={(e) => oninput(e.currentTarget.value)}
        {placeholder}
        {lang}
        {maxlength}
        {disabled}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={described}
        class={{ err: !!error }}></textarea>
    {:else}
      <input
        bind:this={input}
        {id}
        type={password && shown ? 'text' : type}
        {value}
        oninput={typed}
        onblur={left}
        onkeydown={keydown}
        {autocomplete}
        {inputmode}
        autocapitalize="none"
        spellcheck="false"
        {placeholder}
        {lang}
        {maxlength}
        {disabled}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={described}
        class={{ mono, pw: password, err: !!error }}
      />
    {/if}
    {#if password}
      <button
        type="button"
        class="eye"
        aria-label={shown ? t.hide() : t.show()}
        aria-pressed={shown}
        onclick={() => (shown = !shown)}
      >
        <Icon name={shown ? 'ti-eye-off' : 'ti-eye'} />
      </button>
    {/if}
  </div>
  {#if hint}<span id="{id}-h" class="hint">{hint}</span>{/if}
  {#if rules?.length}
    <ul id="{id}-r" class="rules">
      {#each rules as rule (rule.label)}
        <li class={{ ok: rule.ok }}><Icon name={ruleIcon(rule.ok)} /><span>{rule.label}</span></li>
      {/each}
    </ul>
  {/if}
  {#if error}
    <span id="{id}-e" class="msg" role="alert"><Icon name="ti-x" /><span>{error}</span></span>
  {/if}
</div>

<style>
  .field {
    position: relative;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
    transition: opacity 220ms;
  }

  .field.off {
    opacity: 0.55;
  }

  .field.span {
    grid-column: 1 / -1;
  }

  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 0 4px;
  }

  label {
    font-size: 13.5px;
    font-weight: 700;
  }

  .opt {
    font-weight: 600;
    color: var(--mfg);
  }

  /* A target at least 24 px high at every font size: 4 px larger than its text, around which the ring stays. */
  .link {
    margin: -4px;
    padding: 4px;
    outline-offset: -2px;
    font-size: 13.5px;
    font-weight: 800;
    color: var(--deep);
    white-space: nowrap;
  }

  @media (hover: hover) {
    .link:hover {
      text-decoration: underline;
      text-decoration-thickness: 2px;
      text-underline-offset: 3px;
    }
  }

  .wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  /* Beside another text area (two fields in a grid's row) both are as tall as the taller one. */
  .wrap.multi {
    flex: 1 1 auto;
    align-items: stretch;
  }

  input,
  textarea {
    width: 100%;
    height: 50px;
    border-radius: 16px;
    border: 1.5px solid var(--bdhi);
    outline: none;
    padding: 0 16px;
    font-size: 15px;
    background: var(--st-field-bg, var(--surface));
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 220ms;
  }

  /* As tall as its text or placeholder; a browser without `field-sizing` keeps the three lines. */
  textarea {
    height: auto;
    min-height: 104px;
    max-height: 480px;
    field-sizing: content;
    resize: vertical;
    padding: 13px 16px;
    line-height: 1.5;
    font-family: inherit;
    color: inherit;
  }

  /* A search field looks like every other, without the browser's own clear button (Chromium and Safari draw one). */
  input[type='search'],
  input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  .mob :is(input, textarea) {
    background: var(--st-field-bg, var(--surface2));
  }

  input.pw {
    padding-right: 50px;
  }

  input.mono {
    font-family: var(--font-mono);
    letter-spacing: 0.12em;
  }

  :is(input, textarea).err {
    border-color: var(--errfg);
  }

  :is(input, textarea):focus {
    border-color: var(--deep);
    background-color: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .eye {
    position: absolute;
    right: 5px;
    width: 40px;
    height: 40px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 19px;
    transition:
      background-color 220ms,
      color 220ms;
  }

  @media (hover: hover) {
    .eye:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .eye:active {
    background: var(--hov);
  }

  .hint {
    padding: 0 4px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .rules {
    margin: 0;
    padding: 0 4px;
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
  }

  .rules li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 700;
    color: var(--mfg);
    transition: color 220ms;
  }

  .rules li.ok {
    color: var(--okfg);
  }

  .rules :global(svg) {
    font-size: 15px;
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
    animation: suPop 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .msg :global(svg) {
    font-size: 16px;
    flex-shrink: 0;
    margin-top: 1px;
    stroke-width: 2.6;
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
