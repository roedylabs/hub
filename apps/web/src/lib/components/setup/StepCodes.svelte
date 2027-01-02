<!--
  Step 5: the administrator's recovery codes. A card with the ten codes from
  step 4's confirmed code, numbered in two columns (three at the densest
  desktop level when there is room), and under a hairline "Copy" (the codes
  one per line) and "Download" (`recovery-codes.txt`). Below it the checkbox
  "I’ve saved the codes in a safe place": Continue is never greyed out; with
  the box unticked it shows the error under it, shakes and moves the focus
  there. The step sends nothing; codes and box live in the wizard's memory
  only and become valid with "Finish setup". In the sign-in's required
  setup they are valid already; Continue opens the hub ("Signing in …" until
  it shows).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepCodes.svelte`).
-->
<script lang="ts">
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import CodesSaved from '#lib/components/auth/CodesSaved.svelte';
  import RecoveryCodes from '#lib/components/auth/RecoveryCodes.svelte';
  import { CODES_DESK, CODES_MOB } from '#lib/components/auth/recovery-levels.ts';
  import { setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { type SetupLook, deskLevels, mobLevels } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';
  import type { WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets, hidden = false }: { flow: WizardFlow; targets: SetupTargets; hidden?: boolean } = $props();

  /** In one column the codes card starts one section gap (`gap`) below the intro. */
  const desk = deskLevels(CODES_DESK).map((l) => ({ ...l, fieldsTop: l.gap }));
  const mob = mobLevels(CODES_MOB).map((l) => ({ ...l, fieldsTop: l.gap }));
</script>

{#snippet intro(short: boolean)}{short ? m.setup_codes_intro_short() : m.setup_codes_intro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 5)}
  docTitle={flow.copy.docTitle(m.setup_step_codes())}
  title={m.setup_codes_title()}
  {intro}
  {desk}
  {mob}
  contentKey={flow.savedErr ? 'err' : ''}
  {hidden}
  primary={{ label: m.setup_next(), icon: 'ti-arrow-right', busy: flow.loading, busyLabel: flow.copy.finishing() }}
  onsubmit={() => flow.submitCodes()}
  reg={targets.reg}
>
  {#snippet fields(look: SetupLook, level: number)}
    {const lv = $derived((look.mobile ? mob : desk)[Math.min(level, (look.mobile ? mob : desk).length - 1)]!)}
    <RecoveryCodes
      codes={flow.codes}
      email={flow.email.trim()}
      {look}
      rowH={lv.rowH}
      fs={lv.fs}
      pad={lv.cbPad}
      gap={lv.cbGap}
      cols3={lv.cols3}
    />

    <CodesSaved
      saved={flow.saved}
      error={flow.savedErr}
      errId="su-saved-err"
      reg={targets.reg('saved')}
      ontoggle={() => flow.toggleSaved()}
    />
  {/snippet}
</AuthShell>
