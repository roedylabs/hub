import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { BANNER0, CLOSED_KEY, type AdminBanner } from '#lib/admin-banner.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
const sections = vi.hoisted(() => ({ scrollToSection: vi.fn() }));
vi.mock('#lib/sections.ts', () => sections);

const ON: AdminBanner = {
  ...BANNER0,
  on: true,
  title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
  text: { en: 'Plan together.', de: '' },
  tone: 'soft',
  icon: 'ti-calendar-event',
  revision: 3,
};

afterEach(() => {
  sections.scrollToSection.mockClear();
  localStorage.clear();
  resetSignedIn();
});

function renderPage(banner: AdminBanner = BANNER0, routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/banner',
    api: { 'GET admin/banner': [{ body: banner }], ...routes },
  });
}

const show = () => screen.getByRole('switch', { name: 'Show banner' });
const loaded = () => vi.waitFor(() => expect(show()).toBeInTheDocument());
const field = (name: string) => screen.getByRole('textbox', { name });
const bar = () => screen.queryByRole('region', { name: /Unsaved changes/ });
const preview = () => screen.getByRole('group', { name: 'Preview' });
const sent = (calls: { method: string; path: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === 'PUT').map((c) => c.body);

describe('Banner page', () => {
  it('shows the preview, display, content per language and appearance', async () => {
    const view = renderPage(ON);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Banner');
    await loaded();
    expect(show()).toHaveAttribute('aria-checked', 'true');
    expect(show()).toHaveAccessibleDescription('Active. Everyone sees the banner.');
    expect(preview()).toHaveTextContent('Calendar is here');
    expect(preview()).toHaveTextContent('Plan together.');
    expect(field('Title')).toHaveValue('Calendar is here');
    expect(view.queryByRole('textbox', { name: 'Button label' })).toBeNull();

    // German: its own title, the English text as the fallback in the preview.
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(field('Title')).toHaveValue('Der Kalender ist da');
    expect(field('Text')).toHaveValue('');
    expect(preview()).toHaveTextContent('Der Kalender ist da');
    expect(preview()).toHaveTextContent('Plan together.');

    expect(view.getByRole('radio', { name: 'Soft' })).toHaveAttribute('aria-checked', 'true');
    expect(view.getByRole('radio', { name: 'Event' })).toHaveAttribute('aria-checked', 'true');
    expect(view.getAllByRole('radio', { name: /./ }).length).toBe(2 + 4 + 8);
    expect(bar()).toBeNull();
  });

  it('needs a title before it goes on, then asks and sends the inputs along', async () => {
    const view = renderPage(BANNER0, { 'PUT admin/banner': [{ body: { ...ON, revision: 1 } }] });
    await loaded();
    await fireEvent.click(show());
    expect(ui.confirm).toBeNull();
    expect(ui.toast?.text).toBe('Please check the highlighted fields');
    expect(field('Title')).toHaveAccessibleDescription('Enter a title in at least one language.');

    await fireEvent.input(field('Title'), { target: { value: ' Calendar is here ' } });
    expect(field('Title')).toHaveAttribute('aria-invalid', 'false');
    await fireEvent.click(view.getByRole('radio', { name: 'Warning' }));
    await fireEvent.click(show());
    expect(ui.confirm?.text).toMatch(/Your changes will be saved\.$/);
    ui.confirmOk();
    await vi.waitFor(() => expect(show()).toHaveAttribute('aria-checked', 'true'));
    expect(sent(view.calls)).toEqual([{ title: { en: 'Calendar is here', de: '' }, tone: 'warning', on: true }]);
    expect(ui.toast?.text).toBe('Banner active');
  });

  it('turns off at once and saves changes with the bar', async () => {
    const view = renderPage(ON, {
      'PUT admin/banner': [
        { body: { ...ON, link: 'https://example.com/cal', revision: 4 } },
        { body: { ...ON, on: false } },
      ],
    });
    await loaded();
    await fireEvent.input(field('Link'), { target: { value: 'https://example.com/cal' } });
    expect(field('Button label')).toHaveAttribute('placeholder', 'Learn more');
    expect(preview()).toHaveTextContent('Learn more');
    const region = bar() as HTMLElement;
    expect(within(region).getByText('Unsaved changes to the active banner')).toBeInTheDocument();
    await fireEvent.click(within(region).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(ui.toast?.text).toBe('Changes saved');
    await fireEvent.click(show());
    await vi.waitFor(() => expect(show()).toHaveAttribute('aria-checked', 'false'));
    expect(sent(view.calls)).toEqual([{ link: 'https://example.com/cal' }, { on: false }]);
  });

  it('checks fields live, marks the language with an error and takes errors from the server', async () => {
    const view = renderPage(ON, {
      'PUT admin/banner': [{ status: 422, body: { error: 'invalid', fields: { ends_at: { code: 'past' } } } }],
    });
    await loaded();
    await fireEvent.input(field('Link'), { target: { value: 'http://example.com' } });
    expect(field('Link')).toHaveAccessibleDescription('The address must start with https:// and have a domain.');
    await fireEvent.input(field('Link'), { target: { value: '' } });
    await fireEvent.input(field('Title'), { target: { value: 'x'.repeat(41) } });
    expect(field('Title')).toHaveAccessibleDescription('Up to 40 characters.');
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(view.getByRole('radio', { name: /English/ })).toHaveTextContent('(needs attention)');
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
    // Back to the language with the error.
    expect(view.getByRole('radio', { name: /English/ })).toHaveAttribute('aria-checked', 'true');
    expect(sent(view.calls)).toEqual([]);

    await fireEvent.input(field('Title'), { target: { value: 'Calendar' } });
    const end = new Date(Date.now() + 3_600_000);
    const local = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}T${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
    await fireEvent.input(view.getByLabelText('End'), { target: { value: local } });
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(view.getByLabelText('End')).toHaveAccessibleDescription('Choose a time in the future.'),
    );
    expect(sections.scrollToSection.mock.calls.at(-1)?.[1]).toBe('status');
  });

  it('says when it was closed in this browser and shows it again', async () => {
    localStorage.setItem(CLOSED_KEY, '3');
    const view = renderPage(ON);
    await loaded();
    expect(show()).toHaveAccessibleDescription('Active. You closed it in this browser.');
    await fireEvent.click(view.getByRole('button', { name: 'Show again' }));
    expect(localStorage.getItem(CLOSED_KEY)).toBeNull();
    expect(show()).toHaveAccessibleDescription('Active. Everyone sees the banner.');
  });

  it('names an end that passed', async () => {
    renderPage({ ...ON, ends_at: '2020-01-01T10:00:00Z' });
    await loaded();
    expect(show()).toHaveAccessibleDescription(/^Ended .+ Nobody sees it any more\.$/);
  });

  it('works on a phone', async () => {
    setPhone(true);
    const view = renderPage(ON);
    await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Banner');
    expect(preview()).toHaveTextContent('Calendar is here');
  });
});
