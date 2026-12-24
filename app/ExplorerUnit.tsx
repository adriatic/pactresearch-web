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
  collapsedAfterDrag,
  subscribeUnitCollapsed,
  UNIT_WIDTH,
  unitCollapsedSnapshot,
  widthDuringDrag,
  writeUnitCollapsed,
} from "@/lib/explorerUnit";

// Task U31b, decisions 1-D1 and 1-D2 (design article "pact-web
// redesign"). The Notebook bar (10) and the Explorer (1) are one unit of
// fixed width. Dragging the Explorer's right edge to the left shrinks
// both away together, leaving only a narrow handle at the screen's left
// edge; dragging the handle to the right brings both back. The rest of
// the screen takes the freed width.
//
// The unit stays mounted while shrunk (so the Explorer keeps loading and
// the Notebook bar keeps its list), but is `inert`: nothing in it can be
// focused or clicked.
//
// Keyboard: the edge is a focusable separator (Enter, Space or Left
// arrow shrinks the unit); the handle is a button (Enter, Space or Right
// arrow brings it back). Focus moves from one to the other.
export function ExplorerUnit({ children }: { children: ReactNode }) {
  const collapsed = useSyncExternalStore(
    subscribeUnitCollapsed,
    unitCollapsedSnapshot,
    () => false,
  );
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ startX: number; moved: boolean } | null>(null);
  // A drag of the handle ends with a click; that click must not open the
  // unit (the drag has already decided).
  const justDragged = useRef(false);
  const edgeRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);

  function setCollapsed(next: boolean, moveFocus: boolean) {
    writeUnitCollapsed(next);
    if (moveFocus) {
      // After React has swapped the edge for the handle (or back).
      requestAnimationFrame(() =>
        (next ? handleRef.current : edgeRef.current)?.focus(),
      );
    }
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, moved: false };
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.startX;
    if (Math.abs(dx) > 3) drag.current.moved = true;
    if (drag.current.moved) setDragWidth(widthDuringDrag(collapsed, dx));
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.startX;
    const moved = drag.current.moved;
    drag.current = null;
    setDragWidth(null);
    justDragged.current = moved;
    if (moved) {
      const next = collapsedAfterDrag(collapsed, dx);
      if (next !== collapsed) setCollapsed(next, false);
    }
  }

  function onPointerCancel() {
    drag.current = null;
    setDragWidth(null);
  }

  function onEdgeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key === "Enter" ||
      event.key === " " ||
      event.key === "ArrowLeft"
    ) {
      event.preventDefault();
      setCollapsed(true, true);
    }
  }

  function onHandleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setCollapsed(false, true);
    }
  }

  const width = dragWidth ?? (collapsed ? 0 : UNIT_WIDTH);
  const dragging = dragWidth !== null;

  return (
    <>
      <div
        data-explorer-unit={collapsed ? "collapsed" : "open"}
        inert={collapsed && !dragging}
        style={{
          width,
          flexShrink: 0,
          overflow: "hidden",
          height: "100%",
          transition: dragging ? "none" : "width 120ms ease-out",
        }}
      >
        <div
          style={{
            width: UNIT_WIDTH,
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
          title="Drag to the right, or click, to show the notebooks and the Explorer"
          onClick={() => {
            if (justDragged.current) {
              justDragged.current = false;
              return;
            }
            setCollapsed(false, true);
          }}
          onKeyDown={onHandleKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <div
          ref={edgeRef}
          role="separator"
          aria-orientation="vertical"
          aria-label="Edge of the notebooks and Explorer: drag left, or press Enter, to hide them"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={100}
          tabIndex={0}
          className="explorer-unit-edge"
          onKeyDown={onEdgeKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        />
      )}
    </>
  );
}
