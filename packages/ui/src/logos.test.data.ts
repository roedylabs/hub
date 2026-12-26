/**
 * Two invented logos for this package's tests, which has none of its own: every app passes in its own. Between them
 * they use every layer; `BOARD` has nothing drawn in the plate's colour, so that its mark stands alone too (`bare` of
 * `AppIcon`).
 */
import type { AppLogo } from './logo.ts';

export const BOARD = {
  key: 'board',
  plate: { base: '#8fd3b6', ink: '#0d2f22' },
  mark: [
    { layer: 'back', d: 'M18 6h24v26H18z' },
    { layer: 'front', d: 'M6 16h24v26H6z' },
  ],
} as const satisfies AppLogo;

export const TASKS = {
  key: 'tasks',
  plate: { base: '#e8a5c4', ink: '#43122b' },
  mark: [
    { layer: 'back', d: 'M20 6h22v22H20z' },
    { layer: 'outline', d: 'M6 18h24v24H6z' },
    { layer: 'fill', d: 'M6 18h24v24H6z' },
    { layer: 'line', d: 'M12 30l4 4 8-9', width: 3 },
  ],
} as const satisfies AppLogo;
