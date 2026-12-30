<!--
  Mobile sheet of the shell: one component for all content (account menu, a
  page's select list or dialog). Roedy Webmail's bottom sheet: edge to edge,
  square at the bottom, its top corners rounded, a hairline and its shadow
  upward and its colour carried on below it (`--sheet-sh`). A click on the
  backdrop, Escape and a × in its content (`sheetClose()`) let it glide down
  first and close it then (`closeSheet`); dragged down it follows the finger
  and closes past 30 % or when flicked (`dragSheet`). A second sheet (`level`
  2) lies above it; the first then moves back (`behind`) and leaves Escape to
  it. Dialogs on a layer of their own (`level` 3) lie above both and are at
  most 64px shorter than the screen.

  Taken over from Roedy Mail (`apps/web/src/lib/components/Sheet.svelte`)
  without pulling a sheet up from the tab bar.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { focustrap } from '../actions/focustrap.ts';
  import { provideSheetClose } from '../sheet-close.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { closeSheet, dragSheet } from '../swipe.ts';

  interface Props {
    /** Label of the dialog for screen readers. */
    label: string;
    onclose: () => void;
    children: Snippet;
    /** 2 = above another sheet, 3 = own layer above levels 1 and 2. */
    level?: 1 | 2 | 3;
    /** A level 2 sheet lies above. */
    behind?: boolean;
    /** Always as high as it may get: its content changes while it is used (a search). */
    tall?: boolean | undefined;
  }

  let { label, onclose, children, level = 1, behind = false, tall = false }: Props = $props();

  let panel: HTMLDivElement | undefined = $state();
  let scrim: HTMLDivElement | undefined = $state();

  // Focus into the sheet, also back when the sheet above closes – unless the
  // focus trap has already put it back on the opener inside. Without scrolling:
  // a sheet pulled up from the tab bar still lies below the edge (`pullSheet`).
  $effect(() => {
    if (!behind && panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  });

  /** Glides down, then closes (backdrop, Escape, a × in the content). */
  function close() {
    closeSheet(panel, scrim, ui.motion, onclose);
  }
  provideSheetClose(close);

  /**
   * Escape on the document: after the content (which may take it, e.g. a list of its own) and before the window,
   * where a layout would close the sheet at once. Not while a confirmation lies above it, which takes Escape itself,
   * nor from a toast's "Undo": the focus trap hands that one to the dialog in front, which need not be this sheet.
   */
  function onkeydown(event: KeyboardEvent) {
    const { target } = event;
    const outside = target instanceof Element && target !== document.body && !panel?.contains(target);
    // Already handled, e.g. by the layout for the level 2 sheet above.
    if (event.key === 'Escape' && !behind && !event.defaultPrevented && !ui.confirm && !outside) {
      event.preventDefault();
      close();
    }
  }
</script>

<svelte:document {onkeydown} />

<!-- Next to the panel, hence `data-scrim`: the focus trap keeps it clickable. The focus stays in the panel. -->
<div
  bind:this={scrim}
  class="scrim"
  class:top={level === 2}
  class:own={level === 3}
  role="presentation"
  data-scrim
  onmousedown={(event) => {
    event.preventDefault();
    close();
  }}
></div>
<!-- Behind a level 2 sheet neither operable nor visible to screen readers. -->
<div
  class="sheet"
  class:top={level === 2}
  class:own={level === 3}
  class:behind
  class:tall
  inert={behind}
  role="dialog"
  aria-modal="true"
  data-sheet={level}
  use:focustrap
  {@attach dragSheet(() => ({ animations: ui.motion, scrim: scrim ?? null, close: onclose }))}
  aria-label={label}
  tabindex="-1"
  bind:this={panel}
>
  <div class="grip" aria-hidden="true"><span></span></div>
  <div class="body no-scrollbar">
    {@render children()}
  </div>
</div>

<style>
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 90;
    background: var(--scrim);
    animation: snFade 400ms ease-out;
  }

  .scrim.top {
    z-index: 92;
  }

  .scrim.own {
    z-index: 94;
  }

  .sheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 91;
    touch-action: pan-y;
    max-height: calc(100% - 48px);
    display: flex;
    flex-direction: column;
    border-radius: 28px 28px 0 0;
    background: var(--pop);
    box-shadow: var(--sheet-sh);
    overflow: hidden;
    transform-origin: 50% 0;
    outline: none;
    transition: transform 460ms cubic-bezier(0.2, 1.1, 0.3, 1);
    animation: glide 500ms var(--ease-glide);
  }

  .sheet.top {
    z-index: 93;
    max-height: calc(100% - 120px);
  }

  .sheet.own {
    z-index: 95;
    max-height: calc(100% - 64px);
  }

  .sheet.behind {
    transform: translateY(-10px) scale(0.93);
  }

  .sheet.tall {
    height: 100%;
  }

  .grip {
    height: 24px;
    margin-bottom: 4px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    touch-action: none;
    cursor: grab;
  }

  .grip span {
    width: 36px;
    height: 5px;
    border-radius: 9999px;
    background: var(--grab);
  }

  /* More room under the content than at the sides. */
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 10px 28px;
  }

  @keyframes glide {
    from {
      transform: translateY(100%);
    }
    to {
      transform: none;
    }
  }
</style>
