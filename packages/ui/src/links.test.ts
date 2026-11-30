import { describe, expect, it, vi } from 'vitest';
import { plainClick } from './links.ts';

const click = (init: MouseEventInit = {}) => new MouseEvent('click', { cancelable: true, button: 0, ...init });

describe('plainClick', () => {
  it('opens on a plain click instead of the browser', () => {
    const open = vi.fn();
    const event = click();
    plainClick(open)(event);
    expect(open).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves modifier and middle clicks to the browser', () => {
    const open = vi.fn();
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const event = click(init);
      plainClick(open)(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
  });

  it('does nothing without a handler', () => {
    const event = click();
    plainClick(undefined)(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
