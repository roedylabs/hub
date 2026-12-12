<!--
  Frame shared by `AuthShell` (form screens) and `AuthResult` (result
  screens) of the guest pages (`#lib/auth-layout.ts`). Desktop (≥ 520 px): an
  empty background and a centred card whose top row holds the brand, the
  step bars and the light/dark button; mobile: a top bar with the same, the
  card as a scrolling panel and the screen's bottom bar. The card steps down
  through denser height levels until it fits (`AuthFit`). There is no swipe
  back: going back is the "Back" button's job.

  The setup's frame (`panel`, `langToggle`): a language button (DE/EN) next
  to light/dark; in two columns a tinted panel behind the left column (the
  step overview shows the progress, so the brand row has no step bars); on
  mobile the step bars run across the width under the top bar.

  The sign-in's frame (`compact`): one narrow card with a hairline and, on
  desktop, a card in the accent's soft tone tilted behind it (the deck,
  swinging in once); on mobile the top bar shows "Back" (`topBack`) in place
  of the brand on the later steps; under the card the organization's links
  (help, legal notice, privacy policy, terms of use, those set), each in a
  new tab, on mobile between the panel and the bottom bar.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/AuthFrame.svelte`).
-->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { errorTones, Icon, Logo, ui } from '@roedy/ui';
  import { AuthFit } from '#lib/auth-fit.svelte.ts';
  import type { Bars } from '#lib/components/auth/types.ts';
  import type { Look } from '#lib/auth-layout.ts';
  import { FOLD_EASE, FOLD_MS } from '#lib/fold.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { locales } from '#lib/paraglide/runtime.js';
  import { fitLang, prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';
  import { guest } from '#lib/state/guest.svelte.ts';

  interface Props {
    docTitle: string;
    bars?: Bars | undefined;
    themeToggle?: boolean | undefined;
    /** Language button (DE/EN) before the light/dark button. */
    langToggle?: boolean | undefined;
    /** The setup's frame: side panel in two columns, step bars under the mobile top bar (see above). */
    panel?: boolean | undefined;
    /** The sign-in's frame: narrow card, hairline, the deck behind it (see above). */
    compact?: boolean | undefined;
    /** Mobile: "Back" in the top bar instead of the brand (`compact`). */
    topBack?: { label: string; onclick: () => void; disabled?: boolean } | undefined;
    /** Mobile: the card's content centred in the panel (`compact`'s result screens). */
    center?: boolean | undefined;
    hidden?: boolean | undefined;
    reg: (key: 'heading' | 'card') => Attachment<HTMLElement>;
    /** Number of height levels on mobile or desktop. */
    levels: (mobile: boolean) => number;
    /** Two columns possible at all (read once). */
    columns: boolean;
    /** Level a fit starts from (default 0). */
    start?: ((w: number, h: number, two: boolean) => number) | undefined;
    /** Values of the screen at width `w`, two columns `two` and level `level`. */
    lookOf: (w: number, two: boolean, level: number) => Look;
    /** Desktop: the card's least height (px) at the level, or `null`. */
    cardMinOf?: ((w: number, two: boolean, level: number) => number | null) | undefined;
    contentKey?: string | undefined;
    /** Keys anywhere on the page (the form screens' Enter). */
    onkey?: ((e: KeyboardEvent) => void) | undefined;
    /** Inside the card, after the brand row (desktop). */
    content: Snippet<[look: Look, level: number]>;
    /** Mobile: the bar under the panel. */
    bottom?: Snippet | undefined;
  }

  let {
    docTitle,
    bars,
    themeToggle = false,
    langToggle = false,
    panel = false,
    compact = false,
    topBack,
    center = false,
    hidden = false,
    reg,
    levels,
    columns,
    start,
    lookOf,
    cardMinOf,
    contentKey = '',
    onkey,
    content,
    bottom,
  }: Props = $props();

  let root: HTMLDivElement | undefined = $state();
  let card: HTMLDivElement | undefined = $state();
  /** A text field of the page has the focus: on a phone its on-screen keyboard is open (or may open). */
  const TYPING =
    'input:not([type="checkbox"],[type="radio"],[type="button"],[type="submit"]),textarea,[contenteditable]';
  function typing(): boolean {
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    return !!el && !!root?.contains(el) && el.matches(TYPING);
  }

  const fit = new AuthFit({
    root: () => root,
    card: () => card,
    levels: (mobile) => levels(mobile),
    // Read once: a screen keeps its frame.
    columns: untrack(() => columns),
    // Both languages fit to the same level: first the other one, then the chosen one.
    lang: {
      other: () => locales.find((l) => l !== prefs.lang) ?? prefs.lang,
      set: (lang) => (fitLang.value = lang),
    },
    keyboard: typing,
    start: (w, h, two) => start?.(w, h, two) ?? 0,
  });

  const look = $derived(lookOf(fit.w, fit.two, fit.level));
  const mobile = $derived(look.mobile);

  /** Desktop: the card's least height at this level. */
  const cardMin = $derived(!mobile ? (cardMinOf?.(fit.w, fit.two, fit.level) ?? null) : null);
  const dark = $derived(ui.dark);

  $effect(() => {
    const el = root;
    return el ? untrack(() => fit.observe(el)) : undefined;
  });
  /**
   * Mobile: the focused field in view inside the panel as the on-screen keyboard opens or the focus moves; at an
   * edge it moves to a third of the panel's height.
   */
  function reveal() {
    const el = document.activeElement;
    if (!mobile || !card || !(el instanceof HTMLElement) || !card.contains(el) || !el.matches(TYPING)) return;
    const r = el.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    // Without a layout (a hidden page, tests) there is nothing to reveal.
    if (!cr.height || (r.top >= cr.top + 12 && r.bottom <= cr.bottom - 12)) return;
    const top = card.scrollTop + (r.top - cr.top) - Math.max(16, (cr.height - r.height) / 3);
    card.scrollTo({ top, behavior: ui.motion ? 'smooth' : 'auto' });
  }
  $effect(() => {
    void fit.h;
    if (!mobile) return;
    const id = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(id);
  });
  let revealT: ReturnType<typeof setTimeout> | undefined;
  function onFocusIn() {
    if (!mobile) return;
    clearTimeout(revealT);
    revealT = setTimeout(reveal, 60);
  }
  $effect(() => () => clearTimeout(revealT));

  // Content of another height (language, messages): from level 0 again.
  let lastKey: string | null = null;
  $effect(() => {
    const key = `${contentKey}|${prefs.lang}`;
    // Only in the chosen language: while the fit measures the other one, a key with texts (the name's messages)
    // reads that language's. Taken as a change, each switch of the measuring language restarted the fit, which
    // switched it again: an endless loop of microtasks that froze the page.
    if (fitLang.value !== null) return;
    if (lastKey !== null && key !== lastKey) untrack(() => fit.relayout());
    lastKey = key;
  });

  // Document title per screen and language.
  $effect(() => {
    guest.title = docTitle;
  });
  $effect(() => () => {
    if (guest.title === docTitle) guest.title = null;
  });

  // Hover styles only while a mouse is in use (the last pointer), so a tapped button does not stay lifted.
  const finePointer = (): 'mouse' | 'touch' => {
    try {
      return matchMedia('(hover: hover) and (pointer: fine)').matches ? 'mouse' : 'touch';
    } catch {
      return 'mouse';
    }
  };
  let input = $state<'mouse' | 'touch'>(finePointer());
  function onPointer(e: PointerEvent) {
    const kind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    if (kind !== input) input = kind;
  }

  const barList = $derived(
    bars ? Array.from({ length: bars.total }, (_, i) => ({ long: i + 1 === bars.n, on: i + 1 <= bars.n })) : [],
  );

  /** Guests change the theme only in this browser (`prefs` without `load()`), as on the sign-in page before. */
  function toggleMode() {
    prefs.set({ mode: dark ? 'light' : 'dark' });
  }
  const modeLabel = $derived(dark ? m.theme_light() : m.theme_dark());

  /**
   * The language button shows the current language's code and switches to the other one; its name is the code and
   * the switch in the other language ("EN Auf Deutsch umstellen", "DE Switch to English"), that part marked with its
   * `lang` for screen readers.
   */
  const otherLang = $derived(locales.find((l) => l !== prefs.lang) ?? prefs.lang);
  const langLabel = $derived(m.lang_switch({}, { locale: otherLang }));
  function toggleLang() {
    prefs.set({ lang: otherLang });
  }

  /**
   * Side panel behind the left column (two columns): as wide as the card's left padding, the left column and half of
   * the column gap. Roomy levels inset it from the card's edge with a concentric radius; at the dense levels (card
   * padding under 34 px) the brand would touch an inset edge, so it runs to the card's edge.
   */
  const CARD_R = 36;
  const panelBox = $derived.by(() => {
    if (!panel || mobile || !look.two) return null;
    const px = parseFloat(look.cardPad.split(' ')[1] ?? '0') || 0;
    const col = parseFloat(look.colGap) || 0;
    const share = look.full ? 0.4 : 1 / 2.8;
    const inset = px >= 40 ? 12 : px >= 34 ? 10 : 0;
    return {
      inset: `${inset}px`,
      radius: inset ? `${CARD_R - inset}px` : `${CARD_R}px 0 0 ${CARD_R}px`,
      width: `calc((100% - ${2 * px + col}px) * ${share} + ${px - inset + col / 2}px)`,
    };
  });
  /** Step bars: not in the brand row while the panel's overview shows the progress; on mobile under the top bar. */
  const barsInRow = $derived(!panel || (!mobile && !look.two));
  const barsBelow = $derived(panel && mobile && !!bars);

  /** The sign-in's frame: the organization's links under the card, those set (Administration › Organization). */
  const legalLinks = $derived(
    compact
      ? (
          [
            ['help', m.legal_help()],
            ['imprint', m.legal_imprint()],
            ['privacy', m.legal_privacy()],
            ['terms', m.legal_terms()],
          ] as const
        ).flatMap(([key, label]) => {
          const href = session.legal[key];
          return href ? [{ key, href, label }] : [];
        })
      : [],
  );

  /** Duration of the switch of an inline editor (slide of "Back", the card's height); 0 with motion off. */
  const switchMs = $derived(ui.motion ? FOLD_MS : 0);
</script>

{#snippet brand(top: boolean)}
  <div class="brand" class:top>
    <span class="logo"><Logo logo={session.logo} /></span>
    <span class="name">{session.appName}</span>
  </div>
{/snippet}

{#snippet stepBars(cls: string)}
  {#if bars && barsInRow}
    <div class="bars {cls}" role="img" aria-label={bars.label}>
      {#each barList as bar, i (i)}
        <span class="bar" class:long={bar.long} class:on={bar.on}></span>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet tools(top: boolean)}
  {#if themeToggle || langToggle}
    <div class="tools" class:top>
      {@render stepBars(top ? 'top-bars' : '')}
      <div class="switches">
        {#if langToggle}
          <!-- The visible code is part of the name (WCAG 2.5.3), the switch follows in the other language -->
          <button type="button" class="mode lang" onclick={toggleLang} title={langLabel}>
            <span class="code">{prefs.lang.toUpperCase()}</span>
            <span class="sr-only" lang={otherLang}>{langLabel}</span>
          </button>
        {/if}
        {#if themeToggle}
          <button type="button" class="mode" onclick={toggleMode} aria-label={modeLabel} title={modeLabel}>
            <Icon name={dark ? 'ti-sun' : 'ti-moon'} />
          </button>
        {/if}
      </div>
    </div>
  {:else}
    {@render stepBars(top ? 'top-bars' : '')}
  {/if}
{/snippet}

{#snippet cardBox()}
  <div
    bind:this={card}
    class="card"
    class:panel
    class:compact
    class:mid={mobile && ((!bars && !columns && !compact) || center)}
    style:min-height={cardMin !== null ? `${cardMin}px` : undefined}
    style:max-width={look.cardMaxW}
    style:padding={look.cardPad}
    {@attach reg('card')}
  >
    {#if panelBox}
      <!-- A layer behind the content: nothing in the layout moves, so the fit levels stay as measured -->
      <div
        class="side"
        aria-hidden="true"
        style:inset="{panelBox.inset} auto {panelBox.inset}
        {panelBox.inset}"
        style:width={panelBox.width}
        style:border-radius={panelBox.radius}
      ></div>
    {/if}
    {#if !mobile}
      <div class="brand-row" style:margin={look.stepM}>
        {@render brand(false)}
        {@render tools(false)}
      </div>
    {/if}

    {@render content(look, fit.level)}
  </div>
{/snippet}

<div class="stage" class:mobile style={errorTones(dark)}>
  <div
    bind:this={root}
    class="root"
    class:mobile
    data-fitting={fit.fitting ? '' : undefined}
    data-level={fit.level}
    data-input={input}
    aria-hidden={hidden ? 'true' : undefined}
    inert={hidden}
    tabindex="-1"
    onpointerdown={onPointer}
    onpointerover={onPointer}
    onkeydown={onkey}
    onfocusin={onFocusIn}
    style:padding={look.rootPad}
    style:--switch="{switchMs}ms {FOLD_EASE}"
    style:--sw-ms="{switchMs}ms"
  >
    <div class="column" class:compact>
      {#if mobile}
        <header class="head">
          <div class="topbar" class:compact>
            {#if topBack}
              <button
                type="button"
                class="top-back"
                onclick={() => {
                  if (!topBack.disabled) topBack.onclick();
                }}
                aria-disabled={topBack.disabled ? 'true' : undefined}
              >
                <Icon name="ti-chevron-left" />
                <span>{topBack.label}</span>
              </button>
            {:else}
              {@render brand(true)}
            {/if}
            {@render tools(true)}
          </div>
          {#if barsBelow && bars}
            <!-- One bar per step across the width, the current one three times as long -->
            <div class="bars below" role="img" aria-label={bars.label}>
              {#each barList as bar, i (i)}
                <span class="bar" class:long={bar.long} class:on={bar.on}></span>
              {/each}
            </div>
          {/if}
        </header>
      {/if}

      <!-- Mobile without step bars (sign-in, invitation): 18 px between the panel and the bottom bar's padding -->
      <main style:padding={mobile && !bars && !compact ? '0 10px 18px' : look.mainPad}>
        {#if compact && !mobile}
          <!-- The deck: a card in the accent's soft tone tilted behind the card, as large as it; it swings in once -->
          <div class="deck-wrap" style:max-width={look.cardMaxW}>
            <div class="deck" aria-hidden="true"></div>
            {@render cardBox()}
          </div>
        {:else}
          {@render cardBox()}
        {/if}
      </main>

      {#if legalLinks.length}
        <footer>
          {#each legalLinks as link (link.key)}
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the organization's own pages -->
            <a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>
          {/each}
        </footer>
      {/if}

      {#if mobile && bottom}{@render bottom()}{/if}
    </div>
  </div>
</div>

<style>
  .stage {
    position: relative;
    height: calc(100dvh - var(--sat) - var(--sab));
    min-width: 320px;
    min-height: 480px;
    display: flex;
    flex-direction: column;
    overflow: clip;
    background: var(--cnv);
    transition: background-color 300ms;
  }

  /* Mobile: never taller than the window, also while the on-screen keyboard shrinks it (resizes-content): top bar and
     bottom bar stay on screen and only the panel scrolls */
  .stage.mobile {
    min-height: 0;
  }

  .root {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 16px;
    overflow-x: hidden;
    overflow-y: auto;
    outline: none;
    scrollbar-width: none;
    background: var(--cnv);
    color: var(--fg);
    font-size: 15px;
    -webkit-font-smoothing: antialiased;
    --fbd: color-mix(in oklab, var(--acc) 50%, var(--deep));
    --fbg: color-mix(in oklab, var(--acc) 6%, var(--surface));
    transition:
      background-color 300ms,
      color 300ms;
  }

  .root::-webkit-scrollbar {
    display: none;
  }

  /* While the height fit runs nothing animates: a size still easing from the previous level would be measured. */
  .root[data-fitting],
  .root[data-fitting] :global(*),
  .root[data-fitting] :global(*::before),
  .root[data-fitting] :global(*::after) {
    transition: none !important;
  }

  .root.mobile {
    touch-action: pan-y;
  }

  /* Touch: no tap highlight box (the pressed state replaces it), no double-tap zoom delay, no callout on long press. */
  .root,
  .root :global(*) {
    -webkit-tap-highlight-color: transparent;
  }

  .root :global(:is(a, button, input, label)) {
    touch-action: manipulation;
  }

  .root :global(:is(a, button)) {
    -webkit-touch-callout: none;
    user-select: none;
  }

  .root :global(input:-webkit-autofill) {
    -webkit-text-fill-color: var(--fg);
    transition: background-color 9999s 0s;
  }

  .column {
    position: relative;
    z-index: 1;
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 4px 8px 0;
  }

  .mobile .column {
    padding: 0;
  }

  .head {
    flex-shrink: 0;
  }

  /* Mobile top bar: brand, step bars and the light/dark button */
  .topbar {
    flex-shrink: 0;
    min-height: 64px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 10px;
  }

  .brand {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 11px;
  }

  .brand.top {
    gap: 12px;
  }

  .logo {
    overflow: hidden;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 13px;
    background: var(--logo-bg, var(--acc));
    color: var(--logo-ink, var(--accink));
    display: grid;
    place-items: center;
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transform: rotate(calc(var(--logo-tilt, 1) * -4deg));
    transition: background-color 300ms;
  }

  .brand.top .logo {
    width: 40px;
    height: 40px;
    border-radius: 14px;
  }

  .name {
    min-width: 0;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brand.top .name {
    font-size: 21px;
  }

  .bars {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .top-bars {
    padding-right: 8px;
  }

  .bar {
    width: 8px;
    height: 6px;
    border-radius: 9999px;
    background: var(--bdhi);
    transition:
      width 340ms cubic-bezier(0.3, 1.4, 0.5, 1),
      background-color 300ms;
  }

  .bar.on {
    background: var(--acc);
  }

  .bar.long {
    width: 24px;
  }

  /* Mobile (the setup): across the width under the top bar, the current bar three times as long as the others */
  .bars.below {
    margin-top: -2px;
    padding: 0 10px 10px;
  }

  .bars.below .bar {
    flex: 1 1 0;
    width: auto;
    min-width: 0;
    transition:
      flex-grow 340ms cubic-bezier(0.3, 1.4, 0.5, 1),
      background-color 300ms;
  }

  .bars.below .bar.long {
    flex-grow: 3;
  }

  /* Step bars and the light/dark button at the end of the brand row (14 px apart) or of the top bar (6 px) */
  .tools {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .tools.top {
    gap: 6px;
  }

  .tools .top-bars {
    padding-right: 2px;
  }

  .mode {
    position: relative;
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    margin-right: -6px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color 220ms,
      color 220ms;
  }

  /* Language and light/dark: two quiet round buttons */
  .switches {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .tools.top .switches {
    gap: 2px;
  }

  .switches .mode:not(:last-child) {
    margin-right: 0;
  }

  .lang .code {
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.04em;
    line-height: 1;
  }

  .tools.top .lang .code {
    font-size: 15px;
  }

  /* A 44 px hit area around the 40 px buttons of the card's top row (the top bar's are 44 px themselves) */
  .tools:not(.top) .mode::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  .tools.top .mode {
    width: 44px;
    height: 44px;
    margin-right: 0;
    font-size: 21px;
  }

  [data-input='mouse'] .mode:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .mode:active {
    background: var(--hov);
  }

  main {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .mobile main {
    min-height: 0;
    align-items: stretch;
  }

  .card {
    position: relative;
    width: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    border-radius: 36px;
    background: var(--surface);
    box-shadow: var(--sh3);
    transition:
      background-color 300ms,
      box-shadow 300ms;
  }

  /* The setup's card: a hairline around it */
  .card.panel {
    /* fixed value (hairline) */
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
  }

  /* Side panel behind the left column (two columns), tinted with the accent */
  .side {
    position: absolute;
    background: color-mix(in oklab, var(--acc) 7%, var(--surface2));
    transition: background-color 300ms;
  }

  /* Brand row and form above the panel */
  .card.panel > :global(:not(.side)) {
    position: relative;
  }

  .mobile .card {
    overflow-y: auto;
    scrollbar-width: none;
    border-radius: 30px;
    box-shadow: none;
  }

  /* Mobile result screens without step bars (sign-in, invitation): the result centred in the panel */
  .mobile .card.mid {
    justify-content: safe center;
  }

  .mobile .card::-webkit-scrollbar {
    display: none;
  }

  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
  }

  /* The sign-in's frame: no extra room around the column, a narrower card radius with a hairline */
  .column.compact {
    padding: 0;
  }

  .card.compact {
    border-radius: 34px;
    /* fixed value (hairline) */
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
  }

  .mobile .card.compact {
    border-radius: 30px;
    box-shadow: none;
  }

  .topbar.compact .brand.top {
    padding-left: 6px;
  }

  /* The deck and the card in one box as wide as the card: the deck takes the card's size */
  .deck-wrap {
    position: relative;
    width: 100%;
    display: flex;
    flex-direction: column;
  }

  .deck {
    position: absolute;
    inset: 0;
    border-radius: 34px;
    background: color-mix(in oklab, var(--acc) 30%, var(--surface));
    /* fixed value (hairline) */
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh2);
    transform: rotate(3.5deg) translate(10px, 6px);
    animation: siDeck 700ms cubic-bezier(0.2, 1.2, 0.3, 1);
    transition: background-color 300ms;
  }

  @keyframes siDeck {
    from {
      opacity: 0;
      transform: rotate(0deg) translate(0, 0);
    }
    to {
      opacity: 1;
      transform: rotate(3.5deg) translate(10px, 6px);
    }
  }

  /* The organization's links under the card (as on the error pages, `ErrorView` of `@roedy/ui`) */
  footer {
    flex-shrink: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 4px;
    padding: 0 12px 6px;
    font-size: 13px;
    font-weight: 700;
    color: var(--mfg);
  }

  footer a {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    padding: 0 8px;
    border-radius: 9999px;
    color: inherit;
    text-decoration: none;
  }

  [data-input='mouse'] footer a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: 2px;
  }

  /* Mobile top bar of the later sign-in steps: "Back" in place of the brand */
  .top-back {
    min-width: 0;
    height: 44px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 0 6px;
    border-radius: 9999px;
    font-size: 15.5px;
    font-weight: 800;
    color: var(--fg);
    transition: background-color 220ms;
  }

  .top-back :global(svg) {
    flex-shrink: 0;
    font-size: 22px;
  }

  .top-back span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  [data-input='mouse'] .top-back:hover,
  .top-back:active {
    background: var(--hov);
  }

  .top-back[aria-disabled='true'] {
    cursor: default;
  }
</style>
