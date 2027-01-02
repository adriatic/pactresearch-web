// Task U31o (design 11.9, the Edit tab: 11-D14 to 11-D16, 11-Q1 to
// 11-Q3). Deleting one run of a discussion, and bringing it back by
// Undo, with pact-web's existing tables and row rules only (11-Q2 (a)):
//
// - A run is one row of `responses`: its prompt, its answer, the model,
//   its pictures (prompt_content and image_path point at files in the
//   prompt-images bucket, which are left where they are, so Undo finds
//   them again; they go with the discussion when it is deleted).
// - Delete removes that row ("Users manage their own responses": for
//   all, user_id = auth.uid()). Undo inserts the same row again, with
//   its own id and created_at, so it comes back in the same place, with
//   the same number, prompt, answer, time, model and pictures.
// - The run's time is taken off the discussion's stored total
//   (discussions.total_time_ms, which the Discussion header and the
//   notebook's total read) and put back on Undo. Its execution_timings
//   row stays: that table allows no delete, and nothing shown reads it
//   for the time.
//
// The whole run is kept in the browser for Undo and Redo, until the page
// is reloaded or another discussion is opened (11-Q2 (a)).

/** The Edit tab's question before a run is deleted (11-D15). */
export const CONFIRM_QUESTION = "Are you sure you want to delete it?";

/** A run as stored: every column of `responses`. */
export interface StoredRun {
  id: string;
  discussion_id: string;
  user_id?: string;
  parent_id: string | null;
  prompt_text: string;
  prompt_content: unknown;
  response: string | null;
  model: string;
  resolved_model: string | null;
  cell_type: string;
  image_path: string | null;
  image_mime_type: string | null;
  created_at: string;
}

/** What Delete returns and Undo sends back. */
export interface DeletedRun {
  run: StoredRun;
  // The run's own time, taken off the discussion's total (0 when it had
  // none, such as an answer copied from Quick questions).
  timeMs: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The row Undo inserts, from what the browser sends back: only the
 * columns of `responses`, each checked for its type, with user_id
 * always the signed-in user's (the row rule checks it as well). Null
 * when the run is not a well-formed stored run.
 */
export function restoreRow(
  value: unknown,
  userId: string,
): (StoredRun & { user_id: string }) | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const text = (x: unknown) => typeof x === "string";
  const textOrNull = (x: unknown) => x === null || typeof x === "string";
  if (
    !text(v.id) ||
    !UUID.test(v.id as string) ||
    !text(v.discussion_id) ||
    !UUID.test(v.discussion_id as string) ||
    !text(v.prompt_text) ||
    !textOrNull(v.response) ||
    !text(v.model) ||
    !textOrNull(v.resolved_model ?? null) ||
    !text(v.cell_type) ||
    !textOrNull(v.image_path ?? null) ||
    !textOrNull(v.image_mime_type ?? null) ||
    !text(v.created_at) ||
    Number.isNaN(Date.parse(v.created_at as string)) ||
    !(
      v.parent_id === null ||
      v.parent_id === undefined ||
      (text(v.parent_id) && UUID.test(v.parent_id as string))
    )
  ) {
    return null;
  }
  return {
    id: v.id as string,
    discussion_id: v.discussion_id as string,
    user_id: userId,
    parent_id: (v.parent_id as string | null | undefined) ?? null,
    prompt_text: v.prompt_text as string,
    prompt_content: v.prompt_content ?? null,
    response: v.response as string | null,
    model: v.model as string,
    resolved_model: (v.resolved_model as string | null | undefined) ?? null,
    cell_type: v.cell_type as string,
    image_path: (v.image_path as string | null | undefined) ?? null,
    image_mime_type: (v.image_mime_type as string | null | undefined) ?? null,
    created_at: v.created_at as string,
  };
}

/**
 * The time to take back with Undo: a whole number of milliseconds, never
 * negative; anything else counts as none.
 */
export function restoreTimeMs(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

/**
 * A run's own time: the first execution_timings row of its discussion
 * written at or after the run's start, and before the next run's start
 * (a timing row is written when its run ends). None for an answer
 * copied from Quick questions (its time was a run in Quick questions),
 * and none when no timing row falls in the window.
 */
export function runTimeMs(
  run: { created_at: string; cell_type: string },
  copiedCellType: string,
  timings: { created_at: string; total_ms: number | null }[],
  nextRunAt: string | null,
): number {
  if (run.cell_type === copiedCellType) return 0;
  const start = Date.parse(run.created_at);
  const end = nextRunAt ? Date.parse(nextRunAt) : Number.POSITIVE_INFINITY;
  const own = timings
    .map((t) => ({ at: Date.parse(t.created_at), ms: t.total_ms }))
    .filter((t) => t.at >= start && t.at < end)
    .sort((a, b) => a.at - b.at)[0];
  return own && typeof own.ms === "number" && own.ms > 0 ? own.ms : 0;
}

/** The history with a run put back in its place, oldest first. */
export function withRunRestored<T extends { id: string; created_at: string }>(
  history: T[],
  run: T,
): T[] {
  if (history.some((h) => h.id === run.id)) return history;
  const at = Date.parse(run.created_at);
  const index = history.findIndex((h) => Date.parse(h.created_at) > at);
  return index === -1
    ? [...history, run]
    : [...history.slice(0, index), run, ...history.slice(index)];
}

/** The history without a run. */
export function withRunRemoved<T extends { id: string }>(
  history: T[],
  runId: string,
): T[] {
  return history.filter((h) => h.id !== runId);
}

/**
 * Undo and Redo for the Edit tab (11-D16): two stacks of deleted runs.
 * A new delete clears Redo. Pure: each function returns new stacks.
 */
export interface EditStacks {
  undo: DeletedRun[];
  redo: DeletedRun[];
}

export const NO_EDITS: EditStacks = { undo: [], redo: [] };

export function afterDelete(
  stacks: EditStacks,
  deleted: DeletedRun,
): EditStacks {
  return { undo: [...stacks.undo, deleted], redo: [] };
}

/** Undo has brought back the newest deleted run. */
export function afterUndo(stacks: EditStacks): EditStacks {
  const last = stacks.undo.at(-1);
  if (!last) return stacks;
  return { undo: stacks.undo.slice(0, -1), redo: [...stacks.redo, last] };
}

/** Redo has deleted the run again (its time as the server found it). */
export function afterRedo(stacks: EditStacks, deleted: DeletedRun): EditStacks {
  if (stacks.redo.length === 0) return stacks;
  return { undo: [...stacks.undo, deleted], redo: stacks.redo.slice(0, -1) };
}
