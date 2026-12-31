// The scene of a lost connection, in "No connection" and on the offline page.
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import ConnectionScene from './ConnectionScene.svelte';

function scene(checking: boolean) {
  const view = render(ConnectionScene, { checking });
  const root = view.container.firstElementChild!;
  return { view, root, icon: (at: string, name: string) => root.querySelector(`${at} .tabler-icon-${name}`) };
}

describe('ConnectionScene', () => {
  it('shows this device, the plug in the broken line and the server, to the eye alone', () => {
    const { root, icon } = scene(false);
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root).not.toHaveClass('busy');
    expect(root.querySelectorAll('.dash')).toHaveLength(2);
    expect(icon('.here', 'device-desktop')).not.toBeNull();
    expect(icon('.gap', 'plug-connected-x')).not.toBeNull();
    expect(icon('.there', 'server')).not.toBeNull();
  });

  it('has a spinner in place of the plug while an attempt runs', async () => {
    const { view, root, icon } = scene(false);
    await view.rerender({ checking: true });
    expect(root).toHaveClass('busy');
    expect(icon('.gap', 'loader-2')).not.toBeNull();
    expect(icon('.gap', 'plug-connected-x')).toBeNull();
    await view.rerender({ checking: false });
    expect(root).not.toHaveClass('busy');
    expect(icon('.gap', 'plug-connected-x')).not.toBeNull();
  });
});
