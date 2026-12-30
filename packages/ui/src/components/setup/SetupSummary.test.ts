// The summary of a setup: what a row shows and has at its end, per width and level, and while the setup finishes.
import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOARD } from '../../logos.test.data.ts';
import { connectSettings } from '../../settings.svelte.ts';
import type { SetupSummaryRow } from '../../setup-frame.ts';
import { stepLook } from '../../setup-layout.ts';
import { violations } from '../../testing/axe.ts';
import SetupSummary from './SetupSummary.svelte';

const DESKTOP = window.innerWidth;

afterEach(() => {
  width(DESKTOP);
  connectSettings({});
});

function width(px: number) {
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

const HUB: SetupSummaryRow = { key: 'hub', icon: 'ti-plug-connected', label: 'Roedy Hub', value: 'hub.example.com' };

const summary = (rows: SetupSummaryRow[], { w = 1280, level = 0, ...props } = {}) =>
  render(SetupSummary, { rows, look: stepLook(w, w >= 1000, level), level, ...props });
const row = (extra: Partial<SetupSummaryRow>, options = {}) => {
  const view = summary([{ ...HUB, ...extra }], options);
  return { view, li: view.getByRole('listitem') };
};

describe('SetupSummary', () => {
  it('lists every entry with its label and value, by the name of the list', async () => {
    const view = summary([
      HUB,
      { key: 'store', icon: 'ti-database', label: 'Storage', value: '/data', done: 'Checked' },
    ]);
    const list = view.getByRole('list', { name: 'Summary' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
    ).toEqual(['Roedy Hub hub.example.com', 'Storage /data Checked']);
    expect(await violations(view)).toEqual([]);
    view.unmount();
    expect(summary([HUB], { label: 'Your details' } as never).getByRole('list')).toHaveAccessibleName('Your details');
  });

  it('shows an icon, initials or a logo in the tile, or a picture in its place', () => {
    const tile = (extra: Partial<SetupSummaryRow>) => {
      const { view, li } = row(extra);
      const el = li.querySelector('.tile')!;
      const shows = [el.tagName, el.querySelector('svg.tabler-icon') !== null, el.textContent.trim()];
      const logo = el.querySelector('[data-app]')?.getAttribute('data-app') ?? null;
      const image = el.getAttribute('src');
      view.unmount();
      return [...shows, logo, image];
    };
    expect(tile({})).toEqual(['SPAN', true, '', null, null]);
    expect(tile({ ini: 'AB' })).toEqual(['SPAN', false, 'AB', null, null]);
    expect(tile({ logo: BOARD })).toEqual(['SPAN', false, '', BOARD.key, null]);
    expect(tile({ picture: '/logo.svg' })).toEqual(['IMG', false, '', null, '/logo.svg']);
  });

  it('leads back to the step with "Change", a pencil where the values need the width', async () => {
    const onchange = vi.fn();
    const wide = row({ onchange });
    const change = within(wide.li).getByRole('button', { name: 'Change Roedy Hub' });
    expect(change).toHaveAttribute('title', 'Change Roedy Hub');
    expect(change).toHaveTextContent('Change');
    await fireEvent.click(change);
    expect(onchange).toHaveBeenCalledOnce();
    wide.view.unmount();

    // A phone, and a window under 600 px with the desktop's layout.
    for (const [w, layout] of [
      [390, 390],
      [560, 560],
    ] as const) {
      width(w);
      const { view, li } = row({ onchange }, { w: layout });
      const pencil = within(li).getByRole('button', { name: 'Change Roedy Hub' });
      expect(pencil).toHaveTextContent(/^$/);
      expect(pencil.querySelector('svg')).not.toBeNull();
      view.unmount();
    }
  });

  it('shows a check that says why nothing is to change, and nothing without either', () => {
    const done = row({ done: 'Set up by Roedy Board' });
    expect(within(done.li).queryByRole('button')).toBeNull();
    expect(within(done.li).getByText('Set up by Roedy Board').parentElement).toHaveAttribute(
      'title',
      'Set up by Roedy Board',
    );
    done.view.unmount();
    const { li } = row({});
    expect([...li.children].map((el) => el.classList[0])).toEqual(['tile', 'text']);
  });

  it('gets lower with the level and drops the second lines at the denser ones, unless one always shows', () => {
    const at = (level: number, w: number, extra: Partial<SetupSummaryRow> = {}) => {
      const { view, li } = row({ sub: 'Second line', ...extra }, { level, w });
      const got = [li.style.minHeight, li.parentElement!.style.getPropertyValue('--tile'), !!li.querySelector('.sub')];
      view.unmount();
      return got;
    };
    expect([0, 3, 4, 6, 9].map((level) => at(level, 1280))).toEqual([
      ['62px', '40px', true],
      ['54px', '34px', true],
      ['48px', '32px', false],
      ['44px', '30px', false],
      ['44px', '30px', false],
    ]);
    expect([0, 2, 3, 4].map((level) => at(level, 390))).toEqual([
      ['60px', '38px', true],
      ['52px', '34px', true],
      ['48px', '32px', false],
      ['48px', '32px', false],
    ]);
    expect(at(6, 1280, { subAlways: true })[2]).toBe(true);
  });

  it('breaks an address after its signs', () => {
    const { li } = row({ value: 'alex@example.com', email: true });
    const value = li.querySelector('.value')!;
    expect(value.querySelectorAll('wbr')).toHaveLength(2);
    expect(value.textContent.trim()).toBe('alex@example.com');
  });

  it('locks "Change" while the setup finishes', async () => {
    const onchange = vi.fn();
    const { li } = row({ onchange }, { busy: true });
    expect(li.parentElement).toHaveClass('busy');
    const change = within(li).getByRole('button', { name: 'Change Roedy Hub' });
    expect(change).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(change);
    expect(onchange).not.toHaveBeenCalled();
  });

  it('has German texts', () => {
    connectSettings({ lang: () => 'de' });
    const { view, li } = row({ onchange: () => {} });
    expect(view.getByRole('list', { name: 'Zusammenfassung' })).toBeInTheDocument();
    expect(within(li).getByRole('button', { name: 'Roedy Hub ändern' })).toHaveTextContent('Ändern');
  });
});
