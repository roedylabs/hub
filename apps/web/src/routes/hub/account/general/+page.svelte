<!--
  Account › General, on the frame's cards: Behavior (ask before deleting, how
  long an action can be undone, keyboard shortcuts) and Developer (developer
  mode) as rows. They apply in the hub and in every app (the shared settings).
  Every choice is saved at once through `prefs.save()` (one request after the
  other, conflicts handled there; a failure toasts from the layout and puts
  the confirmed value back) and says "Saved" once the server saved it.
  Desktop: behavior on the left, developer on the right (from COLS2 on; one
  column below it); phone: one stack, the segments across their row, the
  switches beside their text. The keyboard shortcuts are there on the phone
  too: a narrow window has a keyboard, and the setting is the account's.
-->
<script lang="ts">
  import {
    SettingsCard,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    SettingsSwitch,
    ui,
    UNDO_DELAYS,
    type SettingsCardSlot,
    type UndoDelay,
  } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';
  import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';

  const isMobile = $derived(ui.isMobile);
  const values = $derived(prefs.values);
  /** The undo periods; the segments work with text, the setting with numbers. */
  const undoOpts = $derived(UNDO_DELAYS.map((n) => ({ value: String(n), label: m.general_undo_seconds({ n }) })));

  /**
   * "Saved" once the server saved it – after every change sent so far, so that two quick ones say it once they both
   * are. If one of them fails, the layout says so instead and the value goes back; if it changed again meanwhile, the
   * newer choice counts.
   */
  async function set(patch: Partial<Settings>) {
    if (await prefs.save(patch)) ui.toasts.show(m.general_saved());
  }

  const cards: SettingsCardSlot[] = [
    { key: 'beh', col: 'L', card: behavior },
    { key: 'dev', col: 'R', card: developer },
  ];
</script>

{#snippet behavior()}
  <SettingsCard id="beh" title={m.general_tab_behavior()} desc={m.general_behavior_desc()} index={0} {isMobile}>
    <SettingsRow id="confirm" first label={m.general_confirm()} desc={m.general_confirm_desc()} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={values.confirm_delete}
          labelledby="st-l-confirm"
          describedby="st-d-confirm"
          onchange={() => void set({ confirm_delete: !values.confirm_delete })}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="undo" label={m.general_undo()} desc={m.general_undo_desc()} stack="wide" {isMobile}>
      {#snippet controls()}
        <SettingsSegments
          labelledby="st-l-undo"
          options={undoOpts}
          value={String(values.undo_delay)}
          wide={isMobile}
          onchange={(delay: string) => void set({ undo_delay: Number(delay) as UndoDelay })}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="keys" label={m.general_keys()} desc={m.general_keys_desc()} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={values.shortcuts}
          labelledby="st-l-keys"
          describedby="st-d-keys"
          onchange={() => void set({ shortcuts: !values.shortcuts })}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet developer()}
  <SettingsCard id="dev" title={m.general_tab_developer()} desc={m.general_developer_desc()} index={1} {isMobile}>
    <SettingsRow id="devm" first label={m.general_developer()} desc={m.general_developer_row_desc()} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={values.developer}
          labelledby="st-l-devm"
          describedby="st-d-devm"
          onchange={() => void set({ developer: !values.developer })}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage title={m.nav_general()} lead={m.nav_general_desc()} {cards} {isMobile} />
