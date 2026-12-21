// An app's icon on the plate: the hub's own logo, what a paired app brought, the plug of one that waits for pairing.
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { violations } from '../../testing/axe.ts';
import SettingsHero from './SettingsHero.svelte';

const hero = (app: { logo?: 'hub'; src?: string | null; grey?: boolean }) =>
  render(SettingsHero, {
    id: 'ahero',
    eyebrow: 'App',
    title: 'Mail',
    text: 'Email for the team',
    app,
    facts: [{ label: 'Online', icon: 'ti-plug-connected' }],
    isMobile: false,
  });

describe('SettingsHero of an app', () => {
  it('shows the icon a paired app brought, as decoration', async () => {
    const view = hero({ src: '/api/v1/apps/mail/icon.svg?v=1' });
    const plate = view.container.querySelector('.plate');
    expect(plate).toHaveAttribute('aria-hidden', 'true');
    expect(plate?.querySelector('img')).toHaveAttribute('src', '/api/v1/apps/mail/icon.svg?v=1');
    expect(plate).not.toHaveClass('grey');
    expect(view.getByText('Mail')).toHaveAttribute('id', 'st-g-ahero');
    expect(await violations(view)).toEqual([]);
  });

  it('draws one of the hub’s own logos itself', () => {
    const { container } = hero({ logo: 'hub' });
    expect(container.querySelector('.plate.logo [data-app="hub"]')).not.toBeNull();
    expect(container.querySelector('.plate img')).toBeNull();
  });

  it('shows a plug while the app waits for pairing', () => {
    const { container } = hero({ src: null });
    expect(container.querySelector('.plate :is(img, .app-icon)')).toBeNull();
    expect(container.querySelector('.plate svg')).not.toBeNull();
  });

  it('is grey while the app is switched off or offline', () => {
    const { container } = hero({ src: '/api/v1/apps/mail/icon.svg?v=1', grey: true });
    expect(container.querySelector('.plate')).toHaveClass('grey');
  });
});
