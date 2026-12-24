import { describe, expect, test } from "vitest";
import {
  collapsedAfterDrag,
  UNIT_WIDTH,
  widthDuringDrag,
} from "@/lib/explorerUnit";

// Task U31b, 1-D1 and 1-D2: the Notebook bar and the Explorer, one unit
// of fixed width, shrunk away and brought back by dragging.
describe("collapsedAfterDrag", () => {
  test("a drag of more than a third of the unit to the left shrinks it", () => {
    expect(collapsedAfterDrag(false, -(UNIT_WIDTH / 3) - 1)).toBe(true);
  });
  test("a shorter drag springs back", () => {
    expect(collapsedAfterDrag(false, -60)).toBe(false);
    expect(collapsedAfterDrag(true, 60)).toBe(true);
  });
  test("a drag to the right never shrinks it, nor widens it", () => {
    expect(collapsedAfterDrag(false, 500)).toBe(false);
    expect(widthDuringDrag(false, 500)).toBe(UNIT_WIDTH);
  });
  test("dragging the handle far enough to the right brings it back", () => {
    expect(collapsedAfterDrag(true, UNIT_WIDTH / 3 + 1)).toBe(false);
  });
});

describe("widthDuringDrag", () => {
  test("follows the pointer between nothing and the full width", () => {
    expect(widthDuringDrag(false, -100)).toBe(UNIT_WIDTH - 100);
    expect(widthDuringDrag(false, -1000)).toBe(0);
    expect(widthDuringDrag(true, 100)).toBe(100);
    expect(widthDuringDrag(true, -50)).toBe(0);
  });
});
