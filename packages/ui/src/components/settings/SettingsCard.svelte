<!--
  A card of a settings page (canvas "Settings › Account", `grp()`): a section
  with its head – a tilted tile in the card's colour, or one of the app's own
  logos or another app's icon, flat in its place, the title (h2), what the
  card is for, buttons or a pill on the right – and its box of rows. On
  the desktop the card's colour sits on the section and the head is inside
  the card; on the phone the head stands over the box, which carries the
  card's colour. A danger card keeps the colour and gets a red outline. A
  banner (info, error, quiet) can open the box; on a small phone
  (`isSmallPhone`, without it `ui.isSmallPhone`) its buttons start under its
  symbol and get its whole width; when it goes with the button that has the
  focus ("Try again", once what was missing is there), the card's title takes
  the focus. Under the box may stand the button that loads the rest of a long
  list (`more`), then a credit, then a foot note; the last of them closes the
  card.
  `bare` drops head and box (the page's hero and banner). With `labelledby`
  the box stands alone, without a head, named by the page's heading (the
  users' list); `plain` also drops its colour and padding – a banner on its
  own, named by its title (the hint above the users' list). With `radio` the
  box is a radio group named by the card's title, its rows the options
  (`SettingsRow` with `radio`): one tab stop, the arrow keys move and pick –
  or only move (`{ select: false }`) where a pick does more than set a value.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import AppIcon from '../AppIcon.svelte';
  import Icon from '../Icon.svelte';
  import { radiogroup, type RadioGroupOptions } from '../../actions/radiogroup.ts';
  import { keepFocus } from '../../focus.ts';
  import type { IconName } from '../../icons.ts';
  import type { AppLogo } from '../../logo.ts';
  import { ui } from '../../state/ui.svelte.ts';

  /** The head's tile: a symbol on a colour, one of the app's own logos, or another app's icon. */
  type Tile =
    | {
        icon: IconName;
        /** Another app's icon, which fills the tile: no colour or shadow behind it. `null`: the symbol stands for it. */
        img?: string | null | undefined;
        /** Colours as tokens, e.g. `var(--rose)` and `var(--rose-ink)`. */
        bg: string;
        fg: string;
        logo?: undefined;
      }
    | {
        /** One of the app's own logos, on its own plate, which fills the tile. */
        logo: AppLogo;
      };

  interface Pill {
    label: string;
    icon: IconName;
    bg?: string | undefined;
    fg?: string | undefined;
  }

  interface Banner {
    tone: 'info' | 'err' | 'quiet';
    icon: IconName;
    title: string;
    text: string;
    actions?: Snippet | undefined;
    /**
     * The space below it when it is not 4 px: `true` 8 px (before tiles), `'rows'` 6 px (before a card's options),
     * `'none'` none (the banner alone in its box).
     */
    spaced?: boolean | 'rows' | 'none' | undefined;
  }

  interface Props {
    /** Base of the heading's id (`st-g-<id>`). */
    id: string;
    title?: string | undefined;
    desc?: string | undefined;
    tile?: Tile | undefined;
    pill?: Pill | null | undefined;
    /** Buttons in the head. */
    head?: Snippet | undefined;
    banner?: Banner | null | undefined;
    danger?: boolean | undefined;
    /** Without head and box: the page's hero or banner. */
    bare?: boolean | undefined;
    /** Without a head: the box alone, the card named by this id – the page's heading (the users' list). */
    labelledby?: string | undefined;
    /**
     * Without head, colour and padding: the banner on its own, the card named by the banner's title (the hint
     * above the users' list).
     */
    plain?: boolean | undefined;
    /** Inner spacing of the box: `rows` (6 px), `tiles` (value tiles: 6 px 14 px 14 px on the desktop), `none`. */
    pad?: 'rows' | 'tiles' | 'none' | undefined;
    foot?: string | undefined;
    /** Under the box, centred: the button that loads the next page of a long list (the audit log). */
    more?: Snippet | undefined;
    /** Under the box and `more`, above the foot note: a credit (where the devices' places come from). */
    credit?: Snippet | undefined;
    /** The box is a radio group, its rows the options; the options of the keyboard's group (`radiogroup`). */
    radio?: boolean | RadioGroupOptions | undefined;
    isMobile: boolean;
    /** A small phone: a banner's buttons under its symbol. Without it `ui.isSmallPhone` (under `SMALL_PHONE`). */
    isSmallPhone?: boolean | undefined;
    children?: Snippet | undefined;
  }

  let {
    id,
    title = '',
    desc = '',
    tile,
    pill = null,
    head,
    banner = null,
    danger = false,
    bare = false,
    labelledby,
    plain = false,
    pad = 'rows',
    foot,
    more,
    credit,
    radio = false,
    isMobile,
    isSmallPhone,
    children,
  }: Props = $props();

  const hid = $derived(`st-g-${id}`);
  const small = $derived(isMobile && (isSmallPhone ?? ui.isSmallPhone));
  const headless = $derived(plain || labelledby !== undefined);
  const padding = $derived(plain || pad === 'none' ? '0' : pad === 'tiles' && !isMobile ? '6px 14px 14px' : '6px');
  /** Whether the box is a radio group. Its keyboard stays while only the options change. */
  const group = $derived(!!radio);

  let notice = $state<HTMLElement | undefined>();
  $effect.pre(() => {
    void banner;
    keepFocus(notice, () => document.getElementById(labelledby ?? hid));
  });
</script>

{#if bare}
  <section class="bare" aria-labelledby={hid}>{@render children?.()}</section>
{:else}
  <section class={['card', { mob: isMobile, danger, plain }]} aria-labelledby={labelledby ?? hid}>
    {#if !headless}
      <div class="head">
        {#if tile?.logo}
          <span class="htile flat" aria-hidden="true"><AppIcon logo={tile.logo} fill /></span>
        {:else if tile?.img}
          <span class="htile flat" aria-hidden="true"><img src={tile.img} alt="" /></span>
        {:else if tile}
          <span class="htile" aria-hidden="true" style:background={tile.bg} style:color={tile.fg}>
            <Icon name={tile.icon} />
          </span>
        {/if}
        <div class="htext">
          <h2 id={hid}>{title}</h2>
          {#if desc}<p>{desc}</p>{/if}
        </div>
        {#if head}<div class="hbtns">{@render head()}</div>{/if}
        {#if pill}
          <span class="pill" style:background={pill.bg ?? 'var(--accsoft)'} style:color={pill.fg ?? 'var(--deep)'}>
            <Icon name={pill.icon} />{pill.label}
          </span>
        {/if}
      </div>
    {/if}
    <div
      class="box"
      role={group ? 'radiogroup' : undefined}
      aria-labelledby={group ? hid : undefined}
      style:padding
      {@attach group && radiogroup(() => (typeof radio === 'object' ? radio : undefined))}
    >
      {#if banner}
        <div
          bind:this={notice}
          class={[
            'banner',
            banner.tone,
            { spaced: banner.spaced === true, rows: banner.spaced === 'rows', alone: banner.spaced === 'none' },
          ]}
          role={banner.tone === 'err' ? 'alert' : banner.tone === 'info' ? 'status' : 'note'}
        >
          <span class="btile"><Icon name={banner.icon} /></span>
          <div class="btext">
            <span class="btitle" id={plain ? hid : undefined}>{banner.title}</span>
            <span class="bdesc">{banner.text}</span>
            {#if banner.actions}<div class={['bacts', { under: small }]}>{@render banner.actions()}</div>{/if}
          </div>
        </div>
      {/if}
      {@render children?.()}
    </div>
    {#if more}<div class="more">{@render more()}</div>{/if}
    {#if credit}<div class="credit">{@render credit()}</div>{/if}
    {#if foot}<p class="foot">{foot}</p>{/if}
  </section>
{/if}

<style>
  .bare {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .card {
    min-width: 0;
    display: flex;
    flex-direction: column;
    border-radius: 24px;
    background: var(--surface2);
    transition: background-color 300ms;
    animation: suPop 380ms cubic-bezier(0.2, 1.2, 0.3, 1) both;
    /* One card after another: `SettingsPage` knows the order. */
    animation-delay: var(--card-delay, 0ms);
  }

  /* An open menu lies over the cards after its own: the entrance puts every card on a layer of its own. */
  .card:has(:global([role='listbox'])) {
    position: relative;
    z-index: 5;
  }

  .card.danger {
    box-shadow: inset 0 0 0 1.5px color-mix(in oklab, var(--errfg) 36%, transparent);
  }

  .head {
    min-width: 0;
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 12px 16px;
    padding: 20px 22px 4px;
  }

  .htile {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    align-self: flex-start;
    border-radius: 13px;
    display: grid;
    place-items: center;
    font-size: 20px;
    transform: rotate(-6deg);
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
  }

  /* A logo or an app's icon brings its own ground: it fills the tile and lies flat, as in the rows. */
  .htile.flat {
    overflow: hidden;
    box-shadow: none;
  }

  .htile :global(.app-icon) {
    box-shadow: none;
  }

  .htile img {
    width: 100%;
    height: 100%;
    display: block;
  }

  .htext {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  h2 {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 20px;
    line-height: 1.25;
    color: var(--fg);
    text-wrap: balance;
    /* A jump to the card (a field with an error) leaves room above its title: for its tile, on the phone for more. */
    scroll-margin-top: 28px;
    /* The focus such a jump may give it needs no ring, as on the page's title: there is nothing to operate. */
    outline: none;
  }

  .htext p {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .hbtns {
    flex-shrink: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .pill {
    flex-shrink: 0;
    height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px;
    border-radius: 9999px;
    font-size: 12.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  .pill :global(svg) {
    font-size: 15px;
  }

  .box {
    position: relative;
    display: flex;
    flex-direction: column;
    border-radius: 20px;
    transition: background-color 300ms;
  }

  .more {
    margin: 12px 0 8px;
    display: flex;
    justify-content: center;
  }

  .credit {
    margin: 4px 22px 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--mfg);
  }

  /* Without a foot note it closes the card itself, as far from its edge. */
  .credit:last-child {
    margin-bottom: 20px;
  }

  .mob .credit {
    margin: 8px 8px 0;
  }

  .credit :global(p) {
    margin: 0;
  }

  .credit + .foot {
    margin-top: 4px;
  }

  .foot {
    margin: 4px 22px 20px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  /* Phone: the head over the box, the card's colour on the box */
  .card.mob {
    border-radius: 0;
    background: transparent;
  }

  .card.mob.danger {
    box-shadow: none;
  }

  .mob .head {
    align-items: flex-end;
    gap: 8px 12px;
    padding: 0 6px 12px;
  }

  .mob h2 {
    font-size: 21px;
    scroll-margin-top: 84px;
  }

  .mob .htext p {
    font-size: 14.5px;
  }

  .mob .box {
    border-radius: 26px;
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  .mob.danger .box {
    box-shadow: inset 0 0 0 1.5px color-mix(in oklab, var(--errfg) 36%, transparent);
  }

  .mob .foot {
    margin: 12px 8px 0;
  }

  /* A banner on its own (`plain`): no colour around it */
  .card.plain,
  .card.plain .box {
    background: transparent;
    box-shadow: none;
  }

  .plain .banner {
    margin: 0;
  }

  .banner {
    margin: 0 0 4px;
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 14px 16px 14px 14px;
    border-radius: 20px;
    animation: suPop 300ms cubic-bezier(0.2, 1.2, 0.3, 1);
  }

  .banner.spaced {
    margin-bottom: 8px;
  }

  .banner.rows {
    margin-bottom: 6px;
  }

  .banner.alone {
    margin-bottom: 0;
  }

  .banner.info {
    background: var(--accsoft);
    --b-fg: var(--deep);
  }

  .banner.err {
    background: var(--errsoft);
    --b-fg: var(--errfg);
  }

  .banner.quiet {
    background: var(--sunken);
    --b-fg: var(--mfg);
  }

  .btile {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 11px;
    display: grid;
    place-items: center;
    background: var(--surface);
    color: var(--b-fg);
    font-size: 18px;
    transform: rotate(-6deg);
    box-shadow: var(--sh1);
  }

  .btext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .btitle {
    font-size: 14.5px;
    font-weight: 800;
    line-height: 1.4;
  }

  .bdesc {
    font-size: 14px;
    line-height: 1.5;
    color: var(--fg);
    text-wrap: pretty;
  }

  .quiet .bdesc {
    color: var(--mfg);
  }

  .bacts {
    margin-top: 10px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* A small phone: the buttons start under the symbol (its 34 px and the gap of 14 px), so they get the whole width */
  .bacts.under {
    margin-left: -48px;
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
</style>
