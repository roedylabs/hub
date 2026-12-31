import { fireEvent, render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import AuthShell from '#lib/components/auth/AuthShell.svelte';
import { LOGOS } from '#lib/brand.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

afterEach(() => prefs.reset());

const shell = (docTitle = 'Screen · Test') =>
  render(AuthShell, {
    props: {
      docTitle,
      title: 'Heading',
      fields: createRawSnippet(() => ({ render: () => '<p>Fields</p>' })),
    },
  });

describe('AuthShell', () => {
  it('is a step with the hub’s logo and name', () => {
    const view = shell();
    expect(view.getByRole('heading', { name: 'Heading' })).toBeInTheDocument();
    expect(view.container.querySelector('.logo [data-app]')).toHaveAttribute('data-app', LOGOS.hub.key);
    expect(view.getByText(session.appName)).toBeInTheDocument();
  });

  it('sets the language and the colour scheme of this browser with its two buttons', async () => {
    prefs.set({ mode: 'light' });
    const view = shell();
    await fireEvent.click(view.getByRole('button', { name: 'Dark theme' }));
    expect(prefs.values.mode).toBe('dark');
    await fireEvent.click(view.getByRole('button', { name: /^EN/ }));
    expect(prefs.lang).toBe('de');
    expect(view.getByRole('button', { name: 'DE Switch to English' })).toBeInTheDocument();
  });

  it('names the document while it is open, and leaves the name of the next screen alone', async () => {
    const view = shell('One · Test');
    expect(guest.title).toBe('One · Test');
    await view.rerender({ docTitle: 'Two · Test' });
    expect(guest.title).toBe('Two · Test');
    view.unmount();
    expect(guest.title).toBeNull();

    const last = shell();
    guest.title = 'Next · Test';
    last.unmount();
    expect(guest.title).toBe('Next · Test');
    guest.reset();
  });
});
