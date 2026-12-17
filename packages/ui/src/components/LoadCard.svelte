<!--
  Card below the head of a settings page: rotated tile, heading and text.
  With `onRetry` loading failed: tile in `--danger`, `role="alert"` and "Try
  again"; otherwise an empty state or "not available", with `action` a way out
  of it ("Show all" where a filter leaves nothing). Presentational only.

  Taken over from Roedy Mail (`apps/web/src/lib/components/MailLoadCard.svelte`),
  trimmed to "Try again": no "Sign in again" and "Go to connection" of the
  mail accounts.
-->
<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from '../icons.ts';
  import { texts } from '../i18n.ts';

  const t = texts({
    en: {
      retry: 'Try again',
      retrying: 'Loading …',
    },
    de: {
      retry: 'Erneut versuchen',
      retrying: 'Wird geladen …',
    },
  });

  interface Props {
    /** Icon of the tile; for a failed load `ti-cloud-off`. */
    icon?: IconName;
    title: string;
    text: string;
    /** Loading failed: "Try again" runs it again. */
    onRetry?: (() => void) | null;
    /** "Try again" is running: a spinner and "Loading …" on the button, which then does nothing. */
    busy?: boolean;
    /** An empty state that tells what the page shows (`role="status"`). */
    status?: boolean;
    /** A button under the text of an empty state. */
    action?: { label: string; onClick: () => void } | null;
  }

  let {
    icon = 'ti-cloud-off',
    title,
    text,
    onRetry = null,
    busy = false,
    status = false,
    action = null,
  }: Props = $props();
</script>

<div class="card" class:fail={!!onRetry} role={onRetry ? 'alert' : status ? 'status' : undefined}>
  <span class="tile"><Icon name={icon} /></span>
  <div class="title">{title}</div>
  <div class="text">{text}</div>
  {#if onRetry}
    <div class="actions">
      <button
        type="button"
        class="btn retry"
        class:busy
        aria-busy={busy}
        onclick={() => {
          if (!busy) onRetry?.();
        }}
      >
        <span class="ico" class:spin={busy}><Icon name={busy ? 'ti-loader-2' : 'ti-refresh'} /></span>{busy
          ? t.retrying()
          : t.retry()}
      </button>
    </div>
  {:else if action}
    <div class="actions">
      <button type="button" class="btn act" onclick={() => action.onClick()}>{action.label}</button>
    </div>
  {/if}
</div>

<style>
  .card {
    margin-top: var(--load-card-top, 28px);
    padding: 40px 24px;
    border-radius: 26px;
    background: var(--surface2);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  .card.fail {
    animation: snFade 200ms ease-out;
  }

  .tile {
    width: 56px;
    height: 56px;
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--sh1);
    display: grid;
    place-items: center;
    transform: rotate(-6deg);
    font-size: 26px;
    color: var(--mfg);
  }

  .fail .tile {
    color: var(--danger);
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
    overflow-wrap: anywhere;
  }

  .actions {
    margin-top: 20px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }

  .btn {
    height: 44px;
    display: flex;
    align-items: center;
    gap: 8px;
    border-radius: 9999px;
    background: var(--surface);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    box-shadow: var(--sh1);
    transition: background-color var(--dur, 220ms);
  }

  .btn :global(svg) {
    font-size: 17px;
  }

  .retry {
    padding: 0 18px 0 14px;
  }

  .act {
    padding: 0 18px;
    transition: transform 260ms var(--ease-spring);
  }

  .act:active {
    transform: scale(0.98);
  }

  @media (hover: hover) {
    .retry:not(.busy):hover {
      background: var(--sunken);
    }
  }

  .retry.busy {
    opacity: 0.7;
    cursor: default;
  }

  .ico {
    display: grid;
  }

  .spin {
    animation: snSpin 800ms linear infinite;
  }
</style>
