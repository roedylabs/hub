<!--
  Administration › Banner, the preview: the inputs as the notice bar shows
  them (`frame/notice-bar.ts`, its tones from `frame/notice-styles.ts`) over
  a sketch of Start's header and a page. In the language being edited: a
  text left empty there shows the other language's, as the bar does. On the
  phone the text and the button stand under the title, as in the bar there.

  Decoration: it repeats the fields, so screen readers skip it, and nothing
  in it takes a click.
-->
<script lang="ts">
  import { AppIcon, Icon, ui } from '@roedy/ui';
  import { iconOf, shownText, toneColors, toneOf, type BnDraft, type BnLang } from '#lib/admin-banner.svelte.ts';
  import { LOGOS } from '#lib/brand.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';
  import { trimWs } from '#lib/trim.ts';

  interface Props {
    draft: BnDraft;
    lang: BnLang;
    isMobile: boolean;
  }

  let { draft, lang, isMobile }: Props = $props();

  const colors = $derived(toneColors(toneOf(draft.tone)));
  const title = $derived(shownText(draft, 'title', lang) || m.bn_prev_title({}, { locale: lang }));
  const text = $derived(shownText(draft, 'text', lang));
  const button = $derived(
    trimWs(draft.link) ? shownText(draft, 'label', lang) || m.bn_more({}, { locale: lang }) : null,
  );
</script>

<div class="preview" class:mob={isMobile} class:tight={isMobile && ui.isTight} aria-hidden="true">
  <div class="screen">
    <div
      class="bar"
      style:--n-bg={colors.bg}
      style:--n-ink={colors.ink}
      style:--n-sub={colors.sub}
      style:--n-link={colors.link}
    >
      <div class="body">
        <span class="head"><Icon name={iconOf(draft.icon)} /><span class="title">{title}</span></span>
        {#if text}<span class="text">{text}</span>{/if}
        {#if button}<span class="act">{button}<Icon name="ti-arrow-up-right" /></span>{/if}
      </div>
      {#if draft.closable}<span class="close"><Icon name="ti-x" /></span>{/if}
    </div>
    <div class="header">
      <span class="logo"><AppIcon logo={LOGOS.start} fill /></span>
      <span class="name">{m.apps_hub_start_name()}</span>
      <span class="search"><Icon name="ti-search" /><span class="line"></span></span>
      <span class="avatar">{session.initials}</span>
    </div>
    <div class="page"><span class="line"></span><span class="line"></span><span class="line"></span></div>
  </div>
</div>

<style>
  .preview {
    padding: 6px 10px 12px;
  }

  .preview.mob {
    padding: 10px;
  }

  .screen {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: 22px;
    background: var(--cnv);
    box-shadow: 0 0 0 1px var(--bd);
  }

  /* The notice bar (`frame/notice-styles.ts`), a little smaller */
  .bar {
    position: relative;
    flex-shrink: 0;
    min-height: 34px;
    display: flex;
    align-items: center;
    padding: 4px 44px;
    background: var(--n-bg);
    color: var(--n-ink);
    font-size: 13.5px;
    line-height: 1.4;
    transition:
      background-color 300ms,
      color 300ms;
  }

  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 3px 10px;
    text-align: center;
    overflow-wrap: anywhere;
  }

  .head {
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .head > :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }

  .title {
    min-width: 0;
    font-weight: 800;
  }

  .text {
    min-width: 0;
    font-weight: 600;
    color: var(--n-sub);
  }

  .act {
    max-width: 100%;
    min-height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 12px;
    border-radius: 9999px;
    background: var(--n-link);
    font-weight: 800;
  }

  .act > :global(svg) {
    flex-shrink: 0;
    font-size: 14px;
  }

  .close {
    position: absolute;
    right: 5px;
    top: calc(50% - 14px);
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    font-size: 16px;
  }

  .mob .bar {
    padding: 6px 42px 7px 14px;
  }

  .mob .body {
    flex-flow: column nowrap;
    align-items: flex-start;
    text-align: left;
  }

  .mob .close {
    top: 4px;
  }

  /* The sketch: the header's logo, name, search and avatar, then a page */
  .header {
    height: 58px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 14px 0 12px;
  }

  /* A phone with little room by a large font: closer, for the name to fit */
  .tight .header {
    gap: 8px;
    padding: 0 10px;
  }

  .logo {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    display: grid;
    overflow: hidden;
    border-radius: 12px;
    box-shadow: var(--sh1);
    transform: rotate(-4deg);
  }

  .name {
    min-width: 0;
    overflow: hidden;
    font-family: var(--font-serif);
    font-size: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search {
    flex: 1 1 40px;
    min-width: 0;
    max-width: 280px;
    height: 34px;
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    border-radius: 9999px;
    background: var(--surface);
    color: var(--mfg);
    box-shadow: var(--sh1);
    font-size: 15px;
  }

  .search > :global(svg) {
    flex-shrink: 0;
  }

  .avatar {
    width: 32px;
    height: 32px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 11px;
    background: var(--acc);
    color: var(--accink);
    font-size: 12px;
    font-weight: 800;
  }

  .page {
    height: 92px;
    margin: 0 8px 8px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 18px;
    border-radius: 16px;
    background: var(--surface);
  }

  .mob .page {
    height: 70px;
  }

  .line {
    width: 52%;
    height: 8px;
    border-radius: 9999px;
    background: var(--sunken);
    opacity: 0.7;
  }

  .search .line {
    width: 46%;
    height: 6px;
    opacity: 1;
  }

  .page .line:first-child {
    width: 38%;
    height: 12px;
    opacity: 1;
  }

  .page .line:nth-child(2) {
    width: 64%;
  }
</style>
