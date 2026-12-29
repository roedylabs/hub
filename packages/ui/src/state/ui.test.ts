// Taken over from Roedy Mail (`apps/web/src/lib/state/ui.test.ts`), trimmed to menus, confirmation, toasts and loading;
// the undo delay is `ui.undoMs` instead of Mail's setting `gUndo`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FontSize } from '../prefs.ts';
import { connectSettings } from '../settings.svelte.ts';
import { devLog } from './devlog.svelte.ts';
import { Loading, SKELETON_DELAY, Ui } from './ui.svelte.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  devLog.clear();
});

describe('ui', () => {
  it('opens and closes menus', () => {
    const ui = new Ui();
    ui.toggleMenu('account');
    expect(ui.menu).toBe('account');
    ui.toggleMenu('pick');
    expect(ui.menu).toBe('pick');
    ui.toggleMenu('pick');
    expect(ui.menu).toBeNull();
    ui.menu = 'account';
    ui.closeMenu();
    expect(ui.menu).toBeNull();
  });

  it('counts the room in the pixels of the page, which the font size zooms, and takes the layout from the window', () => {
    vi.stubGlobal('innerHeight', 880);
    const at = (width: number, fontSize: FontSize) => {
      vi.stubGlobal('innerWidth', width);
      connectSettings({ fontSize: () => fontSize });
      return new Ui();
    };
    expect(at(430, 'medium')).toMatchObject({ width: 430, height: 880, isSmallPhone: false });
    expect(at(430, 'large')).toMatchObject({ width: 391, height: 800, isSmallPhone: true });
    expect(at(412, 'medium')).toMatchObject({ width: 412, isSmallPhone: true });
    expect(at(412, 'small')).toMatchObject({ width: 448, height: 957, isSmallPhone: false });
    // The phone's layout ends at 640 px, the smallest desktop at 760, the narrow one at 1000 and two columns start at
    // 1440, whatever fits there.
    for (const size of ['small', 'medium', 'large'] as const) {
      expect([639, 640].map((w) => at(w, size).isMobile)).toEqual([true, false]);
      expect([639, 640, 759, 760].map((w) => at(w, size).isSmallDesktop)).toEqual([false, true, true, false]);
      expect([999, 1000].map((w) => at(w, size).isNarrow)).toEqual([true, false]);
      expect([1439, 1440].map((w) => at(w, size).isWide)).toEqual([false, true]);
    }
    // Less room than each layout is drawn for: a phone under 360 px, or by a large font.
    const tight = (size: FontSize) =>
      [330, 359, 360, 390, 640, 703, 704, 1000, 1200, 1440, 1583, 1584].filter((w) => at(w, size).isTight);
    expect(tight('small')).toEqual([330]);
    expect(tight('medium')).toEqual([330, 359]);
    expect(tight('large')).toEqual([330, 359, 360, 390, 640, 703, 1000, 1440, 1583]);
    connectSettings({});
    vi.unstubAllGlobals();
  });
});

