<!--
  The recovery codes that are left, as slots (canvas "Settings › Account",
  Security, and "Administration", a person's page): one slot per code, a
  filled one is an unused code, an outlined one is used up. With fewer than
  three left the filled ones turn red (`low` says otherwise: Security warns
  only while an authenticator app is set up). One picture for screen readers,
  named by `label` ("7 of 10 unused"). Under a row's description (`extra`).
-->
<script lang="ts">
  import type { SettingsSlotsTone } from '../../settings-frame.ts';

  interface Props {
    /** How many codes are unused. */
    left: number;
    total?: number | undefined;
    /** What the picture says. */
    label: string;
    /** The filled slots in red; fewer than three left without a value. */
    low?: boolean | undefined;
    /** The filled slots: the sky with its edge (Security), or the accent, flat (a person's page). */
    tone?: SettingsSlotsTone | undefined;
  }

  let { left, total = 10, label, low, tone = 'sky' }: Props = $props();

  const red = $derived(low ?? left < 3);
  const slots = $derived(Array.from({ length: total }, (_, i) => i));
</script>

<span
  class={['slots', tone, { low: red }]}
  role="img"
  aria-label={label}
  style:grid-template-columns="repeat({total}, minmax(0, 1fr))"
  style:max-width="{total * 30}px"
>
  {#each slots as i (i)}
    <span class={['slot', { on: i < left }]}></span>
  {/each}
</span>

<style>
  .slots {
    margin: 9px 0 3px;
    display: grid;
    gap: 5px;
  }

  .slot {
    height: 10px;
    border-radius: var(--radius-pill);
    box-shadow: inset 0 0 0 1.5px var(--bdhi);
    transition: background-color 300ms;
  }

  .sky .slot.on {
    background: var(--sky);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.1);
  }

  .accent .slot.on {
    background: var(--acc);
    box-shadow: none;
  }

  .low .slot.on {
    background: var(--errfg);
  }
</style>
