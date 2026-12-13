// Taken over from Roedy Mail (`apps/web/src/routes/settings/appearance/page.test.ts`) without the sidebar and the
// mailbox design, plus saving through `PUT settings`.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { ui } from '@roedy/ui';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

// The tabs scroll to the section; jsdom has no layout (`offsetParent`), hence only the call.
const scrollToSection = vi.hoisted(() => vi.fn());
vi.mock('#lib/sections.ts', () => ({ scrollToSection }));

const STORED = { version: 3, settings: { lang: 'en', mode: null, accent: null } };

function group(name: string) {
  return within(screen.getByRole('radiogroup', { name }));
}

function checked(name: string) {
  return group(name).getByRole('radio', { checked: true });
}

afterEach(() => {
  scrollToSection.mockClear();
  resetSignedIn();
});

describe('Appearance page', () => {
  it('shows header, tabs, the sections and the defaults', () => {
    const view = renderSignedIn(Page, { role: 'user' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Appearance');
    expect(view.getByText('Color scheme, text size and layout.')).toBeInTheDocument();
    const tabs = ['Color scheme', 'Text & animation', 'Layout'];
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(tabs);
    for (const t of tabs) expect(view.getByRole('button', { name: t })).toBeInTheDocument();
    expect(view.getByText('Light, dark, or matching your system.')).toBeInTheDocument();
    // Nothing of Roedy Mail's own settings (sidebar, mailbox design).
    expect(view.getAllByRole('switch')).toHaveLength(1);
    expect(view.container.querySelectorAll('[data-sec]')).toHaveLength(3);
    expect(checked('Font size')).toHaveTextContent('Medium');
    expect(checked('Density')).toHaveTextContent('Normal');
    expect(view.getByRole('switch', { name: 'Animations' })).toHaveAttribute('aria-checked', 'true');

    expect(
      group('Color scheme')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Light', 'Dark', 'System']);
    // Without a choice the system's colour scheme applies.
    expect(checked('Color scheme')).toHaveTextContent('System');
  });

  it('has no accent to choose: no card, no tab, no colour editor, nothing set by an administrator', () => {
    const view = renderSignedIn(Page, { role: 'user' });
    expect(view.queryByRole('radiogroup', { name: 'Accent color' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Accent color' })).toBeNull();
    expect(view.container.querySelector('[data-sec="accent"]')).toBeNull();
    expect(view.queryByText('Set by your administrator')).toBeNull();
    expect(view.queryByText(/accent/i)).toBeNull();
    // The page registers no dialog of its own.
    expect(ui.pageDialog).toBeNull();
    // A stored accent of an earlier version changes nothing.
    expect(Object.hasOwn(prefs.values, 'accent')).toBe(false);
  });

  it('shows the preview of each mode in its fixed colours', () => {
    renderSignedIn(Page);
    const light = group('Color scheme').getByRole('radio', { name: 'Light' });
    expect(light.querySelector<HTMLElement>('.prev')?.style.background).toBe('rgb(243, 238, 231)');
    expect(light.querySelector<HTMLElement>('.prev-panel')?.style.background).toBe('rgb(255, 253, 250)');
  });

  it('selects the colour scheme via prefs', async () => {
    renderSignedIn(Page);
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Light' }));
    expect(prefs.values.mode).toBe('light');
    expect(checked('Color scheme')).toHaveTextContent('Light');
  });

  it('selects font size, animations and density via prefs', async () => {
    const view = renderSignedIn(Page);
    expect(
      group('Font size')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Small', 'Medium', 'Large']);
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    expect(prefs.values.font_size).toBe('large');
    expect(checked('Font size')).toHaveTextContent('Large');
    const anim = view.getByRole('switch', { name: 'Animations' });
    await fireEvent.click(anim);
    expect(prefs.values.animations).toBe(false);
    expect(anim).toHaveAttribute('aria-checked', 'false');
    expect(
      group('Density')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Compact', 'Normal', 'Comfortable']);
    await fireEvent.click(group('Density').getByRole('radio', { name: 'Compact' }));
    expect(prefs.values.density).toBe('compact');
    await fireEvent.click(view.getByRole('button', { name: 'Layout' }));
    expect(scrollToSection).toHaveBeenLastCalledWith(expect.any(HTMLElement), 'layout', false);
  });

  it('saves the choices of a signed-in account with PUT settings, one request after the other', async () => {
    const view = renderSignedIn(Page, {
      api: {
        'GET settings': [{ body: STORED }],
        'PUT settings': [
          { body: { version: 4, settings: { ...STORED.settings, mode: 'dark' } } },
          { body: { version: 5, settings: { ...STORED.settings, mode: 'dark', font_size: 'large' } } },
        ],
      },
    });
    await prefs.load();
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Dark' }));
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    await prefs.settled();
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 3, settings: { mode: 'dark' } },
      { version: 4, settings: { font_size: 'large' } },
    ]);
    expect(prefs.version).toBe(5);
    expect(checked('Color scheme')).toHaveTextContent('Dark');
    expect(checked('Font size')).toHaveTextContent('Large');
  });

  it('takes a newer state over on a version conflict and sends the own choice on top of it', async () => {
    const view = renderSignedIn(Page, {
      api: {
        'GET settings': [{ body: STORED }],
        'PUT settings': [
          {
            status: 409,
            body: { error: 'version_conflict', version: 7, settings: { ...STORED.settings, mode: 'light' } },
          },
          { body: { version: 8, settings: { ...STORED.settings, mode: 'light', font_size: 'small' } } },
        ],
      },
    });
    await prefs.load();
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Small' }));
    await prefs.settled();
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { version: 3, settings: { font_size: 'small' } },
      { version: 7, settings: { font_size: 'small' } },
    ]);
    // The other device's colour scheme shows up too.
    expect(checked('Color scheme')).toHaveTextContent('Light');
    expect(checked('Font size')).toHaveTextContent('Small');
  });

  it('goes back to the confirmed choice when saving fails', async () => {
    renderSignedIn(Page, {
      api: {
        'GET settings': [{ body: { ...STORED, settings: { ...STORED.settings, mode: 'dark' } } }],
        'PUT settings': [{ status: 500, body: { error: 'internal' } }],
      },
    });
    await prefs.load();
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Light' }));
    expect(checked('Color scheme')).toHaveTextContent('Light');
    await prefs.settled();
    // The layout shows the toast for `prefs.error`.
    expect(prefs.error).not.toBeNull();
    await vi.waitFor(() => expect(checked('Color scheme')).toHaveTextContent('Dark'));
  });

  it('scrolls to the section via the tabs, instantly without animations', async () => {
    const view = renderSignedIn(Page);
    ui.animations = true;
    await fireEvent.click(view.getByRole('button', { name: 'Text & animation' }));
    expect(scrollToSection).toHaveBeenLastCalledWith(expect.any(HTMLElement), 'text', true);
    ui.animations = false;
    await fireEvent.click(view.getByRole('button', { name: 'Color scheme' }));
    expect(scrollToSection).toHaveBeenLastCalledWith(expect.any(HTMLElement), 'mode', false);
  });

  it('shows header, tabs and the small previews on mobile', () => {
    setPhone(true);
    const view = renderSignedIn(Page);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Appearance');
    expect(view.getAllByRole('button').map((b) => b.textContent)).toEqual(
      expect.arrayContaining(['Color scheme', 'Text & animation', 'Layout']),
    );
    expect(view.container.querySelector('.page')).toHaveClass('mobile');
    expect(group('Color scheme').getAllByRole('radio')).toHaveLength(3);
    expect(view.container.querySelector('.m-prev')).not.toBeNull();
    expect(view.container.querySelector('.prev')).toBeNull();
    expect(view.queryByRole('radiogroup', { name: 'Accent color' })).toBeNull();
  });
});
