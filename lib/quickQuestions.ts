// Task U31g (design part 12, 12-D1 to 12-D4): the built-in "Quick
// questions" notebook. One per user, made by pact-web itself (never by
// New Notebook), always first in the Notebook bar (10), never deleted or
// renamed, with no system prompt. Each quick question is its own
// discussion, named after its prompt, holding one prompt and one answer.
//
// No database change: the notebook is an ordinary row in `notebooks`,
// marked by the columns that table has had from the start, `is_system`
// (true) and `category` (QUICK_QUESTIONS_CATEGORY). A copied answer
// (12-D2, "Copy to notebook…") is marked by `responses.cell_type`.

export const QUICK_QUESTIONS_NAME = "Quick questions";
export const QUICK_QUESTIONS_CATEGORY = "quick_questions";
// The letters on its book (10.1); every other notebook's come from its name.
export const QUICK_QUESTIONS_LETTERS = "QQ";
// The name a quick question has before its prompt is run.
export const NEW_QUICK_QUESTION_NAME = "New quick question";
// responses.cell_type of an answer copied out of Quick questions.
export const FROM_QUICK_QUESTIONS_CELL_TYPE = "from_quick_questions";
export const FROM_QUICK_QUESTIONS_NOTE = "From Quick questions";
export const QUICK_QUESTION_ANSWERED =
  "This quick question has its answer. A quick question takes one prompt: start a new quick question for the next one.";
export const BUILT_IN_NOT_DELETED =
  "Quick questions is built into pact-web and cannot be deleted.";
export const BUILT_IN_NOT_CHANGED =
  "Quick questions is built into pact-web: its name and system prompt cannot be changed.";
export const QUICK_QUESTION_ANSWERED_CODE = "quick_question_answered";
// The longest discussion name made from a prompt, in characters.
export const QUICK_QUESTION_NAME_CHARS = 60;

export interface NotebookMarks {
  is_system?: boolean | null;
  category?: string | null;
}

export function isQuickQuestionsNotebook(
  notebook: NotebookMarks | null | undefined,
): boolean {
  return (
    !!notebook &&
    notebook.is_system === true &&
    notebook.category === QUICK_QUESTIONS_CATEGORY
  );
}

/**
 * A quick question's name, from its prompt: one line, cut at a word
 * boundary to at most QUICK_QUESTION_NAME_CHARS characters, ending in "…"
 * when cut. An empty prompt (only pictures) gives "Quick question".
 */
export function quickQuestionName(prompt: string): string {
  const flat = prompt.replace(/\s+/g, " ").trim();
  if (!flat) return "Quick question";
  const chars = Array.from(flat);
  if (chars.length <= QUICK_QUESTION_NAME_CHARS) return flat;
  const cut = chars.slice(0, QUICK_QUESTION_NAME_CHARS - 1).join("");
  const space = cut.lastIndexOf(" ");
  const base =
    space >= QUICK_QUESTION_NAME_CHARS / 2 ? cut.slice(0, space) : cut;
  return `${base.replace(/[\s.,;:!?-]+$/, "")}…`;
}

/**
 * `base`, or "base (2)", "base (3)", … : the first name not already used
 * in the notebook. Compared as the database's unique index compares them
 * (lower(trim(name)), migration 20260921014349).
 */
export function uniqueDiscussionName(
  base: string,
  taken: readonly string[],
): string {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  if (!used.has(base.trim().toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate.trim().toLowerCase())) return candidate;
  }
}

/** Built-in notebooks first, then the rest in the order given. */
export function builtInFirst<T extends NotebookMarks>(
  notebooks: readonly T[],
): T[] {
  return [
    ...notebooks.filter((n) => isQuickQuestionsNotebook(n)),
    ...notebooks.filter((n) => !isQuickQuestionsNotebook(n)),
  ];
}

/** Built-in notebooks last (so "the first notebook" is the user's own). */
export function builtInLast<T extends NotebookMarks>(
  notebooks: readonly T[],
): T[] {
  return [
    ...notebooks.filter((n) => !isQuickQuestionsNotebook(n)),
    ...notebooks.filter((n) => isQuickQuestionsNotebook(n)),
  ];
}
