// A small button in a row, a name that says more than the label, a link that saves a file or leads to another site.
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { violations } from '../../testing/axe.ts';
import SettingsButton from './SettingsButton.svelte';

describe('SettingsButton', () => {
  it('is 42 px high, in a row (`small`) 40 px', async () => {
    const view = render(SettingsButton, { label: 'Compact' });
    const button = view.getByRole('button', { name: 'Compact' });
    expect(button).toHaveStyle({ height: '42px' });
    await view.rerender({ small: true });
    expect(button).toHaveClass('small');
    expect(button).toHaveStyle({ height: '40px' });
  });

  it('takes a name that says more than its label', async () => {
    const view = render(SettingsButton, { label: 'Restore', name: 'Restore the backup of Dec 6' });
    expect(view.getByRole('button', { name: 'Restore the backup of Dec 6' })).toHaveTextContent('Restore');
    expect(await violations(view)).toEqual([]);
  });

  it('saves what a link leads to with `download`', async () => {
    const view = render(SettingsButton, { label: 'Download', href: '/backup.tar.gz' });
    const link = view.getByRole('link', { name: 'Download' });
    expect(link).not.toHaveAttribute('download');
    await view.rerender({ download: true });
    expect(link).toHaveAttribute('download', '');
  });

  it('opens another site in a new tab with `external`', async () => {
    const view = render(SettingsButton, { label: 'Release notes', href: 'https://example.com/releases' });
    const link = view.getByRole('link', { name: 'Release notes' });
    expect(link).not.toHaveAttribute('target');
    expect(link).not.toHaveAttribute('rel');
    await view.rerender({ external: true });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
