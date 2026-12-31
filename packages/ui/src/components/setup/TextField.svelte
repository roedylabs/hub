<!--
  A text field of a setup, and of the hub's sign-in: the label, the field with
  an icon on its left, and under it what is wrong with it or, while nothing
  is, a hint. A live counter shows at the right of the label once the value
  comes near its limit (`count`), a button at the field's right edge
  (`action`, such as "Back to default"). What else stands under the field,
  above its error, are its children: a `FieldMessage` that is no error, or one
  with a button beside it.

  `secret` hides what is typed and brings the eye that shows it, under names
  of the page's own ("Show pairing code"). The eye is out of the Tab order
  (pointer, touch and screen readers reach it) and a mouse click on it keeps
  the focus in the field. From the keyboard, Alt+Shift+P (Option+Shift+P on
  macOS) in the field does the same; a visually hidden hint (`{id}-kbd`, last
  in `aria-describedby`) and the eye's tooltip name the shortcut.

  Any other attribute, event or attachment is the `<input>`'s own (`name`,
  `autocomplete`, `inputmode`, `maxlength`, `readonly` …). Sizes and colours
  come from the frame around it (`SetupShell`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepAdmin.svelte` and
  `apps/web/src/lib/components/auth/PasswordField.svelte`).
-->
<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Icon from '../Icon.svelte';
  import FieldMessage from './FieldMessage.svelte';
  import { texts } from '../../i18n.ts';
  import type { IconName } from '../../icons.ts';
  import { isApple } from '../../keys.ts';

  const t = texts({
    en: {
      keys: 'Alt+Shift+P',
      keys_mac: 'Option+Shift+P',
      shortcut: ({ keys }: { keys: string }) => `${keys} shows or hides what you type`,
    },
    de: {
      keys: 'Alt+Shift+P',
      keys_mac: 'Wahltaste+Shift+P',
      shortcut: ({ keys }) => `${keys} zeigt oder verbirgt die Eingabe`,
    },
  });

  interface Count {
    /** Length of the value as its limit counts it. */
    length: number;
    /** Length from which the counter shows. */
    from: number;
    /** The limit; the counter is red once it is reached. */
    max: number;
  }

  interface Secret {
    /** Names of the eye ("Show pairing code" / "Hide pairing code"). */
    show: string;
    hide: string;
    /** What the shortcut does, for screen readers (default "Alt+Shift+P shows or hides what you type"). */
    shortcut?: ((keys: string) => string) | undefined;
  }

  interface Action {
    icon: IconName;
    /** Accessible name; it names the field too where the page has several such buttons. */
    label: string;
    /** Tooltip (default `label`). */
    title?: string | undefined;
    onclick: () => void;
  }

  type Own = 'id' | 'value' | 'oninput' | 'type' | 'class' | 'style' | 'children' | 'aria-invalid' | 'aria-describedby';

  interface Props extends Omit<HTMLInputAttributes, Own> {
    /** Also of its parts: `{id}-err`, `{id}-hint`, `{id}-count`, `{id}-kbd`. */
    id: string;
    label: string;
    icon?: IconName | undefined;
    value: string;
    /** `input` for a page that changes what was typed, such as a limit in characters. */
    oninput: (value: string, input: HTMLInputElement) => void;
    type?: 'text' | 'email' | 'url' | 'tel' | undefined;
    /** In the monospaced font: a path, an address, a key. */
    mono?: boolean | undefined;
    hint?: string | undefined;
    /** The sentence under the field, or one per problem; the same one twice shows once. */
    error?: string | readonly string[] | undefined;
    /** Red border; by default with an `error`, on its own for one whose text shows elsewhere. */
    invalid?: boolean | undefined;
    /** More ids that describe the field, before its own. */
    describedby?: string | undefined;
    count?: Count | undefined;
    secret?: Secret | undefined;
    /** A button at the right edge, where the eye of a `secret` field is. */
    action?: Action | undefined;
    children?: Snippet | undefined;
    input?: HTMLInputElement | undefined;
  }

  let {
    id,
    label,
    icon,
    value,
    oninput,
    type = 'text',
    mono = false,
    hint,
    error,
    invalid,
    describedby,
    count,
    secret,
    action,
    children,
    disabled,
    onkeydown,
    input = $bindable(),
    ...rest
  }: Props = $props();

  const failed = $derived(!!error?.length);
  const bad = $derived(invalid ?? failed);
  const counted = $derived(!!count && count.length >= count.from);
  /** The page's ids and those of the parts that show, each once. */
  const described = $derived(
    [
      ...new Set([
        ...(describedby ?? '').split(' '),
        failed ? `${id}-err` : hint ? `${id}-hint` : '',
        counted ? `${id}-count` : '',
        secret ? `${id}-kbd` : '',
      ]),
    ]
      .filter(Boolean)
      .join(' '),
  );

  let shown = $state(false);
  const toggle = $derived(shown ? secret?.hide : secret?.show);
  /** The shortcut as the system names it: Option (de "Wahltaste") on macOS. */
  const keys = $derived(isApple() ? t.keys_mac() : t.keys());
  /** What is no text of a language: nothing to capitalize or to check. */
  const verbatim = $derived(!!secret || type === 'email' || type === 'url');

  /**
   * Alt+Shift+P (Option+Shift+P on macOS) shows or hides this field's value.
   * Matched on `code` (Option changes `key` on macOS), without Ctrl or Meta; no
   * character is typed, held-key repeats do nothing, the caret stays.
   */
  function keydown(event: KeyboardEvent & { currentTarget: EventTarget & HTMLInputElement }) {
    if (secret && event.code === 'KeyP' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) void flip(event.currentTarget);
    }
    onkeydown?.(event);
  }

  /** Switches the type and puts the selection back, which the switch may reset. */
  async function flip(el: HTMLInputElement) {
    const { selectionStart: start, selectionEnd: end, selectionDirection: dir } = el;
    shown = !shown;
    await tick();
    if (start === null || end === null) return;
    try {
      el.setSelectionRange(start, end, dir ?? undefined);
    } catch {
      // The field no longer supports a selection.
    }
  }
</script>

<div class="fld">
  {#if count}
    <div class="label-row">
      <label for={id}>{label}</label>
      <span id="{id}-count" class={['count', { on: counted, full: count.length >= count.max }]} aria-live="polite">
        {count.length} / {count.max}
      </span>
    </div>
  {:else}
    <label for={id}>{label}</label>
  {/if}
  <div class={['ctl', { bad }]}>
    {#if icon}<span class="icon"><Icon name={icon} /></span>{/if}
    <input
      autocapitalize={verbatim ? 'none' : undefined}
      spellcheck={verbatim ? 'false' : undefined}
      {...rest}
      {id}
      bind:this={input}
      class={{ mono }}
      type={!secret ? type : shown ? 'text' : 'password'}
      {value}
      oninput={(event) => oninput(event.currentTarget.value, event.currentTarget)}
      onkeydown={keydown}
      aria-invalid={bad ? 'true' : 'false'}
      aria-describedby={described || undefined}
      {disabled}
    />
    {#if secret}
      <button
        type="button"
        class="eye"
        tabindex="-1"
        onmousedown={(event) => event.preventDefault()}
        onclick={() => (shown = !shown)}
        aria-label={toggle}
        title="{toggle} ({keys})"
        aria-pressed={shown ? 'true' : 'false'}
        {disabled}
      >
        <Icon name={shown ? 'ti-eye-off' : 'ti-eye'} />
      </button>
      <span id="{id}-kbd" class="sr-only">{secret.shortcut?.(keys) ?? t.shortcut({ keys })}</span>
    {:else if action}
      <button
        type="button"
        class="action"
        onclick={action.onclick}
        aria-label={action.label}
        title={action.title ?? action.label}
        {disabled}
      >
        <Icon name={action.icon} />
      </button>
    {/if}
  </div>
  {@render children?.()}
  {#if typeof error === 'string' && error}
    <FieldMessage id="{id}-err" role="alert" text={error} />
  {:else if error?.length}
    <div id="{id}-err" class="msgs" role="alert">
      {#each new Set(error) as text (text)}<FieldMessage {text} />{/each}
    </div>
  {:else if hint}
    <p id="{id}-hint" class="hint">{hint}</p>
  {/if}
</div>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .msgs {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  /* The frame's dense levels leave it to screen readers alone, which `aria-describedby` still leads to it */
  .hint {
    display: var(--f-hint, block);
    margin: 0;
    padding: 0 4px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .label-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 0 4px;
  }

  label {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .label-row label {
    padding: 0;
  }

  .count {
    display: none;
    font-size: 12.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--mfg);
    transition: color 220ms;
  }

  .count.on {
    display: inline;
  }

  .count.full {
    font-weight: 800;
    color: var(--errfg);
  }

  .ctl {
    position: relative;
    display: flex;
    align-items: center;
  }

  .icon {
    position: absolute;
    left: 19px;
    display: grid;
    font-size: 19px;
    color: var(--fbd);
    pointer-events: none;
    transition: color 220ms;
  }

  .ctl:focus-within .icon {
    color: var(--deep);
  }

  .ctl.bad .icon {
    color: var(--errfg);
  }

  input {
    width: 100%;
    height: var(--f-ctl);
    border-radius: 18px;
    border: 1.5px solid var(--fbd);
    outline: none;
    padding: 0 18px 0 50px;
    font: inherit;
    font-size: 15.5px;
    color: var(--fg);
    background: var(--fbg);
    box-shadow: var(--sh1);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 300ms;
  }

  input.mono {
    font-family: var(--font-mono);
    font-size: 15px;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .ctl:not(:has(> .icon)) input {
    padding-left: 15px;
  }

  .ctl:has(> .eye) input {
    padding-right: 58px;
  }

  .ctl:has(> .action) input {
    padding-right: 46px;
  }

  /* Red border on an error; the focus style wins while the field has the focus */
  .bad input {
    border-color: var(--err);
  }

  input:focus {
    border-color: var(--deep);
    background-color: var(--surface);
    box-shadow:
      0 0 0 5px var(--accsoft),
      var(--sh1);
  }

  .eye,
  .action {
    position: absolute;
    right: 8px;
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

  .action {
    right: 6px;
    width: 38px;
    height: 38px;
    font-size: 17px;
  }

  /* Touch target of 44 px */
  .eye::after,
  .action::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  .action::after {
    inset: -3px;
  }

  :global([data-input='mouse']) :is(.eye, .action):hover {
    background: var(--hov);
    color: var(--fg);
  }

  .eye:active,
  .action:active {
    background: var(--hov);
  }
</style>
