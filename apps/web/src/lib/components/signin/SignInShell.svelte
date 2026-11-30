<!--
  Frame of the sign-in's steps (email, password, code, recovery code) on the
  shared guest-page frame (`AuthFrame` with `compact`). Desktop: one narrow
  card in the middle of the empty canvas with the deck tilted behind it; its
  top row holds the brand, the language and the light/dark button; under it
  the hero tile (the step's icon on the accent, tilted like the logo; rose
  with a lock), the heading, the intro, the step's fields and the actions
  ("Back" left of the primary button on the later steps). Mobile: the top bar
  with the brand, or "Back" on the later steps, the card as a scrolling
  panel and the primary button in a bottom bar.

  Each step is one `<form>`: Enter anywhere on it (fields, heading, empty
  space) does what the primary button does; links and buttons keep their own
  Enter. A greyed-out primary button keeps the accent as a soft tint and is
  not clickable.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import AuthFrame from '#lib/components/auth/AuthFrame.svelte';
  import { Icon, type IconName } from '@roedy/ui';
  import { DESK_LEVELS, MOB_LEVELS, isMobileWidth, stepLook, type Look } from '#lib/auth-layout.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    docTitle: string;
    title: string;
    intro: string;
    /** Hero tile: the step's icon; `bad` (a lock) rose with the error ink. */
    tile: { icon: IconName; bad?: boolean };
    /** "No connection" covers the page: hidden from screen readers. */
    hidden?: boolean | undefined;
    /** "Back" (desktop: left of the primary button; mobile: in the top bar); locked while a request runs. */
    back?: (() => void) | undefined;
    primary: { label: string; busyLabel: string; busy: boolean; off: boolean };
    onsubmit: () => void;
    /** Enter or the primary button while it is greyed out (not while busy). */
    onblocked?: (() => void) | undefined;
    reg: (key: 'heading' | 'card' | 'tile') => Attachment<HTMLElement>;
    /** Between the intro and the form (the code steps' account chip, the password step's account row). */
    head?: Snippet<[mobile: boolean]> | undefined;
    /** The step's fields and messages. */
    fields: Snippet<[mobile: boolean]>;
    /** Space above the form when `head` already took the section gap (default: the section gap). */
    formTop?: string | undefined;
    /** Gap between the form's parts (default 16 px). */
    formGap?: string | undefined;
  }

  let {
    docTitle,
    title,
    intro,
    tile,
    hidden = false,
    back,
    primary,
    onsubmit,
    onblocked,
    reg,
    head,
    fields,
    formTop,
    formGap = '16px',
  }: Props = $props();

  let form: HTMLFormElement | undefined = $state();

  /** One fixed look per width: the narrow card on desktop, the panel on mobile. */
  function lookOf(w: number): Look {
    const mobile = isMobileWidth(w);
    const base = stepLook(w, false, 0, DESK_LEVELS, MOB_LEVELS);
    return mobile
      ? { ...base, rootPad: '0', mainPad: '0 10px', cardMaxW: 'none', cardPad: '26px 22px 24px', stepM: '0' }
      : { ...base, rootPad: '0', mainPad: '48px 24px', cardMaxW: '452px', cardPad: '30px 36px 36px', stepM: '0' };
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (primary.busy) return;
    if (primary.off) onblocked?.();
    else onsubmit();
  }

  /** Enter anywhere on the step does what the primary button does; links and buttons keep their own Enter. */
  const CONTROLS =
    'textarea,select,a,button,[role="button"],[role="dialog"],[role="alertdialog"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"]';
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented)
      return;
    if (!form || (e.target instanceof Element && e.target.closest(CONTROLS))) return;
    e.preventDefault();
    form.requestSubmit();
  }

  const goBack = () => {
    if (back && !primary.busy) back();
  };
</script>

