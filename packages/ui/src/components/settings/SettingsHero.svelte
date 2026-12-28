<!--
  The banner at the top left of a settings page (canvas "Settings › Account":
  the profile's hero, the verdicts of Security and Notifications): the
  accent's soft tone; a large tilted tile – the avatar (photo or initials on
  the avatar colour), an app's icon (`app`: a logo the app draws itself or
  what a paired app brought, a plug while it waits for pairing, grey while it
  is off) or the page's symbol – with a round badge, which on the profile is
  the camera button; the eyebrow with the mark of the app's logo
  (`eyebrowLogo`), the title in the serif, one short line, then chips (facts)
  or the one step that fixes something (`actions`). It does not move in.
  Phone: one centred column.
  A verdict (`status`) is announced when it changes.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import AppIcon from '../AppIcon.svelte';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../../icons.ts';
  import type { AppLogo } from '../../logo.ts';

  interface Avatar {
    initials: string;
    photo?: string | null | undefined;
    bg: string;
    fg: string;
  }

  interface Tile {
    icon: IconName;
    bg: string;
    fg: string;
  }

  interface App {
    /** One of the app's own logos … */
    logo?: AppLogo | undefined;
    /** … or the address of a paired app's icon; without one (it waits for pairing) a plug. */
    src?: string | null | undefined;
    /** Grey: the app is switched off or offline. */
    grey?: boolean | undefined;
  }

  interface Fact {
    label: string;
    icon: IconName;
    /** Colour of the icon. */
    fg?: string | undefined;
  }

  interface Props {
    id: string;
    /**
     * The logo whose mark stands before the eyebrow, in the eyebrow's colour and without its plate: one of `back`,
     * `fill` and `front` alone (`AppIcon`'s `bare`).
     */
    eyebrowLogo: AppLogo;
    eyebrow: string;
    title: string;
    text: string;
    avatar?: Avatar | null | undefined;
    app?: App | null | undefined;
    tile?: Tile | null | undefined;
    /** The round badge's icon (verdicts); the profile has the camera button instead. */
    badge?: IconName | null | undefined;
    camera?: ({ label: string; onclick: () => void } | null) | undefined;
    facts?: Fact[] | undefined;
    /** The title is a verdict that changes (`role="status"`). */
    status?: boolean | undefined;
    actions?: Snippet | undefined;
    isMobile: boolean;
  }

  let {
    id,
    eyebrowLogo,
    eyebrow,
    title,
    text,
    avatar = null,
    app = null,
    tile = null,
    badge = null,
    camera = null,
    facts = [],
    status = false,
    actions,
    isMobile,
  }: Props = $props();

  /** An address as the title: its parts, between which it breaks with a large font instead of inside a word. */
  const parts = $derived(title.includes('@') ? title.split(/(?<=[@._-])/) : [title]);
</script>

