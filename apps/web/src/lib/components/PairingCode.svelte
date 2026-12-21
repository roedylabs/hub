<!--
  A pairing code, shown this once in a dialog (`SettingsFormDialog`, whose
  focus goes to "Copy", `ap-copy`): after "Add app" in the list and after "New
  pairing code" on an app's page. The code in groups of four, selected as a
  whole, "Copy" ("Copied" once it is) and until when it is valid.
-->
<script lang="ts">
  import { formatTime, Icon, SettingsButton } from '@roedy/ui';
  import type { ShownCode } from '#lib/admin-apps.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    code: ShownCode;
    oncopy: () => void;
    isMobile: boolean;
  }

  let { code, oncopy, isMobile }: Props = $props();
</script>

<div class="group" class:mob={isMobile} role="group" aria-labelledby="ap-code-l">
  <span id="ap-code-l" class="label">{m.apps_code_label()}</span>
  <div class="code">
    <code>{code.pairing.display}</code>
    <SettingsButton
      id="ap-copy"
      label={code.copied ? m.users_copied() : m.apps_code_copy()}
      icon={code.copied ? 'ti-check' : 'ti-copy'}
      height={44}
      onclick={oncopy}
    />
  </div>
  <span class="until">
    <Icon name="ti-clock" /><span>
      {m.apps_code_until({ time: formatTime(Date.parse(code.pairing.expires_at)) })}
    </span>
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
    gap: 12px;
    padding: 14px 14px 14px 18px;
    border-radius: 20px;
    background: var(--accsoft);
  }

  .mob .code {
    flex-direction: column;
    align-items: stretch;
  }

  code {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 19px;
    font-weight: 700;
    line-height: 1.5;
    letter-spacing: 0.06em;
    overflow-wrap: anywhere;
    user-select: all;
  }

  .mob code {
    font-size: 17px;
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
