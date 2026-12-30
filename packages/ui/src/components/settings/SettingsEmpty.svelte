<!--
  An empty or failed state in a settings card or in place of a page (canvas
  "Settings › Account": "Nothing found" in the log, "Couldn't load …"): a
  tilted tile with the symbol, a title in the serif, one line and its buttons.
  An error is announced as an alert, the rest as a status.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../../icons.ts';

  interface Props {
    icon: IconName;
    /** Colour of the symbol (`var(--danger)` for an error, `var(--mfg)` otherwise). */
    tone?: string | undefined;
    title: string;
    /** Id of the title, for a card it names (`SettingsCard` with `labelledby`). */
    titleId?: string | undefined;
    text: string;
    alert?: boolean | undefined;
    actions?: Snippet | undefined;
    isMobile: boolean;
  }

  let { icon, tone = 'var(--mfg)', title, titleId, text, alert = false, actions, isMobile }: Props = $props();
</script>

<div class={['empty', { mob: isMobile }]} role={alert ? 'alert' : 'status'}>
  <span class="tile" aria-hidden="true" style:color={tone}><Icon name={icon} /></span>
  <div class="title" id={titleId}>{title}</div>
  <div class="text">{text}</div>
  {#if actions}<div class="acts">{@render actions()}</div>{/if}
</div>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 44px 24px;
    animation: suFade 200ms ease-out;
  }

  .empty.mob {
    padding: 34px 18px;
  }

  .tile {
    width: 56px;
    height: 56px;
    border-radius: 18px;
    display: grid;
    place-items: center;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 26px;
    transform: rotate(-6deg);
  }

  .title {
    margin-top: 16px;
    font-family: var(--font-serif);
    font-size: 22px;
    line-height: 1.2;
    text-wrap: balance;
  }

  .text {
    margin-top: 8px;
    max-width: 440px;
    font-size: 14.5px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .acts {
    margin-top: 20px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }

  @keyframes suFade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
