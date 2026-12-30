<!--
  The name field of the setup's administrator and the invitation's account:
  label with a live counter (from 80 characters, red at the limit of 100),
  the field with its person icon and under it one short message per problem
  (`#lib/name.ts`: digits, other characters, too long), checked while
  typing; a name the server rejected shows its message there too.

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepAdmin.svelte`).
-->
<script lang="ts">
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { TextField } from '@roedy/ui';
  import { MAX_NAME, NAME_WARN, limitNameEdit, nameLength } from '#lib/name.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { errorText, nameMessages, type WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets }: { flow: WizardFlow; targets: SetupTargets } = $props();

  /** The name's messages, one per problem; also for an invalid name kept from before (back, reload) or the server's. */
  const nameErrs = $derived.by(() => {
    const own = nameMessages(flow.name);
    const server = errorText(flow.err.name);
    return own.length || !server ? own : [server];
  });
</script>

<!-- One short message per problem: a name with a digit and a bracket shows two lines -->
<TextField
  id="su-name"
  {@attach targets.reg('name')}
  label={m.setup_name_label()}
  icon="ti-user"
  name="name"
  autocomplete="name"
  placeholder={m.setup_name_placeholder()}
  value={flow.name}
  oninput={(after: string, el: HTMLInputElement) => {
    // At most 100 characters like `maxlength`, but counted as the name rule counts them (code points).
    const { value, caret } = limitNameEdit(flow.name, after, el.selectionEnd);
    flow.edit('name', value);
    if (el.value !== flow.name) {
      el.value = flow.name;
      if (caret !== null) el.setSelectionRange(caret, caret);
    }
  }}
  error={nameErrs}
  count={{ length: nameLength(flow.name), from: NAME_WARN, max: MAX_NAME }}
/>
