// Taken over from Roedy Mail (`apps/web/src/lib/components/Toast.test.ts`) with the toast as one prop and without
// the place above Mail's tab bar.
import { derivedAccentVars, MODES, PALETTE, type Accent, type CssVars, type ModeName } from '@roedy/tokens';
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsFormDialog from './settings/SettingsFormDialog.svelte';
import Toast from './Toast.svelte';
import { TOAST_HOVER } from '../color.ts';
import { connectSettings } from '../settings.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import { contrast, hex, mixOklab, over, type Rgb } from '../testing/contrast.ts';
import { violations } from '../testing/axe.ts';
import { pointer } from '../testing/pointer.ts';
import { TOAST_BOTTOM, toastLift } from '../toast-lift.svelte.ts';

const SOURCE = readFileSync(join(import.meta.dirname, 'Toast.svelte'), 'utf8');

const swipe = { animations: false, hold: () => {}, away: () => {}, back: () => {} };

const notice = { id: 1, text: 'Saved', undo: false, error: false };
const withUndo = { id: 2, text: 'Device signed out', undo: true, error: false };

afterEach(() => {
  ui.toasts.discard();
});

// Colors of pill and "Undo" from the component's source (`SOURCE`)
function rule(selector: string): string {
  const escaped = selector.replace(/[\\^$.*+?()[\]{}|:]/g, '\\$&');
  const body = new RegExp(`^ {2}${escaped} \\{([^}]*)\\}`, 'm').exec(SOURCE)?.[1];
  if (body === undefined) throw new Error(`Rule ${selector} missing in Toast.svelte`);
  return body;
}

const varOf = (body: string, prop: string) => new RegExp(`${prop}: var\\((--[\\w-]+)\\)`).exec(body)?.[1];

/** The palette's colours as an app's; honey, the lightest, with the smaller shares it needs. */
const COLOURS = Object.entries(PALETTE).map(([name, [base, ink]]): [string, Accent] => [
  name,
  { base, ink, shares: name === 'honey' ? { light: { '--deep': 48 }, dark: { '--toastacc': 43 } } : undefined },
]);

