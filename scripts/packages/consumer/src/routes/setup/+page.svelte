<script lang="ts">
  import {
    api,
    appFetch,
    applyTheme,
    connectSettings,
    FieldMessage,
    network,
    NetworkError,
    NoConnection,
    Reconnect,
    settings,
    SetupShell,
    SetupSummary,
    shake,
    SUMMARY_DESK,
    SUMMARY_MOB,
    TextField,
    texts,
    themeOf,
    ui,
    type AppLogo,
    type Lang,
    type ModeName,
  } from '@roedy/ui';

  const logo: AppLogo = {
    key: 'board',
    plate: { base: '#8fb8de', ink: '#0d2438' },
    mark: [
      { layer: 'back', d: 'M18 6h24v26H18z' },
      { layer: 'front', d: 'M6 16h24v26H6z' },
    ],
  };

  const en = {
    step: ({ n }: { n: number }) => `Step ${n} of 2`,
    steps: 'Setup steps',
    back: 'Back',
    pair: 'Set up Roedy Board',
    pair_intro: 'Pair Board with Roedy Hub. The hub then looks after sign-in, users, and access.',
    code: 'Pairing code',
    code_hint: 'It’s valid for 15 minutes and works once.',
    show: 'Show pairing code',
    hide: 'Hide pairing code',
    next: 'Continue',
    review: 'All set?',
    review_intro: 'Review the details.',
    data: 'Database',
    by_app: 'Created by Roedy Board',
    finish: 'Finish setup',
    wrong_code: 'This code is wrong or has expired.',
    no_answer: 'Something went wrong.',
    offline: 'Check your internet connection. Setup continues as soon as you’re back online.',
  };
  const de: typeof en = {
    step: ({ n }) => `Schritt ${n} von 2`,
    steps: 'Ablauf der Einrichtung',
    back: 'Zurück',
    pair: 'Roedy Board einrichten',
    pair_intro: 'Koppeln Sie Board mit Roedy Hub. Der Hub kümmert sich dann um Anmeldung, Benutzer und Zugriff.',
    code: 'Kopplungscode',
    code_hint: 'Er gilt 15 Minuten und nur einmal.',
    show: 'Kopplungscode anzeigen',
    hide: 'Kopplungscode verbergen',
    next: 'Weiter',
    review: 'Alles bereit?',
    review_intro: 'Prüfen Sie die Angaben.',
    data: 'Datenbank',
    by_app: 'Von Roedy Board angelegt',
    finish: 'Einrichtung abschließen',
    wrong_code: 'Dieser Code ist falsch oder abgelaufen.',
    no_answer: 'Etwas ist schiefgelaufen.',
    offline: 'Prüfen Sie Ihre Internetverbindung. Die Einrichtung geht weiter, sobald die Verbindung wieder steht.',
  };
  const t = texts({ en, de });
  const heads = [en, de].flatMap((x) => [
    { title: x.pair, long: x.pair_intro },
    { title: x.review, long: x.review_intro },
  ]);

  // Language and colour scheme chosen here hold for this page, everything else as the app has connected it.
  const app = settings();
  let lang = $state<Lang>();
  let mode = $state<ModeName>();
  connectSettings({ ...app, lang: () => lang ?? app.lang(), mode: () => mode ?? app.mode() });
  $effect(() => () => connectSettings(app));
  $effect.pre(() => {
    document.documentElement.lang = lang ?? app.lang();
    applyTheme(document.documentElement, themeOf({ mode: mode ?? app.mode() }, ui.systemDark.current));
  });

  /** Whether the hub answers: that nobody is signed in and a server error are answers too. */
  const probe = (signal: AbortSignal) =>
    api('GET', 'session', undefined, { signal }).then(
      () => true,
      (error) => !(error instanceof NetworkError),
    );
  let box = $state<HTMLDivElement>();
  const net = new Reconnect({ probe, stayed: () => shake(box) });
  let gone = false;
  $effect(() => () => {
    gone = true;
    net.close();
  });

  let step = $state(1);
  let code = $state('');
  let busy = $state(false);
  /** What went wrong, not its text: that follows the language. */
  let failed = $state<'wrong_code' | 'no_answer'>();
  let field = $state<HTMLInputElement>();
  let paired = '';
  let moved = false;

  function go(to: number) {
    busy = false;
    failed = undefined;
    moved = true;
    step = to;
  }

  /**
   * To the app's own server, which pairs with the code (`POST /internal/v1/pair`) and stores what it gets. After a
   * success the page stays busy until what follows is there: the next step, or the app in place of the setup.
   */
  async function send(path: string, body?: object) {
    let done = false;
    busy = true;
    failed = undefined;
    try {
      const headers = { 'content-type': 'application/json' };
      const answer = await appFetch(path, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
      done = answer.ok;
      if (!done) failed = answer.status === 422 ? 'wrong_code' : 'no_answer';
    } catch {
      // The page has gone meanwhile: nobody would see "No connection", and nobody would close it again.
      if (gone) return false;
      // If the connection is lost, "No connection" says so, and the same can be sent again after it.
      if (network.offline) net.show();
      else failed = 'no_answer';
    }
    busy = done;
    return done;
  }

  async function pair() {
    // A code works once: back on this step, the same one is not sent again.
    if (code !== paired) {
      if (!(await send('setup/pair', { code }))) {
        // "No connection" keeps the focus, and gives it back.
        if (!net.open) field?.focus();
        return;
      }
      paired = code;
    }
    go(2);
  }

  async function finish() {
    // In place of the setup, so that the browser's "Back" does not lead into it again.
    if (await send('setup/finish')) location.replace('.');
  }

  const frame = $derived({
    logo,
    appName: 'Roedy Board',
    onlang: (to: Lang) => void (lang = to),
    onmode: (to: ModeName) => void (mode = to),
    bars: { n: step, total: 2, label: t.step({ n: step }) },
    overview: { label: t.steps(), items: [t.pair(), t.review()], current: step },
    heads,
    contentKey: failed,
    hidden: net.open,
    // After "Continue" and "Back" the focus goes to the new step's heading, which a screen reader then reads: once, and
    // if "No connection" lies over it, after that.
    reg: (key: 'heading' | 'card') => (el: HTMLElement) => {
      if (key !== 'heading' || !moved || net.open) return;
      moved = false;
      el.focus();
    },
  });
</script>

<svelte:head><title>{t.step({ n: step })} · Roedy Board</title></svelte:head>
<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

{#if step === 1}
  <SetupShell
    {...frame}
    title={t.pair()}
    intro={t.pair_intro()}
    primary={{ label: t.next(), busy, disabled: !code.trim() }}
    onsubmit={pair}
    onblocked={() => field?.focus()}
  >
    {#snippet fields()}
      <TextField
        id="setup-code"
        name="pairing-code"
        label={t.code()}
        icon="ti-key"
        mono
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autocomplete="off"
        readonly={busy}
        secret={{ show: t.show(), hide: t.hide() }}
        hint={t.code_hint()}
        error={failed && t[failed]()}
        value={code}
        oninput={(value) => {
          code = value;
          failed = undefined;
        }}
        bind:input={field}
      />
    {/snippet}
  </SetupShell>
{:else}
  <SetupShell
    {...frame}
    title={t.review()}
    intro={t.review_intro()}
    desk={SUMMARY_DESK}
    mob={SUMMARY_MOB}
    back={{ label: t.back(), onback: () => go(1) }}
    primary={{ label: t.finish(), icon: 'ti-check', busy, long: true }}
    onsubmit={finish}
  >
    {#snippet fields(look, level)}
      <SetupSummary
        rows={[
          { key: 'hub', icon: 'ti-plug-connected', label: 'Roedy Hub', value: location.host, onchange: () => go(1) },
          { key: 'data', icon: 'ti-database', label: t.data(), value: '/data', done: t.by_app() },
        ]}
        {look}
        {level}
        {busy}
      />
      {#if failed}<FieldMessage role="alert" text={t[failed]()} top={look.gapM} />{/if}
    {/snippet}
  </SetupShell>
{/if}
{#if net.open}<NoConnection {net} text={t.offline()} bind:box />{/if}
