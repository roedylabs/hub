// Taken over from Roedy Mail (`apps/web/src/lib/appearance.test.ts`) without the sidebar and the mailbox design.
import { describe, expect, it } from 'vitest';
import { appearanceValues, modeLabel } from '#lib/appearance.ts';
import { RESET0 } from '#lib/state/prefs.svelte.ts';

describe('Appearance', () => {
  it('shows the defaults like RESET0: the system’s colour scheme', () => {
    const v = appearanceValues(RESET0);
    expect(v.modeCards.map((c) => [c.name, c.label, c.on])).toEqual([
      ['light', 'Light', false],
      ['dark', 'Dark', false],
      ['system', 'System', true],
    ]);
    // Nothing about an accent: it is the fixed colour of the area.
    expect(Object.keys(v).sort()).toEqual(['densityOpts', 'fontOpts', 'modeCards']);
  });

  it('marks the stored colour scheme', () => {
    expect(
      appearanceValues({ mode: 'dark' })
        .modeCards.filter((c) => c.on)
        .map((c) => c.name),
    ).toEqual(['dark']);
    expect(
      appearanceValues({ mode: 'light' })
        .modeCards.filter((c) => c.on)
        .map((c) => c.name),
    ).toEqual(['light']);
  });

  it('draws each scheme in its own fixed colours, System half light, half dark', () => {
    const [light, dark, system] = appearanceValues(RESET0).modeCards;
    expect(light).toMatchObject({ icon: 'ti-sun', bg: '#f3eee7', card: '#fffdfa', line: '#d6cabd', line2: '#e6ddd2' });
    expect(dark).toMatchObject({ icon: 'ti-moon', bg: '#181411', card: '#221d19', line: '#4a4038', line2: '#352d27' });
    expect(system).toMatchObject({
      icon: 'ti-device-desktop',
      bg: 'linear-gradient(90deg,#f3eee7 50%,#181411 50%)',
      card: 'linear-gradient(90deg,#fffdfa 50%,#221d19 50%)',
      line: 'linear-gradient(90deg,#d6cabd 50%,#4a4038 50%)',
      line2: 'linear-gradient(90deg,#e6ddd2 50%,#352d27 50%)',
    });
  });

  it('offers font size and density in their order', () => {
    const v = appearanceValues(RESET0);
    expect(v.fontOpts).toEqual([
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
    ]);
    expect(v.densityOpts).toEqual([
      { value: 'compact', label: 'Compact' },
      { value: 'normal', label: 'Normal' },
      { value: 'comfortable', label: 'Comfortable' },
    ]);
  });

  it('names each colour scheme', () => {
    expect(['light', 'dark', 'system'].map((m) => modeLabel(m as 'light'))).toEqual(['Light', 'Dark', 'System']);
  });
});
