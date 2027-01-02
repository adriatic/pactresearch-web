"use client";

import { useRef } from "react";
import {
  coverLetters,
  sortForNotebookBar,
  WAIT_FOR_RUN,
} from "@/lib/notebookBar";
import { NotebookBookIcon } from "./NotebookBookIcon";
import {
  QUICK_QUESTIONS_LETTERS,
  isQuickQuestionsNotebook,
} from "@/lib/quickQuestions";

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
// Task U31b: alphabetical order (U31a-D3), and a "+" at the foot that
// makes a new notebook exactly as New Notebook in the Top bar does
// (U31a-D9). The entries scroll on their own when there are many; the
// "+" stays in view below them.
//
// Plain <div>s rather than a <ul>: the entries are buttons in a named
// navigation landmark already, and a list here would add its items to
// every "list items on the page" count (the answers' Markdown lists).

export interface NotebookBarEntry {
  id: string;
  name: string | null;
  // Task U31g: marks the built-in Quick questions notebook.
  is_system?: boolean | null;
  category?: string | null;
}

export function NotebookBar({
  notebooks,
  currentNotebookId,
  onChoose,
  onNewNotebook,
  running = false,
}: {
  notebooks: NotebookBarEntry[] | null;
  currentNotebookId: string | null;
  onChoose: (notebookId: string) => void;
  onNewNotebook: () => void;
  // Task U31m (2-D3): a Run is going, so the notebook cannot be changed.
  running?: boolean;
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
      <div className="notebook-bar-scroll">
        <div ref={listRef} className="notebook-bar-list" onKeyDown={moveFocus}>
          {sortForNotebookBar(notebooks ?? []).map((notebook) => {
            const name = notebook.name || "Untitled notebook";
            const selected = notebook.id === currentNotebookId;
            const builtIn = isQuickQuestionsNotebook(notebook);
            // Task U31m (2-D3): during a Run the other books are dimmed
            // and cannot be chosen. aria-disabled rather than disabled, so
            // they stay in the Tab order and a keyboard or screen reader
            // user still meets the note saying why.
            const waiting = running && !selected;
            return (
              <div key={notebook.id}>
                <button
                  type="button"
                  className="notebook-bar-entry"
                  data-notebook-id={notebook.id}
                  data-selected={selected ? "true" : undefined}
                  data-built-in={builtIn ? "quick-questions" : undefined}
                  aria-current={selected ? "true" : undefined}
                  aria-disabled={waiting ? "true" : undefined}
                  aria-describedby={waiting ? "notebook-bar-wait" : undefined}
                  title={waiting ? WAIT_FOR_RUN : undefined}
                  onClick={() => {
                    if (!waiting) onChoose(notebook.id);
                  }}
                >
                  <NotebookBookIcon
                    letters={
                      builtIn
                        ? QUICK_QUESTIONS_LETTERS
                        : coverLetters(notebook.name)
                    }
                    selected={selected}
                  />
                  <span className="notebook-bar-name">{name}</span>
                </button>
              </div>
            );
          })}
        </div>
        {/* The built-in Quick questions notebook is always there, so the
            note says the user has none of their own yet. */}
        {notebooks &&
          notebooks.filter((n) => !isQuickQuestionsNotebook(n)).length ===
            0 && <p className="notebook-bar-empty">No notebooks yet</p>}
      </div>
      {running && (
        <span id="notebook-bar-wait" className="visually-hidden">
          {WAIT_FOR_RUN}
        </span>
      )}
      <div className="notebook-bar-foot">
        {/* Named "Add notebook", not "New notebook": the Top bar's New
            Notebook keeps its name to itself, so a search for that button
            by name still finds exactly one. */}
        <button
          type="button"
          className="notebook-bar-add"
          aria-label="Add notebook"
          title="New notebook"
          onClick={onNewNotebook}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    </nav>
  );
}
