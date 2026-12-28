<!--
  Filter chips with counts (canvas "Settings › Account", the log's categories,
  and "Administration", the audit log's areas): a row of pills under a row's
  label, each with its icon, its name and how many entries it holds, in the
  number format of the settings (`formatNumber`) – without a badge while that
  is unknown. Several can be on at once; "All" comes first, is on while none
  is picked and clears the others – and picking every one of them is "All"
  again. Each chip is a checkbox named "‹label›, ‹count›" (`countLabel`, e.g.
  "3 entries"); the group takes its name from the row's label (`labelledby`).

  One at a time (`single`, the status on Users): a radio group with the
  keyboard of `radiogroup`, "All" one of its choices (none picked), without
  icons on the phone; where no element names the group, `label` does. On the
  phone its chips stay on one line and scroll sideways; the one picked moves
  into view, also when the page picks it. A line moved by hand stays there
  until the next pick.
-->
<script lang="ts" generics="T extends string">
  import { onDestroy, tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../Icon.svelte';
  import { radiogroup } from '../../actions/radiogroup.ts';
  import { formatNumber } from '../../date.ts';
  import type { SettingsFilterChip } from '../../settings-frame.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import { rectOf } from '../../zoom.ts';

  interface Props {
    /** ID of the element that names the group (the row's label, `st-l-<id>`). */
    labelledby?: string | undefined;
    /** The group's name where no element names it. */
    label?: string | undefined;
    /** "All": its count is that of every entry. */
    all: Omit<SettingsFilterChip, 'value'>;
    chips: SettingsFilterChip<T>[];
    /** The chips that are on; none means all. One at most with `single`. */
    value: T[];
    onchange: (value: T[]) => void;
    /** One at a time: a radio group, "All" one of its choices. */
    single?: boolean | undefined;
    /** Phone: the chips that are off lie on the second surface. */
    isMobile: boolean;
  }

  let { labelledby, label, all, chips, value, onchange, single = false, isMobile }: Props = $props();

  /** The line that scrolls sideways (one at a time, on the phone): the chip picked moves into view. */
  const scrolls = $derived(single && isMobile);
  let strip = $state<HTMLElement>();

  /** The chip picked, none is "All". The same choice in a new list (the page counts anew for a search) is no new pick. */
  const picked = $derived(value[0]);

  /** The room the line leaves at its ends (its padding), so that a chip's edge stays in view. */
  const END = 3;

  /**
   * Where a scroll of the line is heading, until the line rests: a chip picked meanwhile is judged by that place, not
   * by one on the way.
   */
  let goal: number | undefined;
  let rest: ReturnType<typeof setTimeout> | undefined;

  /**
   * The line moves, by a scroll of its own or a finger. It rests once no `scroll` event has come for 150 ms (they come
   * with every frame). `scrollend` would say so, but older browsers on phones don't know it.
   */
  function moved() {
    clearTimeout(rest);
    rest = setTimeout(() => (goal = undefined), 150);
  }

  onDestroy(() => clearTimeout(rest));

  /**
   * Scrolls the line, and only the line, so that the chip picked lies in it: the page stays where it is, also
   * when the page picks a chip out of view (a filter reset) or the line first appears.
   */
  function reveal() {
    const chip = strip?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!strip || !chip) return;
    const box = rectOf(strip);
    // Not laid out (hidden, or a document without layout such as jsdom): nothing to scroll.
    if (!box.width) return;
    const at = rectOf(chip);
    // The chip lies in the line from the position where its end shows to the one where its start does.
    const least = strip.scrollLeft + at.right - box.right + END;
    const most = strip.scrollLeft + at.left - box.left - END;
    const from = goal ?? strip.scrollLeft;
    const to = Math.min(Math.max(from, least), most);
    // Nothing to do where the line rests with the chip in view. Before it rests it is always sent on: a finger may have
    // stopped it on its way.
    if (goal === undefined && to === from) return;
    clearTimeout(rest);
    goal = to;
    strip.scrollTo({ left: to, behavior: ui.motion ? 'smooth' : 'auto' });
  }

  $effect(() => {
    if (!scrolls) return;
    void picked;
    void tick().then(reveal);
  });

  function pick(chip: T) {
    if (single) {
      onchange([chip]);
      return;
    }
    const next = value.includes(chip) ? value.filter((v) => v !== chip) : [...value, chip];
    onchange(chips.every((c) => next.includes(c.value)) ? [] : next);
  }

  /** The keyboard of the radio group. */
  const keys = $derived.by((): Attachment<HTMLElement> | undefined =>
    single ? (group) => radiogroup(group).destroy : undefined,
  );
</script>

{#snippet pill(chip: Omit<SettingsFilterChip, 'value'>, on: boolean, choose: () => void)}
  <button
    type="button"
    class="chip"
    class:on
    class:bare={chip.count === null}
    role={single ? 'radio' : 'checkbox'}
    aria-checked={on}
    aria-label={[chip.label, chip.countLabel].filter(Boolean).join(', ')}
    onclick={choose}
  >
    {#if !single || !isMobile}<Icon name={chip.icon} />{/if}
    <span>{chip.label}</span>{#if chip.count !== null}<span class="n" aria-hidden="true">
        {formatNumber(chip.count)}
      </span>{/if}
  </button>
{/snippet}

<div
  class="chips"
  class:mob={isMobile}
  class:single
  class:scrolls
  bind:this={strip}
  onscroll={moved}
  role={single ? 'radiogroup' : 'group'}
  aria-labelledby={labelledby}
  aria-label={labelledby ? undefined : label}
  {@attach keys}
>
  {@render pill(all, value.length === 0, () => onchange([]))}
  {#each chips as chip (chip.value)}
    {@render pill(chip, value.includes(chip.value), () => pick(chip.value))}
  {/each}
</div>

<style>
  .chips {
    position: relative;
    z-index: 2;
    margin: 10px 0 2px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    position: relative;
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 6px 0 11px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--bd);
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms var(--ease-spring);
  }

  /* Without a count: its label ends the chip. */
  .chip.bare {
    padding-right: 15px;
  }

  .mob .chip {
    background: var(--surface2);
  }

  .chip :global(svg) {
    flex-shrink: 0;
    font-size: 17px;
  }

  .chip::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: var(--radius-pill);
  }

  .chip.on {
    background: var(--acc);
    color: var(--accink);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  @media (hover: hover) {
    .chip:not(.on):hover {
      background: var(--hov);
    }
  }

  .chip:active {
    transform: scale(0.98);
  }

  .n {
    min-width: 26px;
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    display: inline-grid;
    place-items: center;
    background: var(--sunken);
    font-size: 12.5px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .chip.on .n {
    background: color-mix(in oklab, var(--accink) 14%, transparent);
  }

  /* One at a time: beside or under a search rather than under a label. */
  .single {
    margin: 0;
  }

  .single.mob .chip {
    padding-left: 14px;
  }

  /*
   * One line that scrolls sideways (a swipe); its padding keeps the chosen chip's shadow uncut. Its chips don't widen
   * what holds it (`contain`): it takes the width there is.
   */
  .scrolls {
    contain: inline-size;
    flex-wrap: nowrap;
    flex-shrink: 0;
    min-width: 0;
    max-width: calc(100% + 6px);
    margin: -4px -3px;
    padding: 4px 3px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .scrolls::-webkit-scrollbar {
    display: none;
  }

  .scrolls .chip {
    flex-shrink: 0;
  }

  /* Room for the focus ring, which reaches up to 5 px out */
  .scrolls:has(:focus-visible) {
    max-width: calc(100% + 12px);
    margin: -6px;
    padding: 6px;
  }
</style>
