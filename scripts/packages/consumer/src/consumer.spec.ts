import type { Accent } from '@roedy/tokens';
import { connectSettings, TIP_DELAY } from '@roedy/ui';
import { emailParts } from '@roedy/ui/email';
import { sheetCloses } from '@roedy/ui/swipe';
import { accentProblems } from '@roedy/ui/testing';
import { zoomOf } from '@roedy/ui/zoom';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import Page from './routes/+page.svelte';
import Setup from './routes/setup/+page.svelte';

test('the published components render with their German texts', () => {
  // As the layout does (its style sheets are left to `vite build`).
  connectSettings({ lang: () => 'de', mode: () => 'dark' });
  render(Page);
  expect(screen.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
  expect(screen.getByLabelText('Bug')).toBeTruthy();
});

test('a published attachment works on the app’s own element', async () => {
  vi.useFakeTimers();
  render(Page);
  await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Report' }), { pointerType: 'mouse' });
  await vi.advanceTimersByTimeAsync(TIP_DELAY);
  expect(screen.getByRole('tooltip').textContent?.trim()).toBe('Report');
  vi.useRealTimers();
});

test('the plain modules come with their types', () => {
  const parts: string[] = emailParts('alex@example.com');
  const closes: boolean = sheetCloses(130, 400, 0);
  const zoom: number = zoomOf(document.body);
  expect([parts, closes, zoom]).toEqual([['alex@', 'example.', 'com'], true, 1]);
});

test('the app’s own colour carries its texts in light and dark', () => {
  // As the layout sets it.
  const color: Accent = { base: '#8fb8de', ink: '#0d2438' };
  expect(accentProblems(color)).toEqual([]);
});

test('an app’s own setup leads from the pairing code to the summary, in both languages', async () => {
  connectSettings({ lang: () => 'de', mode: () => 'dark' });
  const answers = [422, 200, 422, 500, 200];
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    sent.push([path, init.body]);
    return new Response(null, { status: answers.shift() ?? 500 });
  });
  render(Setup);
  const heading = () => screen.getByRole('heading', { level: 1 });
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(heading().textContent?.trim()).toBe('Roedy Board einrichten');

  const field = screen.getByLabelText<HTMLInputElement>('Kopplungscode');
  await next();
  expect(document.activeElement).toBe(field);
  expect(sent).toEqual([]);
  await fireEvent.input(field, { target: { value: '7K2M-Q9XA-4HT1-VB8N' } });
  await next();
  expect((await screen.findByRole('alert')).textContent?.trim()).toBe('Dieser Code ist falsch oder abgelaufen.');
  await next();
  await waitFor(() => expect(heading().textContent?.trim()).toBe('Alles bereit?'));
  expect(document.activeElement).toBe(heading());
  expect(sent).toEqual(Array(2).fill(['setup/pair', '{"code":"7K2M-Q9XA-4HT1-VB8N"}']));

  // The package's words and the app's own.
  const list = screen.getByRole('list', { name: 'Zusammenfassung' });
  expect(list.textContent).toContain('Von Roedy Board angelegt');
  expect(screen.getByRole('button', { name: 'Roedy Hub ändern' })).toBeTruthy();
  // The focus goes to a step's heading once, and then stays where it is put.
  const language = screen.getByRole('button', { name: 'DE Switch to English' });
  language.focus();
  await fireEvent.click(language);
  expect(document.activeElement).toBe(language);
  await fireEvent.click(screen.getByRole('button', { name: 'Light theme' }));
  expect(heading().textContent?.trim()).toBe('All set?');
  expect({ ...document.documentElement.dataset, lang: document.documentElement.lang }).toMatchObject({
    mode: 'light',
    lang: 'en',
  });

  // "Change" leads back: also there a wrong code leaves the focus in the field, for the next one.
  await fireEvent.click(screen.getByRole('button', { name: 'Change Roedy Hub' }));
  expect(document.activeElement).toBe(heading());
  const again = screen.getByLabelText<HTMLInputElement>('Pairing code');
  again.focus();
  await fireEvent.input(again, { target: { value: 'WXYZ-WXYZ-WXYZ-WXYZ' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('alert');
  expect(document.activeElement).toBe(again);
  await fireEvent.input(again, { target: { value: '7K2M-Q9XA-4HT1-VB8N' } });
  expect(document.activeElement).toBe(again);
  expect(sent).toHaveLength(3);

  // The code that has paired is not sent again.
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(heading().textContent?.trim()).toBe('All set?'));
  expect(sent).toHaveLength(3);

  // Finished: a failure can be tried again; after that the step stays locked until the app is there in its place.
  const replace = vi.fn();
  vi.stubGlobal('location', { ...location, replace });
  const finish = () => fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
  await finish();
  expect((await screen.findByRole('alert')).textContent?.trim()).toBe('Something went wrong.');
  await finish();
  await waitFor(() => expect(replace).toHaveBeenCalledWith('.'));
  await finish();
  await fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Change Roedy Hub' }));
  expect(heading().textContent?.trim()).toBe('All set?');
  expect(sent.slice(3)).toEqual(Array(2).fill(['setup/finish', '{}']));
  vi.unstubAllGlobals();
});

test('the package’s README shows that setup as it is here', () => {
  const page = readFileSync('src/routes/setup/+page.svelte', 'utf8');
  expect(readFileSync('node_modules/@roedy/ui/README.md', 'utf8')).toContain('```svelte\n' + page + '```\n');
});
