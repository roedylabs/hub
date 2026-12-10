// A menu whose value changes nothing ("Unchanged" of the selection's app access): muted on the button only.
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { violations } from '../../testing/axe.ts';
import SettingsSelect from './SettingsSelect.svelte';

const options = [
  { value: '*', label: 'Unchanged' },
  { value: '', label: 'No access' },
  { value: 'user', label: 'User (default)', sub: 'Uses the app' },
];

const menu = (value: string, muted: boolean) => {
  const onchange = vi.fn();
  const view = render(SettingsSelect, {
    id: 'st-pk-fm-mail',
    labelledby: 'st-l-fm-mail',
    options,
    value,
    muted,
    isMobile: false,
    onchange,
  });
  return { view, onchange, button: view.container.querySelector<HTMLButtonElement>('#st-pk-fm-mail-b') };
};

describe('SettingsSelect muted', () => {
  it('mutes the button while its value changes nothing', async () => {
    const { view, button } = menu('*', true);
    expect(button).toHaveClass('muted');
    expect(button).toHaveTextContent('Unchanged');
    expect(await violations(view)).toEqual([]);
  });

  it('keeps the button as it is without', () => {
    const { button } = menu('user', false);
    expect(button).not.toHaveClass('muted');
    expect(button).toHaveTextContent('User (default)');
  });

  it('still picks from its list', async () => {
    const { view, button, onchange } = menu('*', true);
    await fireEvent.click(button!);
    await fireEvent.click(await view.findByRole('option', { name: /No access/ }));
    expect(onchange).toHaveBeenCalledWith('');
  });
});
