<!--
  The one place a Roedy logo comes from, and the icon of a paired app.

  With `app` a logo of `APP_ICONS` (`@roedy/tokens`): a plate in the product's
  colour with a mark in two layers – Roedy Hub's four tiles on apricot, Home
  on honey, Account on orchid, Admin on lavender, Webmail on rose. With `src`
  instead the icon a paired app brought in its manifest, as an image on a
  neutral tile (the hub never draws an app's icon itself); `null` while the
  app waits for pairing and has none yet: a plug.

  44 px with the plate's corners, edge and shadow, or another `size` – the
  corners follow it. With `fill` it fills the frame around it, which then
  gives size, corners and shadow (the header's plate). Decoration unless it
  has a `label`: what it stands beside names it.
-->
<script lang="ts">
  import { APP_ICONS, type AppIconName } from '@roedy/tokens';
  import Icon from './Icon.svelte';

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
          /** A Roedy logo. */
          app: AppIconName;
          src?: undefined;
        }
      | {
          app?: undefined;
          /** The address of a paired app's icon; `null` while it has none. */
          src: string | null;
        }
    );

  let { app, src, size, fill = false, label }: Props = $props();

  const logo = $derived(app ? APP_ICONS[app] : undefined);
  const edge = $derived(fill ? undefined : typeof size === 'number' ? `${size}px` : size);
</script>

<span
  class="app-icon"
  class:framed={fill}
  class:image={!logo}
  class:pending={!logo && !src}
  style:--plate={logo ? `var(--${logo.plate})` : undefined}
  style:color={logo ? `var(--${logo.plate}-ink)` : undefined}
  style:--size={edge}
  data-app={app}
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  {#if logo}
    <svg viewBox="0 0 48 48" focusable="false" aria-hidden="true">
      {#each logo.mark as shape, index (index)}
        <path class={shape.layer} d={shape.d} stroke-width={'width' in shape ? shape.width : undefined} />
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

  /* Cut into the ink: the plate shows through */
  .cut {
    fill: var(--plate);
  }

  /* Drawn into the ink in the plate's colour; its width is the shape's */
  .line {
    fill: none;
    stroke: var(--plate);
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A paired app's icon: the image on a neutral tile, about two thirds of it */
  .image {
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  .image.framed {
    box-shadow: none;
  }

  img {
    display: block;
    width: 66%;
    height: 66%;
  }

  /* Waiting for pairing: no icon yet */
  .pending {
    background: var(--surface2);
    box-shadow: none;
    color: var(--mfg);
    font-size: calc(var(--size) * 0.45);
  }
</style>
