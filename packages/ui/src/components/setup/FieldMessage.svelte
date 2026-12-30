<!--
  A sentence under a field of a setup or of the hub's sign-in, without a box:
  a red X and red text for an error, a green check and green text for a
  success, the accent's deep tone for a hint. With `sr` the visible sentence
  (that ticks, such as a lock's time) is hidden from screen readers, which
  hear `sr` instead.

  Taken over from Roedy Mail (`apps/web/src/lib/components/auth/MessageBox.svelte`).
-->
<script lang="ts">
  import Icon from '../Icon.svelte';
  import type { IconName } from '../../icons.ts';

  interface Props {
    id?: string | undefined;
    /** `alert` or `status`; none for a sentence screen readers get elsewhere (with `hidden`). */
    role?: 'alert' | 'status' | undefined;
    tone?: 'err' | 'soft' | 'ok' | undefined;
    /** The tone's icon (an X, a check, an info) unless given. */
    icon?: IconName | undefined;
    text: string;
    /** Space above the message. */
    top?: string | undefined;
    /** More class names (for the page's tests). */
    class?: string | undefined;
    /** Hidden from screen readers (they hear it from a status region elsewhere). */
    hidden?: boolean | undefined;
    /** The text in bold (the token's and the code's sentences). */
    strong?: boolean | undefined;
    /** What screen readers hear in place of the visible text (a ticking countdown). */
    sr?: string | undefined;
  }

  let {
    id,
    role,
    tone = 'err',
    icon,
    text,
    top,
    hidden = false,
    strong = false,
    sr,
    class: cls = '',
  }: Props = $props();

  const plainIcon = $derived<IconName>(
    icon ?? (tone === 'ok' ? 'ti-check' : tone === 'soft' ? 'ti-info-circle' : 'ti-x'),
  );
</script>

<div class="plain {tone} {cls}" {id} {role} aria-hidden={hidden ? 'true' : undefined} style:margin-top={top}>
  <span class="plain-icon" aria-hidden="true"><Icon name={plainIcon} stroke={2.6} /></span>
  <span class={['plain-text', { strong }]} aria-hidden={sr ? 'true' : undefined}>{text}</span>
  {#if sr}<span class="sr-only">{sr}</span>{/if}
</div>

<style>
  /* A sentence under a field, no box */
  .plain {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 340ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .plain.err {
    color: var(--errfg);
  }

  .plain.ok {
    color: var(--okfg);
  }

  .plain.soft {
    color: var(--deep);
  }

  .plain-icon {
    display: grid;
    flex-shrink: 0;
    margin-top: 1px;
    font-size: 17px;
  }

  .plain-text {
    min-width: 0;
    text-wrap: pretty;
  }

  .plain-text.strong {
    font-weight: 800;
  }

  @keyframes suPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
</style>