<div class="hero" class:mob={isMobile}>
  <div class="av" class:cam={!!camera}>
    {#if avatar}
      <span class="plate" aria-hidden="true" style:background={avatar.bg} style:color={avatar.fg}>
        {#if avatar.photo}<img src={avatar.photo} alt="" />{:else}<span>{avatar.initials}</span>{/if}
      </span>
    {:else if app}
      <span class="plate app" class:logo={!!app.logo} class:grey={app.grey} aria-hidden="true">
        {#if app.logo}<AppIcon logo={app.logo} fill />{:else if app.src}<img src={app.src} alt="" />{:else}<Icon
            name="ti-plug"
          />{/if}
      </span>
    {:else if tile}
      <span class="plate ico" aria-hidden="true" style:background={tile.bg} style:color={tile.fg}>
        <Icon name={tile.icon} />
      </span>
    {/if}
    {#if camera}
      <button type="button" class="badge btn" aria-label={camera.label} title={camera.label} onclick={camera.onclick}>
        <Icon name="ti-photo" />
      </button>
    {:else if badge}
      <span class="badge" aria-hidden="true"><Icon name={badge} /></span>
    {/if}
  </div>
  <div class="text">
    <span class="eyebrow">
      <AppIcon logo={eyebrowLogo} size={16} bare />{eyebrow}
    </span>
    <span id="st-g-{id}" class="title" role={status ? 'status' : undefined}>
      <!-- Hidden from screen readers: the name of the section would have a space at each -->
      {#each parts as part, i (i)}{#if i}<wbr aria-hidden="true" />{/if}{part}{/each}
    </span>
    <span class="line">{text}</span>
    {#if facts.length}
      <div class="facts">
        {#each facts as f, i (i)}
          <span class="fact">
            <span class="fico" style:color={f.fg ?? 'var(--deep)'}><Icon name={f.icon} /></span>{f.label}
          </span>
        {/each}
      </div>
    {/if}
    {#if actions}<div class="acts">{@render actions()}</div>{/if}
  </div>
</div>

<style>
  .hero {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: 26px;
    padding: 32px 28px 32px 32px;
    border-radius: 24px;
    background: var(--accsoft);
    transition: background-color 300ms;
  }

  .hero.mob {
    flex-direction: column;
    gap: 18px;
    padding: 32px 20px 26px;
    border-radius: 28px;
    text-align: center;
  }

  .av {
    position: relative;
    flex-shrink: 0;
    width: 104px;
    height: 104px;
  }

  .mob .av {
    width: 96px;
    height: 96px;
  }

  .plate {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 34px;
    display: grid;
    place-items: center;
    font-size: 36px;
    font-weight: 800;
    letter-spacing: 0.02em;
    transform: rotate(-6deg);
    box-shadow:
      inset 0 -4px 0 rgba(0, 0, 0, 0.08),
      0 0 0 6px color-mix(in oklab, var(--surface) 55%, transparent),
      var(--sh2);
    transition:
      background-color 300ms,
      color 300ms;
  }

  .mob .plate {
    border-radius: 32px;
    font-size: 32px;
  }

  .plate.ico {
    font-size: 48px;
  }

  .mob .plate.ico {
    font-size: 44px;
  }

  .plate.app {
    background: var(--surface);
    color: var(--mfg);
    font-size: 46px;
  }

  .mob .plate.app {
    font-size: 40px;
  }

  .plate.grey {
    filter: saturate(0.15);
  }

  /* The logo brings the plate's colour, with the plate's corners and edge in place of those it has by itself. It clips
     itself: clipped twice, its rim would let the ring through. */
  .plate.logo {
    overflow: visible;
    background: none;
  }

  .plate :global(.app-icon) {
    border-radius: inherit;
    box-shadow: inset 0 -4px 0 rgba(0, 0, 0, 0.08);
  }

  .plate img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .badge {
    position: absolute;
    right: -8px;
    bottom: -8px;
    width: 44px;
    height: 44px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    background: var(--ink);
    color: var(--inkfg);
    font-size: 20px;
    box-shadow:
      0 0 0 4px var(--accsoft),
      var(--sh1);
    transition:
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 300ms;
  }

  @media (hover: hover) {
    .cam:hover .badge.btn {
      transform: scale(1.08);
    }
  }

  .text {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .mob .text {
    align-items: center;
  }

  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    font-size: 12.5px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--deep);
  }

  .title {
    max-width: 100%;
    font-family: var(--font-serif);
    font-size: 36px;
    line-height: 1.08;
    letter-spacing: -0.015em;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .mob .title {
    font-size: 29px;
  }

  .title wbr {
    display: none;
  }

  :global([data-font-size='large']) .title wbr {
    display: inline;
  }

  .line {
    max-width: 100%;
    font-size: 15.5px;
    font-weight: 600;
    color: var(--deep);
    overflow-wrap: anywhere;
  }

  .facts,
  .acts {
    align-self: stretch;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .facts {
    margin-top: 14px;
  }

  .acts {
    margin-top: 16px;
  }

  .mob :is(.facts, .acts) {
    justify-content: center;
  }

  .fact {
    height: 32px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 13px 0 10px;
    border-radius: 9999px;
    background: var(--surface);
    color: var(--fg);
    font-size: 13px;
    font-weight: 800;
    white-space: nowrap;
    box-shadow: var(--sh1);
  }

  /* With a large font a long fact takes two lines rather than leaving the banner */
  :global([data-font-size='large']) .fact {
    height: auto;
    min-height: 32px;
    padding-block: 5px;
    white-space: normal;
    text-wrap: balance;
  }

  .fico {
    display: grid;
    font-size: 16px;
  }
</style>
