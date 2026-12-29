<!--
  Account › Appearance, on the frame's cards: the colour scheme as three
  cards – each with a small picture of the hub in that scheme, System half
  light, half dark – in a radio group named by the card's title; Text & motion
  (font size, animations) and Layout (density) as rows. Every choice is saved
  at once through `prefs.set()` (one request after the other, conflicts
  handled there; a failure toasts from the layout and puts the confirmed
  value back); font size, animations and density say "Saved" once the server
  saved them, the colour scheme shows itself. Desktop: scheme and text on the
  left, layout on the right (from COLS2 on; one column below it); phone: one
  stack, the segments across their row, the scheme cards with the dot and the
  name but no symbol. Values in `#lib/appearance.ts`. There is no accent to
  choose: every area has its fixed colour.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import {
    Icon,
    radiogroup,
    SettingsCard,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    SettingsSwitch,
    ui,
    type Density,
    type FontSize,
    type ModeName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { rectOf, zoomOf } from '@roedy/ui/zoom';
  import { appearanceValues } from '#lib/appearance.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';

  const isMobile = $derived(ui.isMobile);
  const values = $derived(prefs.values);
  const v = $derived(appearanceValues(values));

  /** The colour scheme: the page changes before your eyes, no toast. */
  function setMode(mode: ModeName) {
    if (mode !== v.modeCards.find((c) => c.on)?.name) prefs.set({ mode });
  }

  /**
   * Font size, animations, density: "Saved" once the server saved them – after every change sent so far, so that two
   * quick ones say it once they both are. If one of them fails, the layout says so instead and the value goes back.
   */
  async function set(patch: Partial<Settings>) {
    if (await prefs.save(patch)) ui.toasts.show(m.appearance_saved());
  }

  /** The font size the page shows. */
  let size: FontSize = prefs.values.font_size;
  /** How far the page had been scrolled for the sizes chosen here when it last showed each, until they are saved. */
  const UNSCROLLED: Record<FontSize, number> = { small: 0, medium: 0, large: 0 };
  let scrolled = UNSCROLLED;
  /**
   * What the page scrolls in, and how far it is by the events. Another size changes `scrollTop` itself at once: a page
   * that gets lower ends further up, and Firefox keeps the distance in the window's pixels, not in the page's.
   */
  let main: HTMLElement | null | undefined;
  let scrollTop = 0;

  function noteScroll({ target }: Event) {
    if (main && target === main) scrollTop = main.scrollTop;
  }

  /**
   * The font size shows the whole page larger or smaller at once, the choice with it: it stays where it is in the
   * window as far as the page scrolls, so that the pointer is still on it.
   */
  async function setSize(font_size: FontSize) {
    const choice = document.querySelector('[role="radiogroup"][aria-labelledby="st-l-size"]');
    main = choice?.closest('main');
    const before = choice ? rectOf(choice).top * zoomOf(choice) : 0;
    const from = (main?.scrollTop ?? 0) - scrolled[size];
    size = font_size;
    const saved = set({ font_size });
    await tick();
    if (!choice || !main) return;
    main.scrollTop += rectOf(choice).top - before / zoomOf(choice);
    scrollTop = main.scrollTop;
    scrolled = { ...scrolled, [font_size]: scrollTop - from };
    await saved;
    // Saved or gone back by now: if the size changes later, it was chosen in another tab, and the page stays.
    scrolled = UNSCROLLED;
  }

  // A size that is not saved goes back, and the page to where it was with the size that is left. At once: `save()` answers
  // only when all that was changed since is sent, too.
  $effect(() => {
    const { font_size } = values;
    const back = scrolled[font_size] - scrolled[size];
    size = font_size;
    if (main && back) main.scrollTop = scrollTop + back;
  });

  const cards: SettingsCardSlot[] = [
    { key: 'scheme', col: 'L', card: scheme },
    { key: 'text', col: 'L', card: text },
    { key: 'layout', col: 'R', card: layout },
  ];
</script>

<svelte:document onscrollcapture={noteScroll} />

{#snippet scheme()}
  <SettingsCard id="scheme" title={m.appearance_tab_mode()} desc={m.appearance_mode_desc()} index={0} {isMobile}>
    <div
      class="modes"
      class:mob={isMobile}
      class:tight={ui.isTight && !ui.isWide}
      role="radiogroup"
      aria-labelledby="st-g-scheme"
      use:radiogroup
    >
      {#each v.modeCards as c (c.name)}
        <button
          type="button"
          class="mode"
          class:on={c.on}
          role="radio"
          aria-checked={c.on}
          tabindex={c.on ? 0 : -1}
          onclick={() => setMode(c.name)}
        >
          <span class="prev" aria-hidden="true" style:background={c.bg}>
            <span class="p-tile"></span>
            <span class="p-head" style:background={c.line}></span>
            <span class="p-card" style:background={c.card}></span>
            <span class="p-line" style:background={c.line}></span>
            <span class="p-line short" style:background={c.line2}></span>
          </span>
          <span class="foot">
            <span class="check" aria-hidden="true"><Icon name="ti-check" /></span>
            {#if !isMobile}<span class="icon" aria-hidden="true"><Icon name={c.icon} /></span>{/if}
            <span class="label">{c.label}</span>
          </span>
        </button>
      {/each}
    </div>
  </SettingsCard>
{/snippet}

{#snippet text()}
  <SettingsCard id="text" title={m.appearance_tab_text()} index={1} {isMobile}>
    <SettingsRow
      id="size"
      first
      label={m.appearance_font_size()}
      desc={m.appearance_font_size_desc()}
      stack="wide"
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSegments
          labelledby="st-l-size"
          options={v.fontOpts}
          value={values.font_size}
          wide={isMobile}
          onchange={(font_size: string) => void setSize(font_size as FontSize)}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="anim" label={m.appearance_animations()} desc={m.appearance_animations_desc()} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={values.animations}
          labelledby="st-l-anim"
          describedby="st-d-anim"
          onchange={() => void set({ animations: !values.animations })}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet layout()}
  <SettingsCard id="layout" title={m.appearance_tab_layout()} index={2} {isMobile}>
    <SettingsRow
      id="dens"
      first
      label={m.appearance_density()}
      desc={m.appearance_density_desc()}
      stack="wide"
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSegments
          labelledby="st-l-dens"
          options={v.densityOpts}
          value={values.density}
          wide={isMobile}
          onchange={(density: string) => void set({ density: density as Density })}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage title={m.nav_appearance()} lead={m.nav_appearance_desc()} {cards} {isMobile} />

<style>
  .modes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    padding: 12px;
  }

  .modes.mob {
    gap: 8px;
    padding: 10px;
  }

  /* No card is narrower than its name: "Hell" leaves some of its share to the others */
  .modes.tight {
    grid-template-columns: repeat(3, minmax(min-content, 1fr));
    gap: 6px;
    padding: 8px;
  }

  .mode {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 8px 8px 12px;
    border-radius: 22px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
    text-align: left;
    transition:
      box-shadow 220ms,
      background-color 300ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .mob .mode {
    background: var(--surface2);
  }

  .tight .mode {
    padding-inline: 6px;
  }

  .mode.on {
    box-shadow:
      0 0 0 2.5px var(--acc),
      var(--sh1);
  }

  @media (hover: hover) {
    .mode:hover {
      transform: translateY(-2px);
    }
  }

  .mode:active {
    transform: scale(0.98);
  }

  /* The picture: the canvas, the area's tile and a line of the header, a card with two lines of text */
  .prev {
    position: relative;
    display: block;
    height: 92px;
    border-radius: 15px;
    overflow: hidden;
    /* fixed: the picture's edge in either scheme */
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.07);
  }

  .mob .prev {
    height: 78px;
  }

  .prev > span {
    position: absolute;
    border-radius: 9999px;
  }

  .prev > .p-tile {
    left: 10px;
    top: 9px;
    width: 18px;
    height: 18px;
    border-radius: 6px;
    background: var(--acc);
    transform: rotate(-6deg);
    transition: background-color 300ms;
  }

  .p-head {
    left: 34px;
    top: 14px;
    width: 38%;
    height: 8px;
  }

  .prev > .p-card {
    left: 10px;
    right: 10px;
    top: 36px;
    bottom: 10px;
    border-radius: 11px;
  }

  .p-line {
    left: 20px;
    top: 48px;
    width: 48%;
    height: 7px;
  }

  .p-line.short {
    top: 62px;
    width: 30%;
  }

  .foot {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 4px;
  }

  /* The phone: the dot and the name alone and closer, so that "System" and "Dunkel" fit whole from 360 px on, and with
     less room around them (`ui.isTight`) on a narrower one, or with a large font, too */
  .mob .foot {
    gap: 6px;
    padding: 0;
  }

  .tight .foot {
    gap: 5px;
    padding: 0;
  }

  .tight .check {
    width: 18px;
    height: 18px;
    font-size: 12px;
  }

  .check {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    box-shadow: inset 0 0 0 2px var(--bdhi);
    color: var(--accink);
    font-size: 13px;
    transition: background-color 220ms;
  }

  .check :global(svg) {
    opacity: 0;
  }

  .on .check {
    background: var(--acc);
    box-shadow: none;
  }

  .on .check :global(svg) {
    opacity: 1;
  }

  .icon {
    display: inline-flex;
    flex-shrink: 0;
    font-size: 17px;
    color: var(--mfg);
  }

  .label {
    min-width: 0;
    font-size: 14.5px;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
