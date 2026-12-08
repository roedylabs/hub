<!--
  The bar of a selection (canvas "Administration", Users: several people
  selected): a bar in the ink over the bottom of the page – how many are
  selected and "Clear selection", then what can be done with all of them. On
  the desktop a pill as wide as its content, centred 12 px above the panel's
  bottom edge; on the phone over the whole width, the actions as icons over
  their (shorter) labels – the full label stays the button's name, after the
  shorter one where it does not contain it ("Apps: App access"), so the name
  always holds what is on the button. An action can open a list above the
  bar (`above`: the roles); Escape in the bar clears the selection unless
  such a list is open. Toasts move up while it shows (`bottomBar`).

  The page renders it while something is selected, right after its
  `SettingsPage` (with `bar="selection"`, which leaves the room): like the
  pill of `DirtyBar` it lies over the page instead of taking room in it.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import { texts } from '../../i18n.ts';
  import type { SettingsSelectionAction } from '../../settings-frame.ts';
  import { bottomBar } from '../../toast-lift.svelte.ts';

  const t = texts({
    en: {
      label: 'Edit selection',
      count: ({ n }: { n: number }) => `${n} selected`,
      clear: 'Clear selection',
    },
    de: {
      label: 'Auswahl bearbeiten',
      count: ({ n }) => `${n} ausgewählt`,
      clear: 'Auswahl aufheben',
    },
  });

  interface Props {
    /** How many are selected. */
    count: number;
    actions: SettingsSelectionAction[];
    onclear: () => void;
    /** What an action opened, above the bar (a list of roles); the page closes it. */
    above?: Snippet | undefined;
    isMobile: boolean;
  }

  let { count, actions, onclear, above, isMobile }: Props = $props();

  /** The name of a button that shows the shorter label: the full one, led by the shorter one unless it holds it. */
  const nameOf = (action: SettingsSelectionAction, short: string) =>
    action.label.toLocaleLowerCase().includes(short.toLocaleLowerCase()) ? action.label : `${short}: ${action.label}`;

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || above) return;
    event.stopPropagation();
    onclear();
  }
</script>

<div class="dock" class:mob={isMobile}>
  <div class="bar" role="toolbar" tabindex="-1" aria-label={t.label()} onkeydown={keydown} {@attach bottomBar}>
    <div class="sum">
      <span class="count" role="status">
        <span class="tile" aria-hidden="true"><Icon name="ti-check" /></span>{t.count({ n: count })}
      </span>
      <button type="button" class="sb clear" onclick={onclear}>{t.clear()}</button>
    </div>
    {#if !isMobile}<span class="rule" aria-hidden="true"></span>{/if}
    <div class="acts">
      {#each actions as action (action.id ?? action.label)}
        {@const short = isMobile ? action.short : undefined}
        <button
          type="button"
          id={action.id}
          class="sb act"
          class:open={action.expanded}
          aria-label={short ? nameOf(action, short) : undefined}
          aria-haspopup={action.popup}
          aria-expanded={action.popup ? !!action.expanded : undefined}
          onclick={action.onclick}
        >
          <Icon name={action.icon} /><span>{short ?? action.label}</span>
        </button>
      {/each}
    </div>
    {#if above}<div class="above">{@render above()}</div>{/if}
  </div>
</div>

<style>
  /*
   * As the pill of `DirtyBar`: the dock has no height and sticks 12 px above the bottom edge of what scrolls (the
   * panel); the bar hangs above that line, over the page's bottom, and takes no room in the page.
   */
  .dock {
    position: sticky;
    bottom: 12px;
    z-index: 45;
    height: 0;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0 22px;
    pointer-events: none;
  }

  .dock.mob {
    padding: 0 10px;
  }

  .bar {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px;
    border-radius: var(--radius-pill);
    background: var(--ink);
    color: var(--inkfg);
    box-shadow: var(--sh-toast);
    pointer-events: auto;
    animation: suBar 280ms var(--ease-pop);
  }

  .mob .bar {
    flex: 1 1 auto;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 6px 6px 8px;
    border-radius: 28px;
    animation: suSheet 300ms var(--ease-sheet);
  }

  .sum {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 0 2px 0 4px;
  }

  .count {
    height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding-right: 4px;
    font-size: 14.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  .tile {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: 17px;
    transform: rotate(-6deg);
  }

  .sb {
    color: var(--inkfg);
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color 200ms,
      transform 260ms var(--ease-spring);
  }

  @media (hover: hover) {
    .sb:hover {
      background: color-mix(in oklab, var(--inkfg) 16%, transparent);
    }
  }

  .sb:active {
    transform: scale(0.98);
  }

  .clear {
    height: 36px;
    padding: 0 14px;
    border-radius: var(--radius-pill);
    font-size: 13.5px;
    opacity: 0.85;
  }

  .rule {
    width: 1px;
    height: 26px;
    flex-shrink: 0;
    background: color-mix(in oklab, var(--inkfg) 20%, transparent);
  }

  .acts {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .mob .acts {
    gap: 4px;
  }

  .act {
    flex: 0 0 auto;
    min-width: 0;
    height: var(--control-h);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 16px;
    border-radius: var(--radius-pill);
    background: color-mix(in oklab, var(--inkfg) 9%, transparent);
    font-size: 14px;
  }

  .act.open {
    background: color-mix(in oklab, var(--inkfg) 20%, transparent);
  }

  .act :global(svg) {
    flex-shrink: 0;
    font-size: 18px;
  }

  .act span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mob .act {
    flex: 1 1 auto;
    height: 58px;
    flex-direction: column;
    gap: 3px;
    padding: 0 2px;
    border-radius: 18px;
    font-size: 12px;
  }

  .above {
    position: absolute;
    left: 0;
    bottom: calc(100% + 10px);
    width: 340px;
    padding: 6px;
    border-radius: var(--radius-pop);
    background: var(--pop);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    transform-origin: bottom left;
    animation: suPop 240ms var(--ease-pop);
  }

  .mob .above {
    right: 0;
    width: auto;
    transform-origin: bottom center;
  }

  @keyframes suBar {
    from {
      opacity: 0;
      transform: translateY(14px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @keyframes suSheet {
    from {
      transform: translateY(100%);
    }
    to {
      transform: none;
    }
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
