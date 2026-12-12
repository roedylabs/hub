<!--
  The logo of a hub's entry (canvas "Roedy Hub", 2026-12-11: every product has
  a logo of its own): a plate in the product's colour with a mark in two
  layers – Roedy Account on orchid, Roedy Admin on lavender (`APP_ICONS` of
  `@roedy/tokens`). 44 px with the plate's corners, edge and shadow, or
  another `size`; with `fill` it fills the frame around it, which then gives
  corners and shadow (the header's plate). Decoration: what it stands beside
  names the entry.
-->
<script lang="ts">
  import { APP_ICONS, type AppIconName } from '@roedy/tokens';

  interface Props {
    app: AppIconName;
    /** Edge length, any CSS length; 44 px without it. */
    size?: string | undefined;
    /** Fills the frame around it, without corners and outer shadow of its own. */
    fill?: boolean;
  }

  let { app, size, fill = false }: Props = $props();

  const logo = $derived(APP_ICONS[app]);
</script>

<span
  class="app-icon"
  class:framed={fill}
  style:--plate="var(--{logo.plate})"
  style:color="var(--{logo.plate}-ink)"
  style:width={fill ? undefined : size}
  style:height={fill ? undefined : size}
  data-app={app}
  aria-hidden="true"
>
  <svg viewBox="0 0 48 48" focusable="false">
    {#each logo.mark as shape, index (index)}
      <path class={shape.layer} d={shape.d} stroke-width={'width' in shape ? shape.width : undefined} />
    {/each}
  </svg>
</span>

<style>
  .app-icon {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: var(--radius-plate);
    display: inline-grid;
    place-items: center;
    background: var(--plate);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  .framed {
    width: 100%;
    height: 100%;
    border-radius: 0;
    box-shadow: var(--sh-edge);
  }

  svg {
    display: block;
    width: 64%;
    height: 64%;
    overflow: visible;
  }

  .back {
    fill: currentColor;
    opacity: 0.55;
  }

  .fill {
    fill: currentColor;
  }

  /* In front of the back layer: a rim in the plate's colour sets it off */
  .front {
    fill: currentColor;
    stroke: var(--plate);
    stroke-width: 3;
    stroke-linejoin: round;
    paint-order: stroke;
  }

  .outline {
    fill: none;
    stroke: var(--plate);
    stroke-width: 3;
    stroke-linejoin: round;
  }

  /* Drawn into the ink in the plate's colour; its width is the shape's */
  .line {
    fill: none;
    stroke: var(--plate);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
