<!--
  Frame of the sign-in's steps (email, password, code, recovery code) on the
  setup's card (`CardFrame` of `@roedy/ui` with `compact`). Desktop: one narrow
  card in the middle of the empty canvas with the deck tilted behind it; its
  top row holds the brand, the language and the light/dark button; under it
  the hero tile (the step's icon on the accent, tilted like the logo; rose
  with a lock), the heading, the intro, the step's fields and the actions
  ("Back" left of the primary button on the later steps). Mobile: the top bar
  with the brand, or "Back" on the later steps, the card as a scrolling
  panel and the primary button in a bottom bar.

  Under the primary button (mobile: under the fields) the email and password
  steps offer a passkey as another way in (`alt`).

  Each step is one `<form>`: Enter anywhere on it (fields, heading, empty
  space) does what the primary button does; links and buttons keep their own
  Enter. A greyed-out primary button keeps the accent as a soft tint and is
  not clickable.

  The password reset's screens use the same frame. Its result screens
  ("Check your inbox", "Password changed", "Link expired or invalid") have
  no form (`form={false}`): their content, the primary button (a plain
  button with `primary.onclick`, busy or greyed out like the form's, or a
  link with `primary.href`; none once a result screen has nothing left to
  do) and quiet links under it (`after`); the heading gets
  the focus on entering and, on mobile, the content sits in the middle of
  the panel (`center`). The hero tile may be sage (`ok`) or float. The
  invitation's "Invitation expired", "Request sent", "Invitation invalid"
  and "Invitation not loaded" use them too, and "Confirm email address".

  The two highest screens, "Set a new password" and "Check your inbox", ask
  for denser levels (`fit`): in a low window the card goes through them until
  all of it is in view, as the setup's steps do (`SetupFit`).
-->
<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { PALETTE } from '@roedy/tokens';
  import {
    CardFrame,
    Icon,
    type IconName,
    isSetupMobile,
    type ModeName,
    plainClick,
    type SetupLook,
    stepLook,
    ui,
  } from '@roedy/ui';
  import { LOGOS } from '#lib/brand.ts';
  import type { Lang } from '#lib/locale.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { guest } from '#lib/state/guest.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  interface Props {
    docTitle: string;
    title: string;
    /** Plain text, or a snippet (such as an address in bold). */
    intro: string | Snippet;
    /**
     * Hero tile: the step's icon on the accent; `bad` (a lock, a dead link) rose with the error ink, `ok` sage;
     * `float` bobs gently.
     */
    tile: { icon: IconName; bad?: boolean; ok?: boolean; float?: boolean };
    /** "No connection" covers the page: hidden from screen readers. */
    hidden?: boolean | undefined;
    /** "Back" (desktop: left of the primary button; mobile: in the top bar); locked while a request runs. */
    back?: (() => void) | undefined;
    /** Its label when it is not "Back" (the fresh sign-in's "Cancel"). */
    backLabel?: string | undefined;
    /**
     * The primary button: its icon (default an arrow), `onclick` on a screen without a form; greyed out (`off`) it is
     * not clickable; busy it shows `busyLabel` with a spinner. A result screen may have none, or a link (`href`, from
     * `resolve()`) that looks the same; with `onclick` too, that runs on a plain click in place of the navigation.
     */
    primary?:
      | {
          label: string;
          busyLabel?: string | undefined;
          busy?: boolean | undefined;
          off?: boolean | undefined;
          icon?: IconName | undefined;
          onclick?: (() => void) | undefined;
          href?: string | undefined;
        }
      | undefined;
    /** `false`: no form (a result screen), see above. */
    form?: boolean | undefined;
    onsubmit?: (() => void) | undefined;
    /** Enter or the primary button while it is greyed out (not while busy). */
    onblocked?: (() => void) | undefined;
    reg: (key: 'heading' | 'card' | 'tile') => Attachment<HTMLElement>;
    /** Between the intro and the form (the code steps' account chip, the password step's account row). */
    head?: Snippet<[mobile: boolean]> | undefined;
    /** The step's fields and messages (a result screen: its content under the intro). */
    fields?: Snippet<[mobile: boolean]> | undefined;
    /** Another way in under the primary button, inside the form (the passkey of the email and password steps). */
    alt?: Snippet<[mobile: boolean]> | undefined;
    /** Space above the form when `head` already took the section gap (default: the section gap). */
    formTop?: string | undefined;
    /** Gap between the form's parts (default 16 px, less at a denser level). */
    formGap?: string | undefined;
    /** A result screen: space above the desktop primary button (default: the section gap). */
    actionsTop?: string | undefined;
    /** A result screen: quiet links under the primary button (in the card on mobile too). */
    after?: Snippet | undefined;
    /** A result screen: its content centred in the mobile panel. */
    center?: boolean | undefined;
    /** In a low window the card gets denser until all of it is in view (desktop; see `LEVELS`). */
    fit?: boolean | undefined;
    /** With `fit`: what else changes the content's height (messages); the level is found anew. */
    contentKey?: string | undefined;
  }

  let {
    docTitle,
    title,
    intro,
    tile,
    hidden = false,
    back,
    backLabel,
    primary,
    form: hasForm = true,
    onsubmit,
    onblocked,
    reg,
    head,
    fields,
    alt,
    formTop,
    formGap = 'max(10px, 16px - 2px * var(--f-tight))',
    actionsTop,
    after,
    center = false,
    fit = false,
    contentKey,
  }: Props = $props();

  $effect(() => guest.entitle(docTitle));

  let form: HTMLFormElement | undefined = $state();
  let heading: HTMLElement | undefined = $state();
  const busy = $derived(!!primary?.busy);
  const off = $derived(!!primary?.off);

  /** A result screen: the heading gets the focus on entering (desktop without scrolling), under "No connection" later. */
  const focusNow = () =>
    void tick().then(() => heading?.focus(isSetupMobile(ui.width) ? undefined : { preventScroll: true }));
  let focusLater = false;
  onMount(() => {
    if (hasForm) return;
    if (hidden) focusLater = true;
    else focusNow();
  });
  $effect(() => {
    if (hidden || !focusLater) return;
    focusLater = false;
    focusNow();
  });

  /**
   * The levels of a screen with `fit`, on the desktop: the first is every screen's look, the second only brings the card
   * closer to the window's edges. From the third on the card is `tight` (1 to 4): its sides are the phone's, and what it
   * holds gets smaller with each level (the styles here and in the screens count from `--f-tight`). The phone keeps one
   * look: its main button stands at the window's bottom edge at any height.
   */
  const LEVELS = 6;
  const tightOf = (level: number): number => Math.max(0, level - 1);

  /** The look at a width and level: the narrow card on desktop, the panel on mobile. */
  function lookOf(w: number, level: number): SetupLook {
    const base = { ...stepLook(w, false, 0), rootPad: '0', stepM: '0' };
    if (isSetupMobile(w)) return { ...base, mainPad: '0 10px', cardMaxW: 'none', cardPad: '26px 22px 24px' };
    const tight = tightOf(level);
    return {
      ...base,
      cardMaxW: '452px',
      // The tilted deck reaches 7 px above the card and 19 px below it: with less, its corner would make the page scroll.
      mainPad: level ? `${23 - 3 * level}px 24px 20px` : '48px 24px',
      cardPad: tight ? `${28 - 2 * tight}px 22px ${26 - 2 * tight}px` : '30px 36px 36px',
    };
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (off) onblocked?.();
    else onsubmit?.();
  }

  /** Enter anywhere on the step does what the primary button does; links and buttons keep their own Enter. */
  const CONTROLS =
    'textarea,select,a,button,[role="button"],[role="dialog"],[role="alertdialog"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"]';
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented)
      return;
    if (!hasForm || !form || (e.target instanceof Element && e.target.closest(CONTROLS))) return;
    e.preventDefault();
    form.requestSubmit();
  }

  /** "Back", or the screen's own label for it; read on every render, so it follows the language button. */
  const backText = $derived(backLabel ?? m.login_back_short());
  const goBack = () => {
    if (back && !busy) back();
  };
