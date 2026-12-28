// Task U31b, decisions 1-D1 and 1-D2 (design article "pact-web
// redesign"): the Notebook bar (10) and the Explorer (1) form the left
// side, hidden together and brought back. Task U31j, 1-D4 and 1-D5: the
// divider between the left side and the right side follows the pointer.
// Dragged left, the Explorer narrows until it is gone while the Notebook
// bar keeps its full width; dragged right, it stops while the right side
// is still RIGHT_SIDE_MIN wide. Hiding the whole left side happens only
// on purpose (a double-click on the divider or its « button). Both the
// width and whether the left side is hidden are remembered in this
// browser only.

export const NOTEBOOK_BAR_WIDTH = 112;
export const EXPLORER_WIDTH = 280;
/** The left side's width until the divider is first moved. */
export const UNIT_WIDTH = NOTEBOOK_BAR_WIDTH + EXPLORER_WIDTH;
/** The narrowest left side: the Notebook bar alone (1-D4). */
export const LEFT_MIN = NOTEBOOK_BAR_WIDTH;
/** The right side never gets narrower than this by dragging (1-D5). */
export const RIGHT_SIDE_MIN = 480;
/** The divider's own width (globals.css, .explorer-unit-edge). */
export const DIVIDER_WIDTH = 6;
/** One arrow key press moves the divider this far; with Shift, KEY_STEP_BIG. */
export const KEY_STEP = 16;
export const KEY_STEP_BIG = 64;

export const UNIT_COLLAPSED_STORAGE_KEY = "pact:explorerUnit:collapsed";
export const UNIT_WIDTH_STORAGE_KEY = "pact:explorerUnit:width";

/** The widest left side a window of this width allows. */
export function leftMax(windowWidth: number): number {
  return Math.max(LEFT_MIN, windowWidth - RIGHT_SIDE_MIN - DIVIDER_WIDTH);
}

/** A width kept between the Notebook bar alone and leftMax. */
export function clampLeftWidth(width: number, windowWidth: number): number {
  return Math.round(Math.min(leftMax(windowWidth), Math.max(LEFT_MIN, width)));
}

/** The width under the pointer: the width at the drag's start plus how far it moved. */
export function widthDuringDrag(
  start: number,
  dx: number,
  windowWidth: number,
): number {
  return clampLeftWidth(start + dx, windowWidth);
}

/** The width after an arrow key (or Home, End) on the divider; null for other keys. */
export function widthAfterKey(
  key: string,
  shift: boolean,
  width: number,
  windowWidth: number,
): number | null {
  const step = shift ? KEY_STEP_BIG : KEY_STEP;
  switch (key) {
    case "ArrowLeft":
      return clampLeftWidth(width - step, windowWidth);
    case "ArrowRight":
      return clampLeftWidth(width + step, windowWidth);
    case "Home":
      return LEFT_MIN;
    case "End":
      return leftMax(windowWidth);
    default:
      return null;
  }
}

const listeners = new Set<() => void>();
let collapsedFallback: boolean | null = null;
let widthFallback: number | null = null;

function notify() {
  listeners.forEach((l) => l());
}

export function readUnitCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(UNIT_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeUnitCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(
      UNIT_COLLAPSED_STORAGE_KEY,
      collapsed ? "1" : "0",
    );
  } catch {
    // Storage refused: the state still changes, for this page only.
    collapsedFallback = collapsed;
  }
  notify();
}

export function unitCollapsedSnapshot(): boolean {
  return collapsedFallback ?? readUnitCollapsed();
}

/** The remembered width, not yet fitted to the window; UNIT_WIDTH if none. */
export function readUnitWidth(): number {
  if (widthFallback !== null) return widthFallback;
  if (typeof window === "undefined") return UNIT_WIDTH;
  try {
    const raw = window.localStorage.getItem(UNIT_WIDTH_STORAGE_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : UNIT_WIDTH;
  } catch {
    return UNIT_WIDTH;
  }
}

export function writeUnitWidth(width: number): void {
  try {
    window.localStorage.setItem(UNIT_WIDTH_STORAGE_KEY, String(width));
  } catch {
    widthFallback = width;
  }
  notify();
}

export function subscribeUnit(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
