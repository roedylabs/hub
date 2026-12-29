<!--
  A button of the settings (canvas "Settings › Account", `btn()`): a pill with
  an optional icon, in one of the tones – `primary` (the accent), `quiet`
  (the card's surface), `ghost` (deep text), `danger` (filled red), `dsoft`
  (soft red), `ink`, `tok` and `tokd` (the round buttons inside a value tile;
  `tokd` turns red on hover) and `icon` (bare). An icon-only button names
  itself with `label` (`aria-label` and the tooltip). Busy, it shows the
  spinner and `busyLabel`; busy or greyed out it is `aria-disabled` and
  ignores clicks, but keeps the focus. With `href` it is a link (the app
  opens it itself through `onclick`), with `external` one to another site in
  a new tab. A page's main action beside its title
  (`main`) is 48 px high with larger text and icon; one in a row or a banner
  (`small`) is 40 px high with smaller text; `fontSize` sets the text size
  alone (a form dialog's buttons). `name` names a button whose label says too
  little on its own ("Restore" in a list of backups).
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import { tooltip } from '../../actions/tooltip.ts';
  import type { IconName } from '../../icons.ts';
  import type { SettingsButtonTone } from '../../settings-frame.ts';

  interface Props {
    label: string;
    tone?: SettingsButtonTone | undefined;
    icon?: IconName | null | undefined;
    /** The accessible name where the label alone says too little; it contains the label's words. */
    name?: string | undefined;
    /** Only the icon; `label` names it. */
    iconOnly?: boolean | undefined;
    disabled?: boolean | undefined;
    busy?: boolean | undefined;
    /** Text while busy (e.g. "Saving …"); without it the label stays. */
    busyLabel?: string | undefined;
    href?: string | null | undefined;
    /** The link saves what it leads to as a file (the browser's own download). */
    download?: boolean | undefined;
    /** The link leads to another site, in a new tab. */
    external?: boolean | undefined;
    id?: string | undefined;
    /** Mobile: 46 px high, quiet buttons on the second surface. */
    isMobile?: boolean | undefined;
    /** Fills its share of a row (dialog buttons). */
    grow?: boolean | undefined;
    /** Height in px when it differs from the default (dialog: 48, mobile 52). */
    height?: number | undefined;
    /** The page's main action beside its title: 48 px high, larger text and icon. */
    main?: boolean | undefined;
    /** In a row or a banner: 40 px high, smaller text, less room at the sides. */
    small?: boolean | undefined;
    /** Text size in px when it differs from the default (a form dialog's buttons: 15). */
    fontSize?: number | undefined;
    onclick?: ((event: MouseEvent) => void) | undefined;
  }

  let {
    label,
    name,
    tone = 'quiet',
    icon = null,
    iconOnly = false,
    disabled = false,
    busy = false,
    busyLabel,
    href = null,
    download = false,
    external = false,
    id,
    isMobile = false,
    grow = false,
    height,
    main = false,
    small = false,
    fontSize,
    onclick,
  }: Props = $props();

  const shown = $derived(busy && busyLabel ? busyLabel : label);
  const glyph = $derived<IconName | null>(busy ? 'ti-loader-2' : icon);
  const h = $derived(height ?? (main ? 48 : iconOnly || small ? 40 : isMobile ? 46 : 42));
  const off = $derived(disabled || busy);

  function click(event: MouseEvent) {
    if (off) {
      event.preventDefault();
      return;
    }
    onclick?.(event);
  }
</script>

{#snippet inner()}
  {#if glyph}<span class="ico" class:spin={busy}><Icon name={glyph} /></span>{/if}
  <span class={iconOnly ? 'sr-only' : 'lbl'}>{shown}</span>
{/snippet}

{#if href}
  <a
    {href}
    download={download ? '' : undefined}
    target={external ? '_blank' : undefined}
    rel={external ? 'noopener noreferrer' : undefined}
    {id}
    class="b {tone}"
    class:mob={isMobile}
    class:io={iconOnly}
    class:grow
    class:main
    class:small
    class:off={disabled}
    class:busy
    style:height="{h}px"
    style:width={iconOnly ? `${h}px` : undefined}
    style:font-size={fontSize ? `${fontSize}px` : undefined}
    aria-disabled={off ? 'true' : undefined}
    aria-busy={busy ? 'true' : undefined}
    aria-label={iconOnly ? label : name}
    use:tooltip={iconOnly ? label : undefined}
    onclick={click}
  >
    {@render inner()}
  </a>
{:else}
  <button
    type="button"
    {id}
    class="b {tone}"
    class:mob={isMobile}
    class:io={iconOnly}
    class:grow
    class:main
    class:small
    class:off={disabled}
    class:busy
    style:height="{h}px"
    style:width={iconOnly ? `${h}px` : undefined}
    style:font-size={fontSize ? `${fontSize}px` : undefined}
    aria-disabled={off ? 'true' : undefined}
    aria-busy={busy ? 'true' : undefined}
    aria-label={iconOnly ? label : name}
    use:tooltip={iconOnly ? label : undefined}
    onclick={click}
  >
    {@render inner()}
  </button>
{/if}

<style>
  .b {
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 18px;
    border-radius: 9999px;
    font-size: 14px;
    font-weight: 800;
    white-space: nowrap;
    text-decoration: none;
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms,
      background-color 220ms,
      color 220ms,
      opacity 220ms;
  }

  /* Its ring over the next button, beside it or below */
  .b:focus-visible {
    z-index: 1;
  }

  .b:hover {
    text-decoration: none;
  }

  .io {
    padding: 0;
  }

  /* An equal share, but never less than its words need */
  .grow {
    flex: 1 1 0;
    min-width: min-content;
  }

  .main {
    padding: 0 22px;
    font-size: 15px;
  }

  .small {
    padding: 0 14px;
    font-size: 13.5px;
  }

  .main .ico {
    font-size: 19px;
  }

  .ico {
    display: inline-flex;
    flex-shrink: 0;
    font-size: 17px;
  }

  .spin {
    animation: var(--spin);
  }

  .lbl {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .off {
    opacity: 0.5;
    cursor: default;
  }

  .busy {
    opacity: 0.75;
    cursor: default;
  }

  .primary {
    background: var(--acc);
    color: var(--accink);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .quiet {
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--sh1);
  }

  .quiet.mob {
    background: var(--surface2);
    box-shadow: none;
  }

  .ghost {
    background: transparent;
    color: var(--deep);
  }

  .danger {
    background: var(--errfg);
    color: var(--surface);
    box-shadow: var(--sh1);
  }

  .dsoft {
    background: var(--errsoft);
    color: var(--errfg);
  }

  .ink {
    background: var(--ink);
    color: var(--inkfg);
  }

  .tok,
  .tokd {
    background: var(--sunken);
    color: var(--fg);
  }

  .icon {
    background: transparent;
    color: var(--mfg);
  }

  @media (hover: hover) {
    .primary:not(.off, .busy):hover {
      transform: translateY(-2px);
      box-shadow:
        inset 0 -3px 0 rgba(0, 0, 0, 0.08),
        var(--sh2);
    }

    :is(.quiet, .dsoft):not(.off, .busy):hover {
      background: var(--sunken);
    }

    :is(.ghost, .icon):not(.off, .busy):hover {
      background: var(--hov);
    }

    .icon:not(.off, .busy):hover {
      color: var(--fg);
    }

    .danger:not(.off, .busy):hover {
      filter: brightness(1.08);
    }

    .tok:not(.off, .busy):hover {
      background: var(--acc);
      color: var(--accink);
    }

    .tokd:not(.off, .busy):hover {
      background: var(--errsoft);
      color: var(--errfg);
    }
  }

  :is(.primary, .quiet, .danger, .dsoft, .ink, .tok, .tokd):not(.off, .busy):active {
    transform: scale(0.98);
  }
</style>
