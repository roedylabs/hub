// The scene of a lost connection, in "No connection" and on the offline page.
import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import ConnectionScene from './ConnectionScene.svelte';

const DESKTOP = window.innerWidth;
afterEach(() => resize(DESKTOP));

/** Makes the window `width` px wide. */
function resize(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.dispatchEvent(new Event('resize'));
  flushSync();
}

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

  it('shows a phone in the phone’s layout and a screen in the others, also once the window has changed', () => {
    const { icon } = scene(false);
    for (const [width, phone] of [
      [390, true],
      [640, false],
      [639, true],
      [844, false],
    ] as const) {
      resize(width);
      expect([!!icon('.here', 'device-mobile'), !!icon('.here', 'device-desktop')], `${width} px`).toEqual([
        phone,
        !phone,
      ]);
    }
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
