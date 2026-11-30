<!--
  The name field of the setup's administrator and the invitation's account:
  label with a live counter (from 80 characters, red at the limit of 100),
  the field with its person icon and under it one short message per problem
  (`#lib/name.ts`: digits, other characters, too long), checked while
  typing; a name the server rejected shows its message there too.

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepAdmin.svelte`).
-->
<script lang="ts">
  import MessageBox from '#lib/components/auth/MessageBox.svelte';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { Icon } from '@roedy/ui';
  import { MAX_NAME, NAME_WARN, limitNameEdit, nameLength } from '#lib/name.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { errorText, nameMessages, type WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets }: { flow: WizardFlow; targets: SetupTargets } = $props();

  const len = $derived(nameLength(flow.name));
  const counted = $derived(len >= NAME_WARN);
  const full = $derived(len >= MAX_NAME);
  /** The name's messages, one per problem; also for an invalid name kept from before (back, reload) or the server's. */
  const nameErrs = $derived.by(() => {
    const own = nameMessages(flow.name);
    const server = errorText(flow.err.name);
    return own.length || !server ? own : [server];
  });
  const nameErr = $derived(nameErrs.length > 0);
  const nameDescribed = $derived([nameErr ? 'su-name-err' : '', counted ? 'su-name-count' : ''].join(' ').trim());
</script>

<div class="fld">
  <!-- Label with a live counter: from 80 characters, red at the limit of 100 (more can't be typed) -->
  <div class="label-row">
    <label for="su-name">{m.setup_name_label()}</label>
    <span id="su-name-count" class="count" class:on={counted} class:full aria-live="polite">
      {len} / {MAX_NAME}
    </span>
  </div>
  <div class="ctl" class:bad={!!nameErr}>
    <span class="icon"><Icon name="ti-user" /></span>
    <input
      id="su-name"
      {@attach targets.reg('name')}
      type="text"
      name="name"
      autocomplete="name"
      placeholder={m.setup_name_placeholder()}
      value={flow.name}
      oninput={(e) => {
        // At most 100 characters like `maxlength`, but counted as the name rule counts them (code points).
        const el = e.currentTarget;
        const { value, caret } = limitNameEdit(flow.name, el.value, el.selectionEnd);
        flow.edit('name', value);
        if (el.value !== flow.name) {
          el.value = flow.name;
          if (caret !== null) el.setSelectionRange(caret, caret);
        }
      }}
      aria-invalid={nameErr ? 'true' : 'false'}
      aria-describedby={nameDescribed || undefined}
    />
  </div>
  {#if nameErr}
    <!-- One short message per problem: a name with a digit and a bracket shows two lines -->
    <div id="su-name-err" class="msgs" role="alert">
      {#each nameErrs as text (text)}<MessageBox {text} />{/each}
    </div>
  {/if}
</div>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .msgs {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .label-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 0 4px;
  }

  label {
    font-size: 13.5px;
    font-weight: 700;
  }

  .count {
    display: none;
    font-size: 12.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--mfg);
    transition: color 220ms;
  }

  .count.on {
    display: inline;
  }

  .count.full {
    font-weight: 800;
    color: var(--errfg);
  }

  .ctl {
    position: relative;
    display: flex;
    align-items: center;
  }

  .icon {
    position: absolute;
    left: 19px;
    display: grid;
    font-size: 19px;
    color: var(--fbd);
    pointer-events: none;
    transition: color 220ms;
  }

  .ctl:focus-within .icon {
    color: var(--deep);
  }

  .ctl.bad .icon {
    color: var(--errfg);
  }

  input {
    width: 100%;
    height: var(--f-ctl);
    border-radius: 18px;
    border: 1.5px solid var(--fbd);
    outline: none;
    padding: 0 18px 0 50px;
    font: inherit;
    font-size: 15.5px;
    color: var(--fg);
    background: var(--fbg);
    box-shadow: var(--sh1);
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 300ms;
  }

  /* Red border on an error; the focus style wins while the field has the focus */
  .bad input {
    border-color: var(--err);
  }

  input:focus {
    border-color: var(--deep);
    background-color: var(--surface);
    box-shadow:
      0 0 0 5px var(--accsoft),
      var(--sh1);
  }
</style>
