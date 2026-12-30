<!--
  Menu behind the avatar, the same in every Roedy app (decided on
  2026-12-09): the card with avatar, name, email and "Manage account"
  (to Account); "Administration" for administrators; appearance
  (light, dark) and language (the codes) as segments, which change the
  user's shared settings; sign-out. On desktop as a popover below the
  avatar, which scrolls where the window is too low for it, on mobile as the
  content of the sheet. Not a menu in the ARIA sense (it contains radio
  groups), but a named group behind a toggle with `aria-expanded` (disclosure
  pattern).

  Taken over from Roedy Mail (`apps/web/src/lib/components/AccountMenu.svelte`),
  in the design of the hub's home page (canvas "Startseite").
-->
<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { radiogroup } from '../actions/radiogroup.ts';
  import type { AccountMenuValues } from '../shell.ts';
  import { tooltip } from '../actions/tooltip.svelte.ts';
  import Icon from './Icon.svelte';
  import { emailParts } from '../email.ts';
  import { texts } from '../i18n.ts';
  import { plainClick } from '../links.ts';
  import { rectOf } from '../zoom.ts';

  const t = texts({
    en: {
      design: 'Appearance',
      language: 'Language',
      logout: 'Sign out',
      manage: 'Manage account',
      admin: 'Administration',
    },
    de: {
      design: 'Design',
      language: 'Sprache',
      logout: 'Abmelden',
      manage: 'Konto verwalten',
      admin: 'Administration',
    },
  });

  interface Props extends AccountMenuValues {
    /** `id` of the popover for the avatar's `aria-controls`. */
    id?: string;
  }

  let {
    isMobile,
    initials,
    avatarPhoto = null,
    avatarBg,
    avatarFg,
    userName,
    userEmail,
    modeSeg,
    langSeg,
    accountHref,
    openAccountSettings,
    adminHref,
    openAdmin,
    logout,
    id,
  }: Props = $props();

  /**
   * How far down the popover hangs, for its largest height: not the same everywhere, notices may lie above the header.
   * They can come and go while it is open; it is measured again once some of it is out of the window.
   */
  const hang: Attachment<HTMLElement> = (pop) => {
    const measure = () => {
      if (pop.offsetParent) pop.style.setProperty('--from', `${rectOf(pop.offsetParent).bottom}px`);
    };
    measure();
    addEventListener('resize', measure, { passive: true });
    const observer =
      typeof IntersectionObserver === 'function' ? new IntersectionObserver(measure, { threshold: 1 }) : undefined;
    observer?.observe(pop);
    return () => {
      removeEventListener('resize', measure);
      observer?.disconnect();
    };
  };
</script>

