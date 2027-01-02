import { describe, expect, test } from "vitest";
import {
  clampLeftWidth,
  DIVIDER_WIDTH,
  KEY_STEP,
  KEY_STEP_BIG,
  LEFT_MIN,
  leftMax,
  NOTEBOOK_BAR_WIDTH,
  RIGHT_SIDE_MIN,
  UNIT_WIDTH,
  widthAfterKey,
  widthDuringDrag,
} from "@/lib/explorerUnit";

// Task U31j, 1-D4 and 1-D5 (design article "pact-web redesign"): the
// divider between the left side and the right side.
const WINDOW = 1280;

describe("widthDuringDrag", () => {
  test("follows the pointer pixel by pixel in both directions, with no jump", () => {
    for (let dx = -200; dx <= 200; dx += 1) {
      expect(widthDuringDrag(UNIT_WIDTH, dx, WINDOW)).toBe(UNIT_WIDTH + dx);
    }
  });
  test("dragged left, stops at the Notebook bar's full width (1-D4)", () => {
    expect(LEFT_MIN).toBe(NOTEBOOK_BAR_WIDTH);
    expect(widthDuringDrag(UNIT_WIDTH, -1000, WINDOW)).toBe(NOTEBOOK_BAR_WIDTH);
  });
  test("dragged right, stops while the right side is still 480 pixels wide (1-D5)", () => {
    const max = widthDuringDrag(UNIT_WIDTH, 5000, WINDOW);
    expect(max).toBe(WINDOW - RIGHT_SIDE_MIN - DIVIDER_WIDTH);
    expect(WINDOW - max - DIVIDER_WIDTH).toBe(RIGHT_SIDE_MIN);
  });
});

describe("clampLeftWidth", () => {
  test("a remembered width too wide for a smaller window is fitted to it", () => {
    expect(clampLeftWidth(900, 1080)).toBe(leftMax(1080));
  });
  test("a window too small for both keeps the Notebook bar", () => {
    expect(clampLeftWidth(392, 400)).toBe(LEFT_MIN);
  });
});

describe("widthAfterKey", () => {
  test("arrows move the divider by a step, Shift by a bigger one", () => {
    expect(widthAfterKey("ArrowLeft", false, 392, WINDOW)).toBe(392 - KEY_STEP);
    expect(widthAfterKey("ArrowRight", false, 392, WINDOW)).toBe(
      392 + KEY_STEP,
    );
    expect(widthAfterKey("ArrowRight", true, 392, WINDOW)).toBe(
      392 + KEY_STEP_BIG,
    );
  });
  test("Home leaves only the Notebook bar; End goes as far as allowed", () => {
    expect(widthAfterKey("Home", false, 392, WINDOW)).toBe(LEFT_MIN);
    expect(widthAfterKey("End", false, 392, WINDOW)).toBe(leftMax(WINDOW));
  });
  test("the arrows never go past either end", () => {
    expect(widthAfterKey("ArrowLeft", true, LEFT_MIN, WINDOW)).toBe(LEFT_MIN);
    expect(widthAfterKey("ArrowRight", true, leftMax(WINDOW), WINDOW)).toBe(
      leftMax(WINDOW),
    );
  });
  test("other keys do nothing", () => {
    expect(widthAfterKey("Enter", false, 392, WINDOW)).toBeNull();
  });
});
