<!--
  Summary on the last step of a setup (`SetupShell`): one row per entry, in
  the order of the steps, each with a tilted tile (an icon, initials or a
  logo on the accent; or a picture on its own, without the tile), label and
  value – a long value wraps, nothing is cut off – and a quieter second line
  if there is one. At its end "Change" (a pencil button on narrow screens),
  or a green check where nothing is left to do or to choose (`done` says
  why), or nothing. The rows get lower and the tiles smaller with the step's
  height level, and the second lines go at the denser ones.

  While the setup finishes (`busy`) the tiles and "Change" dim and "Change"
  is locked; the texts keep their contrast.

  The step's own levels go with it (`SUMMARY_DESK`, `SUMMARY_MOB`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepReview.svelte`).
-->
<script lang="ts">
  import { emailParts } from '../../email.ts';
  import { texts } from '../../i18n.ts';
  import type { SetupSummaryRow } from '../../setup-frame.ts';
  import type { SetupLook } from '../../setup-layout.ts';
  import { ui } from '../../state/ui.svelte.ts';
  import AppIcon from '../AppIcon.svelte';
  import Icon from '../Icon.svelte';

  const t = texts({
    en: {
      change: 'Change',
      change_label: ({ label }: { label: string }) => `Change ${label}`,
      summary: 'Summary',
    },
    de: {
      change: 'Ändern',
      change_label: ({ label }) => `${label} ändern`,
      summary: 'Zusammenfassung',
    },
  });

  interface Props {
    rows: readonly SetupSummaryRow[];
    /** The step's current values and level, as its `fields` get them. */
    look: SetupLook;
    level: number;
    /** The setup is being finished: the rows dim, "Change" is locked. */
    busy?: boolean | undefined;
    /** Names the list for screen readers (default "Summary"). */
    label?: string | undefined;
  }

  let { rows, look, level, busy = false, label }: Props = $props();

  /** Per level: row height and tile size in px, a row's second line shows (`subAlways`: at every level). */
  const x = (rowH: number, tile: number, sub: boolean) => ({ rowH, tile, sub });
  const DESK = [
    x(62, 40, true),
    x(60, 38, true),
    x(56, 36, true),
    x(54, 34, true),
    x(48, 32, false),
    x(46, 30, false),
    x(44, 30, false),
  ];
  const MOB = [x(60, 38, true), x(56, 36, true), x(52, 34, true), x(48, 32, false)];
  const table = $derived(look.mobile ? MOB : DESK);
  const at = $derived(table[Math.min(level, table.length - 1)]!);
  /** Below 600 px "Change" is a pencil, so the values keep their width. */
  const narrow = $derived(look.mobile || ui.width < 600);
</script>

<ul
  class={['summary', { busy }]}
  aria-label={label ?? t.summary()}
  style:--tile="{at.tile}px"
  style:--tile-r="{Math.round(at.tile * 0.34)}px"
  style:--tile-icon="{Math.round(at.tile * 0.47)}px"
  style:--tile-ini="{Math.round(at.tile * 0.4)}px"