</script>

{#snippet primaryInner(p: NonNullable<Props['primary']>)}
  {#if busy}
    <span class="spin"><Icon name="ti-loader-2" /></span><span>{p.busyLabel ?? p.label}</span>
  {:else}
    <span class="ell">{p.label}</span><span class="bi"><Icon name={p.icon ?? 'ti-arrow-right'} /></span>
  {/if}
{/snippet}

{#snippet primaryBtn(mobile: boolean)}
  {#if primary && hasForm}
    <button
      type="submit"
      form="si-form"
      class={['primary', { mobile, off }]}
      aria-disabled={off || busy ? 'true' : 'false'}
      aria-busy={busy ? 'true' : 'false'}
    >
      {@render primaryInner(primary)}
    </button>
  {:else if primary?.href}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- the page passes a resolve() result -->
    <a class={['primary', { mobile }]} href={primary.href} onclick={plainClick(primary.onclick)}>
      {@render primaryInner(primary)}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  {:else if primary}
    <button
      type="button"
      class={['primary', { mobile, off }]}
      aria-disabled={off || busy ? 'true' : undefined}
      aria-busy={busy ? 'true' : undefined}
      onclick={() => {
        if (!off && !busy) primary.onclick?.();
      }}
    >
      {@render primaryInner(primary)}
    </button>
  {/if}
{/snippet}

{#snippet content(look: SetupLook, level: number)}
  <div class={['body', { mobile: look.mobile }]} style:--f-tight={tightOf(level)}>
    <div class="hero">
      <span class={['float', { on: tile.float }]}>
        <span
          class={['tile', { bad: tile.bad, ok: tile.ok }]}
          aria-hidden="true"
          style:--sage={tile.ok ? PALETTE.sage[0] : undefined}
          style:--sage-ink={tile.ok ? PALETTE.sage[1] : undefined}
          {@attach reg('tile')}
        >
          <Icon name={tile.icon} />
        </span>
      </span>
    </div>
    <h1 tabindex="-1" bind:this={heading} {@attach reg('heading')}>{title}</h1>
    <p class="intro">
      {#if typeof intro === 'string'}{intro}{:else}{@render intro()}{/if}
    </p>
    {@render head?.(look.mobile)}
    {#if hasForm}
      <form
        id="si-form"
        bind:this={form}
        onsubmit={submit}
        novalidate
        style:margin-top={formTop ?? 'var(--f-gap)'}
        style:gap={formGap}
      >
        {@render fields?.(look.mobile)}
        {#if !look.mobile}
          <div class="actions">
            {#if back}
              <button type="button" class="back" aria-disabled={busy ? 'true' : undefined} onclick={goBack}>
                <span class="bi"><Icon name="ti-arrow-left" /></span><span class="ell">{backText}</span>
              </button>
            {/if}
            {@render primaryBtn(false)}
          </div>
        {/if}
        {@render alt?.(look.mobile)}
      </form>
    {:else}
      {@render fields?.(look.mobile)}
      {#if !look.mobile && primary}
        <div class="actions result" style:margin-top={actionsTop ?? 'var(--f-gap)'}>{@render primaryBtn(false)}</div>
      {/if}
      {@render after?.()}
    {/if}
  </div>
{/snippet}

{#snippet bottom()}
  <!-- Below the page's main part: a link there gets a landmark of its own, so that screen readers do not miss it. -->
  <svelte:element this={!hasForm && primary?.href ? 'nav' : 'div'} class="bottom">
    {@render primaryBtn(true)}
  </svelte:element>
{/snippet}

<CardFrame
  logo={LOGOS.hub}
  appName={session.appName}
  onlang={(lang: Lang) => prefs.set({ lang })}
  onmode={(mode: ModeName) => prefs.set({ mode })}
  compact
  topBack={back ? { label: backText, onclick: goBack, disabled: busy } : undefined}
  {center}
  {hidden}
  {reg}
  levels={(mobile: boolean) => (fit && !mobile ? LEVELS : 1)}
  lookOf={(w: number, _two: boolean, level: number) => lookOf(w, level)}
  {contentKey}
  onkey={onKey}
  {content}
  bottom={primary ? bottom : undefined}
/>

<style>
  /* The height of fields and buttons and the gap between the card's sections, for what a screen puts in here too */
  .body {
    --f-ctl: calc(54px - 2px * var(--f-tight));
    --f-gap: calc(24px - 3px * var(--f-tight));
    position: relative;
    display: flex;
    flex-direction: column;
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .body.mobile {
    --f-gap: 22px;
  }

  /* A link in the card is quiet: a tint under the pointer in place of the line that `base.css` draws */
  .body :global(a) {
    text-decoration: none;
  }

  .hero {
    margin-top: calc(26px - 4px * var(--f-tight));
    display: flex;
  }

  .mobile .hero {
    margin-top: 0;
  }

  /* The step's icon on the accent, tilted like the logo */
  .tile {
    width: calc(56px - 4px * var(--f-tight));
    height: calc(56px - 4px * var(--f-tight));
    border-radius: calc(19px - 1.3px * var(--f-tight));
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: calc(27px - 2px * var(--f-tight));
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

  .tile.ok {
    background: var(--sage);
    color: var(--sage-ink);
  }

  /* A result screen's tile bobs gently (reduced motion stops it, `@roedy/tokens`) */
  .float {
    display: inline-flex;
  }

  .float.on {
    animation: suFloat 3.6s ease-in-out infinite;
  }

  h1 {
    margin: calc(20px - 2px * var(--f-tight)) 0 0;
    outline: none;
    font-family: var(--font-serif);
    font-size: calc(34px - 2px * var(--f-tight));
    font-weight: 400;
    line-height: 1.1;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .mobile h1 {
    font-size: 30px;
  }

  /* It may name an address: a long one breaks instead of leaving the card */
  .intro {
    margin: calc(10px - 1px * var(--f-tight)) 0 0;
    font-size: 15.5px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
    overflow-wrap: anywhere;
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

  .actions.result {
    gap: 0;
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

  /* A third of the row, but never less than its word needs ("Abbrechen") */
  .back {
    flex: 1 1 0;
    min-width: min-content;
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
    text-decoration: none;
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

  /* Lifted under a mouse, unless it is locked; the lifted button keeps its hit area down to where it was */
  :global([data-input='mouse']) .back:not([aria-disabled='true']):hover {
    transform: translateY(-2px);
  }

  :global([data-input='mouse']) .primary:not(.mobile, [aria-disabled='true']):hover {
    transform: translateY(-2px);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh2);
  }

  :global([data-input='mouse']) .back:not([aria-disabled='true']):hover::after,
  :global([data-input='mouse']) .primary:not(.mobile, [aria-disabled='true']):hover::after {
    content: '';
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
  }

  /* Pressed: it gives, also while a mouse lifts it */
  :global([data-input]) .back:not([aria-disabled='true']):active,
  :global([data-input]) .primary:not([aria-disabled='true']):active {
    transform: scale(0.98);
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

  @keyframes suFloat {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-9px);
    }
  }
</style>
