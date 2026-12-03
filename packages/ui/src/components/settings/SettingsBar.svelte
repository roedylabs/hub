<!--
  The phone's bar of the settings (canvas "Settings › Account", as Mail's
  sub-screens): Back and the screen's title. On the list of settings Back
  leads home (a link), on a setting back to the list or to its parent.
-->
<script lang="ts">
  import Icon from '../Icon.svelte';

  interface Props {
    title: string;
    backLabel: string;
    /** A link (home) or a button (back to the list). */
    backHref?: string | null | undefined;
    onback: (event: MouseEvent) => void;
  }

  let { title, backLabel, backHref = null, onback }: Props = $props();
</script>

<header class="bar">
  {#if backHref}
    <a class="back" href={backHref} aria-label={backLabel} onclick={onback}><Icon name="ti-arrow-left" /></a>
  {:else}
    <button type="button" class="back" aria-label={backLabel} onclick={onback}><Icon name="ti-arrow-left" /></button>
  {/if}
  <span class="title">{title}</span>
</header>

<style>
  .bar {
    flex-shrink: 0;
    height: 60px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 0 6px;
  }

  .back {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--fg);
    font-size: 22px;
    transition: background-color 220ms;
  }

  .back:hover,
  .back:active {
    background: var(--hov);
  }

  .title {
    flex: 1;
    min-width: 0;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