/** Value of a variable for an accent: base value, `var(--acc)` or `color-mix(in oklab, var(--acc) P%, #rrggbb)`. */
function resolve(mode: ModeName, name: string, { base, shares }: Accent): Rgb {
  const vars: CssVars = { ...MODES[mode], ...derivedAccentVars(mode, shares), '--acc': 'var(--acc)' };
  const value = vars[name as `--${string}`] ?? '';
  if (value === 'var(--acc)') return hex(base);
  const mix = /^color-mix\(in oklab, var\(--acc\) (\d+)%, (#[0-9a-f]{6})\)$/.exec(value);
  if (mix) return mixOklab(hex(base), hex(mix[2]!), Number(mix[1]) / 100);
  if (/^#[0-9a-f]{6}$/.test(value)) return hex(value);
  throw new Error(`${name} unknown: ${value}`);
}

// WCAG AA 4.5:1 plus a margin for the approximation in `../testing/contrast.ts`
const MIN_CONTRAST = 4.6;

describe('toast', () => {
  it('announces a notice as status and an error as alert', () => {
    const ok = render(Toast, { toast: { id: 1, text: 'Saved', error: false }, isMobile: false });
    expect(ok.getByRole('status')).toHaveTextContent('Saved');
    ok.unmount();
    const err = render(Toast, { toast: { id: 2, text: 'Couldn’t save', error: true }, isMobile: true });
    expect(err.getByRole('alert')).toHaveTextContent('Couldn’t save');
  });

  it('shows the text and "Undo"', async () => {
    const onundo = vi.fn();
    const { getByRole } = render(Toast, { toast: withUndo, isMobile: false, onundo, swipe });
    expect(getByRole('status')).toHaveTextContent('Device signed out');
    await fireEvent.click(getByRole('button', { name: 'Undo' }));
    expect(onundo).toHaveBeenCalled();
  });

  it('undoes the action of `ui.toasts` without `onundo`', async () => {
    const revert = vi.fn();
    ui.toasts.defer({ text: 'Device signed out', revert });
    const { getByRole } = render(Toast, { toast: ui.toast!, isMobile: false });
    await fireEvent.click(getByRole('button', { name: 'Undo' }));
    expect(revert).toHaveBeenCalledOnce();
    expect(ui.toast).toBeNull();
  });

  it('stays in place in the desktop layout (`swipe` null) and "Undo" still works with the mouse', async () => {
    const onundo = vi.fn();
    const { getByRole } = render(Toast, { toast: withUndo, isMobile: false, onundo, swipe: null });
    const toast = getByRole('status');
    const at = (x: number, y: number) => ({
      clientX: x,
      clientY: y,
      pointerId: 1,
      isPrimary: true,
      pointerType: 'mouse',
    });
    await fireEvent.pointerDown(toast, at(100, 100));
    await fireEvent.pointerMove(window, at(100, 200));
    await fireEvent.pointerUp(window, at(100, 200));
    expect(toast.style.translate).toBe('');
    await fireEvent.click(getByRole('button', { name: 'Undo' }));
    expect(onundo).toHaveBeenCalled();
  });

  it('shows notices without undo, on mobile too', () => {
    const { getByRole, queryByRole } = render(Toast, { toast: notice, isMobile: true, swipe });
    expect(queryByRole('button')).toBeNull();
    expect(getByRole('status')).toHaveClass('mobile');
    // The pill ends with its padding right after the text, nothing after it.
    expect(getByRole('status').lastElementChild).toHaveClass('text');
  });

  it('sits above the bar "Unsaved changes" while there is one and glides there', async () => {
    const view = render(Toast, { toast: notice, isMobile: false, lift: 106 });
    expect(view.getByRole('status')).toHaveInlineStyle({ bottom: '106px' });
    await view.rerender({ toast: notice, isMobile: false, lift: null });
    // Without the bar back to the position from the stylesheet.
    expect(view.getByRole('status')).toHaveInlineStyle({ bottom: '' });
    expect(rule('.toast')).toMatch(/transition: bottom var\(--dur, 220ms\) ease;/);
  });

  it('has its size measured while it shows, to go out of the way of a dialog’s buttons', () => {
    const leave = vi.fn();
    const add = vi.spyOn(toastLift, 'addToast').mockReturnValue(leave);
    try {
      const view = render(Toast, { toast: notice, isMobile: false });
      expect(add.mock.calls).toEqual([[view.getByRole('status')]]);
      view.unmount();
      expect(leave).toHaveBeenCalledOnce();
    } finally {
      add.mockRestore();
    }
    // It is measured at this place.
    expect(rule('.toast')).toContain(` bottom: ${TOAST_BOTTOM}px;`);
  });

  describe('over an open dialog', () => {
    /** "Add app" on the phone, with the focus in its field. */
    const sheet = async (oncancel = vi.fn()) => {
      const view = render(SettingsFormDialog, {
        icon: 'ti-plus',
        title: 'Add app',
        text: 'The hub shows the app under its address.',
        ok: 'Add',
        focus: 'ap-slug',
        onconfirm: vi.fn(),
        oncancel,
        isMobile: true,
        children: createRawSnippet(() => ({ render: () => '<input id="ap-slug" aria-label="Address" />' })),
      });
      await vi.waitFor(() => expect(view.getByLabelText('Address')).toHaveFocus());
      return view;
    };

    it('lies above it: the dialogs and the toast take their layers from the tokens', () => {
      const layer = (file: string) =>
        [...readFileSync(join(import.meta.dirname, file), 'utf8').matchAll(/z-index: ([^;]+);/g)].map(([, z]) => z);
      expect(layer('Toast.svelte')).toEqual(['var(--z-toast)']);
      for (const file of [
        'ConfirmDialog.svelte',
        'settings/SettingsDialog.svelte',
        'settings/SettingsFormDialog.svelte',
      ])
        expect(layer(file), file).toEqual(['var(--z-dialog)']);
    });

    it('keeps the focus in it when pressed; without a dialog its text can be selected', async () => {
      const view = render(Toast, { toast: withUndo, isMobile: true });
      // `fireEvent` says whether the press went on: one that is prevented neither moves the focus nor selects.
      expect(await fireEvent.mouseDown(view.getByText('Device signed out'))).toBe(true);
      const dialog = await sheet();
      expect(await fireEvent.mouseDown(view.getByText('Device signed out'))).toBe(false);
      expect(await fireEvent.mouseDown(view.getByRole('button', { name: 'Undo' }))).toBe(false);
      expect(dialog.getByLabelText('Address')).toHaveFocus();
    });

    it('takes a tap and a swipe for itself: the sheet neither closes nor moves', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const oncancel = vi.fn();
        const onundo = vi.fn();
        const away = vi.fn();
        const dialog = await sheet(oncancel);
        const view = render(Toast, { toast: withUndo, isMobile: true, onundo, swipe: { ...swipe, away } });
        const toast = view.getByRole('status');
        const undo = view.getByRole('button', { name: 'Undo' });
        pointer('pointerdown', 100, 100, undo);
        pointer('pointerup', 100, 100, undo);
        await fireEvent.mouseDown(undo);
        await fireEvent.click(undo);
        expect(onundo).toHaveBeenCalledOnce();

        pointer('pointerdown', 100, 100, toast);
        pointer('pointermove', 100, 110);
        pointer('pointermove', 100, 300);
        expect(toast.style.translate).not.toBe('');
        expect(dialog.getByRole('dialog').style.translate).toBe('');
        pointer('pointerup', 100, 300);
        window.dispatchEvent(new MouseEvent('click'));
        await vi.advanceTimersByTimeAsync(10);
        expect(away).toHaveBeenCalledOnce();
        expect(oncancel).not.toHaveBeenCalled();
        expect(dialog.getByRole('dialog').style.translate).toBe('');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('stands at its place as it appears; only a later change of it glides', async () => {
    const { getByRole } = render(Toast, { toast: notice, isMobile: true, lift: 106 });
    expect(getByRole('status')).toHaveStyle({ bottom: '106px', transition: 'none' });
    await vi.waitFor(() => expect(getByRole('status').style.transition).toBe(''));
  });

  it('reports errors as `alert` with a warning icon and without undo', () => {
    const { getByRole, queryByRole, container } = render(Toast, {
      toast: { id: 3, text: 'Change not saved. Please try again.', undo: true, error: true },
      isMobile: false,
      swipe,
    });
    expect(getByRole('alert')).toHaveTextContent('Change not saved.');
    expect(queryByRole('button')).toBeNull();
    expect(container.querySelector('.tile.err')).not.toBeNull();
  });

  it('takes more than one line on a phone where a large font leaves less room than drawn', async () => {
    const width = window.innerWidth;
    vi.stubGlobal('innerWidth', 360);
    const view = render(Toast, { toast: notice, isMobile: true });
    expect(view.getByRole('status')).not.toHaveClass('tight');
    connectSettings({ fontSize: () => 'large' });
    await tick();
    expect(view.getByRole('status')).toHaveClass('tight');
    await view.rerender({ isMobile: false });
    expect(view.getByRole('status')).not.toHaveClass('tight');
    connectSettings({});
    vi.stubGlobal('innerWidth', width);
  });

  it('can be swiped (`data-g="toast"`)', () => {
    const { getByRole } = render(Toast, { toast: withUndo, isMobile: true, swipe });
    expect(getByRole('status')).toHaveAttribute('data-g', 'toast');
  });

  it('has no accessibility violations, with and without "Undo"', async () => {
    const view = render(Toast, { toast: withUndo, isMobile: false });
    expect(await violations(view)).toEqual([]);
    await view.rerender({ toast: notice, isMobile: false });
    expect(await violations(view)).toEqual([]);
  });

  describe('contrast of "Undo"', () => {
    const pill = varOf(rule('.toast'), 'background');
    const text = varOf(rule('.undo'), 'color');
    const hover = /background: color-mix\(in oklab, var\(--inkfg\) (\d+(?:\.\d+)?)%, transparent\)/.exec(
      rule('.undo:hover'),
    )?.[1];

    it('sits in `--toastacc` on `--ink`, hover from `--inkfg`', () => {
      expect(pill).toBe('--ink');
      expect(text).toBe('--toastacc');
      expect(hover).toBe('8');
      // The contrast tests of the accents use the same hover surface.
      expect(Number(hover) / 100).toBe(TOAST_HOVER);
      expect(rule('.mobile .undo')).not.toMatch(/color:/);
    });

    for (const mode of ['light', 'dark'] as const) {
      it(`reaches ${MIN_CONTRAST}:1 in ${mode} mode with every accent color, also on hover`, () => {
        for (const [name, accent] of COLOURS) {
          const bg = resolve(mode, pill!, accent);
          const fg = resolve(mode, text!, accent);
          // `color-mix(…, transparent)` is `--inkfg` with opacity over the pill
          const hovered = over(bg, hex(MODES[mode]['--inkfg']), Number(hover) / 100);
          expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
          expect(contrast(fg, hovered), `${name} (Hover)`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
      });
    }
  });
});
