import { connectSettings } from '@roedy/ui';
import { render, screen } from '@testing-library/svelte';
import { expect, test } from 'vitest';
import Page from './routes/+page.svelte';

test('the published components render with their German texts', () => {
  // As the layout does (its style sheets are left to `vite build`).
  connectSettings({ lang: () => 'de', mode: () => 'dark' });
  render(Page);
  expect(screen.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
  expect(screen.getByLabelText('Bug')).toBeTruthy();
});
