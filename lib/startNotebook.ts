import { CURRENT_NOTEBOOK_STORAGE_KEY } from "./notebookBar";

// Task U31j, 12-D6 (design article "pact-web redesign", part 12; refines
// U31g-D8): pact-web always starts with the user's own notebook selected
// last, and its last open discussion; never with Quick questions or
// Tutorials, even when one of those was selected last. Selecting a
// built-in notebook does not change this memory. With no own notebook
// remembered (or the remembered one gone), U31g-D8 as built: the own
// notebook of the newest discussion opens, or with no discussions the
// newest own notebook; with no own notebook at all, Quick questions.
//
// Remembered in this browser only (localStorage), as the Notebook bar's
// choice always was: no database change.

export const START_STORAGE_KEY = "pact:start:ownNotebook";

export interface StartMemory {
  notebookId: string;
  // The discussion open in it last; null when none was.
  discussionId: string | null;
}

interface NotebookLike {
  id: string;
  is_system?: boolean | null;
  category?: string | null;
}

interface DiscussionLike {
  id: string;
  notebook_id: string;
}

/** One of the user's own notebooks: not Quick questions, not Tutorials. */
export function isOwnNotebook(notebook: NotebookLike): boolean {
  return notebook.is_system !== true;
}

export function readStartMemory(): StartMemory | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(START_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StartMemory>;
      if (typeof parsed.notebookId === "string") {
        return {
          notebookId: parsed.notebookId,
          discussionId:
            typeof parsed.discussionId === "string"
              ? parsed.discussionId
              : null,
        };
      }
    }
    // Before U31j only the Notebook bar's last choice was kept, built-in
    // notebooks included. Used once, as a start; resolveStart ignores it
    // when it names a built-in notebook.
    const older = window.localStorage.getItem(CURRENT_NOTEBOOK_STORAGE_KEY);
    return older ? { notebookId: older, discussionId: null } : null;
  } catch {
    return null;
  }
}

export function rememberStart(memory: StartMemory): void {
  try {
    window.localStorage.setItem(START_STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // Storage refused (private mode, quota): the next visit starts with
    // the newest own notebook.
  }
}

/**
 * Where pact-web starts. `notebooks` in the order /api/notebooks gives
 * them (newest first), `discussions` in the order /api/discussions gives
 * them (oldest first).
 *
 * The notebook: the remembered own notebook if it still exists; else the
 * own notebook holding the newest discussion; else the newest own
 * notebook; else Quick questions (or whatever built-in notebook there
 * is); null only with no notebooks at all.
 *
 * The discussion: the one remembered for that notebook if it still
 * exists there; else that notebook's newest discussion; else none.
 */
export function resolveStart(
  notebooks: readonly NotebookLike[],
  discussions: readonly DiscussionLike[],
  memory: StartMemory | null,
): { notebookId: string | null; discussionId: string | null } {
  const own = notebooks.filter(isOwnNotebook);
  const remembered = memory
    ? own.find((n) => n.id === memory.notebookId)
    : undefined;
  const ownIds = new Set(own.map((n) => n.id));
  const newestOwnDiscussion = [...discussions]
    .reverse()
    .find((d) => ownIds.has(d.notebook_id));
  const notebookId =
    remembered?.id ??
    newestOwnDiscussion?.notebook_id ??
    own[0]?.id ??
    notebooks[0]?.id ??
    null;
  if (!notebookId) return { notebookId: null, discussionId: null };
  const inNotebook = discussions.filter((d) => d.notebook_id === notebookId);
  const rememberedDiscussion =
    remembered && memory?.discussionId
      ? inNotebook.find((d) => d.id === memory.discussionId)
      : undefined;
  return {
    notebookId,
    discussionId:
      rememberedDiscussion?.id ?? inNotebook[inNotebook.length - 1]?.id ?? null,
  };
}
