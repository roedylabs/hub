<!--
  An app's own logo, and the icon of another app.

  With `logo` (`AppLogo`) the logo the app passes in: a plate in its colour
  with a mark on it, the same in light and dark. With `src` instead the icon
  a paired app brought in its manifest, as an image that fills the tile (no
  app draws another one's icon itself); `null` while the app waits for pairing
  and has none yet: a plug.

  44 px with the plate's corners, edge and shadow, or another `size` – the
  corners follow it. With `fill` it fills the frame around it, which then
  gives size, corners and shadow (the header's plate). With `bare` the mark
  alone, in the colour of the text it stands in (a page's eyebrow).
  Decoration unless it has a `label`: what it stands beside names it.
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import type { AppLogo } from '../logo.ts';

  interface Common {
    /** Edge length: a number of px or any CSS length; 44 px without it. */
    size?: string | number | undefined;
    /** Fills the frame around it, without size, corners and outer shadow of its own. */
    fill?: boolean;
    /** Names it for screen readers where nothing beside it does; without it, it is decoration. */
    label?: string | undefined;
  }

  type Props = Common &
    (
      | {
          /** One of the app's own logos. */
          logo: AppLogo;
          src?: undefined;
          /**
           * The mark alone, without plate. Only for a mark of `back`, `fill` and `front`: an `outline` or a `line` is
           * drawn in the plate's colour and would be missing. The type does not check that.
           */
          bare?: boolean | undefined;
        }
      | {
          logo?: undefined;
          /** The address of a paired app's icon; `null` while it has none. */
          src: string | null;
          bare?: undefined;
        }
    );

  let { logo, src, size, fill = false, bare = false, label }: Props = $props();

  /** The plate's colours; none without a plate: the mark then takes the text's. */
  const plate = $derived(logo && !bare ? logo.plate : undefined);
  const edge = $derived(fill ? undefined : typeof size === 'number' ? `${size}px` : size);
</script>

<span
  class={['app-icon', { framed: fill, bare, image: !logo, pending: !logo && !src }]}
  style:--plate={plate?.base}
  style:color={plate?.ink}
  style:--size={edge}
  data-app={logo?.key}
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  {#if logo}
    <svg viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      {#each logo.mark as shape, index (index)}
        <path class={shape.layer} d={shape.d} stroke-width={shape.width} />
      {/each}
    </svg>
  {:else if src}
    <img {src} alt="" draggable="false" />
  {:else}
    <Icon name="ti-plug" />
  {/if}
</span>

<style>
  .app-icon {
    --size: 44px;
    width: var(--size);
    height: var(--size);
    flex-shrink: 0;
    overflow: hidden;
    border-radius: var(--radius-plate);
    display: inline-grid;
    place-items: center;
    background: var(--plate);
    box-shadow: var(--sh-edge), var(--sh1);
  }

  /* In the frame's corners, so that the edge at the bottom follows them */
  .framed {
    width: 100%;
    height: 100%;
    border-radius: inherit;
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

  /* The mark alone: as large as the icon, in the text's colour, nothing to set its front off from */
  .bare {
    overflow: visible;
    border-radius: 0;
    background: none;
    box-shadow: none;
  }

  .bare svg {
    width: 100%;
    height: 100%;
  }

  .bare .front {
    stroke: none;
  }

  /* A paired app's icon: the image fills the tile, whose surface shows through where the image is see-through */
  .image {
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  .image.framed {
    box-shadow: none;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* Waiting for pairing: no icon yet */
  .pending {
    background: var(--surface2);
    box-shadow: none;
    color: var(--mfg);
    font-size: calc(var(--size) * 0.45);
  }
</style>