>
  {#each rows as row (row.key)}
    {const change = $derived(t.change_label({ label: row.label }))}
    <li style:min-height="{at.rowH}px">
      {#if row.picture}
        <img class="tile alone" src={row.picture} alt="" draggable="false" />
      {:else}
        <span class={['tile', { logo: row.logo }]} aria-hidden="true">
          {#if row.logo}<AppIcon logo={row.logo} fill />{:else if row.ini}<span>{row.ini}</span>{:else if row.icon}<Icon
              name={row.icon}
            />{/if}
        </span>
      {/if}
      <div class="text">
        <span class="label">{row.label}</span>
        <span class={['value', { masked: row.masked, mono: row.mono }]}>
          {#if row.email}{#each emailParts(row.value) as part, i (i)}{#if i}<wbr
                  aria-hidden="true"
                />{/if}{part}{/each}{:else}{row.value}{/if}
        </span>
        {#if row.sub && (at.sub || row.subAlways)}<span class={['sub', { wrap: row.subAlways }]}>{row.sub}</span>{/if}
      </div>
      {#if row.onchange}
        <button
          type="button"
          class={['edit', { icon: narrow }]}
          aria-label={change}
          title={change}
          aria-disabled={busy ? 'true' : 'false'}
          onclick={() => {
            if (!busy) row.onchange?.();
          }}
        >
          {#if narrow}<Icon name="ti-pencil" />{:else}<span>{t.change()}</span>{/if}
        </button>
      {:else if row.done}
        <span class={['done', { narrow }]} title={row.done}>
          <Icon name="ti-check" /><span class="sr-only">{row.done}</span>
        </span>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .summary {
    margin: 0;
    padding: 6px;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-radius: 24px;
    background: var(--surface2);
    box-shadow: var(--sh-edge), var(--sh1);
    transition: background-color 300ms;
  }

  /*
    While setting up the rows dim: the locked "Change" and the tiles' icons fade, the tiles lose their colour.
    Texts keep their contrast (desaturating keeps the lightness, so the initials stay readable in both themes).
  */
  .summary.busy .edit,
  .summary.busy .tile :global(svg) {
    opacity: 0.55;
  }

  .summary.busy .tile {
    filter: saturate(0.35);
  }

  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 4px 4px 6px;
    border-radius: 18px;
  }

  .tile {
    width: var(--tile);
    height: var(--tile);
    flex-shrink: 0;
    border-radius: var(--tile-r);
    background: var(--acc);
    color: var(--accink);
    display: grid;
    place-items: center;
    /* fixed value (tile edge) */
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transform: rotate(-4deg);
    font-family: var(--font-serif);
    font-size: var(--tile-ini);
    line-height: 1;
    transition:
      filter 260ms,
      background-color 300ms;
  }

  .tile :global(svg) {
    font-size: var(--tile-icon);
    transition: opacity 260ms;
  }

  /* An app's logo fills the tile, on its own plate */
  .tile.logo {
    overflow: hidden;
  }

  /* A picture of someone else's stands as it is: upright, whole, nothing under it */
  .tile.alone {
    border-radius: 0;
    background: none;
    box-shadow: none;
    transform: none;
    object-fit: contain;
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .label {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
  }

  /* No second lines: a long value wraps, nothing is cut off (the row grows) */
  .value {
    font-size: 14.5px;
    font-weight: 800;
    line-height: 1.35;
    color: var(--fg);
    overflow-wrap: anywhere;
  }

  /* A quieter second line ("Roedy Hub" under who invited), on one line */
  .sub {
    font-size: 13px;
    line-height: 1.35;
    color: var(--mfg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* One that always shows (where to add an app left for later): whole, on a second line where it does not fit one */
  .sub.wrap {
    white-space: normal;
    text-wrap: pretty;
  }

  .value.mono {
    font-family: var(--font-mono);
    letter-spacing: 0.04em;
  }

  .value.masked {
    letter-spacing: 0.14em;
  }

  .edit {
    position: relative;
    height: 40px;
    min-width: 40px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 14px;
    border-radius: 9999px;
    font-size: 13.5px;
    font-weight: 800;
    color: var(--deep);
    transition:
      opacity 260ms,
      background-color 220ms;
  }

  .edit.icon {
    padding: 0;
    font-size: 18px;
  }

  /* Touch target ≥ 44 px */
  .edit::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  .edit[aria-disabled='true'] {
    pointer-events: none;
    cursor: default;
  }

  :global([data-input='mouse']) .edit:hover,
  .edit:active {
    background: var(--hov);
  }

  /* Nothing to change: a green check, on a narrow screen in line with the pencils */
  .done {
    position: relative;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    margin-right: 16px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: color-mix(in oklab, var(--okfg) 18%, var(--surface));
    color: var(--okfg);
    font-size: 17px;
  }

  .done.narrow {
    margin-right: 6px;
  }
</style>