{#snippet primaryBtn(mobile: boolean)}
  <button
    type="submit"
    form="si-form"
    class="primary"
    class:mobile
    class:off={primary.off}
    aria-disabled={primary.off || primary.busy ? 'true' : 'false'}
    aria-busy={primary.busy ? 'true' : 'false'}
  >
    {#if primary.busy}
      <span class="spin"><Icon name="ti-loader-2" /></span><span>{primary.busyLabel}</span>
    {:else}
      <span class="ell">{primary.label}</span><span class="bi"><Icon name="ti-arrow-right" /></span>
    {/if}
  </button>
{/snippet}

{#snippet content(look: Look)}
  <div class="body" style:--f-ctl="54px">
    <div class="hero" style:margin-top={look.mobile ? '0' : '26px'}>
      <span class="tile" class:bad={tile.bad} aria-hidden="true" {@attach reg('tile')}><Icon name={tile.icon} /></span>
    </div>
    <h1 tabindex="-1" style:font-size={look.mobile ? '30px' : '34px'} {@attach reg('heading')}>{title}</h1>
    <p class="intro">{intro}</p>
    {@render head?.(look.mobile)}
    <form
      id="si-form"
      bind:this={form}
      onsubmit={submit}
      novalidate
      style:margin-top={formTop ?? (look.mobile ? '22px' : '24px')}
      style:gap={formGap}
    >
      {@render fields(look.mobile)}
      {#if !look.mobile}
        <div class="actions">
          {#if back}
            <button type="button" class="back" aria-disabled={primary.busy ? 'true' : undefined} onclick={goBack}>
              <span class="bi"><Icon name="ti-arrow-left" /></span><span class="ell">{m.login_back_short()}</span>
            </button>
          {/if}
          {@render primaryBtn(false)}
        </div>
      {/if}
    </form>
  </div>
{/snippet}

{#snippet bottom()}
  <div class="bottom">{@render primaryBtn(true)}</div>
{/snippet}

<AuthFrame
  {docTitle}
  themeToggle
  langToggle
  compact
  topBack={back ? { label: m.login_back_short(), onclick: goBack, disabled: primary.busy } : undefined}
  {hidden}
  {reg}
  levels={() => 1}
  columns={false}
  lookOf={(w: number) => lookOf(w)}
  onkey={onKey}
  {content}
  {bottom}
/>

<style>
  .body {
    position: relative;
    display: flex;
    flex-direction: column;
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .hero {
    display: flex;
  }

  /* The step's icon on the accent, tilted like the logo */
  .tile {
    width: 56px;
    height: 56px;
    border-radius: 19px;
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: 27px;
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transform: rotate(-6deg);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .tile.bad {
    background: var(--errsoft);
    color: var(--errfg);
  }

  h1 {
    margin: 20px 0 0;
    outline: none;
    font-family: var(--font-serif);
    font-weight: 400;
    line-height: 1.1;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .intro {
    margin: 10px 0 0;
    font-size: 15.5px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  form {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .actions {
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .bottom {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 10px 16px;
  }

  .back,
  .primary {
    position: relative;
    min-width: 0;
    height: var(--f-ctl);
    border-radius: 9999px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    font-weight: 800;
  }

  .back {
    flex: 1 1 0;
    gap: 6px;
    padding: 0 16px;
    background: var(--surface2);
    color: var(--fg);
    box-shadow: var(--sh-edge), var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms;
  }

  .primary {
    flex: 2 1 0;
    gap: 10px;
    padding: 0 20px;
    background: var(--acc);
    color: var(--accink);
    /* fixed value (button edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms,
      background-color 300ms,
      opacity 220ms;
  }

  .primary.mobile {
    height: 52px;
  }

  /* Greyed out: the pill keeps the accent as a soft tint, so it still reads as the main action */
  .primary.off {
    background: color-mix(in oklab, var(--acc) 24%, var(--surface));
    color: color-mix(in oklab, var(--deep) 58%, var(--surface));
    box-shadow: none;
    cursor: default;
  }

  .primary[aria-busy='true'],
  .back[aria-disabled='true'] {
    cursor: default;
  }

  .bi {
    display: grid;
    flex-shrink: 0;
    font-size: 19px;
  }

  .ell {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .spin {
    display: grid;
    font-size: 20px;
    animation: suSpin 800ms linear infinite;
  }

  /* Pressed, and lifted under a mouse; the lifted button keeps its hit area down to where it was */
  .back:active,
  .primary:not(.off, [aria-busy='true']):active {
    transform: scale(0.98);
  }

  :global([data-input='mouse']) .back:hover {
    transform: translateY(-2px);
  }

  :global([data-input='mouse']) .primary:not(.mobile, .off, [aria-busy='true']):hover {
    transform: translateY(-2px);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh2);
  }

  :global([data-input='mouse']) .back:hover::after,
  :global([data-input='mouse']) .primary:not(.mobile, .off, [aria-busy='true']):hover::after {
    content: '';
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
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

  @keyframes suSpin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
