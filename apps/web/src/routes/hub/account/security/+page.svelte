<!--
  Account › Security (canvas "Settings › Account", artboard "Security"): the
  banner top left (well protected, or the one step that fixes it), then a
  card per part, each value a tile inside it – the password (its form opens
  in the tile), multi-factor (one tile per authenticator app; removing asks
  for password and code inside the tile; the last tile adds one, its setup
  opens in its place; when the organization requires multi-factor the card
  says so in a quiet banner with the pill "Required", and the last app's Remove
  is greyed out), the passkeys (one tile each; removing asks for password and
  code inside the tile; the last tile adds one: name, password and code, then
  the browser asks), the recovery codes (ten slots; new codes are confirmed in
  the tile and then shown there once), the signed-in devices (sign out one,
  or all others after the confirmation), the recent activity from the log and
  the access tokens (one tile each, an expired one greyed with its pill;
  revoking – removing, expired – is confirmed inside the tile; the last tile
  creates one with name, password and code, and the new token then shows once
  in its tile with "Copy token"). `?change=password` opens the password's form
  (the log's help). Flows in `#lib/security.svelte.ts`,
  `#lib/passkeys.svelte.ts` and `#lib/access-tokens.svelte.ts`.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    ago,
    Icon,
    network,
    SettingsButton,
    SettingsCard,
    SettingsCode,
    SettingsCodeSlots,
    SettingsDialog,
    SettingsEmpty,
    SettingsField,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    ui,
    type IconName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { onNewLanguage } from '../../../../frame/base.ts';
  import { LOGOS } from '#lib/brand.ts';
  import PlaceSourceCredit from '#lib/components/PlaceSource.svelte';
  import {
    MAX_TOKEN_NAME,
    TOKEN_ADD_ID,
    TOKEN_NAME_ID,
    tokenCopyId,
    type AccessToken,
  } from '#lib/access-tokens.svelte.ts';
  import { loginHref } from '#lib/next.ts';
  import { dayNumber } from '#lib/audit-time.ts';
  import { cardDate } from '#lib/datetime-input.ts';
  import { whenInFront } from '#lib/in-front.ts';
  import { logTime, shown } from '#lib/own-log.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { PW_RULES } from '#lib/password.ts';
  import { ADD_ID, CREATE_ID, NAME_ID, passkeyWhere, type Passkey } from '#lib/passkeys.svelte.ts';
  import { APP_ADD_ID, MAX_APP_NAME, SecurityPage } from '#lib/security.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const s = new SecurityPage({
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- `/login` with the fixed `next` of this page
    reauth: () => void goto(loginHref('/hub/account/security', true)),
    focus: focusSoon,
  });
  onMount(() => void s.load());
  onMount(() => network.onReturn(() => s.reload()));
  // The devices and places.
  onMount(() => onNewLanguage(() => void s.load(true)));
  /** Takes what the page was opened for out of the address: neither reloading nor "Back" does it again. */
  const forgetWish = () => void goto(resolve('/hub/account/security'), { replace: true, reset: false });
  // `?change=password`: the password's form open once the page is there, also after "Try again".
  let wantPassword = page.url.searchParams.get('change') === 'password';
  $effect(() => {
    if (!wantPassword || s.status !== 'ready') return;
    wantPassword = false;
    s.openPassword();
    focusSoon('st-f-pwnew');
    forgetWish();
  });

  /** The page is gone: a move of the focus that still waits is called off, and no other begins. */
  let gone = false;
  let callOff = () => {};
  onDestroy(() => {
    s.dispose();
    gone = true;
    callOff();
  });
  /**
   * Whether the user moved on from a form that an answer closed: otherwise the focus it had is nowhere, or after "No
   * connection" on the heading, where the layout puts it then.
   */
  const movedOn = () => {
    const at = document.activeElement;
    return !!at && at !== document.body && at.id !== 'st-h1' && at.isConnected;
  };
  /**
   * The focus goes to `id` once that shows, and once nothing lies in front of the page anymore ("No connection"); with
   * `closed`, after an answer closed the form that had it, unless the user moved on already.
   */
  function focusSoon(id: string, closed = false) {
    void tick().then(() => {
      callOff();
      if (gone) return;
      callOff = whenInFront(() => {
        if (!closed || !movedOn()) document.getElementById(id)?.focus();
      });
    });
  }
  // New codes replace the form that had the focus: the list takes it, unless the user moved on already.
  let hadCodes = false;
  $effect(() => {
    const has = !!s.codes;
    if (has && !hadCodes) {
      void tick().then(() => {
        if (!movedOn()) document.getElementById('st-codes')?.focus();
      });
    }
    hadCodes = has;
  });
  // An app's removal closed – by its answer (removed, or gone already) or by the page itself (required meanwhile,
  // `409 mfa_required`): the focus the closed form had goes to the app's Remove control, or with the app gone to the
  // open setup's name or "Add authenticator app", unless the user moved on already.
  let removing: string | null = null;
  $effect(() => {
    const target = s.totpMode === 'off' ? s.totpTarget : null;
    const closed = removing;
    removing = target;
    if (!closed || target) return;
    void tick().then(() => {
      if (movedOn()) return;
      const back = s.totpMode === 'setup' ? 'st-f-addname' : APP_ADD_ID;
      (document.getElementById(`st-b-rm-${closed}`) ?? document.getElementById(back))?.focus();
    });
  });
  // Clock for "Last used …", the devices and the activity while the page is open.
  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const isMobile = $derived(ui.isMobile);
  const app = $derived(session.appName);
  const DAY = 86_400_000;
  const days = (at: string | null) => (at ? Math.max(0, Math.floor((now - Date.parse(at)) / DAY)) : 0);

  const mfaOn = $derived(s.devices.length > 0);
  const codesLeft = $derived(s.recovery?.unused ?? null);
  const low = $derived(mfaOn && codesLeft !== null && codesLeft < 3);
  const tone = $derived(!mfaOn ? 'warn' : low ? 'low' : 'ok');
  /** The banner's one step that fixes what is missing, while its form is not open already. */
  const fix = $derived(
    tone === 'warn' && s.totpMode !== 'setup' ? 'app' : tone === 'low' && !s.rcForm && !s.codes ? 'codes' : null,
  );
  const appsN = $derived(s.devices.length === 1 ? m.sec_app1() : m.sec_appn({ n: s.devices.length }));

  const appUsed = (a: { id: string; last_used_at: string | null }) => {
    if (s.fresh.has(a.id) || !a.last_used_at) return m.prof_app_new();
    const n = days(a.last_used_at);
    return n < 1 ? m.prof_app_used0() : n === 1 ? m.prof_app_used1() : m.prof_app_usedn({ n });
  };
  const pk = $derived(s.passkeys);
  const pkUsed = (p: Passkey) => {
    if (!p.last_used_at) return m.pk_unused();
    // Calendar days in the time zone that applies: "Used today" and "yesterday" are dates.
    const time = { tz: prefs.timeZone, lang: prefs.lang };
    const n = Math.max(0, dayNumber(now, time) - dayNumber(Date.parse(p.last_used_at), time));
    return n < 1 ? m.pk_used0() : n === 1 ? m.pk_used1() : m.pk_usedn({ n });
  };
  const codeApps = $derived(s.devices.map((a) => ({ id: a.id, name: a.name, sub: appUsed(a) })));
  const tk = $derived(s.tokens);
  /** "Used 2 hours ago", as a line of its own: in German the time span comes first ("Vor 2 Stunden verwendet"). */
  const tkUsed = (t: AccessToken) => {
    if (!t.last_used_at) return m.tk_used_never();
    const used = m.tk_used({ when: ago(Date.parse(t.last_used_at), now) });
    return used.charAt(0).toUpperCase() + used.slice(1);
  };
  /** Where the focus goes when a token's tile closes: the open form's name, otherwise "Create token". */
  const tkBack = () => (tk.open ? TOKEN_NAME_ID : TOKEN_ADD_ID);
  /** The passkeys' card heading (`SettingsCard` "pk"). */
  const PK_HEAD_ID = 'st-g-pk';
  /**
   * Where the focus goes when a passkey's tile closes: the open form's name, otherwise "Add passkey" – in a browser
   * without passkeys, which has no such link, the card's heading.
   */
  const pkBack = () => (pk.open ? NAME_ID : pk.supported ? ADD_ID : PK_HEAD_ID);
  /**
   * A confirmation closed by its answer (removed, revoked, or gone already) took its focused button along: the focus
   * goes back, unless the user moved on already.
   */
  function refocus(closed: boolean, back: () => string) {
    if (!closed) return;
    void tick().then(() => {
      if (movedOn()) return;
      const target = document.getElementById(back());
      // A heading takes the focus from a script only (`tabindex="-1"`).
      if (target && !target.hasAttribute('tabindex') && target.tabIndex < 0) target.tabIndex = -1;
      target?.focus();
    });
  }
  const tkGone = (closed: boolean) => refocus(closed, tkBack);
  const pkGone = (closed: boolean) => refocus(closed, pkBack);

  const rules = $derived(PW_RULES.map((r) => ({ label: r.label(), ok: r.test(s.pwNew) })));
  const others = $derived(s.sessions.filter((x) => !x.current && !s.hidden.has(x.id)));
  const sessions = $derived(
    [...s.sessions.filter((x) => !s.hidden.has(x.id))].sort((a, b) => Number(b.current) - Number(a.current)),
  );

  const DEVICE_ICON: Record<string, IconName> = {
    desktop: 'ti-device-desktop',
    mobile: 'ti-device-mobile',
    tablet: 'ti-device-tablet',
  };

  // The confirmation of "Sign out all others", above the header (`ui.pageDialog`).
  $effect(() => {
    if (!s.outAsk) return;
    untrack(() => {
      ui.pageDialog = () => ({
        title: m.devices_out_title(),
        close: () => (s.outAsk = false),
        content: outDialog,
        bare: true,
      });
    });
    return () => {
      ui.pageDialog = null;
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (s.status === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    if (s.status !== 'ready') return [];
    return [
      { key: 'guard', col: 'L', card: guard },
      { key: 'password', col: 'R', card: password },
      { key: 'mfa', col: 'L', card: mfa },
      { key: 'pk', col: 'L', card: passkeys },
      { key: 'codes', col: 'R', card: codes },
      { key: 'dev', col: 'R', card: devices },
      { key: 'act', col: 'L', card: activity },
      { key: 'tok', col: 'R', card: tokens },
    ];
  });
</script>

{#snippet outDialog(mobile: boolean)}
  <SettingsDialog
    icon="ti-logout"
    title={m.devices_out_title()}
    text={m.devices_out_text()}
    ok={m.devices_out_all()}
    busy={s.outBusy}
    busyLabel={m.devices_out_busy()}
    onconfirm={() => void s.revokeOthers()}
    oncancel={() => (s.outAsk = false)}
    isMobile={mobile}
  />
{/snippet}

{#snippet placeCredit()}<PlaceSourceCredit sources={s.placeSources} />{/snippet}

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.sec_load_failed()}
      titleId="st-err-title"
      text={s.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={s.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void s.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet codeFields(id: string, value: string, set: (v: string) => void, error: string | undefined, enter: () => void)}
  <SettingsCode
    {id}
    appLabel={m.sec_code_from()}
    codeLabel={m.sec_code()}
    apps={codeApps}
    appId={s.codeAppId ?? ''}
    onapp={(a: string) => (s.codeApp = a)}
    {value}
    oninput={set}
    {error}
    onenter={enter}
    {isMobile}
  />
{/snippet}

{#snippet guardFix()}
  {#if fix === 'app'}
    <SettingsButton
      label={m.sec_mfa_add()}
      tone="primary"
      icon="ti-plus"
      {isMobile}
      onclick={() => {
        void s.addApp();
        focusSoon('st-f-addname');
      }}
    />
  {:else}
    <SettingsButton
      label={m.sec_codes_new()}
      tone="primary"
      icon="ti-refresh"
      {isMobile}
      onclick={() => {
        s.openRegen();
        focusSoon('st-f-cdpw');
      }}
    />
  {/if}
{/snippet}

{#snippet guard()}
  <SettingsCard id="guard" bare {isMobile}>
    <!-- Without a step to take the banner has no row of buttons at all. -->
    <SettingsHero
      id="guard"
      eyebrowLogo={LOGOS.hub}
      eyebrow={m.sec_eyebrow({ app })}
      title={tone === 'ok' ? m.sec_ok_title() : tone === 'warn' ? m.sec_warn_title() : m.sec_low_title()}
      text={tone === 'ok'
        ? m.sec_ok_text()
        : tone === 'warn'
          ? m.sec_warn_text()
          : m.sec_low_text({ n: codesLeft ?? 0 })}
      tile={tone === 'ok'
        ? { icon: 'ti-shield-check', bg: 'var(--sage)', fg: 'var(--sage-ink)' }
        : { icon: tone === 'warn' ? 'ti-shield-plus' : 'ti-lifebuoy', bg: 'var(--acc)', fg: 'var(--accink)' }}
      badge={tone === 'ok' ? 'ti-check' : 'ti-alert-triangle'}
      facts={tone === 'ok'
        ? [
            { icon: 'ti-shield-check', label: m.sec_mfa_f({ apps: appsN }), fg: 'var(--okfg)' },
            {
              icon: 'ti-lifebuoy',
              label: codesLeft === null ? m.sec_f_no_codes() : m.sec_f_codes({ n: codesLeft }),
              fg: 'var(--okfg)',
            },
          ]
        : []}
      status
      actions={fix ? guardFix : undefined}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet pwEdit()}
  <SettingsButton
    id="st-b-pw"
    label={m.sec_pw_change()}
    tone="tok"
    icon="ti-pencil"
    iconOnly
    {isMobile}
    onclick={() => {
      s.openPassword();
      focusSoon('st-f-pwnew');
    }}
  />
{/snippet}

{#snippet password()}
  <SettingsCard
    id="password"
    title={m.sec_pw()}
    desc={m.sec_pw_desc_card({ app })}
    tile={{ icon: 'ti-key', bg: 'var(--honey)', fg: 'var(--honey-ink)' }}
    pad="tiles"
    {isMobile}
  >
    <!-- An open tile has no controls at all, so its text takes the whole width (as every tile of this page). -->
    <SettingsRow
      id="pw"
      variant="tok"
      first
      last
      cap={m.sec_pw_cap()}
      label="••••••••••••"
      labelStyle="dots"
      size={isMobile ? 17 : 18}
      desc={s.pwNow ? m.sec_pw_done_desc() : m.sec_pw_age({ n: days(s.changedAt) })}
      chips={s.pwNow ? [{ label: m.sec_pw_chip(), tone: 'ok', icon: 'ti-circle-check' }] : []}
      tile={{ icon: 'ti-key' }}
      editorOpen={s.pwOpen}
      controls={s.pwOpen ? undefined : pwEdit}
      {isMobile}
    >
      {#snippet editor()}
        <p class="note">{mfaOn ? m.sec_pw_note() : m.sec_pw_note_nomfa()}</p>
        <div class={['grid', { one: isMobile }]}>
          <SettingsField
            id="st-f-pwnew"
            label={m.sec_pw_new()}
            type="password"
            autocomplete="new-password"
            value={s.pwNew}
            oninput={(v: string) => s.setPw('pwNew', v)}
            {rules}
            error={s.pwErr.nw}
            onenter={() => void s.changePassword()}
            {isMobile}
          />
          <SettingsField
            id="st-f-pwnew2"
            label={m.sec_pw_new2()}
            type="password"
            autocomplete="new-password"
            value={s.pwConf}
            oninput={(v: string) => s.setPw('pwConf', v)}
            error={s.pwErr.nw2}
            onenter={() => void s.changePassword()}
            {isMobile}
          />
          <SettingsField
            id="st-f-pwcur"
            label={m.sec_cur_pw()}
            type="password"
            autocomplete="current-password"
            value={s.pwCur}
            oninput={(v: string) => s.setPw('pwCur', v)}
            error={s.pwErr.cur}
            span
            link={{ label: m.sec_forgot(), href: resolve('/login/forgot') }}
            onenter={() => void s.changePassword()}
            {isMobile}
          />
          {#if mfaOn}
            {@render codeFields(
              'st-f-pwcode',
              s.pwOtp,
              (v) => s.setPwOtp(v),
              s.pwErr.code,
              () => void s.changePassword(),
            )}
          {/if}
        </div>
        <div class="btns">
          <SettingsButton
            label={m.sec_cancel()}
            tone="ghost"
            {isMobile}
            onclick={() => {
              s.cancelPassword();
              focusSoon('st-b-pw');
            }}
          />
          <SettingsButton
            label={m.sec_pw_change()}
            tone="primary"
            icon="ti-check"
            busy={s.pwBusy}
            busyLabel={m.sec_changing()}
            {isMobile}
            onclick={() => void s.changePassword()}
          />
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet mfa()}
  <SettingsCard
    id="mfa"
    title={m.sec_mfa()}
    desc={m.sec_mfa_desc()}
    tile={mfaOn
      ? { icon: 'ti-shield-check', bg: 'var(--sage)', fg: 'var(--sage-ink)' }
      : { icon: 'ti-shield-off', bg: 'var(--errsoft)', fg: 'var(--errfg)' }}
    pill={s.mfaRequired
      ? { label: m.sec_req_pill(), icon: 'ti-lock', bg: 'var(--sunken)', fg: 'var(--mfg)' }
      : mfaOn
        ? {
            label: m.sec_on(),
            icon: 'ti-circle-check',
            bg: 'color-mix(in oklab, var(--sage) 18%, var(--surface))',
            fg: 'var(--okfg)',
          }
        : { label: m.sec_off(), icon: 'ti-alert-circle', bg: 'var(--errsoft)', fg: 'var(--errfg)' }}
    banner={s.mfaRequired
      ? { tone: 'quiet', icon: 'ti-shield-lock', title: m.sec_req_title(), text: m.sec_req_text(), spaced: true }
      : null}
    pad="tiles"
    {isMobile}
  >
    {#each s.devices as a, i (a.id)}
      {const rm = $derived(s.totpMode === 'off' && s.totpTarget === a.id)}
      {const last = $derived(s.devices.length === 1)}
      {const kept = $derived(s.mfaRequired && last)}
      {#snippet trash()}
        <!-- One control, so a change of `kept` keeps its focus. The organization requires multi-factor: the last
             app stays (greyed out, its label says why; the control blocks the click). -->
        <SettingsButton
          id="st-b-rm-{a.id}"
          label={kept ? m.sec_req_rm() : m.sec_mfa_rm({ name: a.name })}
          tone="tokd"
          icon="ti-trash"
          iconOnly
          disabled={kept}
          {isMobile}
          onclick={() => {
            s.askRemove(a.id);
            focusSoon('st-f-rmpw');
          }}
        />
      {/snippet}
      <SettingsRow
        id="app-{a.id}"
        variant="tok"
        first={i === 0}
        label={a.name}
        desc={s.fresh.has(a.id)
          ? m.sec_app_new()
          : `${m.sec_app_added({ added: cardDate(a.created_at) })} · ${appUsed(a)}`}
        tile={{ icon: 'ti-device-mobile' }}
        editorOpen={rm}
        controls={rm ? undefined : trash}
        {isMobile}
      >
        {#snippet editor()}
          <p class="note">{last ? m.sec_rm_note_last() : m.sec_rm_note()}</p>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id="st-f-rmpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={s.tPw}
              oninput={(v: string) => s.setTPw(v)}
              error={s.tErr.pw}
              span
              onenter={() => void s.confirmTotp()}
              {isMobile}
            />
            {@render codeFields(
              'st-f-rmcode',
              s.tCode,
              (v) => s.setTCode(v),
              s.tErr.code,
              () => void s.confirmTotp(),
            )}
          </div>
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                s.cancelTotp();
                focusSoon(`st-b-rm-${a.id}`);
              }}
            />
            <SettingsButton
              label={m.sec_remove()}
              tone="danger"
              icon="ti-trash"
              busy={s.tBusy}
              busyLabel={m.sec_removing()}
              {isMobile}
              onclick={() => void s.confirmTotp()}
            />
          </div>
        {/snippet}
      </SettingsRow>
    {/each}
    {#if s.totpMode === 'setup'}
      <SettingsRow
        id="add"
        variant="tok"
        last
        first={!mfaOn}
        label={m.sec_mfa_new()}
        tile={{ icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        {isMobile}
      >
        {#snippet editor()}
          <div class={['qrbox', { col: isMobile }]}>
            <span class="qr">
              {#if s.qr}
                <svg
                  viewBox="0 0 {s.qr.size} {s.qr.size}"
                  shape-rendering="crispEdges"
                  aria-label={m.sec_qr_alt()}
                  role="img"
                >
                  <path d={s.qr.d} />
                </svg>
              {:else}
                <span class="spin"><Icon name="ti-loader-2" /></span>
              {/if}
            </span>
            <div class="qrtext">
              <span class="qt">{m.sec_qr1()}</span>
              <span class="qx">{m.sec_qr1_text()}</span>
              <div class="key">
                <code>{s.enrollment?.secret.replace(/(.{4})/g, '$1 ').trim() ?? ''}</code>
                <SettingsButton
                  label={m.sec_copy_key()}
                  tone="icon"
                  icon="ti-copy"
                  iconOnly
                  {isMobile}
                  onclick={() => void s.copySecret()}
                />
              </div>
              <span class="qt q2">{m.sec_qr2()}</span>
              <span class="qx">{m.sec_qr2_text()}</span>
            </div>
          </div>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id="st-f-addname"
              label={m.sec_add_name()}
              placeholder={m.sec_add_name_ph()}
              value={s.tName}
              oninput={(v: string) => s.setTName(v)}
              maxlength={MAX_APP_NAME}
              error={s.tErr.name}
              span
              onenter={() => void s.confirmTotp()}
              {isMobile}
            />
            <SettingsField
              id="st-f-addpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={s.tPw}
              oninput={(v: string) => s.setTPw(v)}
              error={s.tErr.pw}
              span
              onenter={() => void s.confirmTotp()}
              {isMobile}
            />
            <div class="span">
              <SettingsCode
                id="st-f-addcode"
                codeLabel={m.sec_new_code()}
                value={s.tCode}
                oninput={(v: string) => s.setTCode(v)}
                error={s.tErr.code}
                onenter={() => void s.confirmTotp()}
                {isMobile}
              />
            </div>
          </div>
          {#if s.tStale}<span class="msg" role="alert"><Icon name="ti-x" />{m.sec_add_restart()}</span>{/if}
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                s.cancelTotp();
                focusSoon(APP_ADD_ID);
              }}
            />
            <!-- One button for both: it keeps the focus as it turns from one into the other. -->
            <SettingsButton
              label={s.tStale ? m.sec_start_over() : m.sec_add()}
              tone="primary"
              icon={s.tStale ? 'ti-refresh' : undefined}
              busy={s.tBusy}
              busyLabel={m.sec_adding()}
              {isMobile}
              onclick={() => {
                if (s.tStale) s.restartApp();
                else void s.confirmTotp();
              }}
            />
          </div>
        {/snippet}
      </SettingsRow>
    {:else}
      <SettingsRow
        id="addapp"
        variant={mfaOn ? 'add' : 'tok'}
        last
        first={!mfaOn}
        label={m.sec_mfa_add()}
        size={15}
        desc={mfaOn ? m.sec_add_desc() : m.sec_mfa_none_desc()}
        tile={mfaOn
          ? {
              icon: 'ti-plus',
              bg: 'transparent',
              fg: 'var(--deep)',
              shadow: 'inset 0 0 0 1.5px var(--bdhi)',
              rotate: 0,
            }
          : { icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        nav={{
          id: APP_ADD_ID,
          href: '#',
          label: m.sec_mfa_add(),
          onclick: (e: MouseEvent) => {
            e.preventDefault();
            void s.addApp();
            focusSoon('st-f-addname');
          },
        }}
        {isMobile}
      />
    {/if}
  </SettingsCard>
{/snippet}

{#snippet passkeys()}
  {const have = $derived(pk.list.length > 0)}
  <SettingsCard
    id="pk"
    title={m.pk_title()}
    desc={m.pk_desc()}
    tile={{ icon: 'ti-lock-check', bg: 'var(--rose)', fg: 'var(--rose-ink)' }}
    pad="tiles"
    {isMobile}
  >
    {#each pk.list as p, i (p.id)}
      {const rm = $derived(pk.rm === p.id)}
      {const fresh = $derived(pk.fresh.has(p.id))}
      {#snippet trash()}
        <SettingsButton
          id="st-b-pk-{p.id}"
          label={m.pk_rm({ name: p.name })}
          tone="tokd"
          icon="ti-trash"
          iconOnly
          {isMobile}
          onclick={() => {
            pk.askRemove(p.id);
            focusSoon('st-f-pkrmpw');
          }}
        />
      {/snippet}
      <SettingsRow
        id="pk-{p.id}"
        variant="tok"
        first={i === 0}
        label={p.name}
        desc={fresh
          ? `${passkeyWhere(p)} · ${m.sec_app_new()}`
          : m.pk_meta({ where: passkeyWhere(p), added: cardDate(p.created_at) })}
        desc2={fresh ? undefined : pkUsed(p)}
        tile={{ icon: 'ti-fingerprint' }}
        editorOpen={rm}
        controls={rm ? undefined : trash}
        {isMobile}
      >
        {#snippet editor()}
          <p class="note">{mfaOn ? m.pk_rm_note() : m.pk_rm_note_nomfa()}</p>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id="st-f-pkrmpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={pk.rmPw}
              oninput={(v: string) => pk.setRmPw(v)}
              error={pk.rmErr.pw}
              span
              onenter={() => void pk.remove().then(pkGone)}
              {isMobile}
            />
            {#if mfaOn}
              {@render codeFields(
                'st-f-pkrmcode',
                pk.rmCode,
                (v) => pk.setRmCode(v),
                pk.rmErr.code,
                () => void pk.remove().then(pkGone),
              )}
            {/if}
          </div>
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                pk.cancelRemove();
                focusSoon(`st-b-pk-${p.id}`);
              }}
            />
            <SettingsButton
              label={m.sec_remove()}
              tone="danger"
              icon="ti-trash"
              busy={pk.rmBusy}
              busyLabel={m.sec_removing()}
              {isMobile}
              onclick={() => void pk.remove().then(pkGone)}
            />
          </div>
        {/snippet}
      </SettingsRow>
    {/each}
    {#if pk.open}
      <SettingsRow
        id="pkadd"
        variant="tok"
        last
        first={!have}
        label={m.pk_new()}
        tile={{ icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        {isMobile}
      >
        {#snippet editor()}
          <p class="note">{mfaOn ? m.pk_note() : m.pk_note_nomfa()}</p>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id={NAME_ID}
              label={m.sec_add_name()}
              placeholder={m.pk_name_ph()}
              value={pk.name}
              oninput={(v: string) => pk.setName(v)}
              maxlength={MAX_APP_NAME}
              error={pk.err.name}
              span
              onenter={() => void pk.add()}
              {isMobile}
            />
            <SettingsField
              id="st-f-pkpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={pk.pw}
              oninput={(v: string) => pk.setPw(v)}
              error={pk.err.pw}
              span
              onenter={() => void pk.add()}
              {isMobile}
            />
            {#if mfaOn}
              {@render codeFields(
                'st-f-pkcode',
                pk.code,
                (v) => pk.setCode(v),
                pk.err.code,
                () => void pk.add(),
              )}
            {/if}
          </div>
          {#if pk.msg}<span class="msg" role="alert"><Icon name="ti-x" />{pk.msg}</span>{/if}
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                pk.cancelAdd();
                focusSoon(ADD_ID);
              }}
            />
            <SettingsButton
              id={CREATE_ID}
              label={m.pk_create()}
              tone="primary"
              icon="ti-lock-check"
              busy={pk.busy}
              busyLabel={m.pk_waiting()}
              {isMobile}
              onclick={() => void pk.add()}
            />
          </div>
        {/snippet}
      </SettingsRow>
    {:else if !pk.supported}
      <SettingsRow
        id="pkaddn"
        variant={have ? 'add' : 'tok'}
        last
        first={!have}
        label={m.pk_add()}
        size={15}
        desc={m.pk_unsupported()}
        tile={{
          icon: 'ti-plus',
          bg: have ? 'transparent' : 'var(--sunken)',
          fg: 'var(--mfg)',
          shadow: have ? 'inset 0 0 0 1.5px var(--bdhi)' : 'none',
          rotate: 0,
        }}
        {isMobile}
      />
    {:else}
      <SettingsRow
        id="pkaddn"
        variant={have ? 'add' : 'tok'}
        last
        first={!have}
        label={m.pk_add()}
        size={15}
        desc={have ? m.pk_add_desc() : m.pk_none_desc()}
        tile={have
          ? {
              icon: 'ti-plus',
              bg: 'transparent',
              fg: 'var(--deep)',
              shadow: 'inset 0 0 0 1.5px var(--bdhi)',
              rotate: 0,
            }
          : { icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        nav={{
          id: ADD_ID,
          href: '#',
          label: m.pk_add(),
          onclick: (e: MouseEvent) => {
            e.preventDefault();
            pk.openAdd();
            focusSoon(NAME_ID);
          },
        }}
        {isMobile}
      />
    {/if}
  </SettingsCard>
{/snippet}

<!-- A card's head has its buttons only while one shows, so its description takes the whole width otherwise. -->
{#snippet codesNew()}
  <SettingsButton
    id="st-b-codes"
    label={m.sec_codes_new()}
    icon="ti-refresh"
    {isMobile}
    onclick={() => {
      s.openRegen();
      focusSoon('st-f-cdpw');
    }}
  />
{/snippet}

{#snippet codes()}
  {const none = $derived(codesLeft === null)}
  {const label = $derived(none ? m.sec_codes_none() : m.sec_codes_left({ n: codesLeft ?? 0 }))}
  <SettingsCard
    id="codes"
    title={m.sec_codes()}
    desc={m.sec_codes_desc()}
    tile={{ icon: 'ti-lifebuoy', bg: 'var(--sky)', fg: 'var(--sky-ink)' }}
    pad="tiles"
    head={!none && !s.rcForm && !s.codes ? codesNew : undefined}
    {isMobile}
  >
    <SettingsRow
      id="codes"
      variant="tok"
      first
      last
      {label}
      chips={low ? [{ label: m.sec_low_chip(), tone: 'err', icon: 'ti-alert-circle' }] : []}
      desc={none
        ? m.sec_codes_none_desc()
        : s.codesNow
          ? m.sec_codes_now()
          : m.sec_codes_age({ n: days(s.recovery?.created_at ?? null) })}
      tile={{
        icon: 'ti-lifebuoy',
        bg: low ? 'var(--errsoft)' : none ? 'var(--sunken)' : undefined,
        fg: low ? 'var(--errfg)' : none ? 'var(--mfg)' : undefined,
        rotate: none ? 0 : -6,
      }}
      editorOpen={s.rcForm || !!s.codes}
      {isMobile}
    >
      {#snippet extra()}
        {#if !none}
          <SettingsCodeSlots left={codesLeft ?? 0} {low} {label} />
        {/if}
      {/snippet}
      {#snippet editor()}
        {#if s.codes}
          <div id="st-codes-save" class="save" role="note">
            <Icon name="ti-alert-triangle" /><span>{m.sec_codes_save()}</span>
          </div>
          <ol
            id="st-codes"
            class={['codes', { mob: isMobile }]}
            aria-label={m.sec_codes_list()}
            aria-describedby="st-codes-save"
            tabindex="-1"
          >
            {#each s.codes as code, i (code)}
              <li><span class="n" aria-hidden="true">{i + 1}</span><span class="c">{code}</span></li>
            {/each}
          </ol>
          <div class="btns">
            <SettingsButton label={m.sec_copy()} icon="ti-copy" {isMobile} onclick={() => void s.copyCodes()} />
            <SettingsButton label={m.sec_download()} icon="ti-download" {isMobile} onclick={() => s.downloadCodes()} />
            <SettingsButton label={m.sec_done()} tone="primary" {isMobile} onclick={() => s.doneCodes()} />
          </div>
        {:else}
          <p class="note">{m.sec_codes_confirm()}</p>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id="st-f-cdpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={s.rcPw}
              oninput={(v: string) => s.setRcPw(v)}
              error={s.rcErr.pw}
              span
              onenter={() => void s.regenerate()}
              {isMobile}
            />
            {@render codeFields(
              'st-f-cdcode',
              s.rcCode,
              (v) => s.setRcCode(v),
              s.rcErr.code,
              () => void s.regenerate(),
            )}
          </div>
          {#if s.rcLocked}<span class="msg" role="alert"><Icon name="ti-lock" />{s.rcLocked}</span>{/if}
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                s.cancelRegen();
                focusSoon('st-b-codes');
              }}
            />
            <SettingsButton
              label={m.sec_codes_new()}
              tone="primary"
              disabled={!!s.rcLocked}
              busy={s.rcBusy}
              busyLabel={m.sec_generating()}
              {isMobile}
              onclick={() => void s.regenerate()}
            />
          </div>
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet outAll()}
  <SettingsButton
    id="st-dlgo-outOthers"
    label={m.devices_out_all()}
    tone="dsoft"
    icon="ti-logout"
    {isMobile}
    onclick={() => s.askRevokeOthers()}
  />
{/snippet}

{#snippet devices()}
  <SettingsCard
    id="dev"
    title={m.sec_dev()}
    desc={m.sec_dev_desc()}
    tile={{ icon: 'ti-devices', bg: 'var(--lavender)', fg: 'var(--lavender-ink)' }}
    pad="tiles"
    foot={m.sec_dev_foot()}
    credit={s.placeSources.length ? placeCredit : undefined}
    head={others.length > 1 ? outAll : undefined}
    {isMobile}
  >
    {#each sessions as d, i (d.id)}
      {const n = $derived(days(d.last_seen_at))}
      {#snippet out()}
        <SettingsButton
          label={m.sec_out_dev({ name: d.device })}
          tone="tok"
          icon="ti-logout"
          iconOnly
          {isMobile}
          onclick={() => void s.revoke(d.id)}
        />
      {/snippet}
      <!-- This device has no controls at all, so its text takes the whole width. -->
      <SettingsRow
        id="dev-{d.id}"
        variant="tok"
        first={i === 0}
        last={i === sessions.length - 1}
        label={d.device}
        chips={d.current ? [{ label: m.sec_this_dev(), tone: 'ok', icon: 'ti-circle-check' }] : []}
        desc={d.ip
          ? d.place
            ? m.sec_dev_where({ place: d.place, ip: d.ip })
            : m.sec_dev_ip({ ip: d.ip })
          : (d.place ?? '')}
        desc2={(d.current
          ? m.sec_active_now()
          : n === 0
            ? ago(Date.parse(d.last_seen_at), now)
            : n === 1
              ? m.sec_active_day()
              : m.sec_active_n({ n })) + ` · ${m.sec_dev_since({ d: cardDate(d.created_at) })}`}
        tile={{
          icon: DEVICE_ICON[d.device_type] ?? 'ti-device-desktop',
          bg: d.current ? undefined : 'var(--sunken)',
          fg: d.current ? undefined : 'var(--fg)',
          rotate: d.current ? -6 : 0,
        }}
        controls={d.current ? undefined : out}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

{#snippet activity()}
  <SettingsCard
    id="act"
    title={m.sec_act_title()}
    desc={m.sec_act_desc()}
    tile={{ icon: 'ti-history', bg: 'var(--ink)', fg: 'var(--inkfg)' }}
    foot={m.sec_act_foot()}
    {isMobile}
  >
    {#snippet head()}
      <SettingsButton
        label={m.sec_act_all()}
        icon="ti-arrow-right"
        href={resolve('/hub/account/log') + '?cat=in,sec'}
        {isMobile}
      />
    {/snippet}
    {#each s.activity ?? [] as e, i (e.id)}
      {const v = $derived(shown(e))}
      <SettingsRow
        id="ev-{e.id}"
        first={i === 0}
        label={v.title}
        size={14.5}
        desc={v.detail}
        val={logTime(Date.parse(e.at), now)}
        minHeight={isMobile ? 62 : 58}
        tile={{
          icon: v.icon,
          size: 38,
          radius: 13,
          bg: e.bad ? 'var(--errsoft)' : 'var(--surface)',
          fg: e.bad ? 'var(--errfg)' : 'var(--fg)',
          shadow: e.bad ? 'none' : 'var(--sh1)',
        }}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

{#snippet tokens()}
  {const have = $derived(tk.rows.length > 0)}
  <SettingsCard
    id="tok"
    title={m.tk_title()}
    desc={m.tk_desc({ app })}
    tile={{ icon: 'ti-terminal-2', bg: 'var(--acc)', fg: 'var(--accink)' }}
    pad="tiles"
    {isMobile}
  >
    {#each tk.rows as t, i (t.id)}
      {const rm = $derived(tk.rm === t.id)}
      {const shown = $derived(tk.shown.get(t.id))}
      {const fresh = $derived(tk.fresh.has(t.id))}
      {#snippet trash()}
        <SettingsButton
          id="st-b-tk-{t.id}"
          label={t.expired ? m.tk_rm_exp({ name: t.name }) : m.tk_rm({ name: t.name })}
          tone="tokd"
          icon="ti-trash"
          iconOnly
          {isMobile}
          onclick={() => {
            tk.askRemove(t.id);
            focusSoon(`st-b-tkno-${t.id}`);
          }}
        />
      {/snippet}
      <!-- An open tile has no controls at all, so its text takes the whole width. -->
      <SettingsRow
        id="tk-{t.id}"
        variant="tok"
        first={i === 0}
        label={t.name}
        chips={t.expired
          ? [{ label: m.tk_expired(), tone: 'err', icon: 'ti-clock-x' }]
          : shown
            ? [{ label: m.tk_chip_new(), tone: 'ok', icon: 'ti-sparkles' }]
            : []}
        desc={fresh
          ? m.tk_fresh()
          : t.expired
            ? m.tk_meta_exp({ c: cardDate(t.created_at), e: cardDate(t.expires_at) })
            : m.tk_meta({ c: cardDate(t.created_at), e: cardDate(t.expires_at) })}
        desc2={fresh ? undefined : tkUsed(t)}
        tile={t.expired
          ? { icon: 'ti-terminal-2', bg: 'var(--sunken)', fg: 'var(--fg)', rotate: 0 }
          : { icon: 'ti-terminal-2' }}
        editorOpen={rm || !!shown}
        controls={rm || shown ? undefined : trash}
        {isMobile}
      >
        {#snippet editor()}
          {#if shown}
            <p class="note">{m.tk_show()}</p>
            <div class="secret">
              <code>{shown.token}</code>
              <SettingsButton
                id={tokenCopyId(t.id)}
                label={m.tk_copy()}
                tone="tok"
                icon="ti-copy"
                iconOnly
                {isMobile}
                onclick={() => void tk.copy(t.id)}
              />
            </div>
            <div class="btns">
              <SettingsButton
                label={m.sec_done()}
                tone="primary"
                {isMobile}
                onclick={() => {
                  tk.done(t.id);
                  focusSoon(tkBack());
                }}
              />
            </div>
          {:else}
            <p class="note">{t.expired ? m.tk_rm_exp_note() : m.tk_rm_note()}</p>
            <div class="btns">
              <SettingsButton
                id="st-b-tkno-{t.id}"
                label={m.sec_cancel()}
                tone="ghost"
                {isMobile}
                onclick={() => {
                  tk.cancelRemove();
                  focusSoon(`st-b-tk-${t.id}`);
                }}
              />
              <SettingsButton
                label={t.expired ? m.sec_remove() : m.tk_revoke()}
                tone="danger"
                icon="ti-trash"
                busy={tk.rmBusy}
                busyLabel={t.expired ? m.sec_removing() : m.tk_revoking()}
                {isMobile}
                onclick={() => void tk.remove().then(tkGone)}
              />
            </div>
          {/if}
        {/snippet}
      </SettingsRow>
    {/each}
    {#if tk.open}
      <SettingsRow
        id="tkadd"
        variant="tok"
        last
        first={!have}
        label={m.tk_new()}
        tile={{ icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        {isMobile}
      >
        {#snippet editor()}
          <p class="note">{mfaOn ? m.tk_note() : m.tk_note_nomfa()}</p>
          <div class={['grid', { one: isMobile }]}>
            <SettingsField
              id={TOKEN_NAME_ID}
              label={m.sec_add_name()}
              placeholder={m.tk_name_ph()}
              value={tk.name}
              oninput={(v: string) => tk.setName(v)}
              maxlength={MAX_TOKEN_NAME}
              error={tk.err.name}
              span
              onenter={() => void tk.add()}
              {isMobile}
            />
            <SettingsField
              id="st-f-tkpw"
              label={m.sec_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={tk.pw}
              oninput={(v: string) => tk.setPw(v)}
              error={tk.err.pw}
              span
              onenter={() => void tk.add()}
              {isMobile}
            />
            {#if mfaOn}
              {@render codeFields(
                'st-f-tkcode',
                tk.code,
                (v) => tk.setCode(v),
                tk.err.code,
                () => void tk.add(),
              )}
            {/if}
          </div>
          {#if tk.msg}<span class="msg" role="alert"><Icon name="ti-x" />{tk.msg}</span>{/if}
          <div class="btns">
            <SettingsButton
              label={m.sec_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                tk.cancelAdd();
                focusSoon(TOKEN_ADD_ID);
              }}
            />
            <SettingsButton
              label={m.tk_add()}
              tone="primary"
              icon="ti-plus"
              busy={tk.busy}
              busyLabel={m.tk_creating()}
              {isMobile}
              onclick={() => void tk.add()}
            />
          </div>
        {/snippet}
      </SettingsRow>
    {:else}
      <SettingsRow
        id="tkaddn"
        variant={have ? 'add' : 'tok'}
        last
        first={!have}
        label={m.tk_add()}
        size={15}
        desc={have ? m.tk_add_desc() : m.tk_none_desc()}
        tile={have
          ? {
              icon: 'ti-plus',
              bg: 'transparent',
              fg: 'var(--deep)',
              shadow: 'inset 0 0 0 1.5px var(--bdhi)',
              rotate: 0,
            }
          : { icon: 'ti-plus', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }}
        nav={{
          id: TOKEN_ADD_ID,
          href: '#',
          label: m.tk_add(),
          onclick: (e: MouseEvent) => {
            e.preventDefault();
            tk.openAdd();
            focusSoon(TOKEN_NAME_ID);
          },
        }}
        {isMobile}
      />
    {/if}
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_security()}
  lead={m.nav_security_desc()}
  cards={slots}
  loading={s.status === 'loading'}
  {isMobile}
/>

<style>
  .note {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }

  .grid.one {
    grid-template-columns: minmax(0, 1fr);
  }

  /* A field across both columns. */
  .span {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .msg {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    color: var(--errfg);
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 300ms var(--ease-pop);
  }

  .msg :global(svg) {
    font-size: 16px;
    stroke-width: 2.6;
    flex-shrink: 0;
    margin-top: 1px;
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

  .qrbox {
    display: flex;
    align-items: flex-start;
    gap: 18px;
    padding: 14px;
    border-radius: 20px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
  }

  .qrbox.col {
    flex-direction: column;
    background: var(--surface2);
  }

  .qr {
    width: 150px;
    height: 150px;
    flex-shrink: 0;
    padding: 10px;
    border-radius: 16px;
    background: #fff;
    display: grid;
    place-items: center;
    color: #74665a;
    font-size: 24px;
  }

  .qr svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .qr path {
    fill: #2b221c;
  }

  .spin {
    display: inline-flex;
    animation: var(--spin);
  }

  .qrtext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .qt {
    font-size: 14.5px;
    font-weight: 800;
  }

  .q2 {
    margin-top: 12px;
  }

  .qx {
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .key {
    margin-top: 8px;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .key code {
    flex: 1;
    min-width: 0;
    padding: 9px 12px;
    border-radius: 12px;
    background: var(--sunken);
    font-family: var(--font-mono);
    font-size: 13.5px;
    letter-spacing: 0.08em;
    overflow-wrap: anywhere;
  }

  .secret {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .secret code {
    flex: 1;
    min-width: 0;
    padding: 12px 14px;
    border-radius: 14px;
    background: var(--sunken);
    font-family: var(--font-mono);
    font-size: 14px;
    letter-spacing: 0.03em;
    overflow-wrap: anywhere;
    user-select: all;
    -webkit-user-select: all;
  }

  .save {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 16px;
    background: var(--accsoft);
    font-size: 14px;
    line-height: 1.5;
  }

  .save :global(svg) {
    flex-shrink: 0;
    margin-top: 1px;
    font-size: 18px;
    color: var(--deep);
  }

  .codes {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .codes li {
    min-width: 0;
    height: 46px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 14px;
    border-radius: 14px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
  }

  /* On the phone the box is in --surface: the tiles take the fields' colour. */
  .codes.mob li {
    background: var(--surface2);
  }

  .codes .n {
    width: 18px;
    font-size: 12px;
    font-weight: 800;
    color: var(--mfg);
    text-align: right;
  }

  .codes .c {
    font-family: var(--font-mono);
    font-size: 15px;
    letter-spacing: 0.06em;
  }
</style>
