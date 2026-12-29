"use client";

import { useRef, useState } from "react";
import { DialogFrame } from "./DialogFrame";
import { WAIT_FOR_RUN } from "@/lib/notebookBar";

// Task U31g (design part 12, 12-D2): "Copy to notebook…" from a quick
// question's menu (3.1). Offers the user's own notebooks and "New
// notebook…"; the copy becomes a new discussion there, named like the
// quick question, with its whole thread (task U31k: first question,
// follow-ups and answers), a small "From Quick questions" note on each
// answer. The quick question stays.
//
// After the copy the dialog says where it went and offers to open it, so
// the user decides whether to leave Quick questions (U31g-D5).
//
// Same shape and reset idiom as AddDiscussionDialog.

export interface CopyTarget {
  discussionId: string;
  name: string;
}

export interface CopyResult {
  notebookId: string;
  notebookName: string;
  discussionId: string;
  discussionName: string;
}

const NEW = "__new__";

export function CopyToNotebookDialog({
  target,
  notebooks,
  onCancel,
  onCopied,
  onOpen,
  running = false,
}: {
  target: CopyTarget | null;
  // The user's own notebooks (not the built-in one), sorted for display.
  notebooks: { id: string; name: string | null }[];
  onCancel: () => void;
  // The copy is made: the tree should reload.
  onCopied: (result: CopyResult) => void;
  onOpen: (result: CopyResult) => void;
  // Task U31m (2-D3): while a Run is going, opening the copy (in another
  // notebook) waits; the copy itself is made.
  running?: boolean;
}) {
  const [choice, setChoice] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CopyResult | null>(null);
  const inFlight = useRef(false);

  const targetKey = target ? target.discussionId : null;
  const [lastTargetKey, setLastTargetKey] = useState<string | null>(null);
  if (targetKey !== lastTargetKey) {
    setLastTargetKey(targetKey);
    setChoice(notebooks[0]?.id ?? NEW);
    setNewName("");
    setError(null);
    setSaving(false);
    setDone(null);
  }

  if (!target) return null;

  const ready = choice === NEW ? newName.trim().length > 0 : choice !== "";

  async function handleCopy() {
    if (!target || !ready || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/quick-questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          choice === NEW
            ? {
                action: "copy",
                discussionId: target.discussionId,
                newNotebookName: newName.trim(),
              }
            : {
                action: "copy",
                discussionId: target.discussionId,
                notebookId: choice,
              },
        ),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok) {
        setDone(body as CopyResult);
        onCopied(body as CopyResult);
        return;
      }
      setError(body.error || "The quick question could not be copied.");
    } catch {
      setError("The quick question could not be copied. Try again.");
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  }

  return (
    <DialogFrame label="Copy to notebook" onCancel={onCancel} busy={saving}>
      <h2 style={{ marginTop: 0 }}>Copy to notebook</h2>
      {done ? (
        <>
          <p role="status" data-copy-done>
            Copied to <strong>{done.notebookName}</strong> as the discussion{" "}
            <strong>{done.discussionName}</strong>. The quick question stays in
            Quick questions.
          </p>
          <div style={{ marginTop: 12 }}>
            <button type="button" onClick={onCancel}>
              Close
            </button>{" "}
            <button
              type="button"
              onClick={() => onOpen(done)}
              disabled={running}
              title={running ? WAIT_FOR_RUN : undefined}
            >
              Open the copy
            </button>
          </div>
        </>
      ) : (
        <>
          <p
            style={{
              marginTop: 0,
              color: "var(--text-muted)",
              fontSize: "0.9em",
            }}
          >
            <strong>{target.name}</strong> becomes a new discussion in the
            notebook you choose, with all its questions and answers. The quick
            question stays.
          </p>
          <fieldset
            data-copy-choices
            style={{ border: 0, padding: 0, margin: 0 }}
            disabled={saving}
          >
            <legend style={{ marginBottom: 6 }}>Copy into:</legend>
            <div className="copy-choices">
              {notebooks.map((notebook) => (
                <label key={notebook.id} className="copy-choice">
                  <input
                    type="radio"
                    name="copy-target"
                    value={notebook.id}
                    checked={choice === notebook.id}
                    onChange={() => setChoice(notebook.id)}
                  />
                  {notebook.name || "Untitled notebook"}
                </label>
              ))}
              <label className="copy-choice">
                <input
                  type="radio"
                  name="copy-target"
                  value={NEW}
                  checked={choice === NEW}
                  onChange={() => setChoice(NEW)}
                />
                New notebook…
              </label>
            </div>
            {choice === NEW && (
              <label style={{ display: "block", marginTop: 8 }}>
                Name of the new notebook:
                <br />
                <input
                  type="text"
                  value={newName}
                  autoFocus
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && ready) {
                      e.preventDefault();
                      void handleCopy();
                    }
                  }}
                  style={{ width: "100%", boxSizing: "border-box" }}
                />
              </label>
            )}
          </fieldset>

          {error && (
            <p role="alert" style={{ color: "var(--danger)" }}>
              {error}
            </p>
          )}

          <div style={{ marginTop: 12 }}>
            <button type="button" onClick={onCancel} disabled={saving}>
              Cancel
            </button>{" "}
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={saving || !ready}
            >
              {saving ? "Copying..." : "Copy"}
            </button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}
