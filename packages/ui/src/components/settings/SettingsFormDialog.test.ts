// The form dialog of the settings: a modal on the desktop, a sheet on the phone; head and buttons around a form.
import { fireEvent, render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import { ui } from '../../state/ui.svelte.ts';
import { violations } from '../../testing/axe.ts';
import { pointer } from '../../testing/pointer.ts';
import { toastLift } from '../../toast-lift.svelte.ts';
import SettingsFormDialog from './SettingsFormDialog.svelte';

afterEach(() => connectSettings({}));

const form = createRawSnippet(() => ({
  render: () => '<div><label for="fm-name">Name</label><input id="fm-name" type="text" /></div>',
}));

const invite = (extra = {}) =>
  render(SettingsFormDialog, {
    icon: 'ti-user-plus',
    title: 'Invite people',
    text: 'They get an email with a link to set up their account.',
    ok: 'Send invitations',
    okIcon: 'ti-send',
    onconfirm: vi.fn(),
    oncancel: vi.fn(),
    isMobile: false,
    children: form,
    ...extra,
  });

describe('SettingsFormDialog', () => {
  it('is a modal dialog named by its title and described by its lead, with the form inside', () => {
    const view = invite();
    const dialog = view.getByRole('dialog', { name: 'Invite people' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('They get an email with a link to set up their account.');
    expect(view.getByRole('heading', { level: 2, name: 'Invite people' })).toBeInTheDocument();
    expect(view.getByLabelText('Name')).toBeInTheDocument();
    expect(view.container.querySelector('.body .form')).toContainElement(view.getByLabelText('Name'));
  });

  it('has Close and Cancel before the action on the desktop, and no grab handle', () => {
    const view = invite();
    expect(view.container.querySelector('.layer')).not.toHaveClass('mob');
    expect(view.container.querySelector('.grip')).toBeNull();
    expect(view.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    const buttons = [...view.container.querySelectorAll('.foot button')].map((b) => b.textContent.trim());
    expect(buttons).toEqual(['Cancel', 'Send invitations']);
    expect(view.getByRole('button', { name: 'Send invitations' })).toHaveClass('primary');
  });

  it('is a sheet with a grab handle on the phone: no Close, the action above Cancel', () => {
    const view = invite({ isMobile: true });
    expect(view.container.querySelector('.layer')).toHaveClass('mob');
    expect(view.container.querySelector('.grip')).toHaveAttribute('aria-hidden', 'true');
    expect(view.queryByRole('button', { name: 'Close' })).toBeNull();
    const buttons = [...view.container.querySelectorAll('.foot button')].map((b) => b.textContent.trim());
    expect(buttons).toEqual(['Send invitations', 'Cancel']);
  });

  it('leaves the action alone for a result', () => {
    const view = invite({ single: true, ok: 'Done', okIcon: 'ti-check' });
    expect(view.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(view.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('has a toast above its only button on the phone, and beside the action where Cancel is under it', async () => {
    const leave = vi.fn();
    const add = vi.spyOn(toastLift, 'addSheet').mockReturnValue(leave);
    const desktop = vi.spyOn(toastLift, 'addDialog');
    try {
      const view = invite({ isMobile: true });
      const foot = view.container.querySelector('.foot');
      expect(add.mock.calls).toEqual([[foot, false]]);
      // The same dialog goes on with its result ("Done").
      await view.rerender({ single: true, ok: 'Done' });
      expect(leave).toHaveBeenCalledOnce();
      expect(add.mock.calls[1]).toEqual([foot, true]);
      view.unmount();
      expect(leave).toHaveBeenCalledTimes(2);

      expect(desktop).not.toHaveBeenCalled();

      // The desktop's dialog is in the middle of the window: the toast moves only where it would touch the buttons.
      add.mockClear();
      const { container } = invite({ single: true, ok: 'Done' });
      expect(add).not.toHaveBeenCalled();
      expect(desktop.mock.calls).toEqual([[container.querySelector('.foot')]]);
    } finally {
      add.mockRestore();
      desktop.mockRestore();
    }
  });

  it('starts with the focus on Cancel, on the only button, or on the field the page names', async () => {
    const view = invite();
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'Cancel' })));
    view.unmount();

    const result = invite({ single: true, ok: 'Done' });
    await vi.waitFor(() => expect(document.activeElement).toBe(result.getByRole('button', { name: 'Done' })));
    result.unmount();

    const named = invite({ focus: 'fm-name' });
    await vi.waitFor(() => expect(document.activeElement).toBe(named.getByLabelText('Name')));
  });

  it('leaves the focus with a message that came in front of it meanwhile', () => {
    vi.useFakeTimers();
    const opener = document.createElement('button');
    const message = document.createElement('button');
    document.body.append(opener);
    try {
      for (const extra of [{}, { focus: 'fm-name' }, { isMobile: true }]) {
        opener.focus();
        const view = invite(extra);
        // Such as "No connection": it goes onto the body, and its button takes the focus.
        document.body.append(message);
        message.focus();
        vi.advanceTimersByTime(100);
        expect(message).toHaveFocus();
        message.remove();
        view.unmount();
      }
    } finally {
      opener.remove();
      message.remove();
      vi.useRealTimers();
    }
  });

  it('keeps the focus inside and returns it to what opened the dialog', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const view = invite();
    const cancel = view.getByRole('button', { name: 'Cancel' });
    await vi.waitFor(() => expect(document.activeElement).toBe(cancel));

    const ok = view.getByRole('button', { name: 'Send invitations' });
    ok.focus();
    await fireEvent.keyDown(ok, { key: 'Tab' });
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Close' }));
    await fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(ok);

    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('closes with Close, Cancel, Escape and the backdrop', async () => {
    const oncancel = vi.fn();
    const view = invite({ oncancel });
    await fireEvent.click(view.getByRole('button', { name: 'Close' }));
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    await fireEvent.keyDown(view.getByLabelText('Name'), { key: 'Escape' });
    await fireEvent.click(view.container.querySelector('.scrim')!);
    expect(oncancel).toHaveBeenCalledTimes(4);
  });

  it('glides down on the phone before Cancel, Escape and the backdrop close it, also while the action runs', async () => {
    vi.useFakeTimers();
    try {
      const oncancel = vi.fn();
      const view = invite({ oncancel, isMobile: true, busy: true });
      const sheet = view.getByRole('dialog');
      const closes = [
        () => fireEvent.click(view.getByRole('button', { name: 'Cancel' })),
        () => fireEvent.keyDown(view.getByLabelText('Name'), { key: 'Escape' }),
        () => fireEvent.click(view.container.querySelector('.scrim')!),
      ];
      for (const [i, close] of closes.entries()) {
        await close();
        expect(sheet.style.translate).toBe('0px 48px');
        expect(oncancel).toHaveBeenCalledTimes(i);
        vi.advanceTimersByTime(380);
        expect(oncancel).toHaveBeenCalledTimes(i + 1);
        // The test keeps it open: back in place.
        vi.advanceTimersByTime(20);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes only once when Escape or Cancel come while a drag slides it out', async () => {
    vi.useFakeTimers();
    try {
      const oncancel = vi.fn();
      const onconfirm = vi.fn();
      const view = invite({ oncancel, onconfirm, isMobile: true });
      const sheet = view.getByRole('dialog');
      Object.defineProperty(sheet, 'offsetHeight', { value: 400 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 300);
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 300);
      window.dispatchEvent(new MouseEvent('click'));
      expect(sheet.style.translate).toBe('0px 424px');
      await fireEvent.keyDown(view.getByLabelText('Name'), { key: 'Escape' });
      await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
      await fireEvent.click(view.getByRole('button', { name: 'Send invitations' }));
      expect(oncancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(250);
      expect(oncancel).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(400);
      expect(oncancel).toHaveBeenCalledTimes(1);
      expect(onconfirm).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes when dragged down on the phone, at once without animations', async () => {
    vi.useFakeTimers();
    ui.animations = false;
    try {
      const oncancel = vi.fn();
      const view = invite({ oncancel, isMobile: true });
      const sheet = view.getByRole('dialog');
      Object.defineProperty(sheet, 'offsetHeight', { value: 400 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 300);
      expect(sheet.style.translate).toBe('0px 190px');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 300);
      window.dispatchEvent(new MouseEvent('click'));
      vi.advanceTimersByTime(0);
      expect(oncancel).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(20);
      await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
      expect(oncancel).toHaveBeenCalledTimes(2);
    } finally {
      ui.animations = true;
      vi.useRealTimers();
    }
  });

  it('keeps Escape to itself', async () => {
    const outer = vi.fn();
    const view = invite();
    document.body.addEventListener('keydown', outer);
    await fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' });
    expect(outer).not.toHaveBeenCalled();
    await fireEvent.keyDown(view.getByRole('dialog'), { key: 'Enter' });
    expect(outer).toHaveBeenCalledOnce();
    document.body.removeEventListener('keydown', outer);
  });

  it('sends with the action, not while it waits', async () => {
    const onconfirm = vi.fn();
    const view = invite({ onconfirm, disabled: true });
    const ok = view.getByRole('button', { name: 'Send invitations' });
    expect(ok).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(ok);
    expect(onconfirm).not.toHaveBeenCalled();

    await view.rerender({ disabled: false });
    expect(ok).not.toHaveAttribute('aria-disabled');
    await fireEvent.click(ok);
    expect(onconfirm).toHaveBeenCalledOnce();
  });

  it('shows what runs and can still be closed meanwhile', async () => {
    const onconfirm = vi.fn();
    const oncancel = vi.fn();
    const view = invite({ busy: true, busyLabel: 'Sending …', onconfirm, oncancel });
    const ok = view.getByRole('button', { name: 'Sending …' });
    expect(ok).toHaveAttribute('aria-busy', 'true');
    await fireEvent.click(ok);
    expect(onconfirm).not.toHaveBeenCalled();

    const cancel = view.getByRole('button', { name: 'Cancel' });
    expect(cancel).not.toHaveAttribute('aria-disabled');
    await fireEvent.click(cancel);
    await fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' });
    await fireEvent.click(view.getByRole('button', { name: 'Close' }));
    await fireEvent.click(view.container.querySelector('.scrim')!);
    expect(oncancel).toHaveBeenCalledTimes(4);
  });

  it('says "One moment …" while the action runs unless the page names it, and speaks German', () => {
    const view = invite({ busy: true });
    expect(view.getByRole('button', { name: 'One moment …' })).toBeInTheDocument();
    view.unmount();

    connectSettings({ lang: () => 'de' });
    const german = invite({ busy: true });
    expect(german.getByRole('button', { name: 'Einen Moment …' })).toBeInTheDocument();
    expect(german.getByRole('button', { name: 'Abbrechen' })).toBeInTheDocument();
    expect(german.getByRole('button', { name: 'Schließen' })).toBeInTheDocument();
  });

  it('draws the tile in the accent unless the page gives its colours', async () => {
    const view = invite();
    const tile = view.container.querySelector<HTMLElement>('.tile')!;
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile.style.background).toBe('');
    await view.rerender({ tile: { bg: 'var(--honey)', fg: 'var(--honey-ink)' } });
    expect(tile.style.background).toBe('var(--honey)');
    expect(tile.style.color).toBe('var(--honey-ink)');
  });

  it('writes the buttons in 15 px, 46 px high on the desktop and 52 px on the phone', async () => {
    const view = invite();
    const ok = view.getByRole('button', { name: 'Send invitations' });
    expect(ok.style.fontSize).toBe('15px');
    expect(ok.style.height).toBe('46px');
    await view.rerender({ isMobile: true });
    expect(view.getByRole('button', { name: 'Send invitations' }).style.height).toBe('52px');
    expect(view.getByRole('button', { name: 'Cancel' }).style.height).toBe('52px');
  });

  it('lets the body scroll only when the form does not fit (the phone always can)', async () => {
    const sizes = new Map<Element, () => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        #run: () => void;
        constructor(run: () => void) {
          this.#run = run;
        }
        observe(el: Element) {
          sizes.set(el, this.#run);
        }
        unobserve() {}
        disconnect() {
          sizes.clear();
        }
      },
    );
    try {
      const view = invite();
      const body = view.container.querySelector<HTMLElement>('.body')!;
      const inner = view.container.querySelector<HTMLElement>('.form')!;
      expect(body).not.toHaveClass('tight');
      expect(sizes.has(body) && sizes.has(inner)).toBe(true);

      Object.defineProperty(inner, 'offsetHeight', { value: 900, configurable: true });
      Object.defineProperty(body, 'clientHeight', { value: 400, configurable: true });
      sizes.get(body)!();
      await vi.waitFor(() => expect(body).toHaveClass('tight'));

      Object.defineProperty(body, 'clientHeight', { value: 1000, configurable: true });
      sizes.get(body)!();
      await vi.waitFor(() => expect(body).not.toHaveClass('tight'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  for (const isMobile of [false, true]) {
    it(`has no axe violations (${isMobile ? 'phone' : 'desktop'})`, async () => {
      expect(await violations(invite({ isMobile }))).toEqual([]);
      expect(await violations(invite({ isMobile, single: true, ok: 'Done', busy: true }))).toEqual([]);
    });
  }
});
