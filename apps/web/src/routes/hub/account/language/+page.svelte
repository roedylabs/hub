<!--
  Account › Language & region, on the frame's cards: the language as three
  cards – "System" with the browser's language, then the languages by their
  own names – in a radio group named by the card's title; Region (country,
  automatic time zone, the time zone's menu, locked while it is automatic but
  legible: it says which one applies) and Formats (three tiles with the date,
  the time and a number as they look now, then a menu per format) as rows.
  Each format offers "Automatic" first, the region's format, without a region
  the language's; a new country resets them to it. Every choice is saved at
  once through `prefs.set()` (one request after the other, conflicts handled
  there; a failure toasts from the layout and puts the confirmed value back)
  and says "Saved" once the server saved it; a new language shows itself.
  Desktop: language and region on the left, the formats on the right (from
  COLS2 on; one column below it); phone: one stack, the menus across their
  row, on a small phone the tiles as three lines. The arrow keys only move the
  focus between the languages, Space and Enter choose: a new one renders the
  whole interface anew. Values in `#lib/language.ts`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    deviceZone,
    Icon,
    radiogroup,
    SettingsCard,
    SettingsPage,
    SettingsRow,
    SettingsSelect,
    SettingsSwitch,
    ui,
    type DateFormat,
    type NumberFormat,
    type Region,
    type SettingsCardSlot,
    type TimeFormat,
    type WeekStart,
  } from '@roedy/ui';
  import { AUTO, langChoices, languageValues, NO_REGION, type MenuOption } from '#lib/language.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';

  /** Now and here: the device's clock and time zone, for the examples and the automatic zone. */
  const read = () => ({ now: Date.now(), zone: deviceZone() });
  let here = $state.raw(read());
  onMount(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // With every full minute, and at once when the tab shows again (timers rest while the device sleeps).
    const tick = () => {
      clearTimeout(timer);
      here = read();
      timer = setTimeout(tick, 60_000 - (here.now % 60_000));
    };
    const visible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    tick();
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  });

  const isMobile = $derived(ui.isMobile);
  const values = $derived(prefs.values);
  /** A new language shows itself: no toast. */
  const langs = $derived(langChoices(values.lang, prefs.browserLang, (patch) => prefs.set(patch)));
  const tz = $derived((values.time_zone_auto ? here.zone : undefined) ?? values.time_zone);
  const v = $derived(languageValues({ values, lang: prefs.lang, tz, now: here.now }));

  /**
   * Everything but the language: "Saved" once the server saved it – after every change sent so far, so that two quick
   * ones say it once they both are. If one of them fails, the layout says so instead and the value goes back.
   */
  async function set(patch: Partial<Settings>) {
    if (await prefs.save(patch)) ui.toasts.show(m.region_saved());
  }

  /** Switching off keeps the device's zone chosen, switching on reports it. */
  function toggleAuto() {
    here = read();
    void set({ time_zone_auto: !values.time_zone_auto, time_zone: here.zone ?? values.time_zone });
  }

  /** The format of a menu's value: "Automatic" is `null` in the settings. */
  const formatOf = <T extends string>(value: string): T | null => (value === AUTO ? null : (value as T));

  /** A row with a menu. */
  interface Menu {
    id: string;
    label: string;
    desc: string;
    options: MenuOption[];
    value: string;
    first?: boolean;
    disabled?: boolean;
    patch: (value: string) => Partial<Settings>;
  }

  const cards: SettingsCardSlot[] = [
    { key: 'lang', col: 'L', card: language },
    { key: 'region', col: 'L', card: region },
    { key: 'fmt', col: 'R', card: formats },
  ];
</script>

