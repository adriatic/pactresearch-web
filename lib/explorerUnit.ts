// Task U31b, decisions 1-D1 and 1-D2 (design article "pact-web
// redesign"): the Notebook bar (10) and the Explorer (1) are one unit of
// fixed width, shrunk away together and brought back. Whether it is
// shrunk is remembered in this browser only.

export const NOTEBOOK_BAR_WIDTH = 112;
export const EXPLORER_WIDTH = 280;
export const UNIT_WIDTH = NOTEBOOK_BAR_WIDTH + EXPLORER_WIDTH;

export const UNIT_COLLAPSED_STORAGE_KEY = "pact:explorerUnit:collapsed";

/**
 * Where a drag of the edge (or of the handle) leaves the unit. `start` is
 * the unit's width when the drag began (UNIT_WIDTH or 0), `dx` how far the
 * pointer moved (negative is to the left). A drag of more than a third of
 * the unit's width changes the state; a shorter one springs back.
 */
export function collapsedAfterDrag(collapsed: boolean, dx: number): boolean {
  const threshold = UNIT_WIDTH / 3;
  if (!collapsed && dx < -threshold) return true;
  if (collapsed && dx > threshold) return false;
  return collapsed;
}

/** The unit's live width while the pointer is held down. */
export function widthDuringDrag(collapsed: boolean, dx: number): number {
  const start = collapsed ? 0 : UNIT_WIDTH;
  return Math.min(UNIT_WIDTH, Math.max(0, start + dx));
}

const listeners = new Set<() => void>();
let memoryFallback: boolean | null = null;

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
    memoryFallback = collapsed;
  }
  listeners.forEach((l) => l());
}

export function unitCollapsedSnapshot(): boolean {
  return memoryFallback ?? readUnitCollapsed();
}

export function subscribeUnitCollapsed(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
