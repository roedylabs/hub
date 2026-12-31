// Taken over from Roedy Mail (`apps/web/src/lib/components/LicensesDialog.test.ts`), plus the German texts and axe.
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, getAllContexts, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hideTooltip, TIP_DELAY, TIP_FADE } from '../actions/tooltip.svelte.ts';
import { licenseValues, parseLicenseList, type LicenseInput, type LicenseList } from '../licenses.svelte.ts';
import { connectSettings } from '../settings.svelte.ts';
import { network } from '../state/network.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import { violations } from '../testing/axe.ts';
import { toastLift } from '../toast-lift.svelte.ts';
import LicensesDialog from './LicensesDialog.svelte';
import Sheet from './Sheet.svelte';

/** Made-up packages in the format of an app's list. */
const LIST = parseLicenseList({
  version: 1,
  generated: '2026-11-12T00:00:00.000Z',
  packages: [
    {
      name: '@example/font-variable',
      version: '2.1.0',
      license: 'OFL-1.1',
      url: 'https://font.example.test',
      origin: 'web',
      texts: [0],
    },
    { name: 'little-helper', version: '0.4.2', license: 'MIT', origin: 'web', texts: [1] },
    { name: 'no-text', version: '1.0.0', license: 'ISC', url: 'javascript:alert(1)', origin: 'web', texts: [] },
    {
      name: 'net-core',
      version: '3.0.1',
      license: 'MIT OR Apache-2.0',
      url: 'https://net.example.test/core',
      origin: 'server',
      texts: [1],
    },
    {
      name: 'crypto-parts',
      version: '0.9.0',
      license: 'Apache-2.0 AND ISC AND MIT AND BSD-3-Clause AND Unicode-3.0',
      origin: 'server',
      texts: [2, 1],
    },
    { name: 'Part of the binary', version: '', license: 'MIT', origin: 'server', texts: [1] },
  ],
  texts: ['Copyright 2020 Font Authors\n\nSIL Open Font License', 'MIT License …', 'Apache License 2.0 …'],
})!;

function values(patch: Partial<LicenseInput> = {}) {
  const ctx = { close: vi.fn(), retry: vi.fn(), setQ: vi.fn(), setSeg: vi.fn(), setExp: vi.fn() };
  const input: LicenseInput = {
    status: 'ok',
    list: LIST,
    appName: 'Roedy Mail',
    q: '',
    seg: 'all',
    exp: null,
    ...patch,
  };
  return { ctx, lic: licenseValues(input, ctx) };
}

/** The key of a package's row. */
const keyOf = (name: string) => values().lic.rows.find((r) => r.name === name)!.key;

function open(patch: Partial<LicenseInput> = {}, mobile = false) {
  const { ctx, lic } = values(patch);
  const view = render(LicensesDialog, { lic, mobile });
  return { ctx, lic, view };
}

async function tipOf(el: Element): Promise<string | undefined> {
  vi.useFakeTimers();
  await fireEvent.pointerEnter(el, { pointerType: 'mouse' });
  vi.advanceTimersByTime(TIP_DELAY);
  const text = ui.tip?.text;
  await fireEvent.pointerLeave(el, { pointerType: 'mouse' });
  vi.advanceTimersByTime(TIP_FADE + TIP_DELAY);
  vi.useRealTimers();
  return text;
}

/** Text and `aria-expanded` of the row buttons. */
function rows(root: Element) {
  return [...root.querySelectorAll('.toggle')].map((b) => [
    b.textContent.replace(/\s+/g, ' ').trim(),
    b.getAttribute('aria-expanded'),
  ]);
}

