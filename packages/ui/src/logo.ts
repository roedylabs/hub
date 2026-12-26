/**
 * An app's own logo as the shared components draw it (`AppIcon`): a plate in its colour with a mark on it. Every app
 * keeps its logo, with its name and colour, in its own code and passes it in (the hub's: `apps/web/src/lib/brand.ts`);
 * this package knows none of them.
 */

/**
 * A shape of a logo's mark, a path on a 48 × 48 grid, by its layer: `back` is the ink at 55 %, `fill` the full ink,
 * `front` the full ink with a rim in the plate's colour that sets it off from what lies behind it, `outline` that
 * rim alone (3 wide), `line` a stroke in the plate's colour with round ends, `width` wide.
 */
export interface LogoShape {
  layer: 'back' | 'fill' | 'front' | 'outline' | 'line';
  d: string;
  width?: number;
}

export interface AppLogo {
  /** Which logo it is, unique among an app's own: the drawing carries it (`data-app`). */
  key: string;
  /** The plate's colour and that of the ink on it, CSS colours: the same in light and dark. */
  plate: { base: string; ink: string };
  /** The mark's shapes, drawn in the order given. */
  mark: readonly LogoShape[];
}
