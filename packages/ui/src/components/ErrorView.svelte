<!--
  Error page in the look of the sign-in (canvas "Error pages", boards
  `fehler-nicht-gefunden` and `fehler-gateway`): 404, 403, 500, the gateway's
  502, 503 and 504, maintenance and offline from `ERRS`. Desktop: the
  sign-in's card in the middle of the empty canvas with the deck tilted behind
  it, its top row with the brand and the error's kicker. Under it the tile
  (the error's icon, tilted like the logo: rose for what went wrong, the
  accent for what is on purpose; a waiting one bobs gently), the heading, the
  text and the administrators' note (maintenance mode); the main action as a
  pill – "Try again" (500, 502, 503, 504, maintenance: spins and
  shows "Loading", then `retry`, by default a reload, which keeps it until
  the new page is there), otherwise "Go to overview" – and a second one as
  a quiet link: "Go to overview" (or "Sign out") beside "Try again",
  otherwise "Back". "Contact support" only with a support address. Mobile
  (`ui.isMobile`): brand and kicker in a bar on top, the card as the panel,
  the main action in a bar at the bottom. No buttons for language and theme,
  no notice bar of its own (the hub's layout puts the frame's notice bar above
  it). The brand is the hub's: its logo (`AppIcon`) and the name the page
  passes. The heading gets the focus on entering; crossing the phone's
  width keeps it where it was (the heading, an action, the support link).

  Offline (the server does not answer as the app starts): in place of the
  tile a scene – this device, the broken line, the server –, under the text
  a status panel with the time until the next attempt and a bar that runs
  empty towards it, and "Try now" as the only action. The page tries again
  by itself after 5 s, 10 s, 20 s, then every 30 s (`Reconnect`), "Try now"
  and the browser's `online` event at once. An attempt (`retry`) shows
  "Checking the connection …" for at least 1.2 s – the line runs in the
  accent, the chip in its gap spins, the bar sweeps – and the first answer
  opens the app, or the error page it answered with. A "Try now" without an
  answer shakes the card and tells the screen reader when the next attempt
  comes; the countdown itself is never announced. "Try now" gets the focus
  on entering and names the heading and the text as its description.

  Inside a layout's `main` (the settings' frame: "Access denied") only the
  card's content, centred, the kicker above the tile: the frame has its own
  brand and bars.

  "Go to overview" leads to the home page with a full page load (the address
  may be an app's behind the gateway), the layout sends guests from there to
  the sign-in; "Back" goes to the previous page, without one home.

  Taken over from Roedy Mail (`apps/web/src/lib/components/ErrorView.svelte`)
  without the developer log and "Copy details"; the look is the hub's
  sign-in's.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { scrollbar } from '../actions/scrollbar.ts';
  import AppIcon from './AppIcon.svelte';
  import Icon from './Icon.svelte';
  import { ERRS, type ErrorCode, type ErrorPage } from '../errors.ts';
  import type { IconName } from '../icons.ts';
  import { rootTag } from '../landmark.ts';
  import { texts } from '../i18n.ts';
  import { Reconnect } from '../no-connection.svelte.ts';
  import { ui } from '../state/ui.svelte.ts';
  import { waitText } from '../wait.ts';

  const t = texts({
    en: {
      back: 'Back',
      checking: 'Checking the connection …',
      doc_title: ({ title, app }: { title: string; app: string }) => `${title} – ${app}`,
      home: 'Go to overview',
      mail_subject: ({ kicker, app }: { kicker: string; app: string }) => `${kicker} in ${app}`,
      next: ({ time }: { time: string }) => `Trying again in ${time}`,
      retry: 'Try again',
      retrying: 'Loading',
      sign_out: 'Sign out',
      support: 'Contact support',
      support_question: 'Still having trouble?',
      try_now: 'Try now',
    },
    de: {
      back: 'Zurück',
      checking: 'Verbindung wird geprüft …',
      doc_title: ({ title, app }) => `${title} – ${app}`,
      home: 'Zur Übersicht',
      mail_subject: ({ kicker, app }) => `${kicker} in ${app}`,
      next: ({ time }) => `Neuer Versuch in ${time}`,
      retry: 'Erneut versuchen',
      retrying: 'Wird geladen',
      sign_out: 'Abmelden',
      support: 'Support kontaktieren',
      support_question: 'Besteht das Problem weiter?',
      try_now: 'Jetzt versuchen',
    },
  });

  interface Props {
    code: ErrorCode;
    /** The name beside the hub's logo in the brand, also in the document title and the support mail's subject. */
    appName: string;
    /** Address for "Contact support"; without one the page does not offer it. */
    support?: string | null;
    /**
     * "Try again": runs until the promise is fulfilled; without it the page reloads. Offline an attempt, also one by
     * itself (`signal` ends it when it hangs or the page goes, and an answer after that counts no more): `false` when
     * the server did not answer this time either, and the page waits for the next; without it an attempt asks for the
     * page's own address and reloads once that answers.
     */
    retry?: (signal?: AbortSignal) => unknown;
    /** A notice of the administrators below the text, such as the maintenance notice. */
    note?: string | null;
    /** "Sign out" in place of "Go to overview". */
    signOut?: () => unknown;
  }

  let { code, appName, support = null, retry, note = null, signOut }: Props = $props();

  // Main landmark when the layout does not put one around the page; inside one only the card's content.
  const tag = rootTag();
  const framed = $derived(tag() === 'div');
  const mobile = $derived(ui.isMobile);

  /** Minimum duration of "Loading" (at most 500 ms without animations). */
  const RETRY_MS = 900;

  let busy = $state(false);
  let heading: HTMLElement | undefined = $state();

  const page = $derived<ErrorPage>(ERRS[code]);
  const kicker = $derived(page.kicker());
  const mail = $derived(
    `mailto:${support ?? ''}?subject=${encodeURIComponent(t.mail_subject({ kicker, app: appName }))}`,
  );

  /** The second action: a quiet link under the main one. */
  const second = $derived<{ icon: IconName; label: string; run: () => void }>(
    page.retry
      ? signOut
        ? { icon: 'ti-logout', label: t.sign_out(), run: () => void signOut?.() }
        : { icon: 'ti-home', label: t.home(), run: home }
      : { icon: 'ti-arrow-left', label: t.back(), run: back },
  );

  /** Full page load: the home page may be another app's error page's address too. */
  function home() {
    location.assign('/');
  }

  /** To the previous page; without one (link opened directly) to the overview instead of leaving the hub. */
  function back() {
    if (ui.canGoBack()) history.back();
    else home();
  }

  /** "Loading", then `retry`; without one the page loads again, and "Loading" stays until the new one is there. */
  async function run() {
    if (busy) return;
    busy = true;
    await new Promise((done) => setTimeout(done, ui.motion ? RETRY_MS : Math.min(RETRY_MS, 500)));
    if (!retry) {
      location.reload();
      return;
    }
    try {
      await retry();
    } finally {
      busy = false;
    }
  }

  // ---- Offline: the page tries again by itself ----

  const uid = $props.id();
  const offline = $derived(code === 'offline');
  /** An attempt got an answer: "Checking …" stays until the page that opens takes this one's place. */
  let leaving = $state(false);
  /** What the screen reader hears once a "Try now" got no answer: when the next attempt comes. */
  let said = $state('');

  /**
   * An attempt: `retry`, or the page's own address, which reloads the page once it answers. An answer after the attempt
   * ended (it hung, or the page went) changes nothing.
   */
  async function probe(signal: AbortSignal): Promise<boolean> {
    if (!retry) {
      await fetch(location.href, { method: 'HEAD', cache: 'no-store', signal });
      if (signal.aborted) return false;
      location.reload();
    } else if ((await retry(signal)) === false || signal.aborted) return false;
    leaving = true;
    return true;
  }

  /** "Try now" got no answer: the card shakes (Web Animations, so not without motion) and the next wait is said. */
  function stayed() {
    said = t.next({ time: waitText(net.total) });
    if (!ui.motion) return;
    root
      ?.querySelector(framed ? '.inner' : '.card')
      ?.animate?.(
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-10px)' },
          { transform: 'translateX(8px)' },
          { transform: 'translateX(-5px)' },
          { transform: 'translateX(3px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 460, easing: 'ease-out' },
      );
  }

  const net = new Reconnect({ probe, stayed });
  const checking = $derived(net.busy || leaving);
  /** The status panel: while an attempt runs "Checking …", otherwise the time until the next one. */
  const status = $derived(checking ? t.checking() : t.next({ time: waitText(Math.max(1, net.left)) }));
  /** Its bar runs empty towards the next attempt; while one runs it sweeps. */
  const barW = $derived(
    checking ? '34%' : `${((100 * Math.min(net.left, net.total)) / Math.max(1, net.total)).toFixed(2)}%`,
  );
  const barTr = $derived(checking || net.left >= net.total || !ui.motion ? 'none' : 'width 1s linear');

  // The countdown starts with the page and ends when another page takes its place (an attempt's answer was an error).
  $effect.pre(() => {
    if (!offline) return;
    untrack(() => {
      leaving = false;
      net.show();
    });
    return () => net.close();
  });

  /** "Try now": an attempt at once, unless one is running. */
  function tryNow() {
    if (checking) return;
    said = '';
    void net.attempt(true);
  }

  // The focus on entering, and when another error takes the page's place: "Try now" offline, otherwise the heading
  // (desktop without scrolling).
  $effect(() => {
    void code;
    untrack(() => {
      if (offline) root?.querySelector<HTMLElement>('[data-focus="primary"]')?.focus({ preventScroll: true });
      else heading?.focus(mobile ? undefined : { preventScroll: true });
    });
  });

  /**
   * Crossing the phone's width builds the card anew and moves the main action between the card and the bottom bar:
   * what had the focus there (`data-focus`: the heading, an action, the support link) hands it on to its counterpart.
   */
  let root: HTMLElement | undefined = $state();
  let handOver: { from: Element; key: string } | null = null;
  $effect.pre(() => {
    void mobile;
    // Before the switch, while the element is still there.
    const from = document.activeElement;
    const key = from instanceof HTMLElement && untrack(() => root)?.contains(from) ? from.dataset.focus : undefined;
    handOver = from && key ? { from, key } : null;
  });
  $effect(() => {
    void mobile;
    // After it, if the element is gone.
    const pending = handOver;
    handOver = null;
    if (!pending || pending.from.isConnected) return;
    const twin = untrack(() => root)?.querySelector<HTMLElement>(`[data-focus="${pending.key}"]`);
    twin?.focus();
  });

  // Hover styles only while a mouse is in use (the last pointer), so a tapped button does not stay lifted.
  const finePointer = (): 'mouse' | 'touch' => {
    try {
      return matchMedia('(hover: hover) and (pointer: fine)').matches ? 'mouse' : 'touch';
    } catch {
      return 'mouse';
    }
  };
  let input = $state<'mouse' | 'touch'>(finePointer());
  function onPointer(e: PointerEvent) {
    const kind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    if (kind !== input) input = kind;
  }
</script>

<svelte:head>
  <title>{t.doc_title({ title: page.title(), app: appName })}</title>
</svelte:head>

<svelte:window onpointerdown={onPointer} onpointerover={onPointer} ononline={() => void net.attempt()} />

{#snippet brand(top: boolean)}
  <div class="brand" class:top>
    <span class="logo"><AppIcon app="hub" fill /></span>
    <span class="name">{appName}</span>
  </div>
{/snippet}

{#snippet chip(top: boolean)}
  <span class="kicker" class:top>{kicker}</span>
{/snippet}

<!-- The main action: in the card, or in the phone's bottom bar (`bar`) -->
{#snippet primary(bar: boolean)}
  {#if offline}
    <!-- "Try now", its icon first; while an attempt runs the icon spins beside "Checking …" and the button rests -->
    <button
      type="button"
      class="pill now"
      class:bar
      data-focus="primary"
      aria-disabled={checking ? 'true' : 'false'}
      aria-busy={checking ? 'true' : 'false'}
      aria-describedby="{uid}-title {uid}-text"
      onclick={tryNow}
    >
      {#if checking}
        <span class="bi turn"><Icon name="ti-loader-2" /></span><span class="ell">{t.checking()}</span>
      {:else}
        <span class="bi"><Icon name="ti-refresh" /></span><span class="ell">{t.try_now()}</span>
      {/if}
    </button>
  {:else if page.retry}
    <button
      type="button"
      class="pill"
      class:bar
      data-focus="primary"
      aria-disabled={busy ? 'true' : 'false'}
      aria-busy={busy ? 'true' : 'false'}
      onclick={() => void run()}
    >
      {#if busy}
        <span class="spin"><Icon name="ti-loader-2" /></span><span class="ell">{t.retrying()}</span>
      {:else}
        <span class="ell">{t.retry()}</span><span class="bi"><Icon name="ti-refresh" /></span>
      {/if}
    </button>
  {:else}
    <button type="button" class="pill" class:bar data-focus="primary" onclick={home}>
      <span class="ell">{t.home()}</span><span class="bi"><Icon name="ti-home" /></span>
    </button>
  {/if}
{/snippet}

<!--
  Offline in place of the tile: this device (accent, tilted like the logo) – the broken line with the rose plug chip in
  its gap – the server (card-coloured, tilted the other way). While an attempt runs the line runs in the accent towards
  the server and the chip spins
-->
{#snippet scene()}
  <div class="scene" class:checking aria-hidden="true">
    <span class="line"><span class="dash"></span><span class="dash far"></span></span>
    <span class="end here"><Icon name="ti-device-desktop" /></span>
    <span class="gap"><span class="gap-icon"><Icon name={checking ? 'ti-loader-2' : page.icon} /></span></span>
    <span class="end there"><Icon name="ti-server" /></span>
  </div>
{/snippet}

{#snippet body()}
  <div class="body">
    {#if framed}{@render chip(false)}{/if}
    {#if offline}
      {@render scene()}
    {:else}
      <div class="hero">
        <span class="float" class:on={page.float}>
          <span class="tile" class:acc={page.tone === 'acc'} aria-hidden="true"><Icon name={page.icon} /></span>
        </span>
      </div>
    {/if}
    <h1 id="{uid}-title" tabindex="-1" bind:this={heading} data-focus="heading">{page.title()}</h1>
    <p class="text" id="{uid}-text">{page.text(appName)}</p>
    {#if note}<p class="note">{note}</p>{/if}
    {#if offline}
      <!-- What happens next, and a bar that runs empty towards the next attempt; no live region: it changes every second -->
      <div class="status">
        <span class="status-line">
          <span class="si"><Icon name={checking ? 'ti-refresh' : 'ti-clock'} /></span><span>{status}</span>
        </span>
        <span class="track" aria-hidden="true">
          <span class="track-fill" class:sweep={checking} style:width={barW} style:transition={barTr}></span>
        </span>
      </div>
      <p class="sr-only" role="status">{said}</p>
      {#if framed || !mobile}<div class="actions net">{@render primary(false)}</div>{/if}
    {:else}
      {#if framed || !mobile}<div class="actions">{@render primary(false)}</div>{/if}
      <div class="second">
        <button type="button" class="link" data-focus="second" onclick={second.run}>
          <span class="bi"><Icon name={second.icon} /></span><span>{second.label}</span>
        </button>
      </div>
      {#if support}
        <p class="support">
          {t.support_question()}
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mailto: to the support address -->
          <a href={mail} data-focus="support">{t.support()}</a>
        </p>
      {/if}
    {/if}
  </div>
{/snippet}

{#if framed}
  <div class="error framed" class:mobile data-input={input} bind:this={root}>
    <div class="inner">{@render body()}</div>
  </div>
{:else}
  <div
    class="error page"
    class:mobile
    class:no-scrollbar={!mobile}
    data-input={input}
    bind:this={root}
    {@attach !mobile && scrollbar}
  >
    {#if mobile}
      <header class="topbar">{@render brand(true)}{@render chip(true)}</header>
    {/if}
    <main>
      {#if mobile}
        <div class="card">{@render body()}</div>
      {:else}
        <!-- The deck: a card in the accent's soft tone tilted behind the card, as large as it; it swings in once -->
        <div class="deck-wrap">
          <div class="deck" aria-hidden="true"></div>
          <div class="card">
            <div class="brand-row">{@render brand(false)}{@render chip(false)}</div>
            {@render body()}
          </div>
        </div>
      {/if}
    </main>
    {#if mobile}<div class="bottom">{@render primary(true)}</div>{/if}
  </div>
{/if}

<style>
  /* The page: as high as the window inside its insets; on the desktop it scrolls as a whole, on the phone the card.
     In a flex column – the hub's layout, with the notice bar above it – only what the bar leaves of the window */
  .page {
    position: relative;
    height: calc(100dvh - var(--sat, 0px) - var(--sab, 0px));
    flex: 1 1 0;
    min-height: 0;
    min-width: 320px;
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
    background: var(--cnv);
    color: var(--fg);
    font-size: 15px;
    -webkit-font-smoothing: antialiased;
    transition:
      background-color 300ms,
      color 300ms;
  }

  .page.mobile {
    overflow: hidden;
  }

  /* Touch: no tap highlight box (the pressed state replaces it), no double-tap zoom delay, no callout on long press */
  .error,
  .error :global(*) {
    -webkit-tap-highlight-color: transparent;
  }

  .error :global(:is(a, button)) {
    touch-action: manipulation;
    -webkit-touch-callout: none;
  }

  /* Mobile: brand and kicker in a bar on top */
  .topbar {
    flex-shrink: 0;
    min-height: 64px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 16px 0 10px;
  }

  .brand {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 11px;
  }

  .brand.top {
    gap: 12px;
    padding-left: 6px;
  }

  .logo {
    overflow: hidden;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 13px;
    display: grid;
    place-items: center;
    box-shadow: var(--sh-edge), var(--sh1);
    transform: rotate(-4deg);
  }

  .brand.top .logo {
    width: 40px;
    height: 40px;
    border-radius: 14px;
  }

  .name {
    min-width: 0;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brand.top .name {
    font-size: 21px;
  }

  /* The error's kicker where the sign-in's card has its step bars */
  .kicker {
    flex-shrink: 0;
    align-self: flex-start;
    height: 30px;
    padding: 0 13px;
    border-radius: 9999px;
    background: var(--surface2);
    display: grid;
    place-items: center;
    font-family: var(--font-mono);
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1;
    color: var(--mfg);
    white-space: nowrap;
    transition: background-color 300ms;
  }

  .brand-row .kicker,
  .kicker.top {
    align-self: center;
  }

  .kicker.top {
    background: var(--surface);
  }

  main {
    flex: 1 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 48px 24px;
  }

  .mobile main {
    flex: 1;
    min-height: 0;
    align-items: stretch;
    padding: 0 10px;
  }

  /* The deck and the card in one box as wide as the card: the deck takes the card's size */
  .deck-wrap {
    position: relative;
    width: 100%;
    max-width: 452px;
    display: flex;
    flex-direction: column;
  }

  .deck {
    position: absolute;
    inset: 0;
    border-radius: 34px;
    background: color-mix(in oklab, var(--acc) 30%, var(--surface));
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh2);
    transform: rotate(3.5deg) translate(10px, 6px);
    animation: evDeck 700ms cubic-bezier(0.2, 1.2, 0.3, 1);
    transition: background-color 300ms;
  }

  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 30px 36px 36px;
    border-radius: 34px;
    background: var(--surface);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    transition:
      background-color 300ms,
      box-shadow 300ms;
  }

  /* The phone: the card is the panel; it scrolls, its content in the middle */
  .mobile .card {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    justify-content: safe center;
    overflow-y: auto;
    scrollbar-width: none;
    padding: 26px 22px 24px;
    border-radius: 30px;
    box-shadow: none;
  }

  .mobile .card::-webkit-scrollbar {
    display: none;
  }

  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
  }

  .body {
    position: relative;
    display: flex;
    flex-direction: column;
    animation: evPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .hero,
  .scene {
    margin-top: 26px;
    display: flex;
  }

  .mobile .card .hero,
  .mobile .card .scene {
    margin-top: 0;
  }

  .framed .hero,
  .framed .scene {
    margin-top: 22px;
  }

  /* Offline: this device – the broken line – the server */
  .scene {
    position: relative;
    width: 100%;
    max-width: 264px;
    height: 76px;
    align-items: center;
    justify-content: space-between;
  }

  .line {
    position: absolute;
    left: 64px;
    right: 64px;
    top: 50%;
    height: 4px;
    margin-top: -2px;
    display: flex;
    justify-content: space-between;
  }

  .dash {
    width: calc(50% - 24px);
    height: 100%;
    border-radius: 9999px;
    background-image: repeating-linear-gradient(90deg, var(--bdhi) 0 8px, transparent 8px 14px);
    background-size: 28px 100%;
    transition: opacity 300ms;
  }

  .dash.far {
    opacity: 0.55;
  }

  .scene.checking .dash {
    background-image: repeating-linear-gradient(90deg, var(--acc) 0 8px, transparent 8px 14px);
    animation: evFlow 700ms linear infinite;
  }

  .scene.checking .dash.far {
    opacity: 1;
  }

  .end {
    position: relative;
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: 19px;
    display: grid;
    place-items: center;
    font-size: 26px;
    box-shadow: var(--sh-edge), var(--sh1);
    transition: background-color 300ms;
  }

  .end.here {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .end.there {
    background: var(--surface2);
    color: var(--fg);
    transform: rotate(6deg);
  }

  /* The chip in the line's gap: the rose plug while waiting, the accent's spinner while checking */
  .gap {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 38px;
    height: 38px;
    margin: -19px 0 0 -19px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 19px;
    box-shadow: 0 0 0 5px var(--surface);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .gap-icon {
    display: grid;
  }

  .scene.checking .gap {
    background: var(--accsoft);
    color: var(--deep);
  }

  .scene.checking .gap-icon {
    animation: evSpin 900ms linear infinite;
  }

  /* The error's icon, tilted like the logo: rose for what went wrong, the accent for what is on purpose */
  .tile {
    width: 56px;
    height: 56px;
    border-radius: 19px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 27px;
    box-shadow: var(--sh-edge), var(--sh1);
    transform: rotate(-6deg);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .tile.acc {
    background: var(--acc);
    color: var(--accink);
  }

  /* A waiting page's tile bobs gently (reduced motion stops it, `@roedy/tokens`) */
  .float {
    display: inline-flex;
  }

  .float.on {
    animation: evFloat 3.6s ease-in-out infinite;
  }

  h1 {
    margin: 20px 0 0;
    outline: none;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 34px;
    line-height: 1.1;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .mobile h1 {
    font-size: 30px;
  }

  .text {
    margin: 10px 0 0;
    font-size: 15.5px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  /* The administrators' own words (maintenance notice and expected end), set apart from the page's text */
  .note {
    margin: 16px 0 0;
    padding: 14px 16px;
    border-radius: 20px;
    background: var(--surface2);
    font-size: 15px;
    font-weight: 600;
    line-height: 1.5;
    white-space: pre-line;
    text-wrap: pretty;
    transition: background-color 300ms;
  }

  .actions {
    margin-top: 24px;
    display: flex;
  }

  .mobile .actions {
    margin-top: 22px;
  }

  /* Offline: "Try now" closer under the status panel */
  .actions.net {
    margin-top: 12px;
  }

  /* Offline: what happens next, and a bar that runs empty towards the next attempt (sweeps while checking) */
  .status {
    margin-top: 24px;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding: 12px 14px 13px;
    border-radius: 18px;
    background: var(--surface2);
    transition: background-color 300ms;
  }

  .mobile .status {
    margin-top: 22px;
  }

  .status-line {
    min-height: 18px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--mfg);
    font-variant-numeric: tabular-nums;
  }

  .si {
    display: grid;
    flex-shrink: 0;
    font-size: 16px;
  }

  .track {
    position: relative;
    height: 6px;
    border-radius: 9999px;
    background: var(--sunken);
    overflow: hidden;
  }

  .track-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 9999px;
    background: var(--acc);
  }

  .track-fill.sweep {
    animation: evSweep 1100ms cubic-bezier(0.45, 0, 0.35, 1) infinite;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* The main action: the accent's pill */
  .pill {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    height: 54px;
    border-radius: 9999px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 0 20px;
    background: var(--acc);
    color: var(--accink);
    font-size: 16px;
    font-weight: 800;
    box-shadow: var(--sh-edge), var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      box-shadow 220ms,
      background-color 300ms,
      opacity 220ms;
  }

  .pill.bar {
    height: 52px;
  }

  /* Offline: "Try now" has the focus from entering, with the ring in the accent */
  .pill.now:focus-visible {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }

  .pill[aria-busy='true'] {
    opacity: 0.7;
    cursor: progress;
  }

  .pill:not([aria-busy='true']):active {
    transform: scale(0.98);
  }

  /* Lifted under a mouse; the lifted button keeps its hit area down to where it was */
  [data-input='mouse'] .pill:not(.bar, [aria-busy='true']):hover {
    transform: translateY(-2px);
    box-shadow: var(--sh-edge), var(--sh2);
  }

  [data-input='mouse'] .pill:not(.bar, [aria-busy='true']):hover::after {
    content: '';
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
  }

  .bi {
    display: grid;
    flex-shrink: 0;
    font-size: 19px;
  }

  .ell {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .spin {
    display: grid;
    flex-shrink: 0;
    font-size: 20px;
    animation: evSpin 800ms linear infinite;
  }

  /* "Try now"'s icon turns while an attempt runs, at the size of the button's other icons */
  .turn {
    animation: evSpin 800ms linear infinite;
  }

  /* The second action: a quiet link in the accent's deep tone */
  .second {
    margin-top: 10px;
    display: flex;
    justify-content: center;
  }

  .link {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px;
    border-radius: 9999px;
    font-size: 14.5px;
    font-weight: 800;
    color: var(--deep);
    transition: background-color 220ms;
  }

  .link .bi {
    font-size: 17px;
  }

  [data-input='mouse'] .link:hover,
  .link:active {
    background: var(--hov);
  }

  .support {
    margin: 12px 0 0;
    text-align: center;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: balance;
  }

  .support a {
    font-weight: 800;
    color: var(--deep);
    text-decoration: none;
  }

  [data-input='mouse'] .support a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: 2px;
  }

  /* Mobile: the main action in a bar at the bottom */
  .bottom {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 10px 16px;
  }

  /* Inside a layout's panel: the card's content in the middle */
  .framed {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 48px 24px;
    font-size: 15px;
  }

  .framed.mobile {
    padding: 8px 4px;
  }

  .inner {
    width: 100%;
    max-width: 380px;
    margin: auto;
  }

  @keyframes evDeck {
    from {
      opacity: 0;
      transform: rotate(0deg) translate(0, 0);
    }
    to {
      opacity: 1;
      transform: rotate(3.5deg) translate(10px, 6px);
    }
  }

  @keyframes evPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @keyframes evFloat {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-9px);
    }
  }

  @keyframes evSpin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes evFlow {
    to {
      background-position: 28px 0;
    }
  }

  @keyframes evSweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }
</style>