afterEach(() => {
  hideTooltip();
  ui.reset();
  network.simulate(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LicensesDialog', () => {
  it('shows search, segment and rows on desktop when loaded; focus is in the search field', async () => {
    const { ctx, view } = open();
    const dialog = view.getByRole('dialog', { name: 'All licenses' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(view.getByRole('heading', { level: 2, name: 'All licenses' })).not.toHaveAttribute('tabindex');
    expect(view.getByText('6 packages that Roedy Mail ships')).toBeInTheDocument();

    const search = view.getByRole('textbox', { name: 'Search packages or licenses' });
    expect(search).toHaveAttribute('placeholder', 'Search packages or licenses');
    expect(search).toHaveValue('');
    expect(document.activeElement).toBe(search);

    const group = view.getByRole('radiogroup', { name: 'Origin' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => [r.textContent, r.getAttribute('aria-checked'), r.getAttribute('tabindex')])).toEqual([
      ['All 6', 'true', '0'],
      ['Web app 3', 'false', '-1'],
      ['Server 3', 'false', '-1'],
    ]);
    expect(radios[0]).toHaveClass('on');
    expect(radios[1]).not.toHaveClass('on');

    const list = dialog.querySelector('.scroll')!;
    expect(list).toHaveClass('no-scrollbar');
    expect(rows(list)).toEqual([
      ['@example/font-variable 2.1.0 OFL-1.1', 'false'],
      ['little-helper 0.4.2 MIT', 'false'],
      ['no-text 1.0.0 ISC', 'false'],
      ['net-core 3.0.1 MIT OR Apache-2.0', 'false'],
      ['crypto-parts 0.9.0 Apache-2.0 AND ISC AND MIT AND BSD-3-Clause AND Unicode-3.0', 'false'],
      ['Part of the binary MIT', 'false'],
    ]);
    expect(view.getByRole('button', { name: /^little-helper 0\.4\.2/ })).toBeInTheDocument();
    expect(list.querySelector('.tag')).toHaveTextContent('OFL-1.1');
    expect(list.querySelector('.row.on')).toBeNull();
    expect(view.queryByRole('region')).toBeNull();
    expect(view.queryByRole('status')).toBeNull();
    expect(view.queryByRole('alert')).toBeNull();

    const close = view.getByRole('button', { name: 'Close' });
    expect(await tipOf(close)).toBe('Close (Esc)');
    await fireEvent.click(close);
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it('stays on the dialog on a touch screen: in the search field the focus would bring up the keyboard', () => {
    const tablet = vi.spyOn(ui, 'isTablet', 'get').mockReturnValue(true);
    try {
      const { view } = open();
      expect(view.getByRole('textbox')).toBeInTheDocument();
      expect(document.activeElement).toBe(view.getByRole('dialog'));
    } finally {
      tablet.mockRestore();
    }
  });

  it('keeps a toast clear of the search, on the desktop and in the sheet', () => {
    const desktop = vi.spyOn(toastLift, 'addDialog');
    const sheet = vi.spyOn(toastLift, 'addSheet');
    try {
      const { view } = open();
      expect(desktop.mock.calls).toEqual([[view.container.querySelector('.tools')]]);
      expect(desktop.mock.calls[0]![0]).toContainElement(view.getByRole('textbox'));
      expect(sheet).not.toHaveBeenCalled();
      view.unmount();
      const phone = open({}, true).view;
      expect(sheet.mock.calls).toEqual([[phone.container.querySelector('.m-top'), false]]);
      expect(sheet.mock.calls[0]![0]).toContainElement(phone.getByRole('textbox'));
      expect(desktop).toHaveBeenCalledOnce();
    } finally {
      desktop.mockRestore();
      sheet.mockRestore();
    }
  });

  it('searches, chooses the section by click and arrow key and expands rows', async () => {
    const { ctx, view } = open();
    await fireEvent.input(view.getByRole('textbox'), { target: { value: 'helper' } });
    expect(ctx.setQ).toHaveBeenCalledWith('helper');
    expect(ctx.setExp).toHaveBeenLastCalledWith(null);

    await fireEvent.click(view.getByRole('radio', { name: 'Server 3' }));
    expect(ctx.setSeg).toHaveBeenLastCalledWith('server');
    await fireEvent.keyDown(view.getByRole('radio', { name: 'All 6' }), { key: 'ArrowRight' });
    expect(ctx.setSeg).toHaveBeenLastCalledWith('web');

    await fireEvent.click(view.getByRole('button', { name: /^little-helper/ }));
    expect(ctx.setExp).toHaveBeenLastCalledWith(keyOf('little-helper'));
  });

  it('closes with a click beside the dialog, whose press leaves the focus in it', async () => {
    const { ctx, view } = open();
    await fireEvent.click(view.getByRole('dialog'));
    expect(ctx.close).not.toHaveBeenCalled();
    const scrim = view.container.querySelector<HTMLElement>('[data-scrim]')!;
    expect(scrim).toHaveAttribute('aria-hidden', 'true');
    // Not prevented, the press would move the focus to the page before the dialog gives it back to its row.
    expect(await fireEvent.mouseDown(scrim)).toBe(false);
    await fireEvent.click(scrim);
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it('starts at the first package of another search or section', async () => {
    const { view } = open();
    const list = view.container.querySelector('.scroll')!;
    list.scrollTop = 300;
    await fireEvent.input(view.getByRole('textbox'), { target: { value: 'net' } });
    expect(list.scrollTop).toBe(0);
    list.scrollTop = 300;
    await fireEvent.click(view.getByRole('radio', { name: 'Server 3' }));
    expect(list.scrollTop).toBe(0);
  });

  it('leaves out the version of a part that has none', () => {
    const { view } = open();
    const row = view.getByRole('button', { name: /^Part of the binary/ });
    expect(row.querySelector('.ver')).toBeNull();
    expect(row).toHaveAccessibleName('Part of the binary MIT');
  });

  it('shows an expanded row with two license texts, without a project page', () => {
    const { view } = open({ seg: 'server', exp: keyOf('crypto-parts') });
    const toggle = view.getByRole('button', { name: /^crypto-parts/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const row = toggle.closest('.row')!;
    expect(row).toHaveClass('on');
    expect(view.getByRole('button', { name: /^net-core/ })).toHaveAttribute('aria-expanded', 'false');
    // Long SPDX expression complete in the DOM, truncated only via CSS and without a tooltip.
    const long = 'Apache-2.0 AND ISC AND MIT AND BSD-3-Clause AND Unicode-3.0';
    expect(row.querySelector('.tag')).toHaveTextContent(long);
    expect(row.querySelector('.tag')).not.toHaveAttribute('title');
    // The expanded row shows it in full as the first line, before the license texts.
    const expr = row.querySelector('.detail > .expr')!;
    expect(row.querySelector('.detail')!.firstElementChild).toBe(expr);
    expect(expr.textContent).toBe(`License: ${long}`);
    expect(expr.querySelector('.expr-label')).toHaveTextContent('License:');
    expect(expr.querySelector('.expr-value')).toHaveTextContent(long);
    expect(within(row as HTMLElement).queryByRole('link')).toBeNull();
    const texts = within(row as HTMLElement).getAllByRole('region');
    expect(
      texts.map((t) => [t.tagName, t.getAttribute('aria-label'), t.getAttribute('tabindex'), t.textContent]),
    ).toEqual([
      ['PRE', 'License text of crypto-parts (1 of 2)', '0', 'Apache License 2.0 …'],
      ['PRE', 'License text of crypto-parts (2 of 2)', '0', 'MIT License …'],
    ]);
    expect(view.queryByText('This package has no license text of its own.')).toBeNull();
  });

  it('links the project page in a new tab', () => {
    const { view } = open({ exp: keyOf('@example/font-variable') });
    const link = view.getByRole('link', { name: 'Project page' });
    // "License: …" sits above the project page.
    expect(link.previousElementSibling).toHaveClass('expr');
    expect(link.previousElementSibling!.textContent).toBe('License: OFL-1.1');
    expect(link).toHaveAttribute('href', 'https://font.example.test/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const [text] = view.getAllByRole('region');
    expect(text).toHaveAccessibleName('License text of @example/font-variable');
    expect(text!.textContent).toBe('Copyright 2020 Font Authors\n\nSIL Open Font License');
  });

  it('names a package without license text and without a valid address', () => {
    const { view } = open({ exp: keyOf('no-text') });
    const row = view.getByRole('button', { name: /^no-text/ }).closest('.row') as HTMLElement;
    expect(within(row).getByText('This package has no license text of its own.')).toBeInTheDocument();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(within(row).queryByRole('region')).toBeNull();
  });

  it('shows placeholders and status while loading; once the list is there, once into the search field', async () => {
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    const busy = values({ status: 'busy', list: null });
    const view = render(LicensesDialog, { lic: busy.lic, mobile: false });
    const dialog = view.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(view.getAllByText('Loading licenses …').map((e) => e.className)).toEqual([
      expect.stringContaining('sub'),
      expect.stringContaining('sr-only'),
    ]);
    expect(view.getByRole('status')).toHaveTextContent('Loading licenses …');
    // Nothing around it is busy, so that screen readers say it.
    expect(view.getByRole('status').closest('[aria-busy]')).toBeNull();
    const list = dialog.querySelector('.scroll')!;
    const skel = [...list.querySelectorAll('.skel')];
    expect(skel.every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(skel.map((s) => (s.querySelector('.bar') as HTMLElement).style.width)).toEqual([
      '46%',
      '34%',
      '52%',
      '28%',
      '40%',
      '36%',
    ]);
    expect(view.queryByRole('textbox')).toBeNull();
    expect(view.queryByRole('radiogroup')).toBeNull();

    await view.rerender({ lic: values().lic, mobile: false });
    const search = view.getByRole('textbox');
    expect(document.activeElement).toBe(search);
    expect(list.querySelector('.skel')).toBeNull();

    // Only once: further changes (search, origin) do not pull focus back.
    const server = view.getByRole('radio', { name: 'Server 3' });
    server.focus();
    await view.rerender({ lic: values({ seg: 'server' }).lic, mobile: false });
    expect(document.activeElement).toBe(server);

    // Return on close via the focus trap.
    view.unmount();
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it('shows the error card with "Try again" on failure, without a connection the offline text', async () => {
    const { ctx, view } = open({ status: 'fail', list: null });
    const alert = view.getByRole('alert');
    expect(within(alert).getByText('Couldn’t load the license list')).toBeInTheDocument();
    expect(within(alert).getByText('That didn’t work. Please try again.')).toBeInTheDocument();
    expect(alert.querySelector('.tabler-icon-cloud-off')).not.toBeNull();
    expect(view.queryByRole('textbox')).toBeNull();
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(view.getByRole('dialog'));
    await fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(ctx.retry).toHaveBeenCalledOnce();

    view.unmount();
    const offline = open({ status: 'offline', list: null }).view;
    expect(offline.getByRole('alert')).toHaveTextContent('No connection. Please try again.');
    offline.unmount();
    const silent = open({ status: 'unavailable', list: null }).view;
    expect(silent.getByRole('alert')).toHaveTextContent('The app isn’t answering. Please try again.');
    expect(silent.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('loads again by itself once the connection is back, but not after another failure', () => {
    const goneAndBack = () => {
      network.simulate(true);
      network.simulate(false);
    };
    const offline = open({ status: 'offline', list: null });
    goneAndBack();
    expect(offline.ctx.retry).toHaveBeenCalledOnce();
    offline.view.unmount();
    goneAndBack();
    expect(offline.ctx.retry).toHaveBeenCalledOnce();

    const failed = open({ status: 'fail', list: null });
    goneAndBack();
    expect(failed.ctx.retry).not.toHaveBeenCalled();
  });

  it('reports a build without a server list under "Server", under "All" above the packages there are', () => {
    const list: LicenseList = { ...LIST, packages: LIST.packages.filter((p) => p.origin === 'web'), incomplete: true };
    const all = open({ list }).view;
    const [first, second] = all.container.querySelector('.scroll')!.children;
    expect(first).toHaveTextContent('The list of server packages is missing');
    expect(second).toHaveTextContent('@example/font-variable');
    all.unmount();

    const { view } = open({ list, seg: 'server' });
    expect(view.getByRole('radio', { name: 'Server 0' })).toHaveAttribute('aria-checked', 'true');
    const note = view.getByRole('status');
    expect(within(note).getByText('The list of server packages is missing')).toBeInTheDocument();
    expect(
      within(note).getByText('This build was created without it. The published image includes it.'),
    ).toBeInTheDocument();
    expect(note.querySelector('.tabler-icon-server-off')).not.toBeNull();
    expect(within(note).queryByRole('button')).toBeNull();
    expect(view.container.querySelector('.toggle')).toBeNull();
  });

  it('shows the card "No packages found" without hits', () => {
    const { view } = open({ q: 'does-not-exist' });
    expect(view.getByRole('textbox')).toHaveValue('does-not-exist');
    expect(view.getAllByRole('radio').map((r) => r.textContent)).toEqual(['All 0', 'Web app 0', 'Server 0']);
    const note = view.getByRole('status');
    expect(note).toHaveTextContent('No packages found Check the spelling or try a different search term.');
    expect(note.querySelector('.tabler-icon-search-off')).not.toBeNull();
  });

  it('says no more than "No packages found" of a section without packages while there is no search', () => {
    const { view } = open({ list: { ...LIST, packages: LIST.packages.slice(0, 1) }, seg: 'server' });
    const note = view.getByRole('status');
    expect(note).toHaveTextContent(/^No packages found$/);
    expect(note.querySelector('.card-text')).toBeNull();
  });
});

describe.each([false, true])('LicensesDialog in a window too low for its list (phone: %s)', (mobile) => {
  it('keeps the search field in sight when the keyboard takes room; the list stays where it is once that is back', () => {
    const watching = new Map<Element, () => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly #run: () => void;
        constructor(run: () => void) {
          this.#run = run;
        }
        observe(el: Element) {
          watching.set(el, this.#run);
        }
        unobserve() {}
        disconnect() {
          for (const [el, run] of watching) if (run === this.#run) watching.delete(el);
        }
      },
    );
    const { view } = open({}, mobile);
    const field = view.getByRole('textbox');
    const scroll = (field.scrollIntoView = vi.fn());
    // What scrolls is the dialog, and on the phone the sheet's body around the content.
    const room = mobile ? view.container : view.container.querySelector('.room')!;
    const leave = (clientHeight: number) => {
      Object.defineProperty(room, 'clientHeight', { value: clientHeight, configurable: true });
      watching.get(room)!();
    };
    field.blur();
    leave(400);
    leave(300);
    expect(scroll).not.toHaveBeenCalled();
    field.focus();
    leave(200);
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    // The same height again: something in the dialog has changed, not the window.
    for (const height of [200, 300, 400]) leave(height);
    expect(scroll).toHaveBeenCalledOnce();
    leave(150);
    expect(scroll).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(watching.has(room)).toBe(false);
  });

  it('brings all of the search field back into sight when one scrolls away from it and types on', async () => {
    const { ctx, view } = open({}, mobile);
    const field = view.getByRole('textbox');
    const scroll = (field.scrollIntoView = vi.fn());
    await fireEvent.input(field, { target: { value: 'net' } });
    expect(ctx.setQ).toHaveBeenCalledExactlyOnceWith('net');
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
  });
});

describe('LicensesDialog mobile', () => {
  it('shows only the sheet content; focus is on the heading, not in the search field', async () => {
    const { ctx, view } = open({}, true);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.container.querySelector('[data-scrim]')).toBeNull();
    const heading = view.getByRole('heading', { level: 2, name: 'All licenses' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(heading);
    expect(view.getByText('6 packages that Roedy Mail ships')).toBeInTheDocument();
    expect(view.getByRole('textbox', { name: 'Search packages or licenses' })).toBeInTheDocument();
    expect(view.getAllByRole('radio').map((r) => r.textContent)).toEqual(['All 6', 'Web app 3', 'Server 3']);
    const list = view.container.querySelector('.m-list')!;
    expect(rows(list)).toHaveLength(6);

    const close = view.getByRole('button', { name: 'Close' });
    expect(await tipOf(close)).toBeUndefined();
    await fireEvent.click(close);
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it('lets the sheet around it glide down with the × before it closes', async () => {
    vi.useFakeTimers();
    const { ctx, lic } = values();
    const onclose = vi.fn();
    // The dialog as the layout puts it into the sheet, with the sheet's context.
    const children = createRawSnippet(() => ({
      render: () => '<div></div>',
      setup(target) {
        const dialog = mount(LicensesDialog, { target, props: { lic, mobile: true }, context: getAllContexts() });
        return () => void unmount(dialog);
      },
    }));
    const view = render(Sheet, { label: lic.title, onclose, children, tall: true });
    await fireEvent.click(view.getByRole('button', { name: 'Close' }));
    expect(view.getByRole('dialog').style.translate).toBe('0px 48px');
    vi.advanceTimersByTime(380);
    expect(onclose).toHaveBeenCalledOnce();
    expect(ctx.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
  });

  it('starts at the first package of another search, unless the list still begins below the head', async () => {
    const { view } = open({}, true);
    const list = view.container.querySelector('.m-list')!;
    const sections = view.getByRole('radiogroup');
    const top = vi.spyOn(list, 'getBoundingClientRect');
    vi.spyOn(sections, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 160, 300, 50));
    const scroll = (list.scrollIntoView = vi.fn());

    top.mockReturnValue(new DOMRect(0, 220, 300, 4000));
    await fireEvent.input(view.getByRole('textbox'), { target: { value: 'net' } });
    expect(scroll).not.toHaveBeenCalled();
    top.mockReturnValue(new DOMRect(0, -900, 300, 4000));
    await fireEvent.input(view.getByRole('textbox'), { target: { value: 'net-' } });
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
  });

  it('expands a row with project page and license text on mobile', () => {
    const { view } = open({ seg: 'server', exp: keyOf('net-core') }, true);
    const toggle = view.getByRole('button', { name: /^net-core/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const expr = toggle.closest('.row')!.querySelector('.m-list .detail > .expr');
    expect(expr!.textContent).toBe('License: MIT OR Apache-2.0');
    expect(view.getByRole('link', { name: 'Project page' })).toHaveAttribute('href', 'https://net.example.test/core');
    expect(view.getByRole('region', { name: 'License text of net-core' })).toHaveAttribute('tabindex', '0');
  });

  it('shows loading, error and hint on mobile', async () => {
    const busy = open({ status: 'busy', list: null }, true);
    expect(busy.view.getByRole('status')).toHaveTextContent('Loading licenses …');
    expect(busy.view.container.querySelectorAll('.skel')).toHaveLength(6);
    expect(busy.view.getByRole('status').closest('[aria-busy]')).toBeNull();
    expect(busy.view.queryByRole('textbox')).toBeNull();
    // No keyboard on mobile: focus stays on the heading after loading too.
    await busy.view.rerender({ lic: values().lic, mobile: true });
    expect(document.activeElement).toBe(busy.view.getByRole('heading', { level: 2 }));
    busy.view.unmount();

    const fail = open({ status: 'offline', list: null }, true);
    const again = within(fail.view.getByRole('alert')).getByRole('button', { name: 'Try again' });
    again.focus();
    await fireEvent.click(again);
    expect(fail.ctx.retry).toHaveBeenCalledOnce();
    // The button disappears while loading; focus is already on the heading before.
    expect(document.activeElement).toBe(fail.view.getByRole('heading', { level: 2 }));
    fail.view.unmount();

    const none = open({ q: 'does-not-exist' }, true);
    expect(none.view.getByRole('status')).toHaveTextContent('No packages found');
  });
});

describe('LicensesDialog texts and accessibility', () => {
  it('has its German texts', () => {
    connectSettings({ lang: () => 'de' });
    try {
      const { view } = open({ status: 'fail', list: null });
      expect(view.getByRole('dialog', { name: 'Alle Lizenzen' })).toBeInTheDocument();
      expect(view.getByRole('button', { name: 'Schließen' })).toBeInTheDocument();
      expect(view.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
      view.unmount();
      const loaded = open().view;
      expect(loaded.getByRole('radiogroup', { name: 'Herkunft' })).toBeInTheDocument();
    } finally {
      connectSettings({});
    }
  });

  it('has no axe violations on desktop and mobile, loaded, expanded, loading and failed', async () => {
    for (const [patch, mobile] of [
      [{ seg: 'server', exp: keyOf('crypto-parts') }, false],
      [{ exp: keyOf('@example/font-variable') }, true],
      [{ status: 'busy', list: null }, false],
      [{ status: 'offline', list: null }, true],
    ] as [Partial<LicenseInput>, boolean][]) {
      const { view } = open(patch, mobile);
      expect(await violations(view)).toEqual([]);
      view.unmount();
    }
  });
});
