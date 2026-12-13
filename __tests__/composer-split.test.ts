import { describe, expect, test } from "vitest";
import {
  AUTO_CAP_FRACTION,
  HANDLE_HEIGHT,
  MIN_BOTTOM,
  MIN_TOP,
  autoCap,
  maxTopHeight,
  topHeight,
} from "@/lib/composerSplit";

// Task U20a. Nik's iPad, 1180x682 landscape: the split between the
// composer and the response panel was about 546 px tall (415 + 131).
const IPAD_SPLIT = 546;

describe("topHeight, sized by content", () => {
  test("a one-line prompt keeps the composer short", () => {
    // A 28-character prompt: one line, plus border and padding.
    const height = topHeight({
      available: IPAD_SPLIT,
      natural: 46,
      userHeight: null,
    });
    expect(height).toBe(46);
    // ...so the response panel gets most of the split.
    expect(IPAD_SPLIT - HANDLE_HEIGHT - height).toBeGreaterThan(450);
  });

  test("a long prompt stops at the cap", () => {
    const height = topHeight({
      available: IPAD_SPLIT,
      natural: 2000,
      userHeight: null,
    });
    expect(height).toBe(Math.round(IPAD_SPLIT * AUTO_CAP_FRACTION));
    expect(height).toBe(autoCap(IPAD_SPLIT));
  });

  test("never below the minimum, even for an empty measurement", () => {
    expect(
      topHeight({ available: IPAD_SPLIT, natural: 0, userHeight: null }),
    ).toBe(MIN_TOP);
  });

  test("the cap follows the split's height, so it cannot drift", () => {
    // The iPad keyboard shrinks the split, then gives the height back.
    const natural = 300;
    const before = topHeight({
      available: IPAD_SPLIT,
      natural,
      userHeight: null,
    });
    topHeight({ available: 214, natural, userHeight: null });
    const after = topHeight({
      available: IPAD_SPLIT,
      natural,
      userHeight: null,
    });
    expect(after).toBe(before);
  });
});

describe("topHeight, after a drag", () => {
  test("the dragged height wins over the content", () => {
    expect(
      topHeight({ available: IPAD_SPLIT, natural: 46, userHeight: 300 }),
    ).toBe(300);
  });

  test("dragging up stops at the minimum", () => {
    expect(
      topHeight({ available: IPAD_SPLIT, natural: 46, userHeight: -50 }),
    ).toBe(MIN_TOP);
  });

  test("dragging down leaves the response panel its minimum", () => {
    const height = topHeight({
      available: IPAD_SPLIT,
      natural: 46,
      userHeight: 5000,
    });
    expect(height).toBe(maxTopHeight(IPAD_SPLIT));
    expect(IPAD_SPLIT - HANDLE_HEIGHT - height).toBe(MIN_BOTTOM);
  });

  test("a dragged height comes back when the keyboard closes", () => {
    // While the keyboard is up the split is small and the height is
    // clamped; the stored drag is not changed, so it returns afterwards.
    const small = topHeight({ available: 214, natural: 46, userHeight: 300 });
    expect(small).toBe(maxTopHeight(214));
    expect(
      topHeight({ available: IPAD_SPLIT, natural: 46, userHeight: 300 }),
    ).toBe(300);
  });
});

describe("a tiny split", () => {
  test("the composer keeps its minimum even if the response cannot", () => {
    expect(topHeight({ available: 100, natural: 46, userHeight: null })).toBe(
      MIN_TOP,
    );
  });
});
