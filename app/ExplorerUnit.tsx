"use client";

import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  clampLeftWidth,
  LEFT_MIN,
  leftMax,
  readUnitWidth,
  subscribeUnit,
  UNIT_WIDTH,
  unitCollapsedSnapshot,
  widthAfterKey,
  widthDuringDrag,
  writeUnitCollapsed,
  writeUnitWidth,
} from "@/lib/explorerUnit";

// Task U31b, decisions 1-D1 and 1-D2 (design article "pact-web
// redesign"): the Notebook bar (10) and the Explorer (1) form the left
// side, which can be hidden whole, leaving a narrow handle at the
// screen's left edge that brings it back.
//
// Task U31j, 1-D4 and 1-D5: the divider between the left side and the
// right side follows the pointer in both directions. Dragged left, the
// Explorer narrows until it is gone; the Notebook bar always keeps its
// full width. Dragged right, it stops while the right side is still
// RIGHT_SIDE_MIN wide. Dragging never hides the left side: that happens
// only on purpose, by a double-click on the divider, its « button, or
// Enter on the focused divider. The handle (») brings it back. The width
// is remembered in this browser (lib/explorerUnit.ts).
//
// The left side stays mounted while hidden (so the Explorer keeps loading
// and the Notebook bar keeps its list), but is `inert`: nothing in it can
// be focused or clicked.
//
// Keyboard: the divider is a focusable separator; Left and Right arrows
// move it (with Shift, further), Home leaves only the Notebook bar, End
// widens it as far as it goes, Enter or Space hides the left side. The
// handle is a button: Enter, Space or Right arrow brings it back. Focus
// moves from one to the other.

function subscribeWindowWidth(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

export function ExplorerUnit({ children }: { children: ReactNode }) {
  const collapsed = useSyncExternalStore(
    subscribeUnit,
    unitCollapsedSnapshot,
    () => false,
  );
  const storedWidth = useSyncExternalStore(
    subscribeUnit,
    readUnitWidth,
    () => UNIT_WIDTH,
  );
  const windowWidth = useSyncExternalStore(
    subscribeWindowWidth,
    () => window.innerWidth,
    () => Number.POSITIVE_INFINITY,
  );
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  // True only while hiding or bringing back slides; every other width
  // change (a drag, an arrow key, a window resize) is immediate, so
  // nothing on the right side is measured mid-slide.
  const [sliding, setSliding] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);

  // The remembered width, fitted to this window (a narrower window than
  // the one it was chosen in still leaves the right side its minimum).
  const openWidth = dragWidth ?? clampLeftWidth(storedWidth, windowWidth);
  const dragging = dragWidth !== null;

  function setCollapsed(next: boolean) {
    setSliding(true);
    writeUnitCollapsed(next);
    // After React has swapped the divider for the handle (or back).
    requestAnimationFrame(() =>
      (next ? handleRef.current : edgeRef.current)?.focus(),
    );
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    drag.current = { startX: event.clientX, startWidth: openWidth };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.startX;
    if (dx === 0 && dragWidth === null) return;
    setDragWidth(widthDuringDrag(drag.current.startWidth, dx, windowWidth));
  }

  function onPointerUp() {
    if (!drag.current) return;
    drag.current = null;
    if (dragWidth !== null) writeUnitWidth(dragWidth);
    setDragWidth(null);
  }

  function onPointerCancel() {
    drag.current = null;
    setDragWidth(null);
  }

  function onEdgeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setCollapsed(true);
      return;
    }
    const next = widthAfterKey(
      event.key,
      event.shiftKey,
      openWidth,
      windowWidth,
    );
    if (next !== null) {
      event.preventDefault();
      writeUnitWidth(next);
    }
  }

  function onHandleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setCollapsed(false);
    }
  }

  return (
    <>
      <div
        data-explorer-unit={collapsed ? "collapsed" : "open"}
        data-dragging={dragging ? "true" : undefined}
        inert={collapsed}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget) setSliding(false);
        }}
        style={{
          width: collapsed ? 0 : openWidth,
          flexShrink: 0,
          overflow: "hidden",
          height: "100%",
          // Only hiding and bringing back slide; a drag follows the
          // pointer exactly, with no easing to lag behind it (1-D5).
          transition: sliding && !dragging ? "width 120ms ease-out" : "none",
        }}
      >
        <div
          style={{
            width: openWidth,
            height: "100%",
            display: "flex",
          }}
        >
          {children}
        </div>
      </div>
      {collapsed ? (
        <button
          ref={handleRef}
          type="button"
          className="explorer-unit-handle"
          aria-label="Show notebooks and Explorer"
          aria-expanded="false"
          title="Show the notebooks and the Explorer"
          onClick={() => setCollapsed(false)}
          onKeyDown={onHandleKeyDown}
        >
          <span aria-hidden="true">»</span>
        </button>
      ) : (
        <div className="explorer-unit-divider">
          <div
            ref={edgeRef}
            role="separator"
            aria-orientation="vertical"
            aria-label="Edge of the notebooks and Explorer: drag, or use the arrow keys, to resize; double-click or press Enter to hide them"
            aria-valuemin={LEFT_MIN}
            aria-valuemax={
              Number.isFinite(windowWidth) ? leftMax(windowWidth) : UNIT_WIDTH
            }
            aria-valuenow={openWidth}
            tabIndex={0}
            className="explorer-unit-edge"
            data-dragging={dragging ? "true" : undefined}
            onKeyDown={onEdgeKeyDown}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onDoubleClick={() => setCollapsed(true)}
          />
          <button
            type="button"
            className="explorer-unit-hide"
            aria-label="Hide notebooks and Explorer"
            title="Hide the notebooks and the Explorer"
            onClick={() => setCollapsed(true)}
          >
            <span aria-hidden="true">«</span>
          </button>
        </div>
      )}
    </>
  );
}
