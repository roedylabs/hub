import { describe, expect, it, vi } from 'vitest';
import { refreshNotices } from '#lib/notices.ts';

describe('refreshNotices', () => {
  it('asks every notice bar on the page to fetch again', () => {
    const refresh = vi.fn(() => Promise.resolve());
    const bars = [{ refresh }, { refresh }, {}];
    refreshNotices({ querySelectorAll: () => bars } as unknown as Document);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(() => refreshNotices(undefined)).not.toThrow();
  });
});
