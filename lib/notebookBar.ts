import { isQuickQuestionsNotebook } from "./quickQuestions";

// Task U31a (pact-web redesign, first prototype). Pure helpers for area 10,
// the Notebook bar, and area 10.1, each notebook's book icon. Area names and
// numbers are those of Claude.ai's design article "pact-web redesign".

/**
 * The letters on a notebook's book cover (area 10.1).
 *
 * A stand-in: question C25 (letters made from the name, or typed by Nik for
 * each notebook) is still open. Until it is answered, the cover shows the
 * first two letters or digits of the name, in capitals. Everything that
 * decides the letters is in this one function, so answering C25 changes
 * only this.
 */
export function coverLetters(name: string | null | undefined): string {
  const characters = Array.from((name ?? "").matchAll(/[\p{L}\p{N}]/gu)).map(
    (match) => match[0],
  );
  if (characters.length === 0) return "?";
  return characters.slice(0, 2).join("").toLocaleUpperCase();
}

/**
 * Which notebook is the current one (area 10 chooses it; the Explorer, area
 * 1, then shows only that notebook's row, 2, and its discussion rows, 3).
 *
 * In order: the notebook the user last chose, if it still exists; else the
 * notebook of the open discussion; else the first notebook. Null only when
 * there are no notebooks.
 */
export function resolveCurrentNotebookId(
  notebookIds: readonly string[],
  chosenId: string | null,
  openDiscussionNotebookId: string | null,
): string | null {
  if (chosenId && notebookIds.includes(chosenId)) return chosenId;
  if (
    openDiscussionNotebookId &&
    notebookIds.includes(openDiscussionNotebookId)
  )
    return openDiscussionNotebookId;
  return notebookIds[0] ?? null;
}

// Task U31b, decision U31a-D3: the Notebook bar lists the notebooks
// alphabetically by name, ignoring letter case. A notebook with no name
// sorts under the name it is shown with, "Untitled notebook"; equal names
// keep a stable order by id.
// Task U31g (part 12): the built-in Quick questions notebook comes first,
// whatever its name; the user's own notebooks follow by name.
export function sortForNotebookBar<
  T extends {
    id: string;
    name: string | null;
    is_system?: boolean | null;
    category?: string | null;
  },
>(notebooks: readonly T[]): T[] {
  const collator = new Intl.Collator(undefined, {
    sensitivity: "base",
    numeric: true,
  });
  return [...notebooks].sort(
    (a, b) =>
      Number(isQuickQuestionsNotebook(b)) -
        Number(isQuickQuestionsNotebook(a)) ||
      collator.compare(
        a.name || "Untitled notebook",
        b.name || "Untitled notebook",
      ) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// Decision U31a brief, item 8: the choice is remembered in this browser
// only (localStorage), never in the database.
export const CURRENT_NOTEBOOK_STORAGE_KEY = "pact:notebookBar:currentNotebook";

export function readRememberedNotebookId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(CURRENT_NOTEBOOK_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function rememberNotebookId(notebookId: string): void {
  try {
    window.localStorage.setItem(CURRENT_NOTEBOOK_STORAGE_KEY, notebookId);
  } catch {
    // Storage refused (private mode, quota): the choice lasts this page only.
  }
}

// Task U31m (2-D3): while a Run is going the notebook cannot be changed;
// what would change it says why, on hover and to a screen reader.
export const WAIT_FOR_RUN = "Wait until the Run ends";
