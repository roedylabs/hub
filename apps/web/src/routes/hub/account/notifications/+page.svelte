<!--
  Settings › Notifications, in the layout of profile and security: the banner
  top left says what reaches you (or, while paused, with the bell off or only
  security left, the one step that changes it), then a card per part. Channels: the
  bell, the address the emails go to (test email, change address, how emails
  arrive; without a system mail it says that none go out, as does the banner
  with the bell off) and push on this device. Do not disturb: pause for a
  while, quiet hours. Then a table per source – the hub's Account and
  (administrators) Admin, each app with topics – with a check box per channel
  (bell, email, push), closed up on a small phone so that the topics keep
  their words whole; security is always on at the bell and by email. Last, the
  newest notices at the bell. Desktop: banner, Account, Admin and every other
  app on the left; channels, do not disturb, the apps in between and the
  recent notices on the right. Flows in `#lib/notification-settings.svelte.ts`
  (topics), `#lib/notifications-page.svelte.ts` (banner, pause, test email,
  recent), `#lib/push.svelte.ts` (this browser) and `prefs` (bell, digest,
  quiet hours, pause).

  Every change shows at once, "Saved" comes when the server has it; one that
  fails goes back and says so. What could not be loaded comes by itself once
  the connection is back.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack, type ComponentProps } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import {
    clockLabel,
    Icon,
    network,
    SettingsButton,
    SettingsCard,
    SettingsChoices,
    SettingsEmpty,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    SettingsSwitch,
    settings as uiSettings,
    ui,
    type IconName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { subscribe } from '../../../../frame/live.ts';
  import { BELL_MESSAGES } from '../../../../frame/messages.ts';
  import { sourceOf, when } from '../../../../frame/notifications.ts';
  import { LOGOS } from '#lib/brand.ts';
  import { hubAccess } from '#lib/hub-access.ts';
  import { whenInFront } from '#lib/in-front.ts';
  import type { Channel, NotificationSource, NotificationTopic } from '#lib/notification-settings.svelte.ts';
  import {
    countsOf,
    NotificationsPage,
    pauseEnd,
    pausedUntil,
    pauseText,
    toneOf,
    type BannerTone,
    type PauseFor,
  } from '#lib/notifications-page.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { push } from '#lib/push.svelte.ts';
  import { prefs, QUIET_FROM, QUIET_TO, type Settings } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  /** What the page loaded for the account it shows. */
  let p = $state.raw(new NotificationsPage());
  const topics = $derived(p.topics);
  const recent = $derived(p.recent.last);
  const test = $derived(p.test);
  let account: string | undefined;
  $effect(() => {
    const id = session.user?.id;
    if (!id || id === account) return;
    untrack(() => {
      // Another tab signed in a different account: nothing of the previous one stays.
      if (account) {
        p.dispose();
        p = new NotificationsPage();
        pauseOpen = false;
      }
      account = id;
      p.start();
    });
  });
  onMount(() => {
    const stopReturn = network.onReturn(() => p.reload());
    // A new count from the hub's live stream (shared with the bell; also on the phone, where no bell is mounted):
    // the newest notices again.
    // Every event, the first too: a stream the header opened before does not repeat its count for this page.
    const stopLive = subscribe(() => void p.recent.load());
    return () => {
      stopReturn();
      stopLive();
    };
  });
  onDestroy(() => p.dispose());

  const isMobile = $derived(ui.isMobile);
  const isSmallPhone = $derived(ui.isSmallPhone);
  const app = $derived(session.appName);
  const addr = $derived(session.user?.email ?? '');
  const v = $derived(prefs.values);
  const tz = $derived(prefs.timeZone);
  const h12 = $derived(uiSettings().timeFormat() === '12h');
  const hm = (t: string) => clockLabel(t, h12);

  // "Now", once a minute for the relative times and again when a pause runs out.
  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  const until = $derived(pausedUntil(v.pause_until, now));
  $effect(() => {
    if (until === null) return;
    const timer = setTimeout(() => (now = Date.now()), Math.min(until - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  });
  const paused = $derived(until === null ? '' : pauseText(until, now, tz));

  /** When the digest arrives: 07:00, or the end of quiet hours that still run then (the server's schedule). */
  const digestAt = $derived(v.quiet_hours && quietAt(v.quiet_from, v.quiet_to, '07:00') ? v.quiet_to : '07:00');
  /** The choices of a quiet-hour time; a stored one outside them (from before they were fixed) shows too, first. */
  function quietChoices(choices: readonly string[], now: string) {
    return [...(choices.includes(now) ? [] : [now]), ...choices].map((t) => ({ value: t, label: hm(t) }));
  }
  /** Whether `t` lies within quiet hours from `from` to `to` (also across midnight; the end belongs to them no more). */
  function quietAt(from: string, to: string, t: string): boolean {
    if (from === to) return false;
    return from < to ? from <= t && t < to : t >= from || t < to;
  }
  const bellOn = $derived(v.bell);
  const counts = $derived(countsOf(topics.sources, bellOn));
  const tone = $derived(toneOf(until !== null, bellOn, counts));

  /**
   * Push does not depend on the bell: with the bell off the banner names it when this browser or another device of the
   * account gets it. As long as the devices are unknown they do not rule push out.
   */
  const pushToo = $derived(counts.push > 0 && (push.status === 'active' || p.devices.value !== 0));

  let pauseOpen = $state(false);
  let pauseFor = $state<PauseFor>('1');
  /** The choice for how long is open; it goes with a pause, also one from another tab. */
  const choosing = $derived(pauseOpen && until === null);
  $effect(() => {
    if (until !== null) pauseOpen = false;
  });

  /**
   * Changes the account's settings: the page shows it at once, `text` once the server has it. A failure takes the change
   * back and is reported by the layout.
   */
  async function set(patch: Partial<Settings>, text = m.nt_saved(), icon?: IconName) {
    if (await prefs.save(patch)) ui.toasts.show(text, icon);
  }

  function pause() {
    now = Date.now();
    const end = pauseEnd(pauseFor, now, tz);
    pauseOpen = false;
    const text = m.nt_paused_title({ t: pauseText(end, now, tz) });
    void set({ pause_until: new Date(end).toISOString() }, text, 'ti-hourglass');
  }

  /** "Change address": the profile with its email form open. */
  function toAddress() {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved profile with `?change=email`
    void goto(`${resolve('/hub/account/profile')}?change=email`);
  }

  function resume() {
    void set({ pause_until: null }, m.nt_resumed(), 'ti-bell-ringing');
  }

  /**
   * "Open the bell": the header's; on the phone (no header) one only for this, gone once it closes or the page goes.
   * Closing it returns the focus to "Open the bell".
   */
  type Bell = HTMLElement & { show(opener?: HTMLElement): void; open: boolean };
  let pageBell: Bell | null = null;
  onDestroy(() => pageBell?.remove());
  function openBell(event: MouseEvent) {
    const opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
    const there = document.querySelector<Bell>('header roedy-notification-bell');
    if (there) {
      there.show(opener);
      return;
    }
    const bell = document.createElement('roedy-notification-bell') as Bell;
    bell.className = 'bell-only';
    bell.setAttribute('theme', ui.dark ? 'dark' : 'light');
    bell.setAttribute('lang', prefs.lang);
    bell.addEventListener('toggle', () => {
      if (bell.open) return;
      bell.remove();
      if (pageBell === bell) pageBell = null;
      passFocus('st-b-bell');
    });
    pageBell = bell;
    document.body.append(bell);
    bell.show(opener);
  }

  // ---- The focus ----

  /** The page is gone: a move of the focus that still waits is called off, and no other begins. */
  let gone = false;
  let callOff = () => {};
  onDestroy(() => {
    gone = true;
    callOff();
  });

  /** What had the focus is gone: `id` takes it, once nothing lies in front, unless the user moved on already. */
  function passFocus(id: string) {
    callOff();
    if (gone) return;
    callOff = whenInFront(() => {
      const at = document.activeElement;
      const next = document.getElementById(id);
      if (!next || (at && at !== document.body)) return;
      // A title takes the focus from a script only.
      if (next.tabIndex < 0) next.tabIndex = -1;
      next.focus({ preventScroll: id === 'st-h1' });
    });
  }

  /**
   * What takes the focus if `at`, which has it, goes: in its card what stands for it then, else the heading. `was`: what
   * the banner said.
   */
  function nextTo(at: Element, was: BannerTone): string {
    switch (at.closest<HTMLElement>('[data-key]')?.dataset.key) {
      case 'banner':
        return was === 'pause' ? 'st-b-pause' : was === 'off' ? 'st-b-bellsw' : 'st-g-nguard';
      case 'ch':
        return 'st-b-pushsw';
      case 'dnd':
        return at.id.startsWith('st-c-q') ? 'st-b-quietsw' : choosing ? `st-c-pdur-${pauseFor}` : 'st-b-pause';
      case 'rec':
        return 'st-b-bellsw';
      default:
        return 'st-h1';
    }
  }

  // A button that has done its part goes, with the focus on it; the same happens when a pause runs out, another tab
  // changes something or the failure card gives way to the page, also while "No connection" lies in front.
  let said: BannerTone = 'ok';
  $effect.pre(() => {
    void [topics.status, topics.sources, bellOn, choosing, v.quiet_hours, push.status];
    const was = said;
    said = tone;
    const at = document.activeElement;
    if (!at?.closest('[data-key], [aria-modal="true"]')) return;
    const next = untrack(() => nextTo(at, was));
    void tick().then(() => passFocus(next));
  });

  // ---- The tables ----

  const ADMIN_TOPICS = ['apps', 'updates', 'users'];
  const HUB_ICONS: Record<string, IconName> = {
    security: 'ti-shield-lock',
    apps: 'ti-plug',
    updates: 'ti-cloud-download',
    users: 'ti-user-plus',
  };
  /** In the recent notices, as at the bell. */
  const NOTICE_ICONS: Record<string, IconName> = {
    ...HUB_ICONS,
    security: 'ti-shield-check',
    updates: 'ti-download',
  };
  const COLS: { ch: Channel; label: () => string; icon: () => IconName }[] = [
    { ch: 'app', label: () => m.nt_col_bell(), icon: () => (bellOn ? 'ti-bell' : 'ti-bell-off') },
    { ch: 'email', label: () => m.nt_col_mail(), icon: () => 'ti-mail' },
    { ch: 'push', label: () => m.nt_col_push(), icon: () => 'ti-device-mobile' },
  ];

  interface Table {
    key: string;
    /** The app's slug; `null`: the hub. */
    slug: string | null;
    title: string;
    desc: string;
    tile: ComponentProps<typeof SettingsCard>['tile'];
    topics: NotificationTopic[];
    admin: boolean;
  }

  const hub = $derived(topics.sources.find((s) => s.app === null)?.topics ?? []);
  const apps = $derived(
    topics.sources.filter((s): s is NotificationSource & { app: NonNullable<NotificationSource['app']> } => !!s.app),
  );
  /** The hub's entries, named as in the app switcher. */
  const entries = $derived(new Map(hubAccess(session.isAdmin).map((e) => [e.app, e.name])));
  const tables = $derived.by((): Table[] => {
    const own = hub.filter((t) => !ADMIN_TOPICS.includes(t.id));
    const admin = hub.filter((t) => ADMIN_TOPICS.includes(t.id));
    return [
      {
        key: 'hub',
        slug: null,
        title: entries.get('account') ?? app,
        desc: m.nt_hub_desc(),
        tile: { logo: LOGOS.account },
        topics: own,
        admin: false,
      },
      ...(admin.length
        ? [
            {
              key: 'adm',
              slug: null,
              title: entries.get('admin') ?? app,
              desc: m.nt_admin_desc(),
              tile: { logo: LOGOS.admin },
              topics: admin,
              admin: true,
            },
          ]
        : []),
      ...apps.map((s): Table => ({
        key: `app-${s.app.slug}`,
        slug: s.app.slug,
        title: s.app.name,
        desc: m.nt_app_desc({ app: s.app.name }),
        tile: { icon: 'ti-apps', img: s.app.icon, bg: 'var(--surface)', fg: 'var(--mfg)' },
        topics: s.topics,
        admin: false,
      })),
    ];
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (topics.status === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    if (topics.status !== 'ready') return [];
    const [own, ...rest] = tables;
    const admin = rest.filter((t) => t.admin);
    const others = rest.filter((t) => !t.admin);
    const table = (t: Table, col: 'L' | 'R'): SettingsCardSlot => ({ key: t.key, col, card: tableCard, arg: t });
    const list: SettingsCardSlot[] = [
      { key: 'banner', col: 'L', card: banner },
      { key: 'ch', col: 'R', card: channels },
      { key: 'dnd', col: 'R', card: dnd },
    ];
    if (own) list.push(table(own, 'L'));
    for (const t of admin) list.push(table(t, 'L'));
    others.forEach((t, i) => list.push(table(t, i % 2 === 0 ? 'L' : 'R')));
    if (bellOn) list.push({ key: 'rec', col: 'R', card: recentCard });
    return list;
  });

  const BELL_T = $derived(BELL_MESSAGES[prefs.lang === 'de' ? 'de' : 'en']);

  /** With little room the long German word in it may break. */
  const failedTitle = $derived(ui.isTight ? m.nt_load_failed() : m.nt_load_failed().replaceAll('\u00AD', ''));
</script>

<!-- Another tab may have changed a topic's channels meanwhile. The account's settings follow it by themselves. -->
<svelte:document
  onvisibilitychange={() => {
    if (document.visibilityState === 'visible') topics.follow();
  }}
/>

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={failedTitle}
      titleId="st-err-title"
      text={topics.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={topics.retrying ? m.prof_retrying() : m.prof_retry()}
          icon="ti-refresh"
          busy={topics.retrying}
          {isMobile}
          onclick={() => topics.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet bannerFix()}
  {#if tone === 'pause'}
    <SettingsButton label={m.nt_resume()} tone="primary" icon="ti-bell-ringing" {isMobile} onclick={resume} />
  {:else if tone === 'off'}
    <SettingsButton
      label={m.nt_bell_on()}
      tone="primary"
      icon="ti-bell"
      {isMobile}
      onclick={() => void set({ bell: true }, m.nt_bell_on_done(), 'ti-bell-ringing')}
    />
  {:else if tone === 'min'}
    <SettingsButton
      label={m.nt_defaults()}
      tone="primary"
      icon="ti-restore"
      busy={topics.recommending}
      {isMobile}
      onclick={async () => {
        // The page shows the defaults at once; "restored" once the server saved every one.
        if (await topics.recommend()) ui.toasts.show(m.nt_defaults_done(), 'ti-restore');
      }}
    />
  {/if}
{/snippet}

{#snippet banner()}
  <SettingsCard id="nguard" bare {isMobile}>
    <SettingsHero
      id="nguard"
      eyebrowLogo={LOGOS.hub}
      eyebrow={m.nt_eyebrow({ app })}
      title={tone === 'ok'
        ? m.nt_ok_title()
        : tone === 'pause'
          ? m.nt_paused_title({ t: paused })
          : tone === 'off'
            ? m.nt_off_title()
            : m.nt_min_title()}
      text={tone === 'ok'
        ? !counts.others
          ? m.nt_ok_security()
          : counts.on === counts.total
            ? m.nt_ok_all({ t: counts.total })
            : m.nt_ok_some({ n: counts.on, t: counts.total })
        : tone === 'pause'
          ? m.nt_paused_text()
          : tone === 'off'
            ? session.systemMail
              ? pushToo
                ? m.nt_off_text_push({ addr })
                : m.nt_off_text({ addr })
              : pushToo
                ? m.nt_off_text_push_no_mail()
                : m.nt_off_text_no_mail()
            : m.nt_min_text()}
      tile={tone === 'ok'
        ? { icon: 'ti-bell-ringing', bg: 'var(--acc)', fg: 'var(--accink)' }
        : tone === 'pause'
          ? { icon: 'ti-hourglass', bg: 'var(--lavender)', fg: 'var(--lavender-ink)' }
          : { icon: tone === 'off' ? 'ti-bell-off' : 'ti-shield-lock', bg: 'var(--surface)', fg: 'var(--mfg)' }}
      badge={tone === 'ok'
        ? 'ti-check'
        : tone === 'pause'
          ? 'ti-moon'
          : tone === 'min'
            ? 'ti-bell-off'
            : session.systemMail
              ? 'ti-mail'
              : 'ti-mail-off'}
      facts={tone === 'ok'
        ? [
            { icon: 'ti-bell', label: m.nt_f_bell({ n: counts.bell }), fg: 'var(--deep)' },
            // Without a system mail none arrives by email.
            ...(session.systemMail
              ? [{ icon: 'ti-mail' as IconName, label: m.nt_f_mail({ n: counts.email }), fg: 'var(--deep)' }]
              : []),
            ...(counts.push
              ? [{ icon: 'ti-device-mobile' as IconName, label: m.nt_f_push({ n: counts.push }), fg: 'var(--deep)' }]
              : []),
            ...(v.quiet_hours
              ? [
                  {
                    icon: 'ti-moon' as IconName,
                    label: m.nt_f_quiet({ from: hm(v.quiet_from), to: hm(v.quiet_to) }),
                    fg: 'var(--deep)',
                  },
                ]
              : []),
          ]
        : []}
      status
      actions={tone === 'ok' || (tone === 'min' && !counts.restorable) ? undefined : bannerFix}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet channels()}
  <SettingsCard
    id="ch"
    title={m.nt_ch_title()}
    desc={m.nt_ch_desc()}
    tile={{ icon: 'ti-speakerphone', bg: 'var(--honey)', fg: 'var(--honey-ink)' }}
    pad="tiles"
    {isMobile}
  >
    <SettingsRow
      id="bellsw"
      variant="tok"
      first
      label={m.nt_bell()}
      desc={m.nt_bell_desc()}
      chips={bellOn && recent?.unread
        ? [
            {
              label: recent.unread === 1 ? m.nt_unread_one() : m.nt_unread_many({ n: recent.unread }),
              tone: 'acc',
              icon: 'ti-bell-ringing',
            },
          ]
        : []}
      tile={bellOn ? { icon: 'ti-bell' } : { icon: 'ti-bell-off', bg: 'var(--sunken)', fg: 'var(--mfg)', rotate: 0 }}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSwitch
          id="st-b-bellsw"
          on={bellOn}
          labelledby="st-l-bellsw"
          describedby="st-d-bellsw"
          onchange={() => void set({ bell: !bellOn })}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow
      id="mailch"
      variant="tok"
      cap={m.nt_mail_cap()}
      label={addr}
      size={15.5}
      desc={!session.systemMail ? m.nt_mail_desc_no_mail() : test.sent ? m.nt_test_desc() : m.nt_mail_desc()}
      chips={test.sent ? [{ label: m.nt_test_chip(), tone: 'ok', icon: 'ti-circle-check' }] : []}
      tile={{ icon: 'ti-mail' }}
      editorPad={isMobile ? '2px 14px 16px' : '0 16px 16px'}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          label={m.nt_test()}
          tone="tok"
          icon="ti-send"
          iconOnly
          disabled={!session.systemMail}
          busy={test.busy}
          busyLabel={m.nt_test_busy()}
          {isMobile}
          onclick={() => void test.send(addr)}
        />
        <SettingsButton label={m.nt_addr_edit()} tone="tok" icon="ti-pencil" iconOnly {isMobile} onclick={toAddress} />
      {/snippet}
      {#snippet editor()}
        <SettingsChoices
          id="st-c-digest"
          label={m.nt_digest_how()}
          value={v.email_digest}
          options={[
            { value: 'instant', label: m.nt_digest_instant() },
            { value: 'daily', label: m.nt_digest_daily({ t: hm(digestAt) }) },
            { value: 'weekly', label: m.nt_digest_weekly({ t: hm(digestAt) }) },
          ]}
          onchange={(k: string) => void set({ email_digest: k as Settings['email_digest'] })}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow
      id="pushch"
      variant="tok"
      last
      label={m.nt_push()}
      desc={{
        ask: m.nt_push_ask({ app }),
        busy: m.nt_push_ask({ app }),
        active: m.nt_push_on(),
        denied: m.nt_push_denied(),
        none: m.nt_push_none(),
        ios: m.nt_push_ios({ app }),
      }[push.status]}
      chips={push.status === 'denied' ? [{ label: m.nt_push_blocked(), tone: 'err', icon: 'ti-ban' }] : []}
      tile={push.status === 'active'
        ? { icon: 'ti-device-mobile-message' }
        : { icon: 'ti-device-mobile', bg: 'var(--sunken)', fg: 'var(--mfg)', rotate: 0 }}
      {isMobile}
    >
      {#snippet controls()}
        {#if push.status === 'active'}
          <SettingsButton
            label={m.nt_push_test()}
            tone="tok"
            icon="ti-send"
            iconOnly
            {isMobile}
            onclick={() => void push.test()}
          />
        {:else if push.status === 'denied'}
          <SettingsButton
            label={m.nt_push_retry()}
            tone="tok"
            icon="ti-refresh"
            iconOnly
            {isMobile}
            onclick={() => push.retry()}
          />
        {/if}
        <SettingsSwitch
          id="st-b-pushsw"
          on={push.status === 'active'}
          labelledby="st-l-pushch"
          describedby="st-d-pushch"
          disabled={push.status !== 'ask' && push.status !== 'active'}
          onchange={async () => {
            await (push.status === 'active' ? push.off() : push.request());
            // The account's devices as the hub holds them now.
            void p.devices.load();
          }}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<!-- One button for both, so that it keeps the focus. -->
{#snippet pauseButton()}
  <SettingsButton
    id="st-b-pause"
    label={paused ? m.nt_resume() : m.nt_pause_go()}
    tone="tok"
    icon={paused ? 'ti-bell-ringing' : 'ti-hourglass'}
    {isMobile}
    onclick={paused ? resume : () => (pauseOpen = true)}
  />
{/snippet}

{#snippet pauseChoices()}
  <SettingsChoices
    id="st-c-pdur"
    label={m.nt_pause_how()}
    value={pauseFor}
    options={[
      { value: '1', label: m.nt_pause_1() },
      { value: '3', label: m.nt_pause_3() },
      { value: 'tom', label: m.nt_pause_tom({ t: hm('08:00') }) },
    ]}
    onchange={(k: string) => (pauseFor = k as PauseFor)}
  />
  <div class="btns">
    <SettingsButton label={m.nt_cancel()} tone="ghost" {isMobile} onclick={() => (pauseOpen = false)} />
    <SettingsButton label={m.nt_pause_go()} tone="primary" icon="ti-hourglass" {isMobile} onclick={pause} />
  </div>
{/snippet}

{#snippet dnd()}
  <SettingsCard
    id="dnd"
    title={m.nt_dnd_title()}
    desc={m.nt_dnd_desc()}
    tile={{ icon: 'ti-moon', bg: 'var(--lavender)', fg: 'var(--lavender-ink)' }}
    pill={paused ? { label: m.nt_paused_chip(), icon: 'ti-hourglass' } : null}
    pad="tiles"
    {isMobile}
  >
    <SettingsRow
      id="pause"
      variant="tok"
      first
      label={paused ? m.nt_paused_title({ t: paused }) : m.nt_pause()}
      chips={paused ? [{ label: m.nt_paused_chip(), tone: 'acc', icon: 'ti-clock' }] : []}
      desc={paused ? m.nt_paused_desc() : m.nt_pause_desc()}
      tile={paused
        ? { icon: 'ti-hourglass', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)' }
        : { icon: 'ti-hourglass' }}
      stack
      controls={choosing ? undefined : pauseButton}
      editor={pauseChoices}
      editorOpen={choosing}
      {isMobile}
    />
    <SettingsRow
      id="quiet"
      variant="tok"
      last
      label={m.nt_quiet()}
      chips={v.quiet_hours ? [{ label: `${hm(v.quiet_from)} – ${hm(v.quiet_to)}`, tone: 'acc', icon: 'ti-moon' }] : []}
      desc={v.quiet_hours ? m.nt_quiet_on_desc({ to: hm(v.quiet_to) }) : m.nt_quiet_desc()}
      desc2={v.quiet_hours && v.quiet_weekend === 'day' ? m.nt_quiet_day_desc() : undefined}
      tile={{ icon: 'ti-moon' }}
      editorOpen={v.quiet_hours}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSwitch
          id="st-b-quietsw"
          on={v.quiet_hours}
          labelledby="st-l-quiet"
          describedby="st-d-quiet"
          onchange={() => void set({ quiet_hours: !v.quiet_hours })}
        />
      {/snippet}
      {#snippet editor()}
        <div class="hours">
          <SettingsChoices
            id="st-c-qfrom"
            label={m.nt_quiet_from()}
            value={v.quiet_from}
            options={quietChoices(QUIET_FROM, v.quiet_from)}
            onchange={(k: string) => void set({ quiet_from: k })}
          />
          <SettingsChoices
            id="st-c-qto"
            label={m.nt_quiet_to()}
            value={v.quiet_to}
            options={quietChoices(QUIET_TO, v.quiet_to)}
            onchange={(k: string) => void set({ quiet_to: k })}
          />
          <SettingsChoices
            id="st-c-qwe"
            label={m.nt_quiet_weekend()}
            value={v.quiet_weekend}
            options={[
              { value: 'night', label: m.nt_quiet_night() },
              { value: 'day', label: m.nt_quiet_day() },
            ]}
            onchange={(k: string) => void set({ quiet_weekend: k as Settings['quiet_weekend'] })}
          />
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet tableCard(t: Table)}
  {@const none = t.topics.length > 0 && t.topics.every((x) => x.locked.length === 0 && x.channels.length === 0)}
  <SettingsCard
    id={t.key}
    title={t.title}
    desc={t.desc}
    tile={t.tile}
    pill={none
      ? { label: m.nt_app_off(), icon: 'ti-bell-off', bg: 'var(--sunken)', fg: 'var(--mfg)' }
      : t.admin
        ? { label: m.nt_admin_pill(), icon: 'ti-shield', bg: 'var(--sunken)', fg: 'var(--mfg)' }
        : null}
    {isMobile}
  >
    <div class="mxhead" class:mob={isMobile} class:small={isSmallPhone} aria-hidden="true">
      {#each COLS as c (c.ch)}
        <span class="mxcol"><Icon name={c.icon()} />{c.label()}</span>
      {/each}
    </div>
    {#each t.topics as topic, i (topic.id)}
      {@const locked = topic.locked.length > 0}
      {@const icon = t.slug === null ? HUB_ICONS[topic.id] : undefined}
      <SettingsRow
        id="{t.key}-{topic.id}"
        first={i === 0}
        label={topic.name}
        desc={topic.description ?? undefined}
        size={14.5}
        chips={locked ? [{ label: m.nt_always(), tone: 'quiet', icon: 'ti-lock' }] : []}
        tile={!isMobile && icon
          ? {
              icon,
              size: 38,
              radius: 13,
              bg: locked ? 'var(--sunken)' : 'var(--surface)',
              fg: locked ? 'var(--mfg)' : 'var(--fg)',
              shadow: locked ? 'none' : 'var(--sh1)',
            }
          : null}
        stack="never"
        {isMobile}
      >
        {#snippet controls()}
          <div
            class="cells"
            class:mob={isMobile}
            class:small={isSmallPhone}
            role="group"
            aria-labelledby="st-l-{t.key}-{topic.id}"
          >
            {#each COLS as c (c.ch)}
              {@const lock = topic.locked.includes(c.ch)}
              {@const dis = lock || (c.ch === 'app' && !bellOn)}
              {@const on = lock ? !(c.ch === 'app' && !bellOn) : topic.channels.includes(c.ch)}
              <span class="cell">
                <button
                  type="button"
                  class="chk"
                  class:on
                  class:dis
                  role="checkbox"
                  aria-checked={on}
                  aria-disabled={dis}
                  aria-label={m.nt_cell({ channel: c.label(), topic: topic.name })}
                  title={lock ? m.nt_locked() : undefined}
                  onclick={() => {
                    if (dis) return;
                    // The box changes at once; "Saved" once the server has it (a failure reports itself).
                    void topics.toggle(t.slug, topic, c.ch).then((saved) => {
                      if (saved) ui.toasts.show(m.nt_saved());
                    });
                  }}
                >
                  <span class="box" aria-hidden="true"><Icon name={lock ? 'ti-lock' : 'ti-check'} /></span>
                </button>
              </span>
            {/each}
          </div>
        {/snippet}
      </SettingsRow>
    {/each}
  </SettingsCard>
{/snippet}

{#snippet recentCard()}
  <SettingsCard
    id="rec"
    title={m.nt_recent()}
    desc={m.nt_recent_desc()}
    tile={{ icon: 'ti-history', bg: 'var(--rose)', fg: 'var(--rose-ink)' }}
    {isMobile}
  >
    {#snippet head()}
      <SettingsButton
        id="st-b-bell"
        label={m.nt_recent_open()}
        tone="quiet"
        icon="ti-bell"
        {isMobile}
        onclick={openBell}
      />
    {/snippet}
    {#each recent?.items ?? [] as n, i (n.id)}
      <SettingsRow
        id="rec-{n.id}"
        first={i === 0}
        minHeight={isMobile ? 62 : 58}
        tile={n.app
          ? {
              icon: 'ti-apps',
              img: n.app.icon ?? undefined,
              size: 38,
              radius: 13,
              // An app's icon lies flat, on its own plate.
              ...(n.app.icon ? { bg: 'transparent', shadow: 'none' } : { bg: 'var(--surface)' }),
              fg: 'var(--mfg)',
              rotate: [-6, 5, -3, 6][i % 4],
            }
          : {
              icon: NOTICE_ICONS[n.topic] ?? 'ti-bell',
              size: 38,
              radius: 13,
              bg: 'var(--lavender)',
              fg: 'var(--lavender-ink)',
              shadow: 'inset 0 -3px 0 rgba(0,0,0,.08)',
              rotate: [-6, 5, -3, 6][i % 4],
            }}
        label={n.title}
        size={14.5}
        weight={n.read ? 700 : 800}
        chips={n.read ? [] : [{ label: m.nt_recent_new(), tone: 'acc', icon: 'ti-sparkles' }]}
        desc={[sourceOf(n, BELL_T) || app, n.body].filter(Boolean).join(' · ')}
        val={when(n.createdAt, now, BELL_T, prefs.lang === 'de' ? 'de' : 'en')}
        {isMobile}
      />
    {:else}
      <!-- "No notices" only after an answer; a failed read says so, "Open the bell" stays. -->
      {#if recent}
        <SettingsRow
          id="recnone"
          first
          label={m.nt_recent_none()}
          desc={m.nt_recent_none_desc()}
          tile={{ icon: 'ti-bell-check' }}
          {isMobile}
        />
      {:else if p.recent.status === 'failed'}
        <SettingsRow
          id="recfailed"
          first
          label={m.nt_recent_failed()}
          desc={m.nt_recent_failed_desc()}
          tile={{ icon: 'ti-cloud-off' }}
          {isMobile}
        />
      {/if}
    {/each}
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_notifications()}
  lead={m.nav_notifications_desc()}
  cards={slots}
  loading={topics.status === 'loading'}
  {isMobile}
/>

<style>
  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .hours {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .mxhead {
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    gap: 4px;
    padding: 4px 16px 0;
  }

  .mxhead.mob {
    gap: 2px;
    padding: 12px 14px 0;
  }

  .mxcol {
    width: 56px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    font-size: 12.5px;
    font-weight: 800;
    color: var(--mfg);
  }

  .mxhead.mob .mxcol {
    width: 48px;
  }

  /* A small phone: the check boxes close up (each still 44 px to tap), so that the topics keep their words whole */
  .mxhead.small {
    gap: 0;
  }

  .mxhead.small .mxcol {
    width: 44px;
  }

  .mxcol :global(svg) {
    font-size: 18px;
  }

  .cells {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
    display: flex;
    gap: 4px;
  }

  .cells.mob {
    gap: 2px;
  }

  .cell {
    width: 56px;
    display: grid;
    place-items: center;
  }

  .cells.mob .cell {
    width: 48px;
  }

  .cells.small {
    gap: 0;
  }

  .cells.small .cell {
    width: 44px;
  }

  .chk {
    width: 44px;
    height: 44px;
    border-radius: 14px;
    display: grid;
    place-items: center;
    cursor: pointer;
    transition: background-color 160ms;
  }

  .chk.dis {
    cursor: default;
  }

  :global([data-input='mouse']) .chk:not(.dis):hover {
    background: var(--hov);
  }

  .chk:not(.dis):active > .box {
    transform: scale(0.9);
  }

  .box {
    width: 24px;
    height: 24px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: transparent;
    color: var(--accink);
    box-shadow: inset 0 0 0 2px var(--bdcheck);
    font-size: 16px;
    transition:
      background-color 200ms,
      box-shadow 200ms,
      opacity 220ms,
      transform 160ms;
  }

  .box :global(svg) {
    opacity: 0;
    transition: opacity 160ms;
  }

  .chk.on .box {
    background: var(--acc);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  .chk.on .box :global(svg) {
    opacity: 1;
  }

  .chk.dis .box {
    opacity: 0.4;
  }

  .chk.dis.on .box {
    opacity: 0.66;
  }

  /* The phone's bell only for its sheet: the button hidden from everyone. It keeps its place, where the panel lies once
     the phone is turned on its side. */
  :global(roedy-notification-bell.bell-only) {
    position: fixed;
    top: 8px;
    right: 12px;
  }

  :global(roedy-notification-bell.bell-only::part(button)) {
    visibility: hidden;
  }
</style>
