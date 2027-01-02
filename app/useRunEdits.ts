"use client";

import { useEffect, useRef, useState } from "react";
import {
  NO_EDITS,
  afterDelete,
  afterRedo,
  afterUndo,
  type DeletedRun,
  type EditStacks,
  type StoredRun,
} from "@/lib/runEdits";

// Task U31o (design 11.9, 11-D16 and 11-Q2 (a)): the Edit tab's deletes,
// with Undo and Redo reaching back through every edit since the
// discussion was opened. Kept in memory only: a reload, or opening
// another discussion, starts again with nothing to undo.

export interface RunEdits {
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  error: string | null;
  deleteRun: (runId: string) => Promise<boolean>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  dismissError: () => void;
}

type Change = "delete" | "undo" | "redo";

async function readError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  return body?.error ?? fallback;
}

export function useRunEdits({
  discussionId,
  onRemoved,
  onRestored,
  onChanged,
}: {
  discussionId: string | null;
  // The run left the discussion (a delete or a redo).
  onRemoved: (discussionId: string, runId: string) => void;
  // The run came back (an undo).
  onRestored: (discussionId: string, run: StoredRun) => void;
  // After every change: totals and counts are asked again.
  onChanged: (change: Change) => void;
}): RunEdits {
  const [stacks, setStacks] = useState<EditStacks>(NO_EDITS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A new discussion starts with nothing to undo (11-Q2 (a)).
  const [owner, setOwner] = useState(discussionId);
  if (owner !== discussionId) {
    setOwner(discussionId);
    setStacks(NO_EDITS);
    setError(null);
    setBusy(false);
  }
  const current = useRef(discussionId);
  useEffect(() => {
    current.current = discussionId;
  }, [discussionId]);

  async function remove(runId: string): Promise<DeletedRun | null> {
    const response = await fetch(`/api/runs?id=${encodeURIComponent(runId)}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      setError(await readError(response, "The run could not be deleted."));
      return null;
    }
    return (await response.json()) as DeletedRun;
  }

  async function guarded(work: (forDiscussion: string) => Promise<void>) {
    const forDiscussion = discussionId;
    if (!forDiscussion || busy) return;
    setBusy(true);
    setError(null);
    try {
      await work(forDiscussion);
    } catch {
      if (current.current === forDiscussion) {
        setError("The connection failed. Try again.");
      }
    } finally {
      if (current.current === forDiscussion) setBusy(false);
    }
  }

  async function deleteRun(runId: string): Promise<boolean> {
    let done = false;
    await guarded(async (forDiscussion) => {
      const deleted = await remove(runId);
      if (!deleted || current.current !== forDiscussion) return;
      onRemoved(forDiscussion, deleted.run.id);
      setStacks((s) => afterDelete(s, deleted));
      onChanged("delete");
      done = true;
    });
    return done;
  }

  async function undo() {
    const last = stacks.undo.at(-1);
    if (!last) return;
    await guarded(async (forDiscussion) => {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(last),
      });
      if (!response.ok) {
        setError(
          await readError(response, "The run could not be brought back."),
        );
        return;
      }
      const restored = (await response.json()) as DeletedRun;
      if (current.current !== forDiscussion) return;
      onRestored(forDiscussion, restored.run);
      setStacks((s) => afterUndo(s));
      onChanged("undo");
    });
  }

  async function redo() {
    const next = stacks.redo.at(-1);
    if (!next) return;
    await guarded(async (forDiscussion) => {
      const deleted = await remove(next.run.id);
      if (!deleted || current.current !== forDiscussion) return;
      onRemoved(forDiscussion, deleted.run.id);
      setStacks((s) => afterRedo(s, deleted));
      onChanged("redo");
    });
  }

  return {
    canUndo: stacks.undo.length > 0,
    canRedo: stacks.redo.length > 0,
    busy,
    error,
    deleteRun,
    undo,
    redo,
    dismissError: () => setError(null),
  };
}
