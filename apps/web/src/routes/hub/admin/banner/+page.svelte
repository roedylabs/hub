<!--
  Administration › Banner: the notice at the top of the hub and every app.
  Four cards: a preview of the inputs over the whole width, with the saved
  banner's state as a pill; how it shows (the switch with its state, "Show
  again" where it was closed in this browser, whether people may close it,
  its end); what it says in English and German (the link for both, the
  button's label only with a link); and its look (the color as small bars in
  their colors, the icon). On a wide desktop display and appearance stand on
  the left, the content on the right. Flow in `#lib/admin-banner.svelte.ts`.

  The switch applies at once: on after a check and a confirmation, which
  takes unsaved inputs along, off without one. Unsaved inputs bring up the
  bar "Unsaved changes"; saving or turning on with an error brings the
  language with it forward and jumps to the card. A field left empty shows in
  grey what its readers see instead: the other language's text; a language
  with an error carries a dot.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    DirtyBar,
    Icon,
    radiogroup,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsField,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    SettingsSwitch,
    tooltip,
    ui,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import {
    BannerPage,
    BN_ICONS,
    BN_LANGS,
    errorText,
    iconOf,
    otherText,
    TONE_LABELS,
    toneColors,
    toneOf,
    TONES,
    type BannerSection,
    type BnKey,
    type BnLang,
  } from '#lib/admin-banner.svelte.ts';
  import BannerPreview from '#lib/components/BannerPreview.svelte';
  import { cardTime } from '#lib/datetime-input.ts';
  import { retryOnReturn } from '#lib/load.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { trimWs } from '#lib/trim.ts';

  const p = new BannerPage({ scrollTo: (section) => void toCard(section) });
  const isMobile = $derived(ui.isMobile);
  const failed = $derived(p.status === 'failed');
  const dirty = $derived(p.status === 'ready' && p.dirty);
  const on = $derived(p.saved.on);
  const d = $derived(p.draft);
  const editorPad = $derived(isMobile ? '14px 14px 16px' : '14px 16px 18px');

  /** What the saved banner does now. */
  const ended = $derived(p.saved.ends_at !== null && Date.parse(p.saved.ends_at) <= p.now);
  const hidden = $derived(on && !ended && p.closed === p.saved.revision);
  const status = $derived.by(() => {
    if (!on) return m.bn_status_off();
    const time = p.saved.ends_at ? cardTime(p.saved.ends_at) : '';
    if (ended) return m.bn_status_ended({ time });
    if (hidden) return m.bn_status_hidden();
    return time ? m.bn_status_until({ time }) : m.bn_status_on();
  });
  const pill = $derived.by(() => {
    const quiet = { bg: 'var(--sunken)', fg: 'var(--mfg)' };
    if (!on) return { label: m.bn_pill_off(), icon: 'ti-eye-off' as const, ...quiet };
    if (ended) return { label: m.bn_pill_ended(), icon: 'ti-clock-x' as const, ...quiet };
    const icon = hidden ? ('ti-eye-off' as const) : p.saved.ends_at ? ('ti-clock' as const) : ('ti-eye' as const);
    return { label: m.bn_pill_on(), icon };
  });

  const langName = (lang: BnLang): string => (lang === 'en' ? m.bn_lang_en() : m.bn_lang_de());
  const tone = $derived(toneOf(d.tone));
  const icon = $derived(iconOf(d.icon));

  /** What an empty field shows in grey: the other language's text, which its readers see then, else an example. */
  const titleInstead = $derived(otherText(d, 'title', p.lang) || m.bn_field_title_ph({}, { locale: p.lang }));
  const textInstead = $derived(otherText(d, 'text', p.lang) || m.bn_field_text_ph({}, { locale: p.lang }));
  /** The button's label without its own: in the language being edited, as its readers see it. */
  const labelInstead = $derived(otherText(d, 'label', p.lang) || m.bn_more({}, { locale: p.lang }));

  const errorAt = (key: BnKey): string | null => {
    const code = p.errors[key];
    return code ? errorText(key, code) : null;
  };

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (p.now = Date.now()), 30_000);
    const unwatch = p.watchClosed();
    const stopReturn = retryOnReturn(p);
    return () => {
      clearInterval(clock);
      unwatch();
      stopReturn();
      p.dispose();
    };
  });

  /** To the card with the field, once its error shows: its title at the top, instantly without animations. */
  async function toCard(section: BannerSection) {
    await tick();
    const title = document.getElementById(section === 'status' ? 'st-g-ndisp' : 'st-g-ncont');
    title?.scrollIntoView?.({ block: 'start', behavior: ui.motion ? 'smooth' : 'auto' });
  }

  /** The button goes with the row it stands in, so the switch takes the focus. */
  function unhide() {
    p.unhide();
    document.getElementById('bn-sw')?.focus();
  }

  /** Empties the end; the button that did it goes with the value, so the field takes the focus. */
  function clearEnd() {
    p.set('ends', '');
    document.getElementById('bn-ends')?.focus();
  }

  function discard() {
    p.discard();
    // An incomplete entry keeps the value `""`, which Svelte then does not write again: reset the field itself.
    const field = document.getElementById('bn-ends');
    if (field instanceof HTMLInputElement) field.value = p.draft.ends;
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }];
    if (p.status !== 'ready') return [];
    return [
      { key: 'nprev', col: 'full', card: previewCard },
      { key: 'ndisp', col: 'L', card: displayCard },
      { key: 'ncont', col: 'R', card: contentCard },
      { key: 'nlook', col: 'L', card: lookCard },
    ];
  });
