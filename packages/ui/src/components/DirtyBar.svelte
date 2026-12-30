<!--
  Bar "Unsaved changes" for the administration pages (email, maintenance,
  banner): text, "Discard" and "Save", the same on all pages (one text set
  `dirty_*`). It sticks to the bottom of the content
  (`position: sticky`) and registers with `unsavedBar` so that toasts sit
  above it. On mobile without text, the buttons split the width into equal
  halves. `text` only when the visible text differs from the region's name.

  Loading state: with `saving`, "Save" carries `aria-busy` and shows the
  spinner, on desktop with "Saving …", on mobile with "Save" (half the bar is
  too narrow for the long text). Both buttons are `aria-disabled`, trigger
  nothing, and "Discard" shows no hover background. Without `saving` the
  attributes are absent.

  `pill` is the bar of the settings' frame (canvas "Administration", Unsaved
  changes): a pill in the ink as wide as its content, centred 12 px above the
  panel's bottom edge – a tilted pencil tile in the accent, the text, "Discard"
  as a soft pill and "Save". It lies over the page instead of taking room in
  it: place it right after the page (`SettingsPage` with `bar="unsaved"`
  leaves the room and fills the panel). On the phone over the whole width
  without tile and text, the two buttons side by side. It covers what has the
  focus in the page only where the window is too low for both (`keepClear`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/DirtyBar.svelte`);
  `pill` is the hub's.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { unsavedBar } from '../toast-lift.svelte.ts';
  import { rectOf } from '../zoom.ts';
  import Icon from './Icon.svelte';
  import { texts } from '../i18n.ts';

  const t = texts({
    en: {
      discard: 'Discard',
      save: 'Save',
      saving: 'Saving …',
      unsaved: 'Unsaved changes',
    },
    de: {
      discard: 'Verwerfen',
      save: 'Speichern',
      saving: 'Wird gespeichert …',
      unsaved: 'Ungespeicherte Änderungen',
    },
  });

  interface Props {
    /** Visible text, if it differs from the region's name (Banner). */
    text?: string;
    onDiscard: () => void;
    onSave: () => void;
    isMobile?: boolean;
    /** Saving in progress; without a value the page has no loading state. */
    saving?: boolean;
    /** The settings' frame: a centred pill over the page's bottom, with the pencil tile. */
    pill?: boolean;
  }

  let { text, onDiscard, onSave, isMobile = false, saving, pill = false }: Props = $props();

  // `aria-disabled` does not block by itself: catch clicks during `saving` here.
  function discard() {
    if (!saving) onDiscard();
  }

  function save() {
    if (!saving) onSave();
  }

  /** How long after the page last scrolled somebody may still be scrolling it (ms). */
  const SCROLLING = 200;

  /**
   * The pill comes with the first change in a field, which may stand where the pill goes. Later a message above it can
   * move the field there, and the phone's keyboard takes the room it stood in. It then scrolls into view, clear of the
   * pill (`scroll-padding-bottom`) – while the page is being scrolled only once that has ended, and where somebody
   * scrolled it away themselves only once they type on.
   */
  const keepClear: Attachment<HTMLElement> = (dock) => {
    const page = dock.parentElement;
    const pill = dock.firstElementChild;
    if (!page || !(pill instanceof HTMLElement)) return;
    let scrolled = -SCROLLING;
    /** Runs until the page has come to rest, where something in it has moved meanwhile. */
    let resting: ReturnType<typeof setTimeout> | undefined;
    /** Where the page was scrolled to from here, until somebody scrolls on. */
    let own = -1;
    /** What had the focus when somebody scrolled it out of sight. */
    let away: Element | null = null;

    /** What has the focus in the page, if the pill or the page's lower edge covers some of it. */
    const covered = (): Element | null => {
      const focused = document.activeElement;
      if (!focused || !page.contains(focused) || dock.contains(focused)) return null;
      const at = rectOf(focused);
      const room = rectOf(page);
      // Where the pill stands once it is in place, not where it pops up from.
      const line = rectOf(dock);
      const top = line.bottom - pill.offsetHeight;
      const left = line.left + pill.offsetLeft;
      // One that is higher than the room above the pill stays where the browser shows its cursor.
      if (at.height > top - room.top) return null;
      const under = at.bottom > top && at.right > left && at.left < left + pill.offsetWidth;
      return under || at.bottom > room.bottom ? focused : null;
    };
    const keep = () => {
      const focused = covered();
      if (!focused) return;
      focused.scrollIntoView({ block: 'nearest' });
      own = page.scrollTop;
      away = null;
    };
    const onscroll = () => {
      if (page.scrollTop === own) return;
      // Somebody who scrolls back to that very place later on brings the field back as well.
      own = -1;
      scrolled = performance.now();
      away = covered();
    };
    const moved = () => {
      clearTimeout(resting);
      const rest = scrolled + SCROLLING - performance.now();
      if (rest > 0) resting = setTimeout(moved, rest);
      else if (document.activeElement !== away) keep();
    };
    // After what the page changes because of it, and before the browser looks for the cursor alone.
    const oninput = () => void tick().then(keep);

    page.addEventListener('scroll', onscroll, { passive: true });
    page.addEventListener('input', oninput);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        if (entries.some(({ target }) => target === page)) keep();
        else moved();
      });
      for (const el of [page, pill, dock.previousElementSibling]) if (el) observer.observe(el);
    }
    keep();
    return () => {
      page.removeEventListener('scroll', onscroll);
      page.removeEventListener('input', oninput);
      clearTimeout(resting);
      observer?.disconnect();
    };
  };
</script>

{#snippet bar()}
  <div role="region" aria-label={t.unsaved()} class="dirty" class:pill class:mobile={isMobile} {@attach unsavedBar}>
    {#if !isMobile}
      <span class="dirty-text">
        {#if pill}<span class="dirty-tile" aria-hidden="true"><Icon name="ti-pencil" /></span>{/if}
        <span class="dirty-words">{text ?? t.unsaved()}</span>
      </span>
    {/if}
    <button type="button" class="dirty-discard" aria-disabled={saving} onclick={discard}>{t.discard()}</button>
    <button type="button" class="dirty-save" aria-busy={saving} aria-disabled={saving} onclick={save}>
      {#if saving}<span class="spin"><Icon name="ti-loader-2" /></span>{isMobile
          ? t.save()
          : t.saving()}{:else}{t.save()}{/if}
    </button>
  </div>
{/snippet}

{#if pill}
  <div class="dock" class:mobile={isMobile} {@attach keepClear}>{@render bar()}</div>
{:else}
  {@render bar()}
{/if}

<style>
  .dirty {
    --ring: var(--toastacc);
    position: sticky;
    bottom: 24px;
    z-index: 5;
    margin-top: 32px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 7px 7px 22px;
    border-radius: 9999px;
    background: var(--ink);
    color: var(--inkfg);
    box-shadow: var(--sh-toast);
    animation: snDlg 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .dirty.mobile {
    bottom: 12px;
    margin-top: 24px;
    gap: 6px;
    padding: 6px;
  }

  .dirty-text {
    flex: 1;
    min-width: 0;
    font-size: 14.5px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dirty-discard {
    height: 40px;
    padding: 0 16px;
    border-radius: 9999px;
    font-size: 14px;
    font-weight: 700;
    color: var(--inkfg);
    transition:
      background-color var(--dur, 220ms),
      opacity var(--dur, 220ms);
  }

  /* Disabled (while saving) without hover background */
  .dirty-discard:not([aria-disabled='true']):hover {
    background: color-mix(in oklab, var(--inkfg) 12%, transparent);
  }

  .dirty-save {
    height: 40px;
    padding: 0 20px;
    border-radius: 9999px;
    background: var(--acc);
    color: var(--accink);
    font-size: 14px;
    font-weight: 800;
  }

  /* Mobile: two equal halves without padding */
  .mobile .dirty-discard,
  .mobile .dirty-save {
    flex: 1;
    height: 46px;
    padding: 0;
    font-size: 15px;
  }

  .mobile .dirty-discard:hover {
    background: none;
  }

  /* Saving in progress (`saving`): spinner next to the text */
  .dirty-save[aria-busy='true'] {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    white-space: nowrap;
    cursor: progress;
  }

  .dirty-discard[aria-disabled='true'] {
    opacity: 0.5;
    cursor: default;
  }

  /* Faded, the ring takes the text's colour (`base.css`): here that of what stands on --ink */
  .dirty [aria-disabled='true']:focus-visible {
    outline-color: var(--inkfg);
  }

  /* Spinner via `--spin` (without animations it stands still) */
  .spin {
    display: grid;
    font-size: 16px;
    animation: var(--spin, none);
  }

  /*
   * The pill of the settings' frame. Its dock has no height and sticks 12 px above the bottom edge of what scrolls
   * (the panel): the pill hangs above that line, over the page's bottom, and takes no room in the page.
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

  .dock.mobile {
    padding: 0 10px;
  }

  /* What the focus brings into view in the page stays clear of the pill: 60 px high at most, 12 px above the edge */
  :global(*):has(> .dock) {
    scroll-padding-bottom: 72px;
  }

  .dirty.pill {
    position: static;
    flex: 0 1 auto;
    min-width: 0;
    margin-top: 0;
    padding: 6px 6px 6px 8px;
    pointer-events: auto;
    animation: suBar 280ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .dirty.pill.mobile {
    flex: 1 1 auto;
    padding: 6px;
    animation: suSheet 300ms cubic-bezier(0.2, 1.1, 0.3, 1);
  }

  .pill .dirty-text {
    flex: 1 1 auto;
    height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding-right: 8px;
    font-weight: 800;
    overflow: visible;
  }

  .dirty-tile {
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

  .dirty-words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Without room beside the buttons the text takes two lines rather than ending in "…" */
  .pill .dirty-words {
    white-space: normal;
    text-wrap: balance;
  }

  .pill .dirty-discard,
  .pill .dirty-save {
    flex: 0 0 auto;
    min-width: 0;
    height: 44px;
    font-size: 14.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  .pill .dirty-discard {
    padding: 0 18px;
    background: color-mix(in oklab, var(--inkfg) 9%, transparent);
    transition:
      background-color 200ms,
      opacity 200ms;
  }

  .pill .dirty-save {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 20px;
    box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.08);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms;
  }

  .pill.mobile .dirty-discard,
  .pill.mobile .dirty-save {
    flex: 1 1 0;
    height: 48px;
  }

  .pill.mobile .dirty-discard {
    padding: 0 18px;
    background: color-mix(in oklab, var(--inkfg) 9%, transparent);
  }

  .pill.mobile .dirty-save {
    padding: 0 20px;
  }

  .pill .dirty-discard[aria-disabled='true'] {
    opacity: 0.55;
  }

  .pill .spin {
    font-size: 17px;
  }

  @media (hover: hover) {
    .pill .dirty-discard:not([aria-disabled='true']):hover {
      background: color-mix(in oklab, var(--inkfg) 16%, transparent);
    }

    .pill .dirty-save:not([aria-disabled='true']):hover {
      transform: translateY(-2px);
      box-shadow:
        inset 0 -3px 0 rgba(0, 0, 0, 0.08),
        var(--sh2);
    }
  }

  .pill :is(.dirty-discard, .dirty-save):not([aria-disabled='true']):active {
    transform: scale(0.98);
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
</style>
