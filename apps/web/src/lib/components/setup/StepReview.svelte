<!--
  Step 6: "All set?". A summary with one row per entry, in the order of the
  steps (the setup: setup token, administrator, email, password – never
  shown, authenticator app, recovery codes; the invitation: who invited with
  the organisation in a quieter second line, name, email and the same last
  three – after "Set up later" the app "Not set up" with where to add it in
  the second line, which shows at every height level and wraps, and no
  recovery codes), each with a tilted accent tile, label and value (a long value
  wraps, nothing is cut off) and "Change" (a pencil button on narrow
  screens; none for what can't be changed here). No note on what comes next
  (canvas, 2026-12-10). The last action ("Finish setup", "Activate account")
  is always ready (`WizardFlow.finish`); its long label is set one step
  smaller where the pill is narrow (`Primary.long`). While it runs the rows
  dim and Back and "Change" are locked. A server error shows under the
  summary. Afterwards the busy label stays until the signed-in home page
  shows (there is no done screen).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepReview.svelte`).
-->
<script lang="ts">
  import { Icon, ui } from '@roedy/ui';
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import { setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { m } from '#lib/paraglide/messages.js';
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { Look } from '#lib/auth-layout.ts';
  import { deskLevels, mobLevels } from '#lib/components/setup/frame.ts';
  import type { WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets, hidden = false }: { flow: WizardFlow; targets: SetupTargets; hidden?: boolean } = $props();

  /** Per level: row height and tile size in px, a row's second line shows (`subAlways`: at every level). */
  const x = (rowH: number, tile: number, sub: boolean) => ({ rowH, tile, sub });
  const DESK_X = [
    x(62, 40, true),
    x(60, 38, true),
    x(56, 36, true),
    x(54, 34, true),
    x(48, 32, false),
    x(46, 30, false),
    x(44, 30, false),
  ];
  const MOB_X = [x(60, 38, true), x(56, 36, true), x(52, 34, true), x(48, 32, false)];
  /** Space between the summary and a server error per level (tighter than the other steps). */
  const DESK_GAP_M = ['20px', '18px', '14px', '12px', '12px', '10px', '10px'];
  /** In one column the summary starts one section gap (`gap`) below the intro. */
  const desk = deskLevels(DESK_X).map((l, i) => ({ ...l, gapM: DESK_GAP_M[i]!, fieldsTop: l.gap }));
  const mob = mobLevels(MOB_X).map((l) => ({ ...l, fieldsTop: l.gap }));

  /** A long address wraps after "@", ".", "-" and "_", not in the middle of a word. */
  const parts = (value: string) => value.split(/(?<=[@._-])/);

  const busy = $derived(flow.loading);
</script>

{#snippet intro(short: boolean)}{short ? flow.copy.reviewIntroShort() : flow.copy.reviewIntro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 6)}
  docTitle={flow.copy.docTitle(m.setup_step_review())}
  title={m.setup_review_title()}
  {intro}
  {desk}
  {mob}
  contentKey={flow.finishErr ? 'err' : ''}
  {hidden}
  primary={{ label: flow.copy.finish(), icon: 'ti-check', busy, busyLabel: flow.copy.finishing(), long: true }}
  onsubmit={() => void flow.finish()}
  reg={targets.reg}
>
  {#snippet fields(look: Look, level: number)}
    {@const table = look.mobile ? mob : desk}
    {@const lv = table[Math.min(level, table.length - 1)]!}
    <!-- Below 600 px "Change" is a pencil, so the values keep their width. -->
    {@const narrow = look.mobile || ui.width < 600}
    <ul
      class="summary"
      class:busy
      aria-label={m.setup_review_summary()}
      style:--tile="{lv.tile}px"
      style:--tile-r="{Math.round(lv.tile * 0.34)}px"
      style:--tile-icon="{Math.round(lv.tile * 0.47)}px"
      style:--tile-ini="{Math.round(lv.tile * 0.4)}px"
    >
      {#each flow.review as row (row.key)}
        {@const label = m.setup_review_edit_label({ label: row.label })}
        <li style:min-height="{lv.rowH}px">
          <span class="tile" aria-hidden="true">
            {#if row.ini}<span>{row.ini}</span>{:else}<Icon name={row.icon} />{/if}
          </span>
          <div class="text">
            <span class="label">{row.label}</span>
            <span class="value" class:masked={row.masked} class:mono={row.mono}>
              {#if row.key === 'email'}{#each parts(row.value) as part, i (i)}{part}<wbr
                  />{/each}{:else}{row.value}{/if}
            </span>
            {#if row.sub && (lv.sub || row.subAlways)}<span class="sub" class:wrap={row.subAlways}>{row.sub}</span>{/if}
          </div>
          <!-- After "Change" the user walks forward through the following steps again (no shortcut back here). -->
          {#if row.step !== null}
            {@const step = row.step}
            <button
              type="button"
              class="edit"
              class:icon={narrow}
              aria-label={label}
              title={label}
              aria-disabled={busy ? 'true' : 'false'}
              onclick={() => flow.revisit(step)}
            >
              {#if narrow}<Icon name="ti-pencil" />{:else}<span>{m.setup_review_edit()}</span>{/if}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if flow.finishErr}
      <MessageBox id="su-finish-err" role="alert" strong text={flow.finishMsg()} top={look.gapM} />
    {/if}
  {/snippet}
</AuthShell>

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

  /* A quieter second line (the invitation's organisation), on one line */
  .sub {
    font-size: 13px;
    line-height: 1.35;
    color: var(--mfg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Where to add an app left for later: whole, on a second line where it does not fit one (German on a phone) */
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
</style>
