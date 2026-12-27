"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { MenuIcon, type MenuIconName } from "./MenuIcons";

// Task U31i (design article "pact-web redesign", 11-D13). A menu opened at
// a point, not from a button: the right-click menu of an Answer line
// (11.7) in the Context view. It looks like the row menus (RowMenu.tsx,
// globals.css "Menus") and closes the same ways: Escape, a click outside,
// a scroll or a resize. Opened from the keyboard (the Menu key or
// Shift-F10), it sits under the line and its first item takes the focus,
// so Tab, Enter and Escape work at once; Escape gives the focus back to
// the line.

export interface PointMenuItem {
  label: string;
  icon?: MenuIconName;
  onSelect: () => void;
}

export function PointMenu({
  label,
  at,
  items,
  focusFirst,
  anchor,
  onClose,
}: {
  label: string;
  // Where the menu's top left corner goes, in window coordinates; moved
  // inside the window if it would run off it.
  at: { x: number; y: number };
  items: PointMenuItem[];
  // Opened from the keyboard: the first item takes the focus.
  focusFirst: boolean;
  // What the menu belongs to (the Answer line). Only a scroll that moves
  // it closes the menu, not one elsewhere, such as the Transcript
  // scrolling to a new answer.
  anchor: () => HTMLElement | null;
  // `restoreFocus` is true when Escape closed it.
  onClose: (restoreFocus: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: at.y, left: at.x });
  const close = useRef(onClose);
  const anchorRef = useRef(anchor);
  useLayoutEffect(() => {
    close.current = onClose;
    anchorRef.current = anchor;
  });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const left = Math.max(
      4,
      Math.min(at.x, window.innerWidth - menu.offsetWidth - 4),
    );
    const top =
      at.y + menu.offsetHeight > window.innerHeight - 4
        ? Math.max(4, at.y - menu.offsetHeight)
        : at.y;
    setPosition({ top, left });
    if (focusFirst) {
      menu.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    }
  }, [at.x, at.y, focusFirst]);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (menuRef.current?.contains(event.target as Node)) return;
      close.current(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current(true);
      }
    }
    const closeQuietly = () => close.current(false);
    // A scroll closes the menu only if it moved the anchor away from it.
    // Scroll events come a frame late, so the event of a scroll that
    // happened just before the menu opened (scrolling the list to a line,
    // then right-clicking it) must not close it: the anchor's place when
    // the menu opened is the yardstick, not the event itself.
    const startTop = anchorRef.current()?.getBoundingClientRect().top ?? null;
    function handleScroll() {
      const el = anchorRef.current();
      if (!el || !el.isConnected || startTop === null) {
        close.current(false);
        return;
      }
      if (Math.abs(el.getBoundingClientRect().top - startTop) > 2) {
        close.current(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", closeQuietly);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", closeQuietly);
    };
  }, []);

  // Drawn at the end of <body>, as the browser's own menus are above the
  // page: no box it is opened from can clip it, move its fixed position,
  // or make it inert.
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      className="pact-menu"
      // The browser's own menu stays away from this one.
      onContextMenu={(event) => event.preventDefault()}
      style={{ position: "fixed", top: position.top, left: position.left }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className="pact-menu-item"
          onClick={() => {
            close.current(false);
            item.onSelect();
          }}
        >
          {item.icon && <MenuIcon name={item.icon} />}
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
