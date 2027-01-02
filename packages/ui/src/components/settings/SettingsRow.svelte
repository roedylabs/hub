<!--
  A row of a settings card (canvas "Settings › Account", `row()`): an
  optional tile (icon, initials, a picture or one of the app's own logos), a
  caption, the label with its chips, one or two lines of description, a value
  on the right (on the phone under the description; `valStyle`: muted, a
  fact in the text's colour, or a command to copy), the controls (`controls`:
  a switch, segments, buttons …) and an editor that opens under the row
  (`editor`, a group named by the label). Rows are divided by a hairline;
  `tok` makes the row a value tile inside the card
  (outlined, tilted accent tile, large label), `add` the dashed tile that
  adds one more. With `nav` the whole row is a link (the
  controls stay clickable above it) and ends in a chevron. With `radio` the
  row is one option of its card's radio group (canvas "Administration", a
  person's role; the card: `SettingsCard` with `radio`): the whole row picks
  it, a round mark at its end shows the choice, and its tile turns to the
  tilted accent tile while chosen. A locked option does not light up, and
  the ones not chosen are dimmed. An option may be a card of its own
  (`radio.card`: the role in "Invite people"; the page lays the cards out).
  On the phone, `stack` puts the controls under the text, with `always` on
  the desktop as well. They go there by themselves where a word would break
  beside them, or where the text had hardly any room, except with `never`; on
  the desktop so does a long value (an app's address).
  `off` dims a row whose setting has no effect right now (how often the hub
  backs up, while it doesn't by itself).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import AppIcon from '../AppIcon.svelte';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../../icons.ts';
  import type { AppLogo } from '../../logo.ts';
  import { emailParts } from '../../email.ts';
  import type { SettingsChip, SettingsRadio } from '../../settings-frame.ts';
  import SettingsChips from './SettingsChips.svelte';

  interface Tile {
    icon?: IconName | undefined;
    /** Initials in place of the icon. */
    text?: string | undefined;
    /** A picture (the profile photo) in place of the icon. */
    img?: string | undefined;
    /** One of the app's own logos in place of the icon, on its own plate. */
    logo?: AppLogo | undefined;
    size?: number | undefined;
    radius?: number | undefined;
    bg?: string | undefined;
    fg?: string | undefined;
    shadow?: string | undefined;
    /** Tilt in degrees. */
    rotate?: number | undefined;
  }

  interface Nav {
    href: string;
    label: string;
    /** ID of the link, for moving the focus back to it. */
    id?: string | undefined;
    onclick?: ((event: MouseEvent) => void) | undefined;
    /** The chevron's icon (`ti-chevron-right`; `ti-arrow-up-right` leads elsewhere). */
    icon?: IconName | undefined;
    /** Opens in a new tab (another site). */
    external?: boolean | undefined;
  }

  interface Props {
    id: string;
    label: string;
    cap?: string | undefined;
    chips?: SettingsChip[] | undefined;
    desc?: string | undefined;
    desc2?: string | undefined;
    /** A value at the end of the row (desktop) or under the description (phone). */
    val?: string | undefined;
    /**
     * The value's look: `muted` (a time beside its entry), `plain` (a fact, in the text's colour), `mono` (an address)
     * or `code` (a command, in the accent's deep tone).
     */
    valStyle?: 'muted' | 'plain' | 'mono' | 'code' | undefined;
    tile?: Tile | null | undefined;
    variant?: 'plain' | 'tok' | 'add' | undefined;
    first?: boolean | undefined;
    /** The last value tile of a card: no space under it. */
    last?: boolean | undefined;
    /** The label's look: `mono` (an identifier, selects whole), `dots` (a hidden password). */
    labelStyle?: 'plain' | 'mono' | 'dots' | undefined;
    /** Label size in px (value tiles: 16, the address 15.5). */
    size?: number | undefined;
    weight?: number | undefined;
    nav?: Nav | null | undefined;
    /** The row is an option of the card's radio group. */
    radio?: SettingsRadio | null | undefined;
    /**
     * Phone: the controls under the text – at their own width (buttons), or `wide` across the row and closer to the
     * text (segments, menus, swatches). `always`: like buttons on the phone, and on the desktop under the text as well,
     * at the row's end (two buttons that would leave a long text no room beside them). `never`: beside the text,
     * however little room it has (boxes in columns, under their heads).
     */
    stack?: boolean | 'wide' | 'always' | 'never' | undefined;
    /** The setting has no effect right now: dimmed and announced as unavailable; its controls are locked by the page. */
    off?: boolean | undefined;
    /** Hide the row's own line (only the editor shows: the log's search). */
    bare?: boolean | undefined;
    /** Minimum height in px instead of the density's. */
    minHeight?: number | undefined;
    isMobile: boolean;
    /** Under the description: the apps, the code slots, filter chips. */
    extra?: Snippet | undefined;
    controls?: Snippet | undefined;
    editor?: Snippet | undefined;
    /** Inner spacing of the editor. */
    editorPad?: string | undefined;
    /** Whether the editor shows (default: whenever there is one). */
    editorOpen?: boolean | undefined;
  }

  let {
    id,
    label,
    cap,
    chips = [],
    desc,
    desc2,
    val,
    valStyle = 'muted',
    tile = null,
    variant = 'plain',
    first = false,
    last = false,
    labelStyle = 'plain',
    size,
    weight,
    nav = null,
    radio = null,
    stack = false,
    off = false,
    bare = false,
    minHeight,
    isMobile,
    extra,
    controls,
    editor,
    editorPad,
    editorOpen = true,
  }: Props = $props();

  const lid = $derived(`st-l-${id}`);
  const did = $derived(`st-d-${id}`);
  const valued = $derived(variant !== 'plain');
  /** The controls under the text, and what goes there only where a word would break beside it: they, or the value. */
  const stacked = $derived(isMobile ? !!stack && stack !== 'never' : stack === 'always');
  const gives = $derived(
    !stacked && stack !== 'never' && (controls ? !/mono|code/.test(val ? valStyle : '') : !!val && !nav && !isMobile),
  );
  /** The chosen option of a radio group: the tilted accent tile. */
  const chosen = $derived(!!radio?.checked);
  const t = $derived(
    tile
      ? {
          size: tile.size ?? 42,
          radius: tile.radius ?? 14,
          bg: tile.logo
            ? 'transparent'
            : (tile.bg ?? (chosen ? 'var(--acc)' : valued ? 'var(--accsoft)' : 'var(--surface)')),
          fg: tile.fg ?? (chosen ? 'var(--accink)' : valued ? 'var(--deep)' : 'var(--fg)'),
          shadow: tile.shadow ?? (chosen ? 'var(--sh-edge)' : valued || tile.logo ? 'none' : 'var(--sh1)'),
          rotate: tile.rotate ?? (chosen || valued ? -6 : 0),
        }
      : null,
  );
  const fs = $derived(size ?? (valued ? 16 : 15));
  const fw = $derived(weight ?? (valued ? 800 : 700));
  const pad = $derived(editorPad ?? (isMobile ? '2px 14px 18px' : '4px 16px 18px'));

  function pick() {
    if (radio && !radio.disabled && !radio.checked) radio.onpick();
  }
</script>

<!-- An address or an identifier breaks between its parts rather than inside a word. -->
{#snippet words(text: string, mono: boolean)}
  {#each mono ? emailParts(text) : [text] as part, i (i)}{#if i}<wbr aria-hidden="true" />{/if}{part}{/each}
{/snippet}

<div
  class={[
    'row',
    variant,
    {
      first,
      last,
      mob: isMobile,
      stack: stacked,
      gives,
      wide: isMobile && stack === 'wide',
      end: !isMobile && stack === 'always',
      nav: !!nav || !!radio,
      radio: !!radio,
      card: !!radio?.card,
      on: chosen,
      locked: !!radio?.disabled,
      dim: !!radio?.disabled && !radio.checked,
      off,
    },
  ]}
  role={off ? 'group' : undefined}
  aria-labelledby={off ? lid : undefined}
  aria-disabled={off ? 'true' : undefined}
>
  {#if nav}<a
      class="hit"
      id={nav.id}
      href={nav.href}
      aria-label={nav.label}
      onclick={nav.onclick}
      target={nav.external ? '_blank' : undefined}
      rel={nav.external ? 'noopener noreferrer' : undefined}
    ></a>{/if}
  {#if radio}<button
      type="button"
      class="hit"
      role="radio"
      id={radio.id}
      aria-checked={radio.checked}
      aria-disabled={radio.disabled ? 'true' : undefined}
      aria-labelledby={lid}
      aria-describedby={desc ? did : undefined}
      data-opens-dialog={radio.opensDialog ? '' : undefined}
      onclick={pick}
    ></button>{/if}
  {#if !bare}
    <div class="main" style:min-height={minHeight ? `${minHeight}px` : undefined}>
      <div class="lead">
        {#if tile && t}
          <span
            class="tile"
            aria-hidden="true"
            style:width="{t.size}px"
            style:height="{t.size}px"
            style:border-radius="{t.radius}px"
            style:background={t.bg}
            style:color={t.fg}
            style:box-shadow={t.shadow}
            style:transform="rotate({t.rotate}deg)"
          >
            {#if tile.img}<img src={tile.img} alt="" />{:else if tile.logo}<AppIcon
                logo={tile.logo}
                fill
              />{:else if tile.text}<span>
                {tile.text}
              </span>{:else if tile.icon}<Icon name={tile.icon} />{/if}
          </span>
        {/if}
        <div class="text">
          {#if cap}<span class="cap">{cap}</span>{/if}
          <div class="lrow">
            <span
              id={lid}
              class={['lbl', { mono: labelStyle === 'mono', dots: labelStyle === 'dots' }]}
              style:font-size="{fs}px"
              style:font-weight={fw}
            >
              {@render words(label, labelStyle === 'mono')}
            </span>
            {#if chips.length}<SettingsChips {chips} />{/if}
          </div>
          {#if desc}<span id={did} class="desc">{desc}</span>{/if}
          {#if desc2}<span class="desc2">{desc2}</span>{/if}
          {#if val && isMobile}<span class="val2 {valStyle}">{@render words(val, valStyle === 'mono')}</span>{/if}
          {@render extra?.()}
        </div>
      </div>
      {#if val && !isMobile}<span class="val {valStyle}">{@render words(val, valStyle === 'mono')}</span>{/if}
      {#if controls}<div class="ctl">{@render controls()}</div>{/if}
      {#if nav}<span class="go" aria-hidden="true"><Icon name={nav.icon ?? 'ti-chevron-right'} /></span>{/if}
      {#if radio}<span class={['mark', { on: radio.checked }]} aria-hidden="true"><Icon name="ti-check" /></span>{/if}
    </div>
  {/if}
  {#if editor && editorOpen}
    <!-- Bare, the row has no visible label: the group takes it as its name. -->
    <div
      class="editor"
      role="group"
      aria-labelledby={bare ? undefined : lid}
      aria-label={bare ? label : undefined}
      style:padding={pad}
    >
      {@render editor()}
    </div>
  {/if}
</div>

<style>
  .row {
    position: relative;
    display: flex;
    flex-direction: column;
    box-shadow: inset 0 1px 0 var(--bd);
  }

  .row.first {
    box-shadow: none;
  }

  .row.nav {
    border-radius: 20px;
    transition: background-color 220ms;
  }

  .row.tok {
    margin: 0 0 8px;
    border-radius: 18px;
    background: var(--surface);
    box-shadow: inset 0 0 0 1px var(--bd);
  }

  .row.tok.mob {
    background: var(--surface2);
  }

  .row.add {
    margin: 0 0 8px;
    border-radius: 18px;
    box-shadow: none;
    outline: 1.5px dashed var(--bdhi);
    outline-offset: -1.5px;
    transition:
      outline-color 220ms,
      background-color 220ms;
  }

  .row.last {
    margin-bottom: 0;
  }

  .hit {
    position: absolute;
    inset: 0;
    z-index: 1;
    border-radius: inherit;
  }

  /* The ring goes around the row, which the link covers; its hairline gives way. */
  .hit:focus-visible {
    outline-width: var(--ring-w-l);
    outline-offset: 0;
  }

  .row.nav:not(.card):has(.hit:focus-visible) {
    box-shadow: none;
  }

  .locked .hit {
    cursor: default;
  }

  @media (hover: hover) {
    .row.nav:not(.locked):hover {
      background: var(--hov);
    }

    .row.nav:hover .go {
      transform: translateX(3px);
    }

    .row.add:hover {
      outline-color: var(--acc);
    }
  }

  .row.nav:not(.locked, .card):active {
    background: var(--hov);
  }

  .main {
    min-height: 64px;
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px 16px;
    transition: opacity 220ms;
  }

  :global([data-density='compact']) .main {
    min-height: 54px;
  }

  :global([data-density='comfortable']) .main {
    min-height: 74px;
  }

  .mob .main {
    padding: 12px 14px;
  }

  .dim .main {
    opacity: 0.5;
  }

  .off .main {
    opacity: 0.6;
  }

  .stack .main {
    flex-direction: column;
    align-items: stretch;
  }

  .wide .main,
  .end .main {
    gap: 12px;
  }

  .lead {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .tile {
    flex-shrink: 0;
    overflow: hidden;
    display: grid;
    place-items: center;
    font-size: 16px;
    font-weight: 800;
    transition: background-color 300ms;
  }

  .tile :global(svg) {
    font-size: 20px;
  }

  .tile img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  /* A logo on its own plate, flat like the pictures beside it. */
  .tile :global(.app-icon) {
    box-shadow: none;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .cap {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.35;
    color: var(--mfg);
  }

  .lrow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
  }

  .lbl {
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .lbl.mono {
    font-family: var(--font-mono);
    letter-spacing: 0.02em;
    user-select: all;
    -webkit-user-select: all;
  }

  .lbl.dots {
    font-family: var(--font-mono);
    letter-spacing: 0.14em;
  }

  .desc {
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }

  .desc2 {
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }

  .val,
  .val2 {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--mfg);
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }

  .val {
    flex-shrink: 1;
    min-width: 0;
    text-align: right;
  }

  .val2 {
    line-height: 1.4;
  }

  :is(.val, .val2):is(.plain, .mono) {
    color: var(--fg);
  }

  :is(.val, .val2):is(.mono, .code) {
    font-family: var(--font-mono);
  }

  :is(.val, .val2).code {
    color: var(--deep);
  }

  .ctl {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    align-self: center;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
  }

  /* An open menu lies over the controls of the rows after it. */
  .ctl:has(:global([role='listbox'])) {
    z-index: 30;
  }

  .stack .ctl {
    align-self: flex-start;
    justify-content: flex-start;
  }

  .wide .ctl {
    align-self: stretch;
  }

  .end .ctl {
    align-self: flex-end;
    justify-content: flex-end;
  }

  /* The controls or the value go under the text where one of its words would break beside them, or where it had less
     than 90 px there; on the desktop to the row's end. A long address or command breaks beside its button. */
  .gives .main {
    flex-wrap: wrap;
    row-gap: 12px;
  }

  .gives .lead {
    flex-basis: min-content;
  }

  .gives .text {
    min-width: 90px;
  }

  .gives :is(.lbl, .desc, .desc2) {
    min-width: 0;
    overflow-wrap: break-word;
  }

  .gives:not(.mob) .main {
    justify-content: flex-end;
  }

  .go {
    display: grid;
    flex-shrink: 0;
    color: var(--dim);
    font-size: 19px;
    transition: transform 220ms;
  }

  .mark {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    border-radius: var(--radius-pill);
    display: grid;
    place-items: center;
    background: var(--surface);
    color: var(--accink);
    box-shadow: inset 0 0 0 1.5px var(--bdcheck);
    font-size: 15px;
    transition:
      background-color 200ms,
      box-shadow 200ms;
  }

  .mark :global(svg) {
    opacity: 0;
    transition: opacity 160ms;
  }

  .mark.on {
    background: var(--acc);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  .mark.on :global(svg) {
    opacity: 1;
  }

  .editor {
    display: flex;
    flex-direction: column;
    gap: 16px;
    animation: suPop 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  /* A radio option as a card of its own (`radio.card`): the sunken surface, while chosen the accent's soft tone
     with its ring */
  .row.card {
    border-radius: 20px;
    background: var(--surface2);
    box-shadow: none;
    transition:
      transform 260ms var(--ease-spring),
      background-color 200ms,
      box-shadow 200ms;
  }

  .row.card:not(.locked):active {
    transform: scale(0.98);
  }

  /* A control of its own, not a row that is one link: the ring around it, with a gap */
  .row.card .hit:focus-visible {
    outline-width: var(--ring-w);
    outline-offset: 2px;
  }

  .row.card.on {
    background: var(--accsoft);
    box-shadow: inset 0 0 0 2px var(--acc);
  }

  @media (hover: hover) {
    .row.card.on:hover {
      background: var(--accsoft);
    }
  }

  .row.card .main {
    min-height: 0;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 14px 14px 12px;
  }

  .row.card .lead {
    align-items: flex-start;
    gap: 12px;
  }

  .row.card .text {
    gap: 2px;
  }

  .row.card .lbl {
    line-height: normal;
  }

  .row.card .desc {
    font-size: 13px;
  }

  .row.card.on :is(.desc, .desc2) {
    color: var(--softmfg);
  }

  .row.card .tile :global(svg) {
    font-size: 19px;
  }

  .row.card .mark {
    width: 22px;
    height: 22px;
    font-size: 14px;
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
