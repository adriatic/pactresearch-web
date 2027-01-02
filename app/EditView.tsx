"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { DialogFrame } from "./DialogFrame";
import type { ContextTurn } from "./ViewBar";
import type { RunEdits } from "./useRunEdits";
import { preview, shortTime } from "./viewLines";
import { CONFIRM_QUESTION } from "@/lib/runEdits";

// Task U31o (design 11.9): the Edit tab's view. The same entries as the
// Context view, one line per run of the open discussion (number, prompt,
// time; 11-D14), alternating rows and scrolling like it (11-D9, 11-D10).
// Each line has its own Delete button (11-Q3 (a)). The first click shows
// what is being deleted and asks "Are you sure you want to delete it?";
// only the second Delete deletes (11-D15). Undo and Redo (11-D16) are
// buttons here, and Cmd-Z and Shift-Cmd-Z (Ctrl on other systems) while
// the keyboard is in this view. While a Run is going the view is greyed
// and does nothing (11-D6).

export function EditView({
  turns,
  edits,
  locked,
  shownId,
  onShowTurn,
}: {
  // Completed runs, oldest first: the Context view's entries.
  turns: ContextTurn[];
  edits: RunEdits;
  // A Run is going (in this tab or another): nothing here works.
  locked: boolean;
  shownId: string | null;
  onShowTurn: (turnId: string) => void;
}) {
  const [asking, setAsking] = useState<{
    turn: ContextTurn;
    number: number;
  } | null>(null);
  const inactive = locked || edits.busy;

  // The keyboard stays in the Edit view: when the control that held it
  // turns off or goes (Undo while its request runs, a deleted line's
  // Delete, the closed confirmation), the view itself takes it, so the
  // next Cmd-Z still works. Only while the keyboard was last used here.
  const panel = useRef<HTMLDivElement>(null);
  const keyboardHere = useRef(false);
  useEffect(() => {
    function onFocusIn(event: FocusEvent) {
      keyboardHere.current =
        !!panel.current && panel.current.contains(event.target as Node);
    }
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);
  useEffect(() => {
    if (!keyboardHere.current || locked) return;
    const active = document.activeElement;
    if (!active || active === document.body) panel.current?.focus();
  });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (asking || locked) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (event.key.toLowerCase() !== "z") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) void edits.redo();
    else void edits.undo();
  }

  async function confirmDelete() {
    if (!asking) return;
    const done = await edits.deleteRun(asking.turn.id);
    if (done) setAsking(null);
  }

  return (
    <div
      role="tabpanel"
      id="view-panel-edit"
      aria-labelledby="view-tab-edit"
      className={
        locked
          ? "context-panel edit-panel view-region-locked"
          : "context-panel edit-panel"
      }
      data-edit-panel
      ref={panel}
      tabIndex={-1}
      data-run-locked={locked ? "true" : undefined}
      inert={locked}
      onKeyDown={onKeyDown}
    >
      <div className="context-panel-head">
        <p className="context-panel-line" data-edit-line>
          {turns.length === 0
            ? "No runs to edit."
            : `${turns.length} ${turns.length === 1 ? "run" : "runs"}. Delete removes a run's prompt and answer; Undo brings it back.`}
        </p>
        <div className="context-panel-actions">
          <button
            type="button"
            data-edit-undo
            title="Undo the last change (⌘Z)"
            disabled={inactive || !edits.canUndo}
            onClick={() => void edits.undo()}
          >
            Undo
          </button>
          <button
            type="button"
            data-edit-redo
            title="Redo (⇧⌘Z)"
            disabled={inactive || !edits.canRedo}
            onClick={() => void edits.redo()}
          >
            Redo
          </button>
        </div>
      </div>
      {edits.error && !asking && (
        <div className="context-panel-error" data-edit-error>
          <p role="alert">{edits.error}</p>
          <button type="button" onClick={edits.dismissError}>
            Close
          </button>
        </div>
      )}
      {turns.length > 0 && (
        <ol className="context-list" data-edit-list>
          {turns.map((turn, index) => {
            const shown = shownId === turn.id;
            return (
              <li
                key={turn.id}
                className="context-row"
                data-edit-run={index + 1}
                data-turn-id={turn.id}
                data-shown={shown ? "true" : undefined}
              >
                <div className="context-row-main">
                  <button
                    type="button"
                    className="context-row-show"
                    data-edit-show
                    aria-current={shown ? "true" : undefined}
                    title={`Show this answer in the Transcript: ${turn.prompt_text}`}
                    disabled={inactive}
                    onClick={() => onShowTurn(turn.id)}
                  >
                    <span className="context-row-number">{index + 1}</span>
                    <span className="context-row-prompt">
                      {preview(turn.prompt_text)}
                    </span>
                    <time
                      className="context-row-time"
                      dateTime={turn.created_at}
                    >
                      {shortTime(turn.created_at)}
                    </time>
                  </button>
                  <button
                    type="button"
                    className="edit-row-delete"
                    data-edit-delete
                    aria-label={`Delete run ${index + 1}`}
                    title="Delete this run: its prompt and its answer"
                    disabled={inactive}
                    onClick={() => setAsking({ turn, number: index + 1 })}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {asking && (
        <DialogFrame
          label="Delete run"
          busy={edits.busy}
          onCancel={() => setAsking(null)}
        >
          <h2 style={{ marginTop: 0, fontSize: "1.1em" }}>Delete run</h2>
          <dl className="edit-confirm-run" data-edit-confirm-run>
            <dt>Run</dt>
            <dd data-edit-confirm-number>{asking.number}</dd>
            <dt>Prompt</dt>
            <dd data-edit-confirm-prompt>{preview(asking.turn.prompt_text)}</dd>
            <dt>Time</dt>
            <dd>
              <time dateTime={asking.turn.created_at}>
                {shortTime(asking.turn.created_at)}
              </time>
            </dd>
          </dl>
          <p>Its prompt and its answer leave this discussion.</p>
          <p data-edit-confirm-question>
            <strong>{CONFIRM_QUESTION}</strong>
          </p>
          {edits.error && (
            <p role="alert" style={{ color: "var(--danger)" }}>
              {edits.error}
            </p>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              type="button"
              data-edit-confirm-cancel
              disabled={edits.busy}
              onClick={() => setAsking(null)}
              autoFocus
            >
              Cancel
            </button>
            <button
              type="button"
              data-edit-confirm-delete
              disabled={edits.busy || locked}
              onClick={() => void confirmDelete()}
            >
              {edits.busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </DialogFrame>
      )}
    </div>
  );
}
