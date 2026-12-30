<!--
  Administration › Email: the account the hub sends its system emails from.
  Five cards: the status (how the hub reaches the stored account, in the
  colours of the last check; with its result the server, the account and when
  it was checked), the connection (server address, email address, app
  password), the sender (name and reply-to address, under them the preview of
  the From line), the delivery (a copy in "Sent") and the test email, open
  once the account is connected. On a wide desktop status and connection stand
  on the left, the rest on the right.

  "Test connection" is the page's main action (`ui.pageAction`): greyed out,
  on the phone absent, until an account is stored, and not while the settings
  failed to load (their card has "Try again", busy until the answer). Unsaved
  inputs bring up the bar "Unsaved changes"; saving with an error shows it at
  the field and jumps to the first card with one. State and values in
  `#lib/system-mail.svelte.ts`.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    DirtyBar,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsField,
    SettingsPage,
    SettingsRow,
    SettingsSwitch,
    ui,
    type SettingsAction,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { retryOnReturn } from '#lib/load.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { SystemMailPage, systemMailValues, type MailSection, type MailStatusKey } from '#lib/system-mail.svelte.ts';

  /** The cards whose fields can carry an error. */
  const CARDS: Record<MailSection, string> = { conn: 'mconn', sender: 'msend' };

  /** Colours of the status: its row's tile (ground and symbol), then the card's. */
  interface Tone {
    row: readonly [string, string];
    card: readonly [string, string];
  }
  const QUIET: Tone = { row: ['var(--sunken)', 'var(--mfg)'], card: ['var(--surface)', 'var(--fg)'] };
  const TONES: Record<MailStatusKey, Tone> = {
    busy: QUIET,
    unchecked: QUIET,
    none: { row: ['var(--accsoft)', 'var(--deep)'], card: ['var(--acc)', 'var(--accink)'] },
    ok: {
      row: ['color-mix(in oklab, var(--sage) 18%, var(--surface))', 'var(--okfg)'],
      card: ['var(--sage)', 'var(--sage-ink)'],
    },
    err: { row: ['var(--errsoft)', 'var(--errfg)'], card: ['var(--errsoft)', 'var(--errfg)'] },
  };

  const p = new SystemMailPage((section) => void toCard(CARDS[section]));
  /** Clock for "Last checked", every 30 seconds. */
  let now = $state(Date.now());
  const v = $derived(systemMailValues(p, { now }));
  const isMobile = $derived(ui.isMobile);
  const failed = $derived(p.status === 'failed');
  const tone = $derived(TONES[v.mSt.key]);
  const dirty = $derived(p.status === 'ready' && v.mailDirty);
  const editorPad = $derived(isMobile ? '14px 14px 16px' : '14px 16px 18px');

  const action = $derived<SettingsAction | null>(
    failed
      ? null
      : {
          id: 'ml-test',
          label: m.email_test(),
          icon: 'ti-plug-connected',
          tone: 'quiet',
          disabled: v.mailNone,
          busy: v.mailBusy,
          busyLabel: m.email_test_busy(),
          onclick: v.mailTest,
        },
  );

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (now = Date.now()), 30_000);
    ui.pageAction = () => action;
    const stopReturn = retryOnReturn(p);
    return () => {
      clearInterval(clock);
      stopReturn();
      ui.pageAction = null;
      p.dispose();
    };
  });

  /** To a card with an error, once it shows: its title at the top, instantly without animations. */
  async function toCard(id: string) {
    await tick();
    const title = document.getElementById(`st-g-${id}`);
    title?.scrollIntoView?.({ block: 'start', behavior: ui.motion ? 'smooth' : 'auto' });
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }];
    if (p.status !== 'ready') return [];
    return [
      { key: 'mstatus', col: 'L', card: statusCard },
      { key: 'mconn', col: 'L', card: connectionCard },
      { key: 'msend', col: 'R', card: senderCard },
      { key: 'mdeliv', col: 'R', card: deliveryCard },
      { key: 'mtest', col: 'R', card: testCard },
    ];
  });
