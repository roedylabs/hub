<!--
  The scene of a lost connection, for "No connection" over a page and the
  offline page (`NoConnection`, `ErrorView`; not exported): this device (accent,
  tilted like the logo) – the broken line with a rose plug chip in its gap – the
  server (card-coloured, tilted the other way). While an attempt runs
  (`checking`) the line runs in the accent towards the server and the chip
  spins. Without a margin, which is the page's; the rose comes from the error
  tones around it (`errorTones`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/NoConnection.svelte`).
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import { ERRS } from '../errors.ts';

  interface Props {
    checking: boolean;
    /** The icon of this device. */
    device?: 'ti-device-desktop' | 'ti-device-mobile' | undefined;
  }

  let { checking, device = 'ti-device-desktop' }: Props = $props();
</script>

<div class={['pic', { busy: checking }]} aria-hidden="true">
  <span class="line"><span class="dash"></span><span class="dash far"></span></span>
  <span class="end here"><Icon name={device} /></span>
  <span class="gap">
    <span class="gap-icon"><Icon name={checking ? 'ti-loader-2' : ERRS.offline.icon} /></span>
  </span>
  <span class="end there"><Icon name="ti-server" /></span>
</div>

<style>
  .pic {
    position: relative;
    width: 100%;
    max-width: 264px;
    height: 76px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .line {
    position: absolute;
    left: 64px;
    right: 64px;
    top: 50%;
    height: 4px;
    margin-top: -2px;
    display: flex;
    justify-content: space-between;
  }

  .dash {
    width: calc(50% - 24px);
    height: 100%;
    border-radius: 9999px;
    background-image: repeating-linear-gradient(90deg, var(--bdhi) 0 8px, transparent 8px 14px);
    background-size: 28px 100%;
    transition: opacity 300ms;
  }

  .dash.far {
    opacity: 0.55;
  }

  .busy .dash {
    background-image: repeating-linear-gradient(90deg, var(--acc) 0 8px, transparent 8px 14px);
    animation: netFlow 700ms linear infinite;
  }

  .busy .dash.far {
    opacity: 1;
  }

  .end {
    position: relative;
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: 19px;
    display: grid;
    place-items: center;
    font-size: 26px;
    box-shadow: var(--sh-edge), var(--sh1);
    transition: background-color 300ms;
  }

  .here {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .there {
    background: var(--surface2);
    color: var(--fg);
    transform: rotate(6deg);
  }

  /* The chip in the line's gap: the rose plug while waiting, the accent's spinner while checking */
  .gap {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 38px;
    height: 38px;
    margin: -19px 0 0 -19px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 19px;
    box-shadow: 0 0 0 5px var(--surface);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .gap-icon {
    display: grid;
  }

  .busy .gap {
    background: var(--accsoft);
    color: var(--deep);
  }

  .busy .gap-icon {
    animation: netSpin 900ms linear infinite;
  }

  @keyframes netFlow {
    to {
      background-position: 28px 0;
    }
  }

  @keyframes netSpin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
