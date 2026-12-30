<!--
  One step of a setup in the frame of the hub's (`CardFrame`; sizes and levels
  in `setup-layout.ts`): the page of an app's setup shows one after another.
  Desktop (≥ 520 px): an empty background and a centred card whose top row
  holds the brand, the step bars (one column), the language and the
  light/dark button; in two columns heading, intro and overview left, fields
  and actions right. Mobile: a top bar with the same, the card as a scrolling
  panel, Back and the primary button in a bottom bar (no swipe back: going
  back is the button's job).

  Each step is one `<form>`: Enter anywhere on it (fields, heading, empty
  space) does what the primary button does. The card steps down through
  denser height levels until it fits (`SetupFit`).

  The overview lies on a tinted side panel (`CardFrame`) at the bottom of the
  left column, its last row on the line of the actions, with rails between
  the tiles; "Back" on the panel is card-coloured. A greyed-out primary
  button keeps the accent as a soft tint.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/AuthShell.svelte`).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { AppLogo } from '../../logo.ts';
  import type { Lang } from '../../settings.svelte.ts';
  import type { SetupBack, SetupBars, SetupOverview, SetupPrimary } from '../../setup-frame.ts';
  import {
    isSetupMobile,
    SETUP_DESK_LEVELS,
    SETUP_FIT,
    SETUP_MOB_LEVELS,
    sharedCardH,
    sharedLevel,
    stepLook,
    type SetupDeskLevel,
    type SetupFitTable,
    type SetupHead,
    type SetupLook,
    type SetupMobLevel,
  } from '../../setup-layout.ts';
  import Icon from '../Icon.svelte';
  import CardFrame from './CardFrame.svelte';

  interface Props {
    /** The app's logo in the brand. */
    logo: AppLogo;
    /** The name beside it. */
    appName: string;
    /** The language button: the language to switch to. The step follows the connected settings (`connectSettings`). */
    onlang: (lang: Lang) => void;
    /** The light/dark button: the scheme to switch to. */
    onmode: (mode: 'light' | 'dark') => void;
    title: string;
    /** Largest heading size in `cqi` of the left column (default 13.7; a long word that must not break needs less). */
    titleCqi?: number | undefined;
    /** Intro under the heading: a text, or a snippet that gets `short` at the denser levels. */
    intro?: string | Snippet<[short: boolean]> | undefined;
    /** Step bars in the brand row, on mobile under the top bar; none without. */
    bars?: SetupBars | undefined;
    /**
     * Heading and intro of every step in every language: in two columns the space above the overview, which then stays
     * where it is on every step and in every language.
     */
    heads?: readonly SetupHead[] | undefined;
    overview?: SetupOverview | undefined;
    /** Height levels of the step: its own values on top of the common ones (`deskLevels`, `mobLevels`). */
    desk?: readonly SetupDeskLevel[] | undefined;
    mob?: readonly SetupMobLevel[] | undefined;
    /** The setup's height-fit table, one for all its steps (default the hub's, `SETUP_FIT`). */
    fit?: SetupFitTable | undefined;
    /** What else changes the content's height (messages): refits from level 0. */
    contentKey?: string | undefined;
    /** "No connection" covers the page: hidden from screen readers. */
    hidden?: boolean | undefined;
    /** "Back" left of the primary button (locked while it is busy); without it the primary takes the full width. */
    back?: SetupBack | undefined;
    primary?: SetupPrimary | undefined;
    onsubmit?: (() => void) | undefined;
    /** Submit while the primary button is greyed out (the step is incomplete): no error, the step may move the focus. */
    onblocked?: (() => void) | undefined;
    /** Registers the heading and the card, for the focus and the shake. */
    reg?: ((key: 'heading' | 'card') => Attachment<HTMLElement>) | undefined;
    /** The step's fields (right column), with the current values and level. */
    fields: Snippet<[look: SetupLook, level: number]>;
  }

  let {
    logo,
    appName,
    onlang,
    onmode,
    title,
    titleCqi,
    intro,
    bars,
    heads = [],
    overview,
    desk = SETUP_DESK_LEVELS,
    mob = SETUP_MOB_LEVELS,
    fit: table = SETUP_FIT,
    contentKey = '',
    hidden = false,
    back,
    primary,
    onsubmit,
    onblocked,
    reg,
    fields,
  }: Props = $props();

  let form: HTMLFormElement | undefined = $state();
  /** Derived, so that the same function is no change, however the props are passed on (see `CardFrame`). */
  const register = $derived(reg);

  const levelsOf = (mobile: boolean): number => (mobile ? mob : desk).length;
  const lookOf = (w: number, two: boolean, level: number): SetupLook => stepLook(w, two, level, desk, mob);
  /** The steps share one level per window size. */
  const start = (w: number, h: number, two: boolean): number =>
    sharedLevel(w, h, two, levelsOf(isSetupMobile(w)), table);
  /** Desktop: the card as high as the setup's largest step at this level. */
  const cardMinOf = (w: number, two: boolean, level: number): number | null => sharedCardH(w, two, level, table);

  /**
   * The heads change the space above the overview (another app name in the titles): a refit from level 0 like other
   * content.
   */
  const headsKey = $derived(heads.map((h) => [h.title, ...h.long, ...h.short].join('\u0001')).join('\u0002'));

  const off = $derived(!!primary?.disabled);
  const busy = $derived(!!primary?.busy);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (off) onblocked?.();
    else onsubmit?.();
  }

  /** Enter anywhere on the step does what the primary button does; links and buttons keep their own Enter. */
  const CONTROLS =
    'textarea,select,a,button,[role="button"],[role="radio"],[role="dialog"],[role="alertdialog"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"]';
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented)
      return;
    if (!form || (e.target instanceof Element && e.target.closest(CONTROLS))) return;
    e.preventDefault();
    form.requestSubmit();
  }

  const goBack = () => {
    if (back && !busy) back.onback();
  };
</script>

{#snippet primaryInner()}
  {#if busy}
    <span class="spin"><Icon name="ti-loader-2" /></span><span>{primary?.busyLabel ?? primary?.label}</span>
  {:else}
    <span>{primary?.label}</span><span class="bi">
      <Icon name={primary?.icon ?? 'ti-arrow-right'} />
    </span>
  {/if}
{/snippet}

{#snippet backBtn(b: SetupBack, cls: string)}
  <button type="button" class="back {cls}" aria-disabled={busy ? 'true' : undefined} onclick={goBack}>
    <span class="bi"><Icon name="ti-arrow-left" /></span><span class="ell">{b.label}</span>
  </button>
{/snippet}

{#snippet deskButtons()}
  {#if back}{@render backBtn(back, 'lift press')}{/if}
  <button
    type="submit"
    class={['primary lift-sh press soft', { off, long: !!primary?.long }]}
    aria-disabled={off || busy ? 'true' : 'false'}
    aria-busy={busy ? 'true' : 'false'}
  >
    {@render primaryInner()}
  </button>
{/snippet}

{#snippet introBody(short: boolean)}
  {#if typeof intro === 'string'}{intro}{:else if intro}{@render intro(short)}{/if}
{/snippet}

{#snippet content(look: SetupLook, level: number)}
  <form
    bind:this={form}
    onsubmit={submit}
    novalidate
    class={{ two: look.two, 'btn-left': look.btnLeft, 'on-panel': look.two }}
    style:grid-template-columns={look.cols}
    style:column-gap={look.colGap}
    style:--f-h1={look.h1}
    style:--f-gap-l={look.gapL}
    style:--f-gap-m={look.gapM}
    style:--f-gap-f={look.gapF}
    style:--f-ctl={look.ctl}
    style:--f-pm={look.pm}
    style:--f-pfs={look.pfs}
    style:--f-hint={look.hint ? undefined : 'none'}
  >
    <div class="left">
      <div class="head">
        <div class="head-now">
          <h1 tabindex="-1" style:--cqi={titleCqi ? `${titleCqi}cqi` : undefined} {@attach register?.('heading')}>
            {title}
          </h1>
          {#if intro && look.intro}<p class="intro">{@render introBody(look.introShort)}</p>{/if}
        </div>
        {#if look.two}
          {#each heads as h, i (i)}
            {const parts = $derived(look.introShort ? h.short : h.long)}
            <div class="head-ghost" aria-hidden="true">
              <div class="ghost-h1" data-text={h.title}></div>
              {#if intro && look.intro}
                <div class="intro">
                  <span data-text={parts[0]}></span><b data-text={parts[1]}></b><span data-text={parts[2]}></span>
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      </div>
      {#if look.two && overview}
        <!-- At the bottom of the column, moved down beside the actions (a transform: the column keeps its height) -->
        <ol
          class="overview panel"
          aria-label={overview.label}
          style:padding-top={look.listTop}
          style:gap={look.listGap}
          style:--rail={look.listGap}
          style:transform={look.btnLeft ? undefined : `translateY(${parseFloat(look.btnTop) + parseFloat(look.ctl)}px)`}
        >
          {#each overview.items as label, i (i)}
            {const n = $derived(i + 1)}
            {const cur = $derived(n === overview.current)}
            {const past = $derived(n < overview.current)}
            <li class={{ cur, past }} aria-current={cur ? 'step' : undefined}>
              {#if n < overview.items.length}<span class="rail" aria-hidden="true"></span>{/if}
              <span class="num">
                {#if past}<Icon name="ti-check" />{:else}<span>{n}</span>{/if}
              </span>
              <span>{label}</span>
            </li>
          {/each}
        </ol>
      {/if}
    </div>

    <div class="right" style:margin="{look.fieldsTop} 0 0">
      {@render fields(look, level)}
    </div>

    {#if !look.mobile && primary}
      <div class="actions" style:margin-top={look.btnLeft ? '16px' : look.btnTop}>
        {@render deskButtons()}
      </div>
    {/if}
  </form>
{/snippet}

{#snippet bottomButtons()}
  {#if back}{@render backBtn(back, 'press')}{/if}
  <button
    type="button"
    class={['primary press soft', { off, long: !!primary?.long }]}
    aria-disabled={off || busy ? 'true' : 'false'}
    aria-busy={busy ? 'true' : 'false'}
    onclick={() => form?.requestSubmit()}
  >
    {@render primaryInner()}
  </button>
{/snippet}

{#snippet bottom()}
  {#if primary}
    <div class="bottom">{@render bottomButtons()}</div>
  {/if}
{/snippet}

<CardFrame
  {logo}
  {appName}
  {onlang}
  {onmode}
  {bars}
  {hidden}
  {reg}
  levels={levelsOf}
  {start}
  {lookOf}
  {cardMinOf}
  contentKey="{contentKey}|{headsKey}"
  onkey={onKey}
  {content}
  {bottom}
/>

<style>
  /* The step: one form; in two columns left (heading, intro, overview) and right (fields), the actions in a grid area.
     It fills the card (its height is the largest step's): the fields take the room, the actions sit at its bottom */
  form {
    position: relative;
    flex: 1 0 auto;
    display: grid;
    grid-template-areas: 'left' 'right' 'actions';
    grid-template-rows: auto 1fr auto;
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  form.two {
    grid-template-areas: 'left right' '. actions';
    grid-template-rows: 1fr auto;
  }

  /* The two densest two-column levels: the action row under the overview; in the DOM it still follows the fields */
  form.two.btn-left {
    grid-template-areas: 'left right' 'actions right';
    grid-template-rows: 1fr auto;
  }

  .left {
    grid-area: left;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .right {
    grid-area: right;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  /* The heading never wider than its column: "bei Roedy Mail" (TITLE_EM, setup-layout.ts) stays on one line; the same rule on every step */
  form .left {
    container-type: inline-size;
  }

  h1 {
    margin: 0;
    outline: none;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: var(--f-h1);
    line-height: 1.1;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  /* A line break in the title is kept in every layout */
  form h1,
  .ghost-h1 {
    font-size: min(var(--f-h1), var(--cqi, 13.7cqi));
    white-space: pre-line;
  }

  /* Heading and intro, and invisibly those of every step in both languages in the same cell (see `heads`) */
  .head {
    display: grid;
  }

  .head-now,
  .head-ghost {
    grid-area: 1 / 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .head-ghost {
    visibility: hidden;
    pointer-events: none;
  }

  .ghost-h1 {
    font-family: var(--font-serif);
    line-height: 1.1;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .head-ghost [data-text]::before {
    content: attr(data-text);
  }

  .head-ghost b {
    font-weight: 800;
    overflow-wrap: anywhere;
  }

  /* It may name a person: a long word breaks instead of leaving the column */
  .intro {
    margin: var(--f-pm);
    font-size: var(--f-pfs);
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }

  .overview {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
  }

  .overview li {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 14.5px;
    font-weight: 600;
    color: var(--mfg);
  }

  .overview li.cur,
  .overview li.past {
    color: var(--fg);
  }

  .overview li.cur {
    font-weight: 800;
  }

  .num {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--mfg);
    font-size: 13px;
    font-weight: 800;
    transition: background-color 300ms;
  }

  .num :global(svg) {
    font-size: 16px;
  }

  .past .num {
    background: var(--accsoft);
    color: var(--deep);
  }

  .cur .num {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  /* On the side panel: at the bottom of the column; to come = a card-coloured tile with a hairline, done = a soft
     accent tile with a check, current = the accent tile (tilted, lifted); the rail under a tile is accent-coloured once
     its step is done */
  .overview.panel {
    margin-top: auto;
  }

  .overview.panel li {
    position: relative;
  }

  .overview.panel .num {
    position: relative;
    background: var(--surface);
    color: var(--mfg);
    box-shadow: inset 0 0 0 1px var(--bd);
  }

  .overview.panel .past .num {
    background: color-mix(in oklab, var(--acc) 30%, var(--surface));
    color: var(--deep);
    box-shadow: none;
  }

  .overview.panel .cur .num {
    background: var(--acc);
    color: var(--accink);
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -2px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .rail {
    position: absolute;
    left: 13px;
    top: 100%;
    width: 2px;
    height: var(--rail);
    background: var(--bdhi);
    transition: background-color 300ms;
  }

  .past .rail {
    background: color-mix(in oklab, var(--acc) 60%, var(--surface));
  }

  /* "Back" on the side panel (the densest levels) is card-coloured, so it stands out from the panel's tint */
  form.on-panel.btn-left .actions .back {
    background: var(--surface);
  }

  /* Actions: Back directly left of the primary button, 1/3 : 2/3 */
  .actions {
    grid-area: actions;
    max-width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* A size container: the long label drops its icon in a narrow bar */
  .bottom {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 10px 16px;
    container-type: inline-size;
  }

  .back,
  .primary {
    min-width: 0;
    height: var(--f-ctl);
    border-radius: 9999px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    font-weight: 800;
  }

  /* A third of the row, but never less than its word needs */
  .back {
    flex: 1 1 0;
    min-width: min-content;
    gap: 6px;
    padding: 0 12px;
    background: var(--surface2);
    color: var(--fg);
    box-shadow: var(--sh-edge), var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms,
      opacity 220ms;
  }

  /* A label that needs two lines on the narrowest phone gets two of a length, not "…" alone in the second */
  .primary {
    flex: 2 1 0;
    gap: 10px;
    text-wrap: balance;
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

  .bottom .back,
  .bottom .primary {
    height: 52px;
  }

  .bottom .back {
    background: var(--surface);
  }

  .bottom .primary {
    padding: 0 22px;
  }

  /* A long label where the pill is narrow: one step smaller, with side padding so it never touches the pill's edge */
  form.btn-left .primary.long {
    gap: 8px;
    padding: 0 14px;
    font-size: 15px;
  }

  .bottom .primary.long {
    gap: 8px;
    padding: 0 12px;
    font-size: 15px;
  }

  /* On the narrowest phones the long label takes the room of its icon instead of ending in an ellipsis */
  @container (width < 372px) {
    .bottom .primary.long .bi {
      display: none;
    }
  }

  .primary.off {
    background: var(--surface2);
    color: var(--mfg);
    box-shadow: none;
    cursor: default;
  }

  /* Not ready yet: the pill keeps the accent as a soft tint, so it still reads as the main action */
  .primary.off.soft {
    background: color-mix(in oklab, var(--acc) 24%, var(--surface));
    color: color-mix(in oklab, var(--deep) 58%, var(--surface));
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

  :global([data-input='mouse']) .lift:hover {
    transform: translateY(-2px);
  }

  :global([data-input='mouse']) .lift-sh:not(.off, [aria-busy='true']):hover {
    transform: translateY(-2px);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh2);
  }

  /* Pressed, a button gives way under the mouse too: after the hover rules and as strong as theirs */
  :global([data-input]) .press:not(.off, [aria-busy='true']):active {
    transform: scale(0.98);
  }

  /* The lifted button keeps its hit area down to where it was, so a resting pointer at its lower edge does not flicker between hover and not. */
  .lift,
  .lift-sh {
    position: relative;
  }

  :global([data-input='mouse']) .lift:hover::after,
  :global([data-input='mouse']) .lift-sh:not(.off, [aria-busy='true']):hover::after {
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
