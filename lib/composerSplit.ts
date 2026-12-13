// Task U20a. How tall the composer (top) area is, inside the split between
// the composer and the response panel. Pure, so it can be unit-tested; the
// layout itself is app/ComposerSplit.tsx.
//
// Before U20a this split was a react-resizable-panels Group. That library
// keeps sizes as percentages of the Group, so every change in the
// workspace's height -- above all the iPad keyboard opening and closing --
// left the composer at a different share than it started (reproduced:
// 140 px became 163 px after one keyboard open and close, with no drag).
// Nik saw 76/24 on a 1180x682 iPad. Pixel heights computed here every
// render cannot drift.

/** The drag handle's height: its whole height is the touch target. */
export const HANDLE_HEIGHT = 24;

/**
 * The composer area is never smaller than this. One empty line of the
 * prompt box plus the composer's border and padding is about 44 px.
 */
export const MIN_TOP = 44;

/** The response panel keeps at least this much, even when dragged. */
export const MIN_BOTTOM = 96;

/**
 * Sized by its content, the composer stops growing at this share of the
 * split's height, and scrolls inside itself above it. The response panel
 * always keeps the larger part (60% or more) unless the user drags. On
 * Nik's iPad (1180x682, a split of about 546 px) the cap is about 218 px,
 * eight lines of text; in a 900 px tall Mac window about 300 px.
 */
export const AUTO_CAP_FRACTION = 0.4;

/** One arrow-key press on the handle moves it this far. */
export const KEYBOARD_STEP = 16;

/** The largest composer height that still leaves the response its minimum. */
export function maxTopHeight(available: number): number {
  return Math.max(MIN_TOP, available - HANDLE_HEIGHT - MIN_BOTTOM);
}

/** The content-sized composer's cap for a split of this height. */
export function autoCap(available: number): number {
  return Math.max(MIN_TOP, Math.round(available * AUTO_CAP_FRACTION));
}

/**
 * The composer area's height in pixels.
 *
 * @param available  the split's whole height (composer + handle + response)
 * @param natural    the composer area's height if it were sized to its
 *                   content (prompt + border + padding + any line below it)
 * @param userHeight the height the user dragged to, or null when the
 *                   composer is sized by its content
 */
export function topHeight({
  available,
  natural,
  userHeight,
}: {
  available: number;
  natural: number;
  userHeight: number | null;
}): number {
  const wanted =
    userHeight ?? Math.min(Math.max(natural, MIN_TOP), autoCap(available));
  return Math.round(clamp(wanted, MIN_TOP, maxTopHeight(available)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
