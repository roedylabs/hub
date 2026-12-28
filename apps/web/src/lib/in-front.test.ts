import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { whenInFront } from '#lib/in-front.ts';

beforeEach(() => void vi.useFakeTimers());

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** A dialog over the page. */
function dialog() {
  const box = document.createElement('div');
  box.setAttribute('aria-modal', 'true');
  document.body.append(box);
  return box;
}

it('acts at once while nothing is in front', () => {
  const act = vi.fn();
  whenInFront(act);
  expect(act).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(act).toHaveBeenCalledTimes(1);
});

it('waits until everything in front has closed', () => {
  const act = vi.fn();
  const [under, over] = [dialog(), dialog()];
  whenInFront(act);
  vi.advanceTimersByTime(1000);
  over.remove();
  vi.advanceTimersByTime(1000);
  expect(act).not.toHaveBeenCalled();
  under.remove();
  vi.advanceTimersByTime(50);
  expect(act).toHaveBeenCalledTimes(1);
});

it('can be called off while it waits', () => {
  const act = vi.fn();
  const box = dialog();
  const callOff = whenInFront(act);
  callOff();
  box.remove();
  vi.runAllTimers();
  expect(act).not.toHaveBeenCalled();
});
