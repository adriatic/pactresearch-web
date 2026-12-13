import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { ComposerSplit } from "@/app/ComposerSplit";
import {
  AUTO_CAP_FRACTION,
  HANDLE_HEIGHT,
  KEYBOARD_STEP,
  MIN_BOTTOM,
  MIN_TOP,
} from "@/lib/composerSplit";

// Task U20a. jsdom does no layout, so the split's height is given through
// clientHeight and ResizeObserver is a stand-in that reports once.
const SPLIT_HEIGHT = 546; // Nik's iPad, 1180x682 landscape

class FakeResizeObserver {
  constructor(private callback: () => void) {}
  observe() {
    this.callback();
  }
  disconnect() {}
  unobserve() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-composer-split") ? SPLIT_HEIGHT : 0;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderSplit(natural: number | null = 46) {
  render(
    <ComposerSplit
      composerNaturalHeight={natural}
      composer={<div>composer</div>}
      response={<div>response</div>}
    />,
  );
  return {
    handle: screen.getByRole("separator", {
      name: "Resize the panels",
    }),
    area: () => document.querySelector("[data-composer-area]") as HTMLElement,
  };
}

function areaHeight(area: HTMLElement) {
  return parseFloat(area.style.height);
}

describe("ComposerSplit sizing", () => {
  test("a one-line prompt gives a short composer", () => {
    const { area, handle } = renderSplit(46);
    expect(areaHeight(area())).toBe(46);
    expect(handle.getAttribute("data-sized-by")).toBe("content");
  });

  test("a long prompt stops at the cap", () => {
    const { area } = renderSplit(5000);
    expect(areaHeight(area())).toBe(
      Math.round(SPLIT_HEIGHT * AUTO_CAP_FRACTION),
    );
  });

  test("the handle is a 24 px touch target that does not scroll the page", () => {
    const { handle } = renderSplit();
    expect(handle.style.height).toBe(`${HANDLE_HEIGHT}px`);
    expect(HANDLE_HEIGHT).toBeGreaterThanOrEqual(24);
    expect(handle.style.touchAction).toBe("none");
    expect(handle.tabIndex).toBe(0);
  });
});

describe("ComposerSplit handle", () => {
  function drag(
    handle: HTMLElement,
    fromY: number,
    toY: number,
    pointerType = "touch",
  ) {
    fireEvent.pointerDown(handle, {
      pointerId: 7,
      pointerType,
      button: 0,
      clientY: fromY,
    });
    fireEvent.pointerMove(handle, { pointerId: 7, pointerType, clientY: toY });
    fireEvent.pointerUp(handle, { pointerId: 7, pointerType, clientY: toY });
  }

  test("a finger drag down makes the composer taller by the distance", () => {
    const { handle, area } = renderSplit(46);
    drag(handle, 100, 250);
    expect(areaHeight(area())).toBe(46 + 150);
    expect(handle.getAttribute("data-sized-by")).toBe("drag");
  });

  test("a mouse drag works the same way", () => {
    const { handle, area } = renderSplit(46);
    drag(handle, 100, 220, "mouse");
    expect(areaHeight(area())).toBe(46 + 120);
  });

  test("a drag stops at both minimums", () => {
    const { handle, area } = renderSplit(46);
    drag(handle, 300, 5000);
    expect(areaHeight(area())).toBe(SPLIT_HEIGHT - HANDLE_HEIGHT - MIN_BOTTOM);
    drag(handle, 300, -5000);
    expect(areaHeight(area())).toBe(MIN_TOP);
  });

  test("a pointer that is not the dragging one is ignored", () => {
    const { handle, area } = renderSplit(46);
    fireEvent.pointerDown(handle, {
      pointerId: 1,
      pointerType: "touch",
      clientY: 100,
    });
    fireEvent.pointerMove(handle, {
      pointerId: 2,
      pointerType: "touch",
      clientY: 300,
    });
    expect(areaHeight(area())).toBe(46);
  });

  test("a double-tap goes back to sizing by content", () => {
    const { handle, area } = renderSplit(46);
    drag(handle, 100, 250);
    expect(areaHeight(area())).toBe(196);
    act(() => {
      drag(handle, 120, 120);
      drag(handle, 120, 120);
    });
    expect(areaHeight(area())).toBe(46);
    expect(handle.getAttribute("data-sized-by")).toBe("content");
  });

  test("a single tap changes nothing", () => {
    const { handle, area } = renderSplit(46);
    drag(handle, 100, 250);
    drag(handle, 120, 121);
    expect(areaHeight(area())).toBe(196);
  });

  test("the arrow keys move the handle", () => {
    const { handle, area } = renderSplit(46);
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(areaHeight(area())).toBe(46 + KEYBOARD_STEP);
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(areaHeight(area())).toBe(46);
    // ...and stop at the minimum.
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(areaHeight(area())).toBe(MIN_TOP);
  });
});