describe('ui: confirmation', () => {
  it('asks and runs only after "Confirm", closing an open menu', () => {
    const ui = new Ui();
    const run = vi.fn();
    ui.menu = 'account';
    ui.ask({ title: 'Sign out device?', text: '', run });
    expect(ui.confirm).not.toBeNull();
    expect(ui.menu).toBeNull();
    ui.confirmCancel();
    expect(ui.confirm).toBeNull();
    ui.ask({ title: 'Delete account?', text: '', word: 'DELETE', run });
    ui.confirmOk();
    expect(run).not.toHaveBeenCalled();
    ui.confirmIn = ' delete ';
    expect(ui.confirmReady).toBe(true);
    ui.confirmOk();
    expect(run).toHaveBeenCalledOnce();
    expect(ui.confirm).toBeNull();
    expect(ui.confirmIn).toBe('');
  });

  it('stays open and busy while the confirmed action runs, and closes when it settles', async () => {
    const ui = new Ui();
    let done = (): void => {};
    const run = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    ui.ask({ title: 'Restore backup?', text: '', run });
    ui.confirmOk();
    expect(ui).toMatchObject({ confirmBusy: true });
    expect(ui.confirm).not.toBeNull();
    // Neither a second confirmation nor Cancel while it runs.
    ui.confirmOk();
    ui.confirmCancel();
    expect(run).toHaveBeenCalledOnce();
    expect(ui.confirm).not.toBeNull();
    done();
    await Promise.resolve();
    expect(ui).toMatchObject({ confirm: null, confirmBusy: false });
  });

  it('closes after an action that failed, and keeps a confirmation asked meanwhile', async () => {
    const ui = new Ui();
    ui.ask({ title: 'Compact?', text: '', run: () => Promise.reject(new Error('failed')) });
    ui.confirmOk();
    await Promise.resolve();
    expect(ui).toMatchObject({ confirm: null, confirmBusy: false });

    let done = (): void => {};
    ui.ask({ title: 'First?', text: '', run: () => new Promise<void>((resolve) => (done = resolve)) });
    ui.confirmOk();
    ui.ask({ title: 'Second?', text: '', run: () => {} });
    expect(ui.confirmBusy).toBe(false);
    done();
    await Promise.resolve();
    expect(ui.confirm?.title).toBe('Second?');
  });

  it('is not busy for what the action asked or ended before it returned its promise', async () => {
    const ui = new Ui();
    ui.ask({
      title: 'First?',
      text: '',
      run: () => {
        ui.ask({ title: 'Second?', text: '', run: () => {} });
        return Promise.resolve();
      },
    });
    ui.confirmOk();
    expect(ui).toMatchObject({ confirmBusy: false });
    expect(ui.confirm?.title).toBe('Second?');
    await Promise.resolve();
    expect(ui.confirm?.title).toBe('Second?');

    ui.reset();
    ui.ask({
      title: 'Sign out?',
      text: '',
      run: () => {
        ui.reset();
        return Promise.resolve();
      },
    });
    ui.confirmOk();
    expect(ui).toMatchObject({ confirm: null, confirmBusy: false });
  });

  it('always asks: the hub has no "Ask before deleting" setting', () => {
    const ui = new Ui();
    const run = vi.fn();
    ui.ask({ title: 'Remove user?', text: '', run });
    expect(run).not.toHaveBeenCalled();
    expect(ui.confirm?.title).toBe('Remove user?');
  });

  it('compares the word case-insensitively', () => {
    const ui = new Ui();
    ui.ask({ title: 'Delete?', text: '', word: 'Straße', run: () => {} });
    ui.confirmIn = 'STRASSE';
    expect(ui.confirmReady).toBe(true);
  });

  it('cannot be closed without cancelling', () => {
    const ui = new Ui();
    ui.ask({ title: 'Session expired', text: '', noCancel: true, run: () => {} });
    ui.confirmCancel();
    expect(ui.confirm).not.toBeNull();
  });

  it('discards menus, dialogs, confirmation and toast on sign-out', () => {
    const ui = new Ui();
    ui.menu = 'account';
    ui.pick = () => ({ title: 'Role', opts: [] });
    ui.pageDialog = () => null;
    ui.pageAction = () => null;
    ui.pageName = () => 'Mail';
    ui.ask({ title: 'T', text: '', run: () => {} });
    ui.confirmIn = 'abc';
    ui.toasts.show('Notice');
    ui.reset();
    expect(ui).toMatchObject({
      menu: null,
      pick: null,
      pageDialog: null,
      pageAction: null,
      pageName: null,
      confirm: null,
      confirmIn: '',
      toast: null,
    });
  });

  it('reverts a pending action on sign-out without sending it', async () => {
    const ui = new Ui();
    const action = {
      text: 'Device signed out',
      revert: vi.fn(),
      commit: vi.fn(() => Promise.resolve()),
      onUndo: vi.fn(),
    };
    ui.toasts.defer(action);
    ui.reset();
    expect(ui.toast).toBeNull();
    expect(action.revert).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(action.commit).not.toHaveBeenCalled();
    expect(action.onUndo).not.toHaveBeenCalled();
  });
});

describe('ui: toasts', () => {
  it('keeps notices and errors as before: text, error, no undo', () => {
    const ui = new Ui();
    ui.toasts.show('Saved');
    expect(ui.toast).toMatchObject({ text: 'Saved', error: false, undo: false });
    ui.toasts.error('Didn’t work');
    expect(ui.toast).toMatchObject({ text: 'Didn’t work', error: true, undo: false });
    ui.toasts.dismiss();
    expect(ui.toast).toBeNull();
  });

  it('shows toasts with undo as long as `undoMs` says', () => {
    const ui = new Ui();
    expect(ui.undoMs).toBe(5000);
    ui.undoMs = 3000;
    ui.toasts.defer({ text: 'Device signed out', revert: () => {} });
    expect(ui.toast).toMatchObject({ text: 'Device signed out', undo: true });
    vi.advanceTimersByTime(3000);
    expect(ui.toast).toBeNull();
  });

  it('writes notices as info and errors as error into the log, but not dismissing', () => {
    const ui = new Ui();
    ui.toasts.show('Saved');
    ui.toasts.error('Did not work');
    ui.toasts.dismiss();
    expect(devLog.entries.map((e) => [e.level, e.msg])).toEqual([
      ['error', 'Notice: Did not work'],
      ['info', 'Notice: Saved'],
    ]);
  });
});

describe('Loading', () => {
  it('shows the skeleton only after 150 ms', async () => {
    const loading = new Loading();
    let done!: (v: string) => void;
    const result = loading.run(new Promise<string>((resolve) => (done = resolve)));
    vi.advanceTimersByTime(SKELETON_DELAY - 1);
    expect(loading.slow).toBe(false);
    vi.advanceTimersByTime(1);
    expect(loading.slow).toBe(true);
    done('ok');
    await expect(result).resolves.toBe('ok');
    expect(loading.slow).toBe(false);
  });

  it('shows no skeleton for fast responses', async () => {
    const loading = new Loading();
    await loading.run(Promise.resolve(1));
    vi.advanceTimersByTime(SKELETON_DELAY);
    expect(loading.slow).toBe(false);
  });
});

describe('ui: command palette and shortcuts help', () => {
  it('opens the palette with the typed text, closes a menu, and forgets both on reset', () => {
    const ui = new Ui();
    ui.menu = 'account';
    ui.palIdx = 3;
    ui.openPalette('se');
    expect(ui).toMatchObject({ palette: true, palQ: 'se', palIdx: 0, menu: null });
    ui.closePalette();
    expect(ui).toMatchObject({ palette: false, palQ: '' });
    ui.openHelp();
    ui.openPalette();
    ui.reset();
    expect(ui).toMatchObject({ palette: false, help: false });
  });
});
