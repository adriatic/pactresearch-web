// Task U31c (design article "pact-web redesign", 2.1-D1): the small icons
// before each item of the row menus (2.1, 3.1) and of the Top bar's More
// menu, drawn for pact-web by Claude Code. Line drawings in the menu
// text's own color (currentColor), so they follow light and dark and turn
// white with the item's highlight, as the Mac's own menu icons do.
//
// Decorative: each item's label says what it does.

export type MenuIconName =
  | "add-discussion"
  | "rename"
  | "export"
  | "delete"
  | "import"
  | "settings"
  | "about"
  | "copy"
  | "new-notebook"
  | "continue"
  | "ask-one"
  | "report";

const PATHS: Record<MenuIconName, React.ReactNode> = {
  // A speech bubble with a plus inside.
  "add-discussion": (
    <>
      <path d="M3 4.5A2 2 0 0 1 5 2.5h6a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7.5L4.5 13v-2.5H5a2 2 0 0 1-2-2z" />
      <path d="M8 4.5v4M6 6.5h4" />
    </>
  ),
  // A pencil.
  rename: (
    <>
      <path d="M10.5 2.5l3 3L6 13H3v-3z" />
      <path d="M9 4l3 3" />
    </>
  ),
  // A tray with an arrow leaving it.
  export: (
    <>
      <path d="M8 10V2.5M5 5.5l3-3 3 3" />
      <path d="M3 9.5v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" />
    </>
  ),
  // A waste basket.
  delete: (
    <>
      <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5" />
      <path d="M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6" />
      <path d="M6.7 7v4.5M9.3 7v4.5" />
    </>
  ),
  // A tray with an arrow coming in.
  import: (
    <>
      <path d="M8 2.5V10M5 7l3 3 3-3" />
      <path d="M3 9.5v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" />
    </>
  ),
  // Sliders.
  settings: (
    <>
      <path d="M2.5 4.5h11M2.5 11.5h11" />
      <circle cx="5.5" cy="4.5" r="1.7" fill="currentColor" />
      <circle cx="10.5" cy="11.5" r="1.7" fill="currentColor" />
    </>
  ),
  // Two overlapping sheets: a copy (task U31g, "Copy to notebook…").
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8" />
    </>
  ),
  // Task U31k (12-D12): a book with a plus, "New notebook from this".
  "new-notebook": (
    <>
      <path d="M3.5 2.5h7a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7z" />
      <path d="M5.5 2.5v11" />
      <path d="M8.5 6v4M6.5 8h4" />
    </>
  ),
  // Task U31i (11-D13): an arrow turning down and on, "Continue from
  // this answer".
  continue: (
    <>
      <path d="M3 3.5v4a2.5 2.5 0 0 0 2.5 2.5H13" />
      <path d="M10 7l3 3-3 3" />
    </>
  ),
  // Task U31i (11-D13): a speech bubble with a single dot, "Ask about
  // this answer only".
  "ask-one": (
    <>
      <path d="M3 4.5A2 2 0 0 1 5 2.5h6a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7.5L4.5 13v-2.5H5a2 2 0 0 1-2-2z" />
      <circle cx="8" cy="6.5" r="1.1" fill="currentColor" />
    </>
  ),
  // Task U31i (9-D1): a flag, "Report a problem…".
  report: (
    <>
      <path d="M3.5 14V2.5" />
      <path d="M3.5 3h8l-1.8 2.8 1.8 2.7h-8" />
    </>
  ),
  // An "i" in a circle.
  about: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 7.3v4" />
      <circle cx="8" cy="5" r="0.4" fill="currentColor" />
    </>
  ),
};

export function MenuIcon({ name }: { name: MenuIconName }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      data-menu-icon={name}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      {PATHS[name]}
    </svg>
  );
}
