<!--
  A pairing code, shown this once in a dialog (`SettingsFormDialog`, whose
  focus goes to "Copy", `ap-copy`): after "Add app" in the list and after "New
  pairing code" on an app's page. The code in one line, its hyphens lighter
  than the groups between them and selected with them as a whole, "Copy"
  ("Copied" once it is) and until when it is valid.
-->
<script lang="ts">
  import { formatTime, Icon, settings, SettingsButton } from '@roedy/ui';
  import type { ShownCode } from '#lib/admin-apps.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    code: ShownCode;
    oncopy: () => void;
    isMobile: boolean;
  }

  let { code, oncopy, isMobile }: Props = $props();
  const groups = $derived(code.pairing.code.split('-'));
  const until = $derived.by(() => {
    const time = formatTime(Date.parse(code.pairing.expires_at));
    return m.apps_code_until({ time: settings().timeFormat() === '24h' ? m.apps_code_time_24h({ time }) : time });
  });
</script>

<div class={['group', { mob: isMobile }]} role="group" aria-labelledby="ap-code-l">
  <span id="ap-code-l" class="label">{m.apps_code_label()}</span>
  <div class="code">
    <!-- Nothing between the groups but their hyphens: a space would be selected and read out too. -->
    <code>
      {#each groups as group, i (i)}{#if i}<span class="dash">-</span>{/if}{group}{/each}
    </code>
    <SettingsButton
      id="ap-copy"
      label={code.copied ? m.users_copied() : m.apps_code_copy()}
      icon={code.copied ? 'ti-check' : 'ti-copy'}
      height={44}
      onclick={oncopy}
    />
  </div>
  <span class="until">
    <Icon name="ti-clock" /><span>{until}</span>
  </span>
</div>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .label {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .code {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 16px 16px 22px;
    border-radius: 20px;
    background: var(--accsoft);
  }

  .mob .code {
    flex-direction: column;
    align-items: stretch;
    padding: 18px 16px 16px;
  }

  code {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 25px;
    font-weight: 700;
    line-height: 1.4;
    letter-spacing: 0.04em;
    white-space: nowrap;
    user-select: all;
    -webkit-user-select: all;
  }

  .mob code {
    font-size: min(23px, calc(0.062 * var(--window-w)));
    text-align: center;
  }

  .dash {
    font-weight: 500;
    color: var(--deep);
  }

  .until {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--deep);
  }

  .until :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }
</style>