</script>

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.bn_load_failed()}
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

{#snippet previewCard()}
  <SettingsCard
    id="nprev"
    title={m.bn_preview()}
    desc={m.bn_preview_desc()}
    tile={{ icon: 'ti-eye', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {pill}
    {isMobile}
  >
    <BannerPreview draft={d} lang={p.lang} {isMobile} />
  </SettingsCard>
{/snippet}

{#snippet displayCard()}
  <SettingsCard
    id="ndisp"
    title={m.bn_tab_status()}
    desc={m.bn_status_desc()}
    tile={{ icon: 'ti-speakerphone', bg: 'var(--acc)', fg: 'var(--accink)' }}
    {isMobile}
  >
    <SettingsRow
      id="bnon"
      first
      label={m.bn_show()}
      desc={status}
      tile={on
        ? { icon: 'ti-speakerphone', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'var(--sh-edge)', rotate: -6 }
        : { icon: 'ti-speakerphone' }}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSwitch
          id="bn-sw"
          {on}
          labelledby="st-l-bnon"
          describedby="st-d-bnon"
          busy={p.switching}
          onchange={() => p.toggle()}
        />
      {/snippet}
    </SettingsRow>
    {#if hidden}
      <SettingsRow
        id="bnhid"
        label={m.bn_hidden()}
        desc={m.bn_hidden_desc()}
        tile={{ icon: 'ti-eye-off', bg: 'var(--sunken)', fg: 'var(--mfg)', shadow: 'none' }}
        stack
        {isMobile}
      >
        {#snippet controls()}
          <SettingsButton label={m.bn_unhide()} icon="ti-eye" small {isMobile} onclick={unhide} />
        {/snippet}
      </SettingsRow>
    {/if}
    <SettingsRow id="bnclose" label={m.bn_closable()} desc={m.bn_closable_desc()} tile={{ icon: 'ti-x' }} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={d.closable}
          labelledby="st-l-bnclose"
          describedby="st-d-bnclose"
          onchange={() => p.set('closable', !d.closable)}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="bnends" bare label={m.bn_ends()} {editorPad} {isMobile}>
      {#snippet editor()}
        {const error = $derived(errorAt('ends'))}
        <SettingsField
          id="bn-ends"
          type="datetime-local"
          label={m.bn_ends()}
          value={d.ends}
          oninput={(value: string, bad?: true) => p.set('ends', value, bad)}
          hint={error ? undefined : m.bn_ends_desc()}
          {error}
          {isMobile}
        />
        {#if d.ends}
          <div class="btns">
            <SettingsButton
              label={m.bn_ends_clear()}
              name={m.bn_ends_clear_label()}
              tone="ghost"
              icon="ti-x"
              small
              {isMobile}
              onclick={clearEnd}
            />
          </div>
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet textEditor(name: 'title' | 'text' | 'label', label: string, hint: string, placeholder: string)}
  {const key = $derived(`${name}_${p.lang}` as const)}
  {const error = $derived(errorAt(key))}
  <SettingsField
    id="bn-{name}"
    {label}
    lang={p.lang}
    value={d[key]}
    oninput={(value: string) => p.set(key, value)}
    {placeholder}
    hint={error ? undefined : hint}
    {error}
    {isMobile}
  />
{/snippet}

{#snippet contentCard()}
  <SettingsCard
    id="ncont"
    title={m.bn_tab_content()}
    desc={m.bn_content_desc()}
    tile={{ icon: 'ti-pencil', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow id="bnlang" first label={m.bn_lang()} stack="wide" {isMobile}>
      {#snippet controls()}
        <SettingsSegments
          labelledby="st-l-bnlang"
          options={BN_LANGS.map((lang) => ({ value: lang, label: langName(lang), warn: p.badLangs.includes(lang) }))}
          value={p.lang}
          warnLabel={m.bn_lang_attention()}
          wide={isMobile}
          onchange={(value) => (p.lang = value as BnLang)}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="bnfields" bare label={m.bn_tab_content()} {editorPad} {isMobile}>
      {#snippet editor()}
        {const error = $derived(errorAt('link'))}
        <div class="fields">
          {@render textEditor('title', m.bn_field_title(), m.bn_field_title_hint(), titleInstead)}
          {@render textEditor('text', m.bn_field_text(), m.bn_field_text_hint(), textInstead)}
          <SettingsField
            id="bn-link"
            type="url"
            inputmode="url"
            label={m.bn_field_link()}
            value={d.link}
            oninput={(value: string) => p.set('link', value)}
            placeholder="https://"
            hint={error ? undefined : m.bn_field_link_hint()}
            {error}
            {isMobile}
          />
          {#if trimWs(d.link)}
            {@render textEditor(
              'label',
              m.bn_field_label(),
              m.bn_field_label_hint({ label: labelInstead }),
              labelInstead,
            )}
          {/if}
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet lookCard()}
  <SettingsCard
    id="nlook"
    title={m.bn_tab_look()}
    desc={m.bn_look_desc()}
    tile={{ icon: 'ti-palette', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow id="bntone" first label={m.bn_color()} {isMobile}>
      {#snippet extra()}
        <div
          class={['tones', { mob: isMobile }]}
          role="radiogroup"
          aria-labelledby="st-l-bntone"
          {@attach radiogroup()}
        >
          {#each TONES as option (option)}
            {const chosen = $derived(option === tone)}
            {const colors = $derived(toneColors(option))}
            <button
              type="button"
              class={['tone', { on: chosen }]}
              role="radio"
              aria-checked={chosen}
              onclick={() => {
                if (!chosen) p.set('tone', option);
              }}
            >
              <span class="mini" aria-hidden="true" style:background={colors.bg} style:color={colors.ink}>
                <Icon name={icon} />
                <span class="stroke"></span>
                <span class="stroke sub" style:background={colors.sub}></span>
              </span>
              <span class="tname">
                {#if chosen}<Icon name="ti-check" />{/if}{TONE_LABELS[option]()}
              </span>
            </button>
          {/each}
        </div>
      {/snippet}
    </SettingsRow>
    <SettingsRow id="bnicon" label={m.bn_symbol()} {isMobile}>
      {#snippet extra()}
        <div
          class={['icons', { mob: isMobile }]}
          role="radiogroup"
          aria-labelledby="st-l-bnicon"
          {@attach radiogroup()}
        >
          {#each BN_ICONS as [option, label] (option)}
            {const chosen = $derived(option === icon)}
            <button
              type="button"
              class={['icon', { on: chosen }]}
              role="radio"
              aria-checked={chosen}
              aria-label={label()}
              {@attach tooltip(() => label())}
              onclick={() => {
                if (!chosen) p.set('icon', option);
              }}
            >
              <span class="tile" aria-hidden="true"><Icon name={option} /></span>
            </button>
          {/each}
        </div>
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_banner()}
  lead={m.nav_banner_desc()}
  cards={slots}
  loading={p.status === 'loading'}
  bar={dirty ? 'unsaved' : null}
  {isMobile}
/>
{#if dirty}
  <DirtyBar
    pill
    {...on ? { text: m.bn_unsaved_on() } : {}}
    onDiscard={discard}
    onSave={() => void p.save()}
    saving={p.saving}
    {isMobile}
  />
{/if}

<style>
  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }

  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  /* The colors: small bars in their colors, the name under each */
  .tones {
    --chosen: var(--surface);
    margin: 10px 0 2px;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .tones.mob {
    --chosen: var(--surface2);
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .tone {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    border-radius: 18px;
    box-shadow: inset 0 0 0 1px var(--bd);
    transition:
      background-color 220ms,
      box-shadow 220ms;
  }

  .tone.on {
    background: var(--chosen);
    box-shadow: inset 0 0 0 2px var(--acc);
  }

  .mini {
    height: 30px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 10px;
    font-size: 15px;
  }

  .mini > :global(svg) {
    flex-shrink: 0;
  }

  .stroke {
    width: 36%;
    height: 6px;
    border-radius: 9999px;
    background: currentColor;
    opacity: 0.85;
  }

  .stroke.sub {
    width: 22%;
    opacity: 0.7;
  }

  .tname {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: 12.5px;
    font-weight: 700;
  }

  .on .tname {
    font-weight: 800;
  }

  .tname > :global(svg) {
    flex-shrink: 0;
    font-size: 14px;
  }

  /* The icons, the chosen one in the accent and tilted */
  .icons {
    margin: 10px 0 2px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(50px, 1fr));
    gap: 4px;
  }

  .icon {
    min-width: 0;
    height: 54px;
    display: grid;
    place-items: center;
    border-radius: 16px;
    transition: background-color 220ms;
  }

  .tile {
    width: 42px;
    height: 42px;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--sh1);
    font-size: 20px;
    transition:
      box-shadow 220ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .mob .tile {
    background: var(--surface2);
  }

  .on .tile {
    background: var(--acc);
    color: var(--accink);
    box-shadow: var(--sh-edge);
    transform: rotate(-6deg);
  }

  @media (hover: hover) {
    .tone:hover,
    .icon:hover {
      background: var(--hov);
    }

    .icon:hover .tile {
      transform: rotate(-6deg) scale(1.05);
    }
  }
</style>
