// Task U31c (design article "pact-web redesign", part 4, the Top bar).
//
// One row of controls, all the same width (4-D1), that never wraps into a
// second row (4-D4). When the window is too narrow for all of them, the
// least-used ones move, in this order, into one "More" menu at the right
// end: Import first, then Settings, then About. Task U31i (9-D1): About
// is now Help, a small menu with "Report a problem…" and "About pact-web",
// in About's place and with its width.
//
// The widths are fixed here rather than measured, so how many controls fit
// is a pure sum and can be unit-tested. 100 pixels holds the longest label,
// "New Notebook", at the Top bar's 13 pixel type (85 pixels of text in
// Arial, measured in Chromium and WebKit) with its padding and border.

export const TOP_BAR_CONTROL_WIDTH = 100;
export const TOP_BAR_GAP = 6;

// Always shown: New Notebook, Run, Account, Model and Provider.
export const TOP_BAR_FIXED_COUNT = 5;

// The ones that may move into More, least used first.
export const TOP_BAR_MOVABLE = ["import", "settings", "help"] as const;
export type TopBarMovable = (typeof TOP_BAR_MOVABLE)[number];

function slotsIn(width: number): number {
  return Math.max(
    0,
    Math.floor((width + TOP_BAR_GAP) / (TOP_BAR_CONTROL_WIDTH + TOP_BAR_GAP)),
  );
}

// Which movable controls go into More for a row of `width` pixels (the
// Top bar's inner width). Empty when everything fits, in which case no
// More button is shown either.
export function movedIntoMore(width: number): TopBarMovable[] {
  const slots = slotsIn(width);
  const all = TOP_BAR_FIXED_COUNT + TOP_BAR_MOVABLE.length;
  if (slots >= all) return [];
  // More itself takes one slot.
  const shown = Math.max(
    0,
    Math.min(TOP_BAR_MOVABLE.length, slots - TOP_BAR_FIXED_COUNT - 1),
  );
  return TOP_BAR_MOVABLE.slice(0, TOP_BAR_MOVABLE.length - shown);
}

// The width of each control. The full width while the row has room for
// the controls shown; in a narrower row (one too narrow even for the
// five that always stay and More), all of them narrow together, so the
// row stays one row of equal controls.
export function controlWidth(width: number): number {
  const moved = movedIntoMore(width);
  const count =
    TOP_BAR_FIXED_COUNT +
    (TOP_BAR_MOVABLE.length - moved.length) +
    (moved.length > 0 ? 1 : 0);
  const fit = Math.floor((width - (count - 1) * TOP_BAR_GAP) / count);
  return Math.max(0, Math.min(TOP_BAR_CONTROL_WIDTH, fit));
}
