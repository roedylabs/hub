import type { Accent } from '@roedy/tokens';
import { connectSettings, TIP_DELAY } from '@roedy/ui';
import { emailParts } from '@roedy/ui/email';
import { sheetCloses } from '@roedy/ui/swipe';
import { accentProblems } from '@roedy/ui/testing';
import { zoomOf } from '@roedy/ui/zoom';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { expect, test, vi } from 'vitest';
import Page from './routes/+page.svelte';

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
