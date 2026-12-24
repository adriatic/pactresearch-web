"use client";

import { useRef } from "react";
import { coverLetters } from "@/lib/notebookBar";
import { NotebookBookIcon } from "./NotebookBookIcon";

// Task U31a (pact-web redesign, first prototype). Area 10, the Notebook
// bar: a column at the far left of the screen, left of the Explorer (area
// 1), with one entry per notebook of the signed-in user. Each entry is area
// 10.1: a book with letters on its cover and the notebook's full name below
// it (decision 10-D1). Choosing an entry makes that notebook the current
// one; the Explorer then shows only its Notebook row (2) and Discussion
// rows (3).
//
// The list comes from the Explorer's own load of the notebooks (Workspace
// passes it through), so a notebook made with New Notebook, imported,
// renamed or deleted shows here at the same moment as in the Explorer.
//
// Keyboard: every entry is a button, reached with Tab and chosen with
// Enter or Space. Inside the bar, the Up and Down arrow keys (and Home and
// End) move between entries, as in a toolbar; the current entry is marked
// with aria-current, so a screen reader says which notebook is open.
//
// Plain <div>s rather than a <ul>: the entries are buttons in a named
// navigation landmark already, and a list here would add its items to
// every "list items on the page" count (the answers' Markdown lists).

export interface NotebookBarEntry {
  id: string;
  name: string | null;
}

export function NotebookBar({
  notebooks,
  currentNotebookId,
  onChoose,
}: {
  notebooks: NotebookBarEntry[] | null;
  currentNotebookId: string | null;
  onChoose: (notebookId: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(
        "button[data-notebook-id]",
      ) ?? [],
    );
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = at;
    if (event.key === "ArrowUp") next = at <= 0 ? buttons.length - 1 : at - 1;
    if (event.key === "ArrowDown") next = at >= buttons.length - 1 ? 0 : at + 1;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = buttons.length - 1;
    event.preventDefault();
    buttons[next]?.focus();
  }

  return (
    <nav aria-label="Notebooks" className="notebook-bar">
      {notebooks && notebooks.length === 0 && (
        <p className="notebook-bar-empty">No notebooks yet</p>
      )}
      <div ref={listRef} className="notebook-bar-list" onKeyDown={moveFocus}>
        {(notebooks ?? []).map((notebook) => {
          const name = notebook.name || "Untitled notebook";
          const selected = notebook.id === currentNotebookId;
          return (
            <div key={notebook.id}>
              <button
                type="button"
                className="notebook-bar-entry"
                data-notebook-id={notebook.id}
                data-selected={selected ? "true" : undefined}
                aria-current={selected ? "true" : undefined}
                onClick={() => onChoose(notebook.id)}
              >
                <NotebookBookIcon
                  letters={coverLetters(notebook.name)}
                  selected={selected}
                />
                <span className="notebook-bar-name">{name}</span>
              </button>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
