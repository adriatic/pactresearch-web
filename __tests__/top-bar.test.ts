import { describe, expect, it } from "vitest";
import {
  TOP_BAR_CONTROL_WIDTH,
  TOP_BAR_GAP,
  controlWidth,
  movedIntoMore,
} from "@/lib/topBar";

// Task U31c, 4-D4: the Top bar never wraps; Import, Settings and Help (About before U31i),
// in that order, move into More when there is no room for them.
const row = (controls: number) =>
  controls * TOP_BAR_CONTROL_WIDTH + (controls - 1) * TOP_BAR_GAP;

describe("movedIntoMore", () => {
  it("moves nothing when all eight controls fit", () => {
    expect(movedIntoMore(row(8))).toEqual([]);
    expect(movedIntoMore(Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it("moves Import first, then Settings, then Help, keeping a slot for More", () => {
    expect(movedIntoMore(row(8) - 1)).toEqual(["import", "settings"]);
    expect(movedIntoMore(row(7))).toEqual(["import", "settings"]);
    expect(movedIntoMore(row(7) - 1)).toEqual(["import", "settings", "help"]);
    expect(movedIntoMore(row(6))).toEqual(["import", "settings", "help"]);
  });

  it("never moves the five that always stay", () => {
    expect(movedIntoMore(0)).toEqual(["import", "settings", "help"]);
  });

  it("fits all eight in the work area at 1280 pixels beside the open unit", () => {
    // 1280 less the unit (392), its edge (6) and the bar's padding (20).
    expect(movedIntoMore(1280 - 392 - 6 - 20)).toEqual([]);
  });
});

describe("controlWidth", () => {
  it("is 100 pixels while the controls shown have room", () => {
    expect(controlWidth(row(8))).toBe(TOP_BAR_CONTROL_WIDTH);
    expect(controlWidth(row(7))).toBe(TOP_BAR_CONTROL_WIDTH);
    expect(controlWidth(row(6))).toBe(TOP_BAR_CONTROL_WIDTH);
  });

  it("narrows all six together in a row too narrow for them", () => {
    const w = controlWidth(382);
    expect(w).toBeLessThan(TOP_BAR_CONTROL_WIDTH);
    expect(6 * w + 5 * TOP_BAR_GAP).toBeLessThanOrEqual(382);
  });
});
