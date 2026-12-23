import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { BANNER0, CLOSED_KEY, type AdminBanner } from '#lib/admin-banner.svelte.ts';
import { cardTime, toLocalInput } from '#lib/datetime-input.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const ON: AdminBanner = {
  ...BANNER0,
  on: true,
  title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
  text: { en: 'Plan together.', de: '' },
  tone: 'soft',
  icon: 'ti-calendar-event',
  revision: 3,
};
const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

afterEach(() => {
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
const type = (name: string, value: string) => fireEvent.input(field(name), { target: { value } });
/** The field, not its group of the same name. */
const end = () => screen.getByLabelText('End', { selector: 'input' });
const bar = () => screen.queryByRole('region', { name: /Unsaved changes/ });
const save = () => fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
/** The preview is decoration: no role to find it by. */
const preview = () => document.querySelector('.preview') as HTMLElement;
const headings = () => screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent);
/** Where a field with an error is jumped to. */
function jumpsTo(card: string) {
  const jump = vi.fn();
  screen.getByRole('heading', { level: 2, name: card }).scrollIntoView = jump;
  return jump;
}
const sent = (calls: { method: string; path: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === 'PUT').map((c) => c.body);

describe('Banner page', () => {
  it('shows the preview, the display, the content per language and the look', async () => {
    const view = renderPage(ON);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Banner');
    await loaded();
    expect(headings()).toEqual(['Preview', 'Display', 'Content', 'Appearance']);
    expect(view.getByText('Active')).toBeInTheDocument();
    expect(show()).toHaveAttribute('aria-checked', 'true');
    expect(show()).toHaveAccessibleDescription('Active. Everyone sees the banner.');
    expect(view.getByRole('switch', { name: 'Dismissible' })).toHaveAttribute('aria-checked', 'true');
    expect(end()).toHaveValue('');
    expect(view.queryByRole('button', { name: 'Remove the end' })).toBeNull();
    expect(field('Title')).toHaveValue('Calendar is here');
    expect(field('Title')).toHaveAttribute('lang', 'en');
    expect(view.queryByRole('textbox', { name: 'Button label' })).toBeNull();

    // German: its own title, the English text as the fallback.
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(field('Title')).toHaveValue('Der Kalender ist da');
    expect(field('Title')).toHaveAttribute('lang', 'de');
    expect(field('Text')).toHaveValue('');

    const look = within(view.getByRole('radiogroup', { name: 'Color' })).getAllByRole('radio');
    expect(look.map((r) => r.textContent?.trim())).toEqual(['Accent color', 'Soft', 'Dark', 'Warning']);
    expect(view.getByRole('radio', { name: 'Soft' })).toBeChecked();
    const icons = within(view.getByRole('radiogroup', { name: 'Icon' })).getAllByRole('radio');
    expect(icons).toHaveLength(8);
    expect(view.getByRole('radio', { name: 'Event' })).toBeChecked();
    expect(bar()).toBeNull();
  });

  it('draws the inputs in the preview as the notice bar does, in the language being edited', async () => {
    const view = renderPage(ON);
    await loaded();
    expect(preview()).toHaveAttribute('aria-hidden', 'true');
    const shown = (part: string) => preview().querySelector(`.bar .${part}`)?.textContent;
    expect(shown('title')).toBe('Calendar is here');
    expect(shown('text')).toBe('Plan together.');
    expect(shown('act')).toBeUndefined();
    expect(preview().querySelector('.close')).not.toBeNull();
    // In the hub's frame: its name, the own initials.
    // Over a sketch of Start's header.
    expect(preview().querySelector('.logo .app-icon')).toHaveAttribute('data-app', 'start');
    expect(preview().querySelector('.name')).toHaveTextContent('Roedy Start');

    // German: an empty text shows the English one; a link brings the button, unnamed "Learn more" in German.
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(shown('title')).toBe('Der Kalender ist da');
    expect(shown('text')).toBe('Plan together.');
    await type('Link', 'https://example.com/calendar');
    expect(shown('act')).toBe('Mehr erfahren');
    await type('Button label', 'Öffnen');
    expect(shown('act')).toBe('Öffnen');
    await type('Title', '');
    expect(shown('title')).toBe('Calendar is here');
    await fireEvent.click(view.getByRole('radio', { name: 'English' }));
    await type('Title', '');
    expect(shown('title')).toBe('Title');

    await fireEvent.click(view.getByRole('switch', { name: 'Dismissible' }));
    expect(preview().querySelector('.close')).toBeNull();
    const colors = () => preview().querySelector<HTMLElement>('.bar')?.style.getPropertyValue('--n-bg');
    expect(colors()).toBe('var(--accsoft)');
    await fireEvent.click(view.getByRole('radio', { name: 'Warning' }));
    expect(colors()).toBe('var(--danger)');
  });

  it('shows in an empty field what its readers see instead, or an example in their language', async () => {
    const view = renderPage({ ...BANNER0, link: 'https://example.com' });
    await loaded();
    const greys = () => ['Title', 'Text', 'Button label'].map((name) => field(name).getAttribute('placeholder'));
    const empty = (label: string) => `Optional, up to 24 characters. Empty: “${label}”`;
    expect(greys()).toEqual(['New feature', 'What’s it about?', 'Learn more']);
    expect(field('Button label')).toHaveAccessibleDescription(empty('Learn more'));
    await type('Title', ' Calendar is here ');
    await type('Text', 'Plan together.');
    await type('Button label', 'Open');
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(greys()).toEqual(['Calendar is here', 'Plan together.', 'Open']);
    expect(field('Button label')).toHaveAccessibleDescription(empty('Open'));
    expect(field('Title')).toHaveValue('');

    await fireEvent.click(view.getByRole('radio', { name: 'English' }));
    for (const name of ['Title', 'Text', 'Button label']) await type(name, '');
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    expect(greys()).toEqual(['Neue Funktion', 'Worum geht es?', 'Mehr erfahren']);
    expect(field('Button label')).toHaveAccessibleDescription(empty('Mehr erfahren'));
  });

  it('starts with the language of the interface', async () => {
    prefs.set({ lang: 'de' });
    const view = renderPage(ON);
    await vi.waitFor(() => expect(view.getByRole('switch', { name: 'Banner anzeigen' })).toBeInTheDocument());
    expect(view.getByRole('radio', { name: 'Deutsch' })).toBeChecked();
    expect(field('Titel')).toHaveValue('Der Kalender ist da');
    expect(headings()).toEqual(['Vorschau', 'Anzeige', 'Inhalt', 'Aussehen']);
  });

  it('needs a title before it goes on, then asks and sends the inputs along', async () => {
    const view = renderPage(BANNER0, { 'PUT admin/banner': [{ body: { ...ON, revision: 1 } }] });
    await loaded();
    expect(view.getAllByText('Off')).toHaveLength(2);
    const jump = jumpsTo('Content');
    await fireEvent.click(show());
    expect(ui.confirm).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'Please check the highlighted fields', error: true });
    expect(field('Title')).toHaveAccessibleDescription('Enter a title in at least one language.');
    expect(view.getByRole('radio', { name: 'English, needs attention' })).toBeChecked();
    expect(view.getByRole('radio', { name: 'German' })).toBeInTheDocument();
    await vi.waitFor(() => expect(jump).toHaveBeenCalledOnce());

    await type('Title', ' Calendar is here ');
    expect(field('Title')).not.toHaveAttribute('aria-invalid');
    await fireEvent.click(view.getByRole('radio', { name: 'Warning' }));
    await fireEvent.click(show());
    expect(ui.confirm?.title).toBe('Turn on banner?');
    expect(ui.confirm?.text).toMatch(/Your changes will be saved\.$/);
    expect(sent(view.calls)).toEqual([]);
    ui.confirmOk();
    await vi.waitFor(() => expect(show()).toHaveAttribute('aria-checked', 'true'));
    expect(sent(view.calls)).toEqual([{ title: { en: 'Calendar is here', de: '' }, tone: 'warning', on: true }]);
    expect(ui.toast).toMatchObject({ text: 'Banner active', icon: 'ti-speakerphone' });
    expect(bar()).toBeNull();
  });

  it('turns off at once and saves changes with the bar', async () => {
    const view = renderPage(ON, {
      'PUT admin/banner': [
        { body: { ...ON, link: 'https://example.com/cal', revision: 4 } },
        { body: { ...ON, link: 'https://example.com/cal', on: false } },
      ],
    });
    await loaded();
    await type('Link', 'https://example.com/cal');
    expect(within(bar() as HTMLElement).getByText('Unsaved changes to the active banner')).toBeInTheDocument();
    await save();
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(ui.toast?.text).toBe('Changes saved');
    await fireEvent.click(show());
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(show()).toHaveAttribute('aria-checked', 'false'));
    expect(sent(view.calls)).toEqual([{ link: 'https://example.com/cal' }, { on: false }]);
    expect(ui.toast).toMatchObject({ text: 'Banner turned off', icon: 'ti-eye-off' });

    // Off, the bar speaks of unsaved changes alone; discarding brings the saved inputs back.
    await type('Text', 'Later');
    expect(within(bar() as HTMLElement).getByText('Unsaved changes')).toBeInTheDocument();
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Discard' }));
    expect(field('Text')).toHaveValue('Plan together.');
    expect(bar()).toBeNull();
  });

  it('checks fields live, marks the language with an error and takes errors from the server', async () => {
    const view = renderPage(ON, {
      'PUT admin/banner': [{ status: 422, body: { error: 'invalid', fields: { ends_at: { code: 'past' } } } }],
    });
    await loaded();
    expect(field('Link')).toHaveAccessibleDescription('Optional, the same in both languages. Shows a button.');
    await type('Link', 'http://example.com');
    // The error instead of the hint.
    expect(field('Link')).toHaveAccessibleDescription('The address must start with https:// and have a domain.');
    await type('Link', '');
    await type('Title', 'x'.repeat(41));
    expect(field('Title')).toHaveAccessibleDescription('Up to 40 characters.');
    await fireEvent.click(view.getByRole('radio', { name: 'German' }));
    const content = jumpsTo('Content');
    await save();
    // Back to the language with the error.
    expect(view.getByRole('radio', { name: 'English, needs attention' })).toBeChecked();
    expect(ui.toast).toMatchObject({ text: 'Please check the highlighted fields', error: true });
    expect(sent(view.calls)).toEqual([]);
    await vi.waitFor(() => expect(content).toHaveBeenCalledOnce());

    await type('Title', 'Calendar');
    const display = jumpsTo('Display');
    await fireEvent.input(end(), { target: { value: toLocalInput(later(1)) } });
    await save();
    await vi.waitFor(() => expect(end()).toHaveAccessibleDescription('Choose a time in the future.'));
    await vi.waitFor(() => expect(display).toHaveBeenCalledOnce());
    expect(content).toHaveBeenCalledOnce();
    await fireEvent.input(end(), { target: { value: toLocalInput(later(2)) } });
    expect(end()).not.toHaveAttribute('aria-invalid');
  });

  it('names the end; “Remove” empties the field and gives it the focus', async () => {
    const until = later(48);
    const view = renderPage({ ...ON, ends_at: until });
    await loaded();
    expect(show()).toHaveAccessibleDescription(`Active until ${cardTime(until)}. Everyone sees the banner.`);
    expect(end()).toHaveValue(toLocalInput(until));
    await fireEvent.click(view.getByRole('button', { name: 'Remove the end' }));
    expect(end()).toHaveValue('');
    expect(end()).toHaveFocus();
    expect(view.queryByRole('button', { name: 'Remove the end' })).toBeNull();
    // The saved banner still has its end.
    expect(show()).toHaveAccessibleDescription(/^Active until /);
    expect(bar()).not.toBeNull();
  });

  it('takes an incomplete end for an unsaved error, and clears the field on "Discard"', async () => {
    const view = renderPage(ON);
    await loaded();
    Object.defineProperty(end(), 'validity', { value: { badInput: true }, configurable: true });
    // A date begun in the empty field changes no value: no input event comes, the field is only left.
    await fireEvent.blur(end());
    expect(end()).toHaveAccessibleDescription('Please enter a valid date and time.');
    // The bar is there without another change; "Save" sends nothing.
    const display = jumpsTo('Display');
    await save();
    expect(ui.toast).toMatchObject({ text: 'Please check the highlighted fields', error: true });
    await vi.waitFor(() => expect(display).toHaveBeenCalledOnce());
    expect(sent(view.calls)).toEqual([]);
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Discard' }));
    expect(bar()).toBeNull();
    expect(end()).not.toHaveAttribute('aria-invalid');
    expect(end()).toHaveValue('');
  });

  it('says when it was closed in this browser and shows it again', async () => {
    localStorage.setItem(CLOSED_KEY, '3');
    const view = renderPage(ON);
    await loaded();
    expect(show()).toHaveAccessibleDescription('Active. You closed it in this browser.');
    expect(view.getByText('Closed in this browser')).toBeInTheDocument();
    expect(view.getByText('Active')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Show again' }));
    expect(localStorage.getItem(CLOSED_KEY)).toBeNull();
    expect(show()).toHaveAccessibleDescription('Active. Everyone sees the banner.');
    // The row went with its button: the focus goes on at the switch.
    expect(view.queryByText('Closed in this browser')).toBeNull();
    expect(show()).toHaveFocus();
  });

  it('names an end that passed', async () => {
    localStorage.setItem(CLOSED_KEY, '3');
    const view = renderPage({ ...ON, ends_at: '2020-01-01T10:00:00Z' });
    await loaded();
    expect(show()).toHaveAccessibleDescription(/^Ended .+ Nobody sees it any more\.$/);
    expect(view.getByText('Ended')).toBeInTheDocument();
    // Gone for everyone: that it was closed here no longer matters.
    expect(view.queryByRole('button', { name: 'Show again' })).toBeNull();
    expect(end()).not.toHaveAttribute('aria-invalid');
  });

  it('offers "Try again" when loading fails', async () => {
    const view = renderPage(ON, {
      'GET admin/banner': [{ status: 500, body: { error: 'internal' } }, { body: ON }],
    });
    await vi.waitFor(() => expect(view.getByText('Couldn’t load the banner')).toBeInTheDocument());
    expect(headings()).toEqual([]);
    const retry = view.getByRole('button', { name: 'Try again' });
    await fireEvent.click(retry);
    expect(retry).toHaveAttribute('aria-busy', 'true');
    await loaded();
  });

  it('works on a phone', async () => {
    setPhone(true);
    const view = renderPage(ON);
    await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Banner');
    expect(headings()).toEqual(['Preview', 'Display', 'Content', 'Appearance']);
    expect(preview()).toHaveTextContent('Calendar is here');
    await type('Text', 'Later');
    // The bar without a text, the buttons alone.
    expect(within(bar() as HTMLElement).queryByText('Unsaved changes to the active banner')).toBeNull();
  });
});
