"use client";

import { useId } from "react";

// Task U31a. Area 10.1, the Notebook icon: a closed book drawn to look
// three-dimensional, with letters on its cover (decision 10-D1). Drawn for
// pact-web by Claude Code, not copied from any picture (decision 10-D2).
//
// Read from front to back: the spine on the left, the cover with a soft
// light-to-dark shading, the block of pages showing at the right edge and
// the bottom, the back cover's edge under the pages, and a ribbon
// bookmark hanging out at the bottom. The colors come from CSS variables
// (globals.css, "Notebook bar"), so the same drawing works in light and
// dark: blue for the selected notebook, grey for the others.
//
// Decorative: the button around it carries the notebook's name, so the
// drawing is aria-hidden and the letters are not read twice.

export function NotebookBookIcon({
  letters,
  selected,
  size = 64,
}: {
  letters: string;
  selected: boolean;
  size?: number;
}) {
  // One gradient per drawing: ids must be unique on the page.
  const shadeId = `book-shade-${useId().replace(/:/g, "")}`;
  const cover = selected ? "var(--book-cover-selected)" : "var(--book-cover)";
  const spine = selected ? "var(--book-spine-selected)" : "var(--book-spine)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      data-book={selected ? "selected" : "other"}
    >
      <defs>
        <linearGradient id={shadeId} x1="0" y1="0" x2="1" y2="1">
          {/* The highlight fades out before the middle, where the
              letters are, so it never lowers their contrast. */}
          <stop offset="0" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="0.25" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.2" />
        </linearGradient>
      </defs>

      {/* Back cover's edge, peeking out under the pages. */}
      <path
        d="M13 52 L51 52 Q55 52 55 48 L55 14 L57 16 L57 52 Q57 58 51 58 L15 58 Q11 58 11 55 Z"
        fill={spine}
      />

      {/* The block of pages: right edge and bottom, with page lines. */}
      <path
        d="M14 48 L50 48 L54 44 L54 12 L50 8 L50 48 Z"
        fill="var(--book-pages)"
      />
      <path
        d="M14 48 L50 48 L54 44 L54 51 Q54 54 51 54 L16 54 Q13 54 13 51 Z"
        fill="var(--book-pages)"
      />
      <g stroke="var(--book-page-lines)" strokeWidth="0.8" fill="none">
        <path d="M51.5 11 L51.5 46" />
        <path d="M53 12.5 L53 45" />
        <path d="M16 50 L50 50" />
        <path d="M16 52 L50.5 52" />
      </g>

      {/* Front cover, with its light-to-dark shading. */}
      <rect x="10" y="4" width="41" height="45" rx="4" fill={cover} />
      <rect
        x="10"
        y="4"
        width="41"
        height="45"
        rx="4"
        fill={`url(#${shadeId})`}
      />

      {/* The spine, rounded at the left, a shade darker than the cover. */}
      <path d="M14 4 L10 4 Q6 4 6 8 L6 51 Q6 56 11 56 L14 56 Z" fill={spine} />
      <path
        d="M14 4 L14 49"
        stroke="#000"
        strokeOpacity="0.2"
        strokeWidth="1"
      />

      {/* Ribbon bookmark. */}
      <path
        d="M19 47 L25 47 L25 62 L22 59 L19 62 Z"
        fill="var(--book-ribbon)"
      />

      {/* Letters on the cover. None on the Notebook row's smaller book
          (task U31c, 2-D1). */}
      {letters && (
        <text
          x="32"
          y="27"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={letters.length > 1 ? 16 : 19}
          fontWeight="700"
          fontFamily="var(--font-sans), system-ui, sans-serif"
          fill="var(--book-letters)"
          letterSpacing="0.5"
        >
          {letters}
        </text>
      )}
    </svg>
  );
}