{#snippet menu(row: Menu)}
  <SettingsRow id={row.id} first={row.first} label={row.label} desc={row.desc} stack="wide" {isMobile}>
    {#snippet controls()}
      <SettingsSelect
        id="st-pk-{row.id}"
        labelledby="st-l-{row.id}"
        options={row.options}
        value={row.value}
        disabled={row.disabled}
        wide={isMobile}
        {isMobile}
        onchange={(value: string) => void set(row.patch(value))}
      />
    {/snippet}
  </SettingsRow>
{/snippet}

{#snippet language()}
  <SettingsCard id="lang" title={m.region_tab_lang()} desc={m.region_lang_desc()} index={0} {isMobile}>
    <div
      class="langs"
      class:mob={isMobile}
      role="radiogroup"
      aria-labelledby="st-g-lang"
      use:radiogroup={{ select: false }}
    >
      {#each langs as l (l.id)}
        <button
          type="button"
          class="lang"
          class:on={l.on}
          role="radio"
          aria-checked={l.on}
          tabindex={l.on ? 0 : -1}
          onclick={l.onClick}
        >
          <span class="tile" aria-hidden="true">
            {#if l.code}{l.code}{:else}<Icon name="ti-device-desktop" />{/if}
          </span>
          <span class="text">
            <span class="name" lang={l.code ? l.id : undefined}>{l.name}</span>
            <span class="sub">{l.sub}</span>
          </span>
        </button>
      {/each}
    </div>
  </SettingsCard>
{/snippet}

{#snippet region()}
  <SettingsCard id="region" title={m.region_tab_region()} desc={m.region_region_desc()} index={1} {isMobile}>
    {@render menu({
      id: 'country',
      first: true,
      label: m.region_country_title(),
      desc: m.region_country_desc(),
      options: v.regions,
      value: values.region ?? NO_REGION,
      patch: (value) => ({ region: value === NO_REGION ? null : (value as Region) }),
    })}
    <SettingsRow id="autotz" label={m.region_tz_auto()} desc={m.region_tz_auto_desc()} {isMobile}>
      {#snippet controls()}
        <SettingsSwitch
          on={values.time_zone_auto}
          labelledby="st-l-autotz"
          describedby="st-d-autotz"
          onchange={toggleAuto}
        />
      {/snippet}
    </SettingsRow>
    {@render menu({
      id: 'tz',
      label: m.region_tz_title(),
      desc: m.region_tz_desc(),
      options: v.zones,
      value: tz,
      disabled: values.time_zone_auto,
      patch: (time_zone) => ({ time_zone }),
    })}
  </SettingsCard>
{/snippet}

{#snippet formats()}
  <SettingsCard
    id="fmt"
    title={m.region_tab_formats()}
    desc={m.region_formats_desc()}
    foot={m.region_formats_auto_note()}
    index={2}
    {isMobile}
  >
    <dl class="preview" class:mob={isMobile} class:small={ui.isSmallPhone} class:tight={ui.isTight}>
      {#each v.preview as p (p.icon)}
        <div>
          <dt><Icon name={p.icon} /><span>{p.label}</span></dt>
          <dd>{p.value}</dd>
        </div>
      {/each}
    </dl>
    {@render menu({
      id: 'date',
      first: true,
      label: m.region_date_fmt(),
      desc: m.region_date_fmt_desc(),
      options: v.dates,
      value: values.date_format ?? AUTO,
      patch: (value) => ({ date_format: formatOf<DateFormat>(value) }),
    })}
    {@render menu({
      id: 'time',
      label: m.region_time_fmt(),
      desc: m.region_time_fmt_desc(),
      options: v.times,
      value: values.time_format ?? AUTO,
      patch: (value) => ({ time_format: formatOf<TimeFormat>(value) }),
    })}
    {@render menu({
      id: 'week',
      label: m.region_week_start(),
      desc: m.region_week_start_desc(),
      options: v.weeks,
      value: values.week_start ?? AUTO,
      patch: (value) => ({ week_start: formatOf<WeekStart>(value) }),
    })}
    {@render menu({
      id: 'num',
      label: m.region_num_fmt(),
      desc: m.region_num_fmt_desc(),
      options: v.numbers,
      value: values.number_format ?? AUTO,
      patch: (value) => ({ number_format: formatOf<NumberFormat>(value) }),
    })}
  </SettingsCard>
{/snippet}

<SettingsPage title={m.nav_language()} lead={m.nav_language_desc()} {cards} {isMobile} />

<style>
  .langs {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 12px;
  }

  .langs.mob {
    gap: 8px;
    padding: 10px;
  }

  .lang {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px 12px 12px;
    border-radius: 20px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
    text-align: left;
    transition:
      box-shadow 220ms,
      background-color 300ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .mob .lang {
    background: var(--surface2);
  }

  .lang.on {
    box-shadow:
      0 0 0 2.5px var(--acc),
      var(--sh1);
  }

  @media (hover: hover) {
    .lang:hover {
      transform: translateY(-2px);
    }
  }

  .lang:active {
    transform: scale(0.98);
  }

  .tile {
    width: 42px;
    height: 42px;
    flex-shrink: 0;
    border-radius: 14px;
    display: grid;
    place-items: center;
    background: var(--sunken);
    color: var(--mfg);
    font-size: 13.5px;
    font-weight: 800;
    letter-spacing: 0.04em;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .tile :global(svg) {
    font-size: 20px;
  }

  .on .tile {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .name,
  .sub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .name {
    font-size: 15px;
    font-weight: 800;
  }

  .sub {
    font-size: 13px;
    color: var(--mfg);
  }

  .preview {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    padding: 12px;
  }

  /* With little room by a large font the date takes more of the row than the number: as much as it is wide */
  .preview.tight {
    grid-template-columns: repeat(3, minmax(min-content, 1fr));
  }

  .preview.mob {
    padding: 10px;
  }

  .preview > div {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 14px 16px;
    border-radius: 18px;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--bd);
  }

  /* Three tiles from 427px on: with 16px at the sides "2026-11-29" would be cut off up to 429px */
  .preview.mob > div {
    padding: 14px;
    background: var(--surface2);
  }

  dt {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  dt :global(svg) {
    flex-shrink: 0;
    font-size: 15px;
  }

  dt span,
  dd {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  dd {
    margin: 0;
    font-size: 18px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .mob dd {
    font-size: 15px;
  }

  /* A small phone: three lines, each value whole beside its name (three tiles would cut "29.11.2026" off) */
  .preview.small {
    grid-template-columns: minmax(0, 1fr);
  }

  .preview.small > div {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
  }
</style>
