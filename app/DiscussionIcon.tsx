"use client";

import { useId } from "react";

// Task U31c (design article "pact-web redesign", 3-D2): the icon at the
// start of each Discussion row (3). Two overlapping speech bubbles -- a
// conversation, not a single remark -- drawn for pact-web by Claude Code
// in the same style as the books in the Notebook bar (NotebookBookIcon):
// solid shapes with a soft light-to-dark shading and a darker edge.
//
// The grey bubble sits behind, its tail to the right; the blue one in
// front, its tail to the left, with three dots on it. The colors come
// from CSS variables (globals.css, "the discussion icon"), so the same
// drawing works in light and dark.
//
// Decorative: the row carries the discussion's name.

export function DiscussionIcon({ size = 20 }: { size?: number }) {
  const shadeId = `bubble-shade-${useId().replace(/:/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-discussion-icon
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={shadeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.4" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.18" />
        </linearGradient>
      </defs>

      {/* Back bubble, up and to the right, tail to the right. */}
      <path
        d="M10 2.5 H19.5 Q22.5 2.5 22.5 5.5 V10.5 Q22.5 13.5 19.5 13.5 H19.5 L21.5 17 L16 13.5 H10 Q7 13.5 7 10.5 V5.5 Q7 2.5 10 2.5 Z"
        fill="var(--bubble-back)"
        stroke="var(--bubble-back-edge)"
        strokeWidth="1"
        strokeLinejoin="round"
      />

      {/* Front bubble, down and to the left, tail to the left. */}
      <path
        d="M4.5 8 H14 Q17 8 17 11 V16 Q17 19 14 19 H8 L2.5 22.5 L4.5 19 Q1.5 19 1.5 16 V11 Q1.5 8 4.5 8 Z"
        fill="var(--bubble-front)"
        stroke="var(--bubble-front-edge)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 8 H14 Q17 8 17 11 V16 Q17 19 14 19 H8 L2.5 22.5 L4.5 19 Q1.5 19 1.5 16 V11 Q1.5 8 4.5 8 Z"
        fill={`url(#${shadeId})`}
      />

      {/* Three dots: someone is speaking. */}
      <g fill="var(--bubble-dots)">
        <circle cx="5.6" cy="13.5" r="1.25" />
        <circle cx="9.25" cy="13.5" r="1.25" />
        <circle cx="12.9" cy="13.5" r="1.25" />
      </g>
    </svg>
  );
}
