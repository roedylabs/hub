<!--
  Password field of the guest pages: the shared `TextField` with its eye and a
  lock icon, and under it the Caps Lock hint while it has the focus (physical
  keyboard only). Showing one password never reveals another.

  Caps Lock is known only from key events (`#lib/caps-lock.ts`). The page's
  password fields share what they learnt: moving the focus to the other
  password field keeps it, leaving them forgets it. `capsLockAt()` names the
  field it shows under, for the page's status region.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/PasswordField.svelte`).
-->
<script lang="ts">
  import { CAPS_OFF, capsAfter } from '#lib/caps-lock.ts';
  import { caps, capsLockAt } from '#lib/components/auth/caps.svelte.ts';
  import { FieldMessage, type IconName, TextField } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    id: string;
    label: string;
    icon?: IconName | undefined;
    name: string;
    autocomplete: AutoFill;
    placeholder?: string | undefined;
    value: string;
    oninput: (value: string) => void;
    /** Red border (an error, also one whose text shows elsewhere). */
    invalid?: boolean | undefined;
    /** Error line under the field (`{id}-err`, added to `aria-describedby`). */
    error?: string | undefined;
    describedby?: string | undefined;
    /** Names of the eye ("Show password" / "Hide password"). */
    showLabel?: string | undefined;
    hideLabel?: string | undefined;
    /** Text of the Caps Lock hint. */
    capsText?: string | undefined;
    /** Locked (the sign-in's lock): the field and its eye disabled. */
    disabled?: boolean | undefined;
    input?: HTMLInputElement | undefined;
  }

  let {
    id,
    label,
    icon = 'ti-lock',
    name,
    autocomplete,
    placeholder,
    value,
    oninput,
    invalid = false,
    error = '',
    describedby,
    showLabel,
    hideLabel,
    capsText,
    disabled = false,
    input = $bindable(),
  }: Props = $props();

  const capsHere = $derived(capsLockAt() === id);

  function onKey(event: KeyboardEvent) {
    caps.state = capsAfter(caps.state, event);
  }

  /** Leaving the field forgets Caps Lock (it is only known from key events), except towards another password field. */
  function onBlur(event: FocusEvent) {
    const to = event.relatedTarget;
    if (caps.at === id) caps.at = null;
    if (!(to instanceof HTMLInputElement && to.dataset.pw !== undefined)) caps.state = CAPS_OFF;
  }

  $effect(() => () => {
    if (caps.at === id) {
      caps.at = null;
      caps.state = CAPS_OFF;
    }
  });
</script>

<TextField
  {id}
  data-pw=""
  {label}
  {icon}
  {name}
  {autocomplete}
  {placeholder}
  {value}
  {oninput}
  {invalid}
  {error}
  {describedby}
  secret={{
    show: showLabel ?? m.password_show(),
    hide: hideLabel ?? m.password_hide(),
    shortcut: (keys: string) => m.password_kbd_hint({ keys }),
  }}
  onkeydown={onKey}
  onkeyup={onKey}
  onfocus={() => (caps.at = id)}
  onblur={onBlur}
  {disabled}
  bind:input
>
  <!-- The hint is read by the page's status region instead -->
  {#if capsHere}<FieldMessage
      tone="soft"
      class="caps"
      icon="ti-arrow-big-up-lines"
      text={capsText ?? m.setup_pw_caps()}
      hidden
    />{/if}
</TextField>
