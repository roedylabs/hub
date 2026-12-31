<!--
  Step 6: "All set?". A summary with one row per entry, in the order of the
  steps (the setup: setup token, administrator, email, password – never
  shown, authenticator app, recovery codes; the invitation: who invited with
  "Roedy Hub" in a quieter second line, name, email and the same last
  three – after "Set up later" the app "Not set up" with where to add it in
  the second line, which shows at every height level and wraps, and no
  recovery codes), each with "Change" back to its step (none for what can't
  be changed here); `SetupSummary` of `@roedy/ui`. No note on what comes next
  (canvas, 2026-12-10). The last action ("Finish setup", "Activate account")
  is always ready (`WizardFlow.finish`); its long label is set one step
  smaller where the pill is narrow (`SetupPrimary.long`). While it runs the
  rows dim and Back and "Change" are locked. A server error shows under the
  summary. Afterwards the busy label stays until the signed-in home page
  shows (there is no done screen).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepReview.svelte`).
-->
<script lang="ts">
  import { FieldMessage, type SetupLook, SetupSummary, SUMMARY_DESK, SUMMARY_MOB } from '@roedy/ui';
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import { setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { m } from '#lib/paraglide/messages.js';
  import type { WizardFlow } from '#lib/wizard.svelte.ts';

  let { flow, targets, hidden = false }: { flow: WizardFlow; targets: SetupTargets; hidden?: boolean } = $props();

  const rows = $derived(
    flow.review.map(({ step, ...row }) => ({
      ...row,
      email: row.key === 'email',
      // After "Change" the user walks forward through the following steps again (no shortcut back here).
      onchange: step === null ? undefined : () => flow.revisit(step),
    })),
  );
  const busy = $derived(flow.loading);
</script>

{#snippet intro(short: boolean)}{short ? flow.copy.reviewIntroShort() : flow.copy.reviewIntro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 6)}
  docTitle={flow.copy.docTitle(m.setup_step_review())}
  title={m.setup_review_title()}
  {intro}
  desk={SUMMARY_DESK}
  mob={SUMMARY_MOB}
  contentKey={flow.finishErr ? 'err' : ''}
  {hidden}
  primary={{ label: flow.copy.finish(), icon: 'ti-check', busy, busyLabel: flow.copy.finishing(), long: true }}
  onsubmit={() => void flow.finish()}
  reg={targets.reg}
>
  {#snippet fields(look: SetupLook, level: number)}
    <SetupSummary {rows} {look} {level} {busy} label={m.setup_review_summary()} />
    {#if flow.finishErr}
      <FieldMessage id="su-finish-err" role="alert" strong text={flow.finishMsg()} top={look.gapM} />
    {/if}
  {/snippet}
</AuthShell>
