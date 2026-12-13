// Taken over from Roedy Mail (`apps/web/src/lib/appearance.test.ts`) without the sidebar and the mailbox design.
import { describe, expect, it, vi } from 'vitest';
import { appearanceValues, type AppearanceContext, type AppearanceInput } from '#lib/appearance.ts';
import { RESET0 } from '#lib/state/prefs.svelte.ts';

function setup(patch: Partial<AppearanceInput> = {}) {
  const ctx: AppearanceContext = { set: vi.fn(), scrollTo: vi.fn() };
  const input: AppearanceInput = {
    values: { ...RESET0 },
    ...patch,
  };
  return { ctx, v: appearanceValues(input, ctx) };
}

describe('Appearance', () => {
  it('shows the defaults like RESET0: the system’s colour scheme', () => {
    const { v } = setup();
    expect(v.modeCards.map((c) => [c.label, c.on])).toEqual([
      ['Light', false],
      ['Dark', false],
      ['System', true],
    ]);
    // Nothing about an accent: it is the fixed colour of the area.
    expect(Object.keys(v).sort()).toEqual(['densityOpts', 'fontOpts', 'modeCards', 'tabs', 'tgAnim']);
  });

  it('returns preview and icon per mode from MODE_PREV', () => {
    const { v } = setup();
    expect(v.modeCards[0]).toMatchObject({ icon: 'ti-sun', panel: '#fffdfa', inkc: '#2b221c' });
    expect(v.modeCards[2]).toMatchObject({ icon: 'ti-device-desktop', line: 'rgba(150,130,110,.45)' });
  });

  it('saves every choice via prefs', () => {
    const { v, ctx } = setup();
    v.modeCards[1]!.onClick();
    expect(vi.mocked(ctx.set).mock.calls).toEqual([[{ mode: 'dark' }]]);
  });

  it('scrolls to the sections via the tabs', () => {
    const { v, ctx } = setup();
    expect(v.tabs.map((t) => t.label)).toEqual(['Color scheme', 'Text & animation', 'Layout']);
    v.tabs.forEach((t) => t.onClick());
    expect(vi.mocked(ctx.scrollTo).mock.calls.flat()).toEqual(['mode', 'text', 'layout']);
  });

  it('offers font size, density and animations and saves a choice', () => {
    const { v, ctx } = setup();
    expect(v.fontOpts.map((o) => [o.label, o.on])).toEqual([
      ['Small', false],
      ['Medium', true],
      ['Large', false],
    ]);
    expect(v.densityOpts.map((o) => [o.value, o.on])).toEqual([
      ['compact', false],
      ['normal', true],
      ['comfortable', false],
    ]);
    expect(v.tgAnim.on).toBe(true);
    v.fontOpts[0]!.onClick();
    v.densityOpts[2]!.onClick();
    v.tgAnim.onClick();
    expect(vi.mocked(ctx.set).mock.calls).toEqual([
      [{ font_size: 'small' }],
      [{ density: 'comfortable' }],
      [{ animations: false }],
    ]);
  });
});