<!-- An address goes on in the next line after "@", ".", "-" or "_"; without a name it is the name as well. -->
{#snippet whole(text: string)}
  {#each text.includes('@') ? emailParts(text) : [text] as part, i (i)}{#if i}<wbr
        aria-hidden="true"
      />{/if}{part}{/each}
{/snippet}

{#snippet content()}
  <div class="card">
    <span class="avatar" aria-hidden="true" style:background={avatarBg} style:color={avatarFg}>
      {#if avatarPhoto}<img src={avatarPhoto} alt="" />{:else}{initials}{/if}
    </span>
    <div class="name">{@render whole(userName)}</div>
    <div class="email">{@render whole(userEmail)}</div>
    <a class="manage" href={accountHref} onclick={plainClick(openAccountSettings)}>{t.manage()}</a>
  </div>
  <div class="rows">
    {#if adminHref}
      <a class="row link" href={adminHref} onclick={plainClick(openAdmin)}>
        <span class="icon"><Icon name="ti-shield" /></span><span class="label">{t.admin()}</span>
        <span class="chev"><Icon name="ti-chevron-right" /></span>
      </a>
    {/if}
    <div class="row">
      <span class="icon"><Icon name="ti-palette" /></span>
      <span class="label">{t.design()}</span>
      <div class="seg" role="radiogroup" {@attach radiogroup()} aria-label={t.design()}>
        {#each modeSeg as s (s.label)}
          <button
            type="button"
            role="radio"
            class={{ on: s.on }}
            aria-checked={s.on}
            aria-label={s.label}
            onclick={s.onClick}
            {@attach tooltip(() => s.label)}
          >
            <Icon name={s.icon} />
          </button>
        {/each}
      </div>
    </div>
    <div class="row">
      <span class="icon"><Icon name="ti-language" /></span>
      <span class="label">{t.language()}</span>
      <div class="seg" role="radiogroup" aria-label={t.language()} {@attach radiogroup(() => ({ select: false }))}>
        {#each langSeg as l (l.id)}
          <button
            type="button"
            role="radio"
            class={['code', { on: l.on }]}
            aria-checked={l.on}
            aria-label={l.label}
            lang={l.id}
            onclick={l.onClick}
          >
            {l.code}
          </button>
        {/each}
      </div>
    </div>
    <button type="button" class="row logout" onclick={logout}>
      <span class="icon"><Icon name="ti-logout" /></span>{t.logout()}
    </button>
  </div>
{/snippet}

{#if isMobile}
  <div class="mobile">{@render content()}</div>
{:else}
  <div class="pop no-scrollbar" data-pop="1" role="group" aria-label={userName} {id} {@attach hang}>
    {@render content()}
  </div>
{/if}

<style>
  .pop {
    position: absolute;
    right: 0;
    top: calc(100% + 12px);
    z-index: 60;
    width: 340px;
    max-width: calc(var(--window-w) - 24px);
    /* Up to 12 px above the window's lower edge. */
    max-height: calc(var(--window-h) - var(--from, 0px) - 24px);
    overflow: auto;
    overscroll-behavior: contain;
    border-radius: 30px;
    background: var(--pop);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh3);
    padding: 10px;
    transform-origin: top right;
    animation: snPop 260ms cubic-bezier(0.2, 1.2, 0.3, 1);
    cursor: default;
  }

  .card {
    border-radius: 22px;
    background: var(--accsoft);
    padding: 22px 18px 18px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  .mobile .card {
    border-radius: 30px;
    padding: 24px 18px 20px;
  }

  .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .avatar {
    overflow: hidden;
    width: 72px;
    height: 72px;
    border-radius: 24px;
    background: var(--acc);
    color: var(--accink);
    display: grid;
    place-items: center;
    font-size: 24px;
    font-weight: 800;
    box-shadow:
      inset 0 -3px 0 rgba(0, 0, 0, 0.08),
      var(--sh1);
    transform: rotate(-6deg);
  }

  .name,
  .email {
    max-width: 100%;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .name {
    margin-top: 14px;
    font-family: var(--font-serif);
    font-size: 20px;
    line-height: 1.25;
  }

  .mobile .name {
    font-size: 21px;
  }

  .email {
    margin-top: 2px;
    font-size: 14px;
    color: var(--deep);
  }

  .mobile .email {
    font-size: 14.5px;
  }

  .manage {
    margin-top: 14px;
    height: 40px;
    display: inline-flex;
    align-items: center;
    padding: 0 18px;
    border-radius: 9999px;
    background: var(--surface);
    color: inherit;
    text-decoration: none;
    font-size: 14px;
    font-weight: 800;
    box-shadow: var(--sh1);
    transition: transform var(--dur, 220ms);
  }

  @media (hover: hover) {
    .pop .manage:hover {
      transform: translateY(-2px);
    }
  }

  .mobile .manage {
    height: 44px;
    padding: 0 20px;
    font-size: 14.5px;
  }

  .rows {
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .row {
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 6px 0 14px;
    border-radius: 18px;
    color: inherit;
    text-decoration: none;
    font-size: 14.5px;
    font-weight: 600;
    text-align: left;
  }

  .mobile .row {
    min-height: 56px;
    gap: 14px;
    font-size: 15.5px;
    font-weight: 700;
  }

  /* A row that leads somewhere (Administration): the label in bold, the chevron at the end */
  .row.link {
    padding: 0 14px;
    font-weight: 700;
    transition: background-color var(--dur, 220ms);
  }

  .mobile .row.link {
    min-height: 54px;
  }

  .icon {
    display: grid;
    font-size: 19px;
    color: var(--mfg);
  }

  .mobile .icon {
    font-size: 20px;
  }

  .label {
    flex: 1;
  }

  .chev {
    display: grid;
    font-size: 18px;
    color: var(--dim);
  }

  .mobile .chev {
    font-size: 19px;
  }

  .seg {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 9999px;
    background: var(--sunken);
    box-shadow: inset 0 0 0 1px var(--bd);
    flex-shrink: 0;
  }

  .seg button {
    height: 34px;
    min-width: 40px;
    padding: 0 10px;
    border-radius: 9999px;
    color: var(--mfg);
    display: grid;
    place-items: center;
    font-size: 17px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .mobile .seg button {
    height: 38px;
    min-width: 44px;
    font-size: 18px;
  }

  .seg button.on {
    background: var(--accsoft);
    color: var(--deep);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in oklab, var(--acc) 70%, transparent),
      var(--sh1);
  }

  .seg .code,
  .mobile .seg .code {
    font-size: 12.5px;
    font-weight: 800;
    letter-spacing: 0.04em;
  }

  .mobile .seg .code {
    font-size: 13px;
  }

  .logout {
    gap: 12px;
    padding: 0 14px;
    color: var(--errfg);
    font-weight: 700;
    transition: background-color var(--dur, 220ms);
  }

  .logout .icon {
    color: inherit;
  }

  .mobile .logout {
    min-height: 54px;
    gap: 14px;
  }

  @media (hover: hover) {
    .pop .logout:hover,
    .pop .row.link:hover {
      background: var(--hov);
    }
  }

  .logout:active,
  .row.link:active {
    background: var(--hov);
  }
</style>