</script>

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.email_load_failed()}
      titleId="st-err-title"
      text={p.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={p.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void p.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet statusCard()}
  <SettingsCard
    id="mstatus"
    title={m.email_status_title()}
    desc={m.email_status_desc()}
    tile={{ icon: v.mSt.icon, bg: tone.card[0], fg: tone.card[1] }}
    {isMobile}
  >
    <SettingsRow
      id="mstat"
      first
      label={v.mSt.title}
      desc={v.mSt.sub}
      tile={{ icon: v.mSt.icon, bg: tone.row[0], fg: tone.row[1], shadow: 'none' }}
      {isMobile}
    />
    {#each v.mailRows as row (row.id)}
      <SettingsRow
        id="mf-{row.id}"
        label={row.label}
        val={row.value}
        valStyle={row.id === 'server' ? 'mono' : 'plain'}
        minHeight={58}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

{#snippet connectionCard()}
  <SettingsCard
    id="mconn"
    title={m.email_conn_title()}
    desc={m.email_conn_desc()}
    tile={{ icon: 'ti-server', bg: 'var(--acc)', fg: 'var(--accink)' }}
    {isMobile}
  >
    <SettingsRow id="mconn-f" bare label={m.email_conn_title()} {editorPad} {isMobile}>
      {#snippet editor()}
        <div class="fields">
          <SettingsField
            id="ml-url"
            type="url"
            inputmode="url"
            label={m.email_url_label()}
            value={v.mailF.url}
            oninput={v.mailOn.url}
            placeholder={m.email_url_ph()}
            hint={v.mailErr.url ? undefined : m.email_url_desc()}
            error={v.mailErr.url}
            onenter={v.mailSave}
            {isMobile}
          />
          <SettingsField
            id="ml-user"
            type="email"
            inputmode="email"
            label={m.email_user_label()}
            value={v.mailF.user}
            oninput={v.mailOn.user}
            placeholder={m.email_user_ph()}
            hint={v.mailErr.user ? undefined : m.email_user_desc()}
            error={v.mailErr.user}
            onenter={v.mailSave}
            {isMobile}
          />
          <SettingsField
            id="ml-pass"
            type="password"
            autocomplete="new-password"
            label={m.email_secret_password()}
            value={v.mailF.pass}
            oninput={v.mailOn.pass}
            placeholder={v.mailKept ? m.email_secret_stored_ph() : ''}
            hint={v.mailErr.pass ? undefined : v.mailKept ? m.email_secret_keep_desc() : m.email_secret_password_desc()}
            error={v.mailErr.pass}
            onenter={v.mailSave}
            bind:shown={p.showSecret}
            {isMobile}
          />
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet senderCard()}
  <SettingsCard
    id="msend"
    title={m.email_sender_title()}
    desc={m.email_sender_desc()}
    tile={{ icon: 'ti-id-badge-2', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow id="msend-f" bare label={m.email_sender_title()} {editorPad} {isMobile}>
      {#snippet editor()}
        <div class="fields">
          <SettingsField
            id="ml-name"
            label={m.email_name_label()}
            value={v.mailF.name}
            oninput={v.mailOn.name}
            placeholder={v.mailNamePh}
            hint={v.mailErr.name ? undefined : m.email_name_desc()}
            error={v.mailErr.name}
            onenter={v.mailSave}
            {isMobile}
          />
          <SettingsField
            id="ml-reply"
            type="email"
            inputmode="email"
            label={m.email_reply_label()}
            value={v.mailF.replyTo}
            oninput={v.mailOn.replyTo}
            placeholder={m.email_reply_ph()}
            hint={v.mailErr.replyTo ? undefined : m.email_reply_desc()}
            error={v.mailErr.replyTo}
            onenter={v.mailSave}
            {isMobile}
          />
        </div>
      {/snippet}
    </SettingsRow>
    <!-- The From line as recipients see it, from the fields. -->
    <SettingsRow
      id="mprev"
      cap={m.email_preview()}
      label={v.mailFrom}
      size={14.5}
      desc={v.mailReply ? m.email_reply_to({ address: v.mailReply }) : undefined}
      tile={{ icon: 'ti-mail' }}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet deliveryCard()}
  <SettingsCard
    id="mdeliv"
    title={m.email_delivery_title()}
    desc={m.email_delivery_desc()}
    tile={{ icon: 'ti-send', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow
      id="mkeep"
      first
      label={m.email_keep_sent()}
      desc={m.email_keep_sent_desc()}
      tile={{ icon: 'ti-folder' }}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSwitch
          on={v.tgMailSent.on}
          labelledby="st-l-mkeep"
          describedby="st-d-mkeep"
          onchange={v.tgMailSent.onClick}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet testCard()}
  <SettingsCard
    id="mtest"
    title={m.email_test_title()}
    desc={m.email_test_desc()}
    tile={{ icon: 'ti-mail-check', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow id="mtest-f" bare label={m.email_test_title()} {editorPad} {isMobile}>
      {#snippet editor()}
        <SettingsField
          id="ml-to"
          type="email"
          inputmode="email"
          label={m.email_to_label()}
          value={v.mailToVal}
          oninput={v.onMailTo}
          hint={v.mailToErr ? undefined : m.email_to_desc()}
          error={v.mailToErr}
          onenter={v.mailSend}
          {isMobile}
        />
        <div class="btns">
          {#if !v.mailOk}<span class="note">{m.email_send_hint()}</span>{/if}
          <SettingsButton
            id="ml-send"
            label={m.email_send()}
            tone="primary"
            icon="ti-send"
            disabled={!v.mailOk}
            busy={v.mailSending}
            busyLabel={m.email_sending()}
            {isMobile}
            onclick={v.mailSend}
          />
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_email()}
  lead={m.nav_email_desc()}
  cards={slots}
  busy={p.status === 'loading' || p.retrying}
  {action}
  bar={dirty ? 'unsaved' : null}
  {isMobile}
/>
{#if dirty}
  <DirtyBar pill onDiscard={v.mailDiscard} onSave={v.mailSave} saving={v.mailSaving} {isMobile} />
{/if}

<style>
  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }

  /* The note gives way to the button: beside it, or above it on a small phone */
  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .note {
    flex: 1 1 200px;
    min-width: 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
  }
</style>
