"use client";

import { useEffect, useRef, useState } from "react";
import {
  HANDLE_HEIGHT,
  KEYBOARD_STEP,
  MIN_TOP,
  maxTopHeight,
  topHeight,
} from "@/lib/composerSplit";

// Task U20a. The composer above, the response panel below, and a drag
// handle between them. Replaces the react-resizable-panels Group that
// held these two (see lib/composerSplit.ts for why: its percentage sizes
// drifted with every change in the workspace's height).
//
// - Until the user drags, the composer area is as tall as its content
//   (`composerNaturalHeight`, reported by Composer, plus whatever `below`
//   holds), up to a cap; the response panel takes the rest.
// - The handle is a plain element driven by pointer events, so the same
//   code serves a finger on the iPad and a mouse on the Mac. Its whole
//   24 px height is the touch target; touch-action: none stops the
//   browser from treating a vertical finger drag on it as a page scroll.
// - A dragged height lasts for this page only, like the sidebar split.
//   Double-click or double-tap the handle to go back to sizing by
//   content.
// - The handle is a focusable role="separator": the arrow keys move it.

const FALLBACK_HEIGHT = 140;
/** A press that moves less than this is a tap, not a drag. */
const TAP_SLOP = 4;
/** Two taps closer than this are a double-tap. */
const DOUBLE_TAP_MS = 400;

export function ComposerSplit({
  composer,
  composerNaturalHeight,
  below,
  response,
}: {
  composer: React.ReactNode;
  /** The Composer box's height if sized to its content; null until known. */
  composerNaturalHeight: number | null;
  /** Shown under the composer, inside the top area (the context line). */
  below?: React.ReactNode;
  response: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const belowRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [belowHeight, setBelowHeight] = useState(0);
  const [userHeight, setUserHeight] = useState<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    moved: boolean;
  } | null>(null);
  // When the last tap (a press and release without a drag) ended, for
  // double-tap. iPadOS does not reliably send dblclick for a finger, so
  // this is detected from pointer events, which also covers a mouse.
  const lastTapRef = useRef(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      setAvailable(container.clientHeight);
    });
    observer.observe(container);
    setAvailable(container.clientHeight);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = belowRef.current;
    if (!element) {
      setBelowHeight(0);
      return;
    }
    const observer = new ResizeObserver(() => {
      setBelowHeight(element.offsetHeight);
    });
    observer.observe(element);
    setBelowHeight(element.offsetHeight);
    return () => observer.disconnect();
  }, [below]);

  const height =
    available === null || composerNaturalHeight === null
      ? FALLBACK_HEIGHT
      : topHeight({
          available,
          natural: composerNaturalHeight + belowHeight,
          userHeight,
        });
  const maxHeight = available === null ? height : maxTopHeight(available);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: height,
      moved: false,
    };
    // Capture keeps the moves coming to the handle when the pointer
    // leaves its 24 px. It throws for a pointer the browser no longer
    // tracks; the drag still works without it while over the handle.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Not capturable: carry on uncaptured.
    }
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const delta = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(delta) < TAP_SLOP) return;
    drag.moved = true;
    const next = drag.startHeight + delta;
    setUserHeight(Math.round(Math.min(Math.max(next, MIN_TOP), maxHeight)));
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Was never captured.
    }
    if (drag.moved || event.type === "pointercancel") {
      lastTapRef.current = 0;
      return;
    }
    const now = event.timeStamp;
    if (lastTapRef.current && now - lastTapRef.current < DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      setUserHeight(null);
    } else {
      lastTapRef.current = now;
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const step = event.key === "ArrowUp" ? -KEYBOARD_STEP : KEYBOARD_STEP;
    setUserHeight(Math.min(Math.max(height + step, MIN_TOP), maxHeight));
  }

  return (
    <div
      ref={containerRef}
      data-composer-split
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        data-composer-area
        style={{
          height,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        <div style={{ flex: 1, minHeight: 0 }}>{composer}</div>
        {below && <div ref={belowRef}>{below}</div>}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the panels"
        aria-valuemin={MIN_TOP}
        aria-valuemax={Math.round(maxHeight)}
        aria-valuenow={height}
        tabIndex={0}
        title="Drag to resize. Double-click to size it by its text again."
        data-split-handle
        data-sized-by={userHeight === null ? "content" : "drag"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        style={{
          height: HANDLE_HEIGHT,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          cursor: "row-resize",
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      >
        {/* The visible part: the old 4 px divider line, with a grip in
            its middle so it reads as something to take hold of. */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: (HANDLE_HEIGHT - 4) / 2,
            height: 4,
            background: "var(--divider)",
          }}
        />
        <div
          aria-hidden
          style={{
            position: "relative",
            width: 40,
            height: 8,
            borderRadius: 4,
            background: "var(--border-control)",
          }}
        />
      </div>
      <div data-response-area style={{ flex: 1, minHeight: 0 }}>
        {response}
      </div>
    </div>
  );
}
