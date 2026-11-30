/**
 * Shake on rejected input on the guest pages (setup, sign-in and
 * invitation): card sideways, tile of the graphic rotated. Uses Web
 * Animations; the CSS rule for "animations off" does not cover it, hence
 * the check here.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/shake.ts`).
 */
import { ui } from '@roedy/ui';

/**
 * `turns`: the tile's angles in degrees through the wobble (the sign-in's tile rests tilted at −6°, so its wobble
 * runs around that).
 */
export function shake(
  card: HTMLElement | undefined,
  tile: HTMLElement | undefined,
  turns: readonly number[] = [0, -9, 7, -4, 0],
): void {
  if (!ui.motion) return;
  card?.animate?.(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-10px)' },
      { transform: 'translateX(8px)' },
      { transform: 'translateX(-5px)' },
      { transform: 'translateX(3px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 460, easing: 'ease-out' },
  );
  tile?.animate?.(
    turns.map((deg) => ({ transform: `rotate(${deg}deg)` })),
    { duration: 560, easing: 'ease-out' },
  );
}
