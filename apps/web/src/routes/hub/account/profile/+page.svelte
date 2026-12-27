<!--
  Settings › Profile (canvas "Settings › Account", artboard "Profile"): the
  hero (avatar with its camera button, name, address, role and since when),
  the profile picture (photo or initials on a colour), the personal details
  as value tiles (display name, email address with its form and "Confirmation
  pending" – "Not confirmed" for a new address kept without a link, as no
  system mail is set up –, user ID), role and access, a summary of sign-in and
  security, a copy of the account's data to download and "Delete account".
  Desktop: two columns; phone: one stack in the same order. Flow and values in
  `#lib/profile.svelte.ts`.

  "Your data" goes its own way (`#lib/data-export.svelte.ts`): what fails there
  shows on its card alone. The card asks again on the return to the tab and once
  the connection is back, while a copy is being prepared also every few seconds,
  so that "Ready" comes by itself. The notice and the mail about it lead to the
  card (`?show=data`).

  What did not load, the page itself or a value of "Sign-in & security", loads
  once the connection is back. A name, photo or colour changed in another tab
  shows here too. Neither touches what is being typed.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    AppIcon,
    AVATAR_DEFAULT,
    avatarColors,
    byteText,
    network,
    pollVisible,
    SettingsButton,
    SettingsCard,
    SettingsCode,
    SettingsDialog,
    SettingsEmpty,
    SettingsField,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    Icon,
    ui,
    type IconName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { shownEntries, tiltOf } from '#lib/apps.ts';
  import { LOGOS } from '#lib/brand.ts';
  import LoadingRow from '#lib/components/LoadingRow.svelte';
  import { DataExport } from '#lib/data-export.svelte.ts';
  import { cardDate } from '#lib/datetime-input.ts';
  import { hubAccess } from '#lib/hub-access.ts';
  import { intlLocale } from '#lib/locale.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { AVATAR_COLORS, ProfilePage, daysSince, type AvatarColor } from '#lib/profile.svelte.ts';
  import { myApps } from '#lib/state/my-apps.svelte.ts';
  import { initialsOf, session } from '#lib/state/session.svelte.ts';

  const p = new ProfilePage();
  onMount(() => {
    void p.load();
    void myApps.load();
    return network.onReturn(() => {
      p.reload();
      void myApps.load();
      void dataExport?.read();
    });
  });
  /** Runs `act` once nothing lies in front of the page: "No connection" keeps the focus until it closes. */
  function whenInFront(act: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (document.querySelector('[aria-modal="true"]')) timer = setTimeout(look, 40);
      else act();
    };
    untrack(look);
    return () => clearTimeout(timer);
  }
  // `?change=email`: the email form open (Notifications › "Change address") once the profile is there, also after
  // "Try again"; not while a change is pending. Its first field takes the focus as it appears.
  let wantEmail = page.url.searchParams.get('change') === 'email';
  $effect(() => {
    if (!wantEmail || p.status !== 'ready' || !p.me) return;
    return whenInFront(() => {
      wantEmail = false;
      if (!p.me?.email_change) p.openEmail();
    });
  });
  // `?show=data`: the card "Your data" – far down on the phone – with its title in focus, for the notice and the mail
  // about a copy that is ready. The address loses it then: reloading and "Back" do not jump again, the notice does,
  // also on this page, which stays mounted.
  const wantData = $derived(page.url.searchParams.get('show') === 'data');
  $effect(() => {
    if (!wantData || p.status !== 'ready' || !p.me) return;
    return whenInFront(() => {
      const title = document.getElementById('st-g-data');
      if (!title) return;
      // A heading takes the focus from a script only.
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      title.scrollIntoView?.({ block: 'start', behavior: ui.motion ? 'smooth' : 'auto' });
      void goto(resolve('/hub/account/profile'), { replace: true, reset: false });
    });
  });
  // The failure card goes once the profile is there: the heading takes the focus of its "Try again".
  $effect.pre(() => {
    void p.status;
    if (!document.activeElement?.closest('[data-key="err"]')) return;
    void tick().then(() => {
      const at = document.activeElement;
      if (!at || at === document.body) document.getElementById('st-h1')?.focus({ preventScroll: true });
    });
  });
  /** The copy of the data, one instance per account: what still arrives for the one before does not show here. */
  let dataExport = $state.raw<DataExport | null>(null);
  onDestroy(() => {
    p.dispose();
    dataExport?.dispose();
  });
  // Another tab signed in a different account: show its profile.
  $effect(() => {
    const id = session.user?.id;
    untrack(() => {
      p.follow(id);
      if (!id || id === dataExport?.owner) return;
      dataExport?.dispose();
      dataExport = new DataExport(id);
      void dataExport.read();
    });
  });
  // Another tab changed something: the session was read again. The page looks whether it was the name, photo or colour.
  $effect(() => {
    void session.user;
    if (!p.occupied) untrack(() => void p.catchUp());
  });

  const isMobile = $derived(ui.isMobile);
  const app = $derived(session.appName);
  const me = $derived(p.me);
  const admin = $derived(me?.role === 'admin');
  const colors = $derived(avatarColors(me?.avatar.color, ui.dark));
  const initials = $derived(initialsOf(me?.display_name ?? ''));
  const since = $derived(me?.created_at ? cardDate(me.created_at) : '');

  /** A system mail is set up: confirmation links can go out. */
  const canMail = $derived(session.systemMail);
  /** The new address that still has to be confirmed. While the form for another one is open, that shows instead. */
  const pending = $derived(p.em ? null : me?.email_change);
  /** The new address is kept without a link, as there was no system mail to send one. */
  const held = $derived(pending?.expires_at === null);
  /** Under the address: what it is for, or where its change stands. */
  const emailDesc = $derived.by(() => {
    const addr = pending?.email;
    if (addr === undefined) return m.prof_email_desc();
    if (held) return canMail ? m.prof_em_held_text({ addr }) : m.prof_em_held_no_mail({ addr });
    return canMail ? m.prof_em_pend_text({ addr }) : m.prof_em_pend_no_mail({ addr });
  });
  /** Above the form: what confirms the change, and what happens then. */
  const emailNote = $derived(
    p.mfa
      ? canMail
        ? m.prof_em_note()
        : m.prof_em_note_no_mail()
      : canMail
        ? m.prof_em_note_pw()
        : m.prof_em_note_pw_no_mail(),
  );
  // The button with the focus goes when the form is sent or closed, the change is discarded or no link can go out
  // anymore (`SettingsPage` only looks after cards that it builds anew). Then "Change email address" takes the focus
  // or, while a change is open, the text that says where it stands – not "Discard change": a second Enter would drop
  // the change.
  $effect.pre(() => {
    void [me, pending, canMail];
    const text = document.getElementById('st-d-email');
    if (!text?.closest('.row')?.contains(document.activeElement)) return;
    void tick().then(() => {
      const at = document.activeElement;
      if (at && at !== document.body) return;
      const change = document.getElementById('st-b-email');
      if (!change) text.tabIndex = -1;
      (change ?? text).focus();
    });
  });

  // The copy of the data. "Ready" comes by asking again while it is being prepared. In any state the card asks once a
  // lost connection is back (above), as a click without an answer may have arrived (when only the answer got lost,
  // `DataExport` asks by itself), and on the return to the tab, as a copy expires and is changed elsewhere; when that
  // fails, the card stays as it is, and "Download" notices when the copy is gone.
  const EXPORT_POLL_MS = 3_000;
  const dataCopy = $derived(dataExport?.copy);
  const copyState = $derived(dataCopy?.state);
  const copyFailed = $derived(!!dataExport?.failed);
  $effect(() => {
    if (copyState !== 'preparing') return;
    return pollVisible(
      window,
      EXPORT_POLL_MS,
      () => document.visibilityState === 'visible',
      () => void dataExport?.read(),
    );
  });
  /** Under "Download your data": what is in the copy, how it gets here, or the file. */
  const exportDesc = $derived.by(() => {
    if (!dataCopy) return m.prof_export_desc();
    if (dataCopy.state === 'ready') {
      const { file, size, expires_at } = dataCopy;
      return m.prof_export_ready_text({ file, size: byteText(size, intlLocale()), date: cardDate(expires_at) });
    }
    return canMail ? m.prof_export_prep_text({ addr: me?.email ?? '' }) : m.prof_export_prep_no_mail();
  });
  // Each state has its own buttons, so the one with the focus goes with it, also when "Ready" comes by itself. Then the
  // row's text takes the focus, never the new button: a second Enter would cancel the copy or delete it. The page stays
  // where it is scrolled to.
  $effect.pre(() => {
    void [copyState, copyFailed];
    const card = document.getElementById('st-g-data')?.closest('section');
    if (!card?.contains(document.activeElement)) return;
    void tick().then(() => {
      const at = document.activeElement;
      if (at && at !== document.body) return;
      const text = document.getElementById('st-d-exp');
      if (!text) return;
      text.tabIndex = -1;
      text.focus({ preventScroll: true });
    });
  });

  let fileInput = $state<HTMLInputElement | undefined>();
  function pickPhoto() {
    if (!fileInput) return;
    fileInput.value = '';
    fileInput.click();
  }

  const appUsed = (a: { created_at: string; last_used_at: string | null }) => {
    if (!a.last_used_at) return m.prof_app_new();
    const n = daysSince(a.last_used_at);
    return n < 1 ? m.prof_app_used0() : n === 1 ? m.prof_app_used1() : m.prof_app_usedn({ n });
  };
  const codeApps = $derived((p.apps ?? []).map((a) => ({ id: a.id, name: a.name, sub: appUsed(a) })));

  const COLOR_NAMES: Record<AvatarColor, () => string> = {
    apricot: m.prof_color_apricot,
    sage: m.prof_color_sage,
    lavender: m.prof_color_lavender,
    sky: m.prof_color_sky,
    rose: m.prof_color_rose,
    honey: m.prof_color_honey,
  };

  /**
   * "Your apps": the hub's entries the account opens, there at once, then the apps once they have loaded. An app's slug
   * is never `hub`, so the keys stay apart.
   */
  const pills = $derived([
    ...hubAccess(admin)
      .filter((e) => e.open)
      .map((e) => ({ key: `hub/${e.app}`, name: e.name, logo: LOGOS[e.app], icon: null })),
    ...shownEntries(myApps.apps).map((a) => ({ key: a.key, name: a.name, logo: null, icon: a.icon })),
  ]);

  // The security summary.
  // Multi-factor from the account itself; the apps, codes and devices may be unknown (their reads failed), which is no
  // warning.
  const mfaOn = $derived(p.mfa);
  const unknown = $derived(mfaOn && p.apps === null);
  const low = $derived(mfaOn && p.codesLeft !== null && p.codesLeft < 3);
  const tone = $derived(!mfaOn ? 'warn' : low ? 'low' : 'ok');
  const pwDays = $derived(me ? daysSince(me.password_changed_at) : 0);
  const appsN = $derived((p.apps?.length ?? 0) === 1 ? m.prof_app1() : m.prof_appn({ n: p.apps?.length ?? 0 }));

  interface Stat {
    icon: IconName;
    label: string;
    val: string;
    ok: boolean;
    rot: number;
  }
  const stats = $derived<Stat[]>([
    {
      icon: 'ti-key',
      label: m.prof_st_pw(),
      val: pwDays === 0 ? m.prof_st_pw_now() : m.prof_st_pw_age({ n: pwDays }),
      ok: true,
      rot: -6,
    },
    {
      icon: mfaOn ? 'ti-shield-check' : 'ti-shield-off',
      label: m.prof_st_mfa(),
      val: !mfaOn ? m.prof_off() : unknown ? m.prof_st_unknown() : m.prof_st_mfa_on({ apps: appsN }),
      ok: mfaOn,
      rot: 5,
    },
    {
      icon: 'ti-lifebuoy',
      label: m.prof_st_codes(),
      val: unknown
        ? m.prof_st_unknown()
        : p.codesLeft === null
          ? m.prof_st_codes_none()
          : m.prof_st_codes_left({ n: p.codesLeft }),
      ok: unknown || (p.codesLeft !== null && !low),
      rot: -4,
    },
    {
      icon: 'ti-devices',
      label: m.prof_st_dev(),
      val:
        p.devices === null
          ? m.prof_st_unknown()
          : p.devices === 1
            ? m.prof_st_dev1()
            : m.prof_st_devn({ n: p.devices }),
      ok: true,
      rot: 6,
    },
  ]);

  /** Until a colour is picked the avatar is the hub's apricot in every area: its swatch carries the ring. */
  const colorNow = $derived((me?.avatar.color ?? AVATAR_DEFAULT) as AvatarColor);

  /** The colour swatch in the tab order: the chosen one, else the first. */
  const colorAt = $derived(Math.max(0, AVATAR_COLORS.indexOf(colorNow)));
  function colorKey(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = (colorAt + step + AVATAR_COLORS.length) % AVATAR_COLORS.length;
    const color = AVATAR_COLORS[at]!;
    void p.setColor(color);
    const swatches = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]');
    swatches[at]?.focus();
  }

  // The confirmation of "Delete account", above the header (`ui.pageDialog`).
  $effect(() => {
    if (!p.deleteOpen) return;
    untrack(() => {
      ui.pageDialog = () => ({
        title: m.prof_delete_title({ app }),
        close: () => (p.deleteOpen = false),
        content: deleteDialog,
        bare: true,
      });
    });
    return () => {
      ui.pageDialog = null;
      queueMicrotask(() => document.getElementById('st-dlgo-delAcct')?.focus({ preventScroll: true }));
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (p.status === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    if (!me) return [];
    return [
      { key: 'hero', col: 'L', card: hero },
      { key: 'pic', col: 'R', card: pic },
      { key: 'me', col: 'L', card: details },
      { key: 'access', col: 'R', card: access },
      { key: 'sign', col: 'R', card: security },
      { key: 'data', col: 'L', card: data },
      { key: 'del', col: 'L', card: del },
    ];
  });
</script>

<svelte:document
  onvisibilitychange={() => {
    if (document.visibilityState === 'visible') void dataExport?.read();
  }}
/>

{#snippet deleteDialog(mobile: boolean)}
  <SettingsDialog
    icon="ti-trash"
    title={m.prof_delete_title({ app })}
    text={m.prof_delete_text({ addr: me?.email ?? '', app })}
    ok={m.prof_delete()}
    busy={p.deleting}
    busyLabel={m.prof_deleting()}
    word={{ word: m.prof_delete_word(), label: m.prof_delete_field() }}
    onconfirm={() => void p.deleteAccount()}
    oncancel={() => (p.deleteOpen = false)}
    isMobile={mobile}
  />
{/snippet}

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.prof_load_failed()}
      titleId="st-err-title"
      text={p.loadError || m.prof_load_failed_text()}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={p.retrying ? m.prof_retrying() : m.prof_retry()}
          icon="ti-refresh"
          busy={p.retrying}
          {isMobile}
          onclick={() => p.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet hero()}
  <SettingsCard id="hero" bare {isMobile}>
    <SettingsHero
      id="hero"
      eyebrowLogo={LOGOS.hub}
      eyebrow={m.prof_hero_eyebrow({ app })}
      title={p.nameDraft?.trim() || me?.display_name || ''}
      text={me?.email ?? ''}
      avatar={{ initials, photo: me?.avatar.photo ?? null, bg: colors.bg, fg: colors.fg }}
      camera={{ label: m.prof_photo_change(), onclick: pickPhoto }}
      facts={[
        { label: admin ? m.prof_admin() : m.prof_user(), icon: admin ? 'ti-shield' : 'ti-user' },
        { label: m.prof_since_chip({ date: since }), icon: 'ti-calendar' },
      ]}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet pic()}
  <SettingsCard
    id="pic"
    title={m.prof_pic_title()}
    desc={m.prof_pic_desc()}
    tile={{ icon: 'ti-photo', bg: 'var(--rose)', fg: 'var(--rose-ink)' }}
    {isMobile}
  >
    <SettingsRow
      id="photo"
      first
      label={m.prof_photo_label()}
      desc={m.prof_photo_desc()}
      tile={{
        img: me?.avatar.photo ?? undefined,
        text: me?.avatar.photo ? undefined : initials,
        size: 52,
        radius: 17,
        bg: colors.bg,
        fg: colors.fg,
        shadow: 'inset 0 -3px 0 rgba(0,0,0,.08), var(--sh1)',
        rotate: -6,
      }}
      stack
      editorOpen={!!p.photoErr}
      {isMobile}
    >
      {#snippet controls()}
        {#if me?.avatar.photo}
          <SettingsButton label={m.prof_remove()} tone="ghost" {isMobile} onclick={() => void p.removePhoto()} />
        {/if}
        <SettingsButton
          id="st-b-photo"
          label={me?.avatar.photo ? m.prof_photo_new() : m.prof_photo_up()}
          icon="ti-upload"
          busy={p.photoBusy}
          busyLabel={m.prof_photo_busy()}
          {isMobile}
          onclick={pickPhoto}
        />
      {/snippet}
      {#snippet editor()}
        {#if p.photoErr}
          <span class="msg" role="alert">
            <Icon name="ti-x" /><span>{p.photoErr === 'size' ? m.prof_photo_err_size() : m.prof_photo_err_type()}</span>
          </span>
        {/if}
      {/snippet}
    </SettingsRow>
    {#if !me?.avatar.photo}
      <SettingsRow id="avcol" label={m.prof_color()} desc={m.prof_color_desc()} stack="wide" {isMobile}>
        {#snippet controls()}
          <!-- One tab stop; the arrow keys move and choose, as in a radio group. -->
          <div class="swatches" role="radiogroup" aria-labelledby="st-l-avcol" tabindex="-1" onkeydown={colorKey}>
            {#each AVATAR_COLORS as c, i (c)}
              {@const on = colorNow === c}
              <button
                type="button"
                class="sw"
                class:on
                role="radio"
                aria-checked={on}
                tabindex={i === colorAt ? 0 : -1}
                aria-label={COLOR_NAMES[c]()}
                title={COLOR_NAMES[c]()}
                style:background="var(--{c})"
                onclick={() => void p.setColor(c)}
              ></button>
            {/each}
          </div>
        {/snippet}
      </SettingsRow>
    {/if}
  </SettingsCard>
{/snippet}

{#snippet emailEdit()}
  <SettingsButton
    id="st-b-email"
    label={m.prof_email_edit()}
    tone="tok"
    icon="ti-pencil"
    iconOnly
    {isMobile}
    onclick={() => p.openEmail()}
  />
{/snippet}

{#snippet details()}
  <SettingsCard
    id="me"
    title={m.prof_details()}
    desc={m.prof_details_desc()}
    tile={{ icon: 'ti-user-edit', bg: 'var(--acc)', fg: 'var(--accink)' }}
    pad="tiles"
    {isMobile}
  >
    <!-- Display name: Edit opens the field in the tile's place, with Cancel and Save under it -->
    <SettingsRow
      id="name"
      variant="tok"
      first
      cap={m.prof_name()}
      label={me?.display_name ?? ''}
      desc={m.prof_name_desc()}
      tile={{ icon: 'ti-user' }}
      bare={p.nameDraft !== null}
      editorOpen={p.nameDraft !== null}
      editorPad={isMobile ? '14px 14px 16px' : '14px 16px 16px'}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          id="st-b-name"
          label={m.prof_name_edit()}
          tone="tok"
          icon="ti-pencil"
          iconOnly
          {isMobile}
          onclick={() => p.editName()}
        />
      {/snippet}
      {#snippet editor()}
        {#if p.nameDraft !== null}
          <SettingsField
            id="st-f-name"
            label={m.prof_name()}
            value={p.nameDraft}
            oninput={(v: string) => p.setName(v)}
            placeholder={m.prof_name_ph()}
            autocomplete="name"
            error={p.nameErr}
            focus
            onenter={() => void p.saveName()}
            {isMobile}
          />
          <div class="btns">
            <SettingsButton
              label={m.prof_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                p.cancelName();
                queueMicrotask(() => document.getElementById('st-b-name')?.focus());
              }}
            />
            <SettingsButton
              label={m.prof_save()}
              tone="primary"
              icon="ti-check"
              busy={p.saving}
              {isMobile}
              onclick={() => void p.saveName()}
            />
          </div>
        {/if}
      {/snippet}
    </SettingsRow>
    <!-- Email: Change opens the form inside the tile; afterwards the tile keeps the current address with Discard and,
         with a system mail, the button that sends the link (again). Without Change the text takes its room. -->
    <SettingsRow
      id="email"
      variant="tok"
      cap={m.prof_email()}
      label={me?.email ?? ''}
      size={15.5}
      desc={emailDesc}
      chips={pending ? [{ label: held ? m.prof_em_held() : m.prof_em_pend(), tone: 'acc', icon: 'ti-clock' }] : []}
      tile={{ icon: 'ti-mail' }}
      editorOpen={!!p.em || !!pending}
      controls={p.em || pending ? undefined : emailEdit}
      {isMobile}
    >
      {#snippet editor()}
        {#if pending}
          {#if p.pendErr}<span class="msg" role="alert"><Icon name="ti-x" /><span>{p.pendErr}</span></span>{/if}
          <div class="btns">
            <SettingsButton
              label={m.prof_em_drop()}
              tone="ghost"
              busy={p.checking}
              {isMobile}
              onclick={() => void p.discardChange()}
            />
            {#if canMail}
              <SettingsButton
                label={held ? m.prof_em_send() : m.prof_em_resend()}
                icon="ti-send"
                busy={p.resending}
                busyLabel={m.prof_sending()}
                {isMobile}
                onclick={() => void p.resend()}
              />
            {/if}
          </div>
        {:else if p.em}
          <p class="note">{emailNote}</p>
          <div class="grid" class:one={isMobile}>
            <SettingsField
              id="st-f-em"
              label={m.prof_em_new()}
              type="email"
              inputmode="email"
              autocomplete="email"
              placeholder={m.prof_em_ph()}
              value={p.em.email}
              oninput={(v: string) => p.setEm('email', v)}
              error={p.emErr.addr}
              focus
              onenter={() => void p.sendLink()}
              {isMobile}
            />
            <SettingsField
              id="st-f-em2"
              label={m.prof_em_new2()}
              type="email"
              inputmode="email"
              autocomplete="email"
              placeholder={m.prof_em_ph()}
              value={p.em.email2}
              oninput={(v: string) => p.setEm('email2', v)}
              error={p.emErr.addr2}
              onenter={() => void p.sendLink()}
              {isMobile}
            />
            <SettingsField
              id="st-f-empw"
              label={m.prof_cur_pw()}
              type="password"
              autocomplete="current-password"
              value={p.em.pw}
              oninput={(v: string) => p.setEm('pw', v)}
              error={p.emErr.pw}
              span
              onenter={() => void p.sendLink()}
              {isMobile}
            />
            {#if p.mfa}
              <SettingsCode
                id="st-f-emcode"
                appLabel={m.prof_code_from()}
                codeLabel={m.prof_code()}
                apps={codeApps}
                appId={p.codeAppId ?? ''}
                onapp={(id: string) => (p.codeApp = id)}
                value={p.em.code}
                oninput={(v: string) => p.setEm('code', v)}
                error={p.emErr.code}
                onenter={() => void p.sendLink()}
                {isMobile}
              />
            {/if}
          </div>
          <div class="btns">
            <SettingsButton
              label={m.prof_cancel()}
              tone="ghost"
              {isMobile}
              onclick={() => {
                p.closeEmail();
                queueMicrotask(() => document.getElementById('st-b-email')?.focus());
              }}
            />
            <SettingsButton
              label={canMail ? m.prof_em_send() : m.prof_em_save()}
              tone="primary"
              icon={canMail ? 'ti-send' : 'ti-check'}
              busy={p.sending}
              busyLabel={canMail ? m.prof_sending() : m.prof_saving()}
              {isMobile}
              onclick={() => void p.sendLink()}
            />
          </div>
        {/if}
      {/snippet}
    </SettingsRow>
    <!-- User ID: fixed, unique; selects whole on click; Copy puts it on the clipboard -->
    <SettingsRow
      id="uid"
      variant="tok"
      last
      cap={m.prof_id()}
      label={me?.id ?? ''}
      labelStyle="mono"
      size={isMobile ? 13 : 14}
      weight={600}
      desc={m.prof_id_short()}
      tile={{ icon: 'ti-id' }}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          label={p.idCopied ? m.prof_id_copied() : m.prof_id_copy()}
          tone="tok"
          icon={p.idCopied ? 'ti-check' : 'ti-copy'}
          iconOnly
          {isMobile}
          onclick={() => void p.copyId()}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet manageUsers()}
  <SettingsButton label={m.prof_manage_users()} icon="ti-users" href={resolve('/hub/admin/users')} {isMobile} />
{/snippet}

{#snippet access()}
  <SettingsCard
    id="access"
    title={m.prof_role_title()}
    desc={m.prof_role_desc({ app })}
    tile={{ icon: 'ti-id-badge-2', bg: 'var(--sky)', fg: 'var(--sky-ink)' }}
    {isMobile}
  >
    <SettingsRow
      id="since"
      first
      label={m.prof_since()}
      val={since}
      valStyle="plain"
      tile={{ icon: 'ti-calendar' }}
      {isMobile}
    />
    <SettingsRow
      id="role"
      label={m.prof_role()}
      chips={[
        admin
          ? { label: m.prof_admin(), tone: 'acc', icon: 'ti-shield' }
          : { label: m.prof_user(), tone: 'quiet', icon: 'ti-user' },
      ]}
      desc={admin ? m.prof_admin_desc() : m.prof_user_desc()}
      tile={{ icon: admin ? 'ti-shield' : 'ti-user' }}
      stack={admin}
      controls={admin ? manageUsers : undefined}
      {isMobile}
    />
    <SettingsRow
      id="apps"
      label={m.prof_apps()}
      desc={admin ? m.prof_apps_admin() : m.prof_apps_user()}
      tile={{ icon: 'ti-grid-dots' }}
      {isMobile}
    >
      {#snippet extra()}
        <ul class="apps" aria-label={m.prof_apps()}>
          {#each pills as a, i (a.key)}
            <li>
              <span class="mark" aria-hidden="true" style:transform="rotate({tiltOf(i)}deg)">
                {#if a.logo}<AppIcon logo={a.logo} fill />{:else}<img src={a.icon} alt="" draggable="false" />{/if}
              </span>{a.name}
            </li>
          {/each}
        </ul>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet security()}
  <SettingsCard
    id="sign"
    title={m.prof_sec_title()}
    desc={m.prof_sec_desc()}
    tile={{ icon: 'ti-shield-lock', bg: 'var(--sage)', fg: 'var(--sage-ink)' }}
    {isMobile}
  >
    {#snippet head()}
      <SettingsButton
        label={m.prof_sec_go()}
        icon="ti-arrow-right"
        href={resolve('/hub/account/security')}
        {isMobile}
      />
    {/snippet}
    <div class="stats">
      <div class="verdict {tone}" role="status">
        <span class="vtile" aria-hidden="true">
          <Icon name={tone === 'ok' ? 'ti-shield-check' : tone === 'warn' ? 'ti-shield-plus' : 'ti-lifebuoy'} />
        </span>
        <div class="vtext">
          <span class="vt">
            {tone === 'ok' ? m.prof_sec_ok() : tone === 'warn' ? m.prof_sec_warn() : m.prof_sec_low()}
          </span>
          <span class="vx">
            {tone === 'ok' ? m.prof_sec_ok_text() : tone === 'warn' ? m.prof_sec_warn_text() : m.prof_sec_low_text()}
          </span>
        </div>
      </div>
      <ul class="facts">
        {#each stats as s (s.label)}
          <li>
            <a
              class="stat"
              href={resolve('/hub/account/security')}
              aria-label={`${s.label}: ${s.val}${s.ok ? '' : ` – ${m.prof_st_warn()}`} – ${m.prof_st_open()}`}
            >
              <span class="srow" aria-hidden="true">
                <span class="stile" class:bad={!s.ok} style:transform="rotate({s.rot}deg)"><Icon name={s.icon} /></span>
                <span class="sstate" class:bad={!s.ok}>
                  <Icon name={s.ok ? 'ti-circle-check' : 'ti-alert-circle'} /><span class="go">
                    <Icon name="ti-arrow-up-right" />
                  </span>
                </span>
              </span>
              <span class="stext" aria-hidden="true">
                <span class="slbl">{s.label}</span>
                <span class="sval">{s.val}</span>
              </span>
            </a>
          </li>
        {/each}
      </ul>
    </div>
  </SettingsCard>
{/snippet}

{#snippet exportRetry()}
  <SettingsButton
    label={m.prof_retry()}
    icon="ti-refresh"
    busy={dataExport?.reading}
    busyLabel={m.prof_retrying()}
    {isMobile}
    onclick={() => void dataExport?.read()}
  />
{/snippet}

{#snippet data()}
  {@const busy = dataExport?.busy ?? null}
  <SettingsCard
    id="data"
    title={m.prof_data_title()}
    desc={m.prof_data_desc({ app })}
    tile={{ icon: 'ti-database', bg: 'var(--lavender)', fg: 'var(--lavender-ink)' }}
    banner={copyFailed
      ? {
          tone: 'err',
          icon: 'ti-cloud-off',
          title: m.prof_export_load_failed(),
          text: m.prof_load_failed_text(),
          actions: exportRetry,
          spaced: 'none',
        }
      : null}
    {isMobile}
  >
    {#if dataCopy !== undefined}
      <!-- Two buttons beside the text would leave it hardly any room: when the copy is ready they stand under it -->
      <SettingsRow
        id="exp"
        first
        label={m.prof_export()}
        desc={exportDesc}
        chips={copyState === 'preparing'
          ? [{ label: m.prof_export_prep(), tone: 'acc', icon: 'ti-clock' }]
          : copyState === 'ready'
            ? [{ label: m.prof_export_ready(), tone: 'ok', icon: 'ti-circle-check' }]
            : []}
        tile={copyState === 'ready'
          ? { icon: 'ti-file-text', bg: 'var(--acc)', fg: 'var(--accink)', rotate: -6 }
          : { icon: copyState === 'preparing' ? 'ti-hourglass' : 'ti-download' }}
        stack={copyState === 'ready' ? 'always' : true}
        {isMobile}
      >
        {#snippet controls()}
          {#if copyState === 'preparing'}
            <SettingsButton
              label={m.prof_cancel()}
              tone="ghost"
              busy={busy === 'remove'}
              {isMobile}
              onclick={() => void dataExport?.remove()}
            />
          {:else if copyState === 'ready'}
            <SettingsButton
              label={m.prof_export_delete()}
              tone="ghost"
              busy={busy === 'remove'}
              disabled={busy === 'download'}
              {isMobile}
              onclick={() => void dataExport?.remove()}
            />
            <SettingsButton
              label={m.sec_download()}
              tone="primary"
              icon="ti-download"
              busy={busy === 'download'}
              disabled={busy === 'remove'}
              {isMobile}
              onclick={() => void dataExport?.download()}
            />
          {:else}
            <SettingsButton
              label={m.prof_export_request()}
              icon="ti-cloud-download"
              busy={busy === 'request'}
              {isMobile}
              onclick={() => void dataExport?.request()}
            />
          {/if}
        {/snippet}
      </SettingsRow>
    {:else if !copyFailed}
      <LoadingRow id="exp-load" icon="ti-download" {isMobile} />
    {/if}
  </SettingsCard>
{/snippet}

{#snippet del()}
  <SettingsCard
    id="del"
    title={m.prof_delete()}
    desc={m.prof_delete_card()}
    tile={{ icon: 'ti-trash', bg: 'var(--errfg)', fg: 'var(--surface)' }}
    danger
    banner={me?.sole_admin && admin
      ? { tone: 'info', icon: 'ti-shield', title: m.prof_only_title(), text: m.prof_only_text(), actions: onlyActions }
      : null}
    {isMobile}
  >
    <SettingsRow
      id="delr"
      first
      label={m.prof_delete_label({ app })}
      desc={m.prof_delete_desc()}
      tile={{ icon: 'ti-user-x', bg: 'var(--errsoft)', fg: 'var(--errfg)', shadow: 'none' }}
      stack
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          id="st-dlgo-delAcct"
          label={m.prof_delete()}
          tone="dsoft"
          icon="ti-trash"
          disabled={!!me?.sole_admin}
          {isMobile}
          onclick={() => p.askDelete()}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet onlyActions()}
  <SettingsButton
    label={m.prof_manage_users()}
    tone="ink"
    icon="ti-users"
    href={resolve('/hub/admin/users')}
    {isMobile}
  />
{/snippet}

<SettingsPage
  title={m.nav_profile()}
  lead={m.nav_profile_desc()}
  cards={slots}
  busy={p.status === 'loading' || p.retrying}
  {isMobile}
/>

<input
  bind:this={fileInput}
  class="file"
  type="file"
  accept="image/jpeg,image/png,image/webp"
  tabindex="-1"
  aria-hidden="true"
  onchange={(e) => {
    const file = e.currentTarget.files?.[0];
    if (file) void p.setPhoto(file);
  }}
/>

<style>
  .file {
    position: absolute;
    left: -9999px;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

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

  .msg {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 0 4px;
    color: var(--errfg);
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .msg :global(svg) {
    font-size: 16px;
    flex-shrink: 0;
    margin-top: 1px;
    stroke-width: 2.6;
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

  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    padding: 5px;
  }

  .sw {
    width: 38px;
    height: 38px;
    border-radius: 13px;
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
    transition: transform 220ms;
  }

  .sw.on {
    box-shadow:
      0 0 0 3px var(--surface2),
      0 0 0 5px var(--fg);
  }

  :global(.mobile) .sw.on {
    box-shadow:
      0 0 0 3px var(--surface),
      0 0 0 5px var(--fg);
  }

  @media (hover: hover) {
    .sw:hover {
      transform: scale(1.08);
    }
  }

  .apps {
    margin: 8px 0 2px;
    padding: 0;
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .apps li {
    height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px 0 5px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  :global(.mobile) .apps li {
    background: var(--surface2);
  }

  .mark {
    width: 26px;
    height: 26px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 9px;
  }

  /* The hub's logos lie flat in their box, as the apps' icons do */
  .mark :global(.app-icon) {
    box-shadow: none;
  }

  .mark img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .stats {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
  }

  :global(.mobile) .stats {
    padding: 10px;
  }

  .verdict {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px 14px 14px;
    border-radius: 20px;
    background: var(--accsoft);
  }

  .verdict.ok {
    background: color-mix(in oklab, var(--sage) 22%, var(--surface));
  }

  .vtile {
    width: 46px;
    height: 46px;
    flex-shrink: 0;
    border-radius: 16px;
    display: grid;
    place-items: center;
    background: var(--acc);
    color: var(--accink);
    font-size: 23px;
    transform: rotate(-6deg);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  .ok .vtile {
    background: var(--sage);
    color: var(--sage-ink);
  }

  .vtext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .vt {
    font-size: 15px;
    font-weight: 800;
    line-height: 1.35;
    text-wrap: balance;
  }

  .vx {
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .facts {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .facts li {
    min-width: 0;
    display: flex;
  }

  .stat {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px 14px 14px 16px;
    border-radius: 18px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
    color: var(--fg);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms;
  }

  :global(.mobile) .stat {
    background: var(--surface2);
  }

  .stat:hover {
    text-decoration: none;
  }

  @media (hover: hover) {
    .stat:hover {
      transform: translateY(-2px);
      box-shadow:
        0 0 0 1px var(--bdhi),
        var(--sh1);
    }

    .stat:hover .go {
      transform: translate(2px, -2px);
    }
  }

  .stat:active {
    transform: scale(0.98);
  }

  .srow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .stile {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 12px;
    display: grid;
    place-items: center;
    background: var(--sunken);
    color: var(--fg);
    font-size: 19px;
  }

  .stile.bad {
    background: var(--errsoft);
    color: var(--errfg);
  }

  .sstate {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--okfg);
    font-size: 18px;
  }

  .sstate.bad {
    color: var(--errfg);
  }

  .go {
    display: grid;
    color: var(--dim);
    font-size: 16px;
    transition: transform 220ms;
  }

  /* The value shows above its label, but the source has them in the order of the link's name ("label in name"). */
  .stext {
    min-width: 0;
    display: flex;
    flex-direction: column-reverse;
    gap: 2px;
  }

  .sval {
    font-size: 16px;
    font-weight: 800;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .slbl {
    font-size: 13px;
    font-weight: 700;
    line-height: 1.35;
    color: var(--mfg);
  }
</style>
