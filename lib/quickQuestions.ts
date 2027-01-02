// Task U31g (design part 12, 12-D1 to 12-D4): the built-in "Quick
// questions" notebook. One per user, made by pact-web itself (never by
// New Notebook), always first in the Notebook bar (10), never deleted or
// renamed, with no system prompt. Each quick question is its own
// discussion. Task U31k (12-D10, 12-D16): a quick question is a thread,
// its first question and the follow-ups typed in it, each a turn
// (`responses` row) of that one discussion; 12-D9: it is titled from its
// first answer.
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
export const BUILT_IN_NOT_DELETED =
  "Quick questions is built into pact-web and cannot be deleted.";
export const BUILT_IN_NOT_CHANGED =
  "Quick questions is built into pact-web: its name and system prompt cannot be changed.";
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
 * `base` if it is not already used in the notebook; else a number is
 * added. Compared as the database's unique index compares them
 * (lower(trim(name)), migration 20260921014349).
 *
 * Task U31m (12-D18): numbered from the plain name. A " (n)" ending is
 * taken off first, and the first free name of "plain", "plain (2)",
 * "plain (3)", … is used: a copy of "Arthur Rubinstein (2)" next to
 * "Arthur Rubinstein" and "Arthur Rubinstein (2)" is "Arthur Rubinstein
 * (3)", never "Arthur Rubinstein (2) (2)". Brackets elsewhere in a name
 * ("Op. (posth.) 72", "Bach (BWV) notes") are part of the plain name.
 */
export function uniqueDiscussionName(
  base: string,
  taken: readonly string[],
): string {
  const key = (name: string) => name.trim().toLowerCase();
  const used = new Set(taken.map(key));
  if (!used.has(key(base))) return base;
  const plain = plainName(base);
  if (!used.has(key(plain))) return plain;
  for (let n = 2; ; n++) {
    const candidate = `${plain} (${n})`;
    if (!used.has(key(candidate))) return candidate;
  }
}

/** The name without a closing " (n)" (n a whole number of 2 or more). */
export function plainName(name: string): string {
  const match = /^(.*\S)\s+\(([2-9]|[1-9]\d+)\)\s*$/.exec(name);
  return match ? match[1] : name;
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

// Task U31k (12-D12): the quick question's menu item that makes a notebook
// from it at once, and that notebook's category (12-D13, the New
// notebook dialog's default).
export const NEW_NOTEBOOK_FROM_THIS = "New notebook from this";
export const NEW_NOTEBOOK_CATEGORY = "Personal Research";

// Task U31k (12-D9): a quick question's title comes from its first answer,
// by one short second request to the same provider and model as the Run,
// with the user's own key. The instruction is fixed text; the question and
// the start of the answer go in the user message. Task U31n (12-D19):
// the title is the proper name of the person, place or thing the answer
// is about when it names one, and only otherwise a short topic.
export const TITLE_INSTRUCTION =
  'You name a saved question-and-answer for a list. Reply with only the title. When the ANSWER is about a particular person, place or thing that has a proper name (such as a person, a place, a species, a work or an organisation), the title is that proper name as the answer writes it: "Clara Haskil", not "Romanian pianist and composer"; "Sulphur-crested Cockatoo" for a picture of that bird. Only when the answer names no such thing, the title is a short topic of two to six words. Never the question\'s own wording. No quotation marks, no full stop, nothing else.';
export const TITLE_MAX_OUTPUT_TOKENS = 30;
export const TITLE_TIMEOUT_MS = 15_000;
// How much of the answer is sent: its start names the thing.
export const TITLE_ANSWER_CHARS = 4_000;
export const TITLE_QUESTION_CHARS = 1_000;

/** The user message of the title request. */
export function titleRequestText(question: string, answer: string): string {
  const q = Array.from(question.trim()).slice(0, TITLE_QUESTION_CHARS).join("");
  const a = Array.from(answer.trim()).slice(0, TITLE_ANSWER_CHARS).join("");
  return `Question:\n${q || "(a picture only)"}\n\nAnswer:\n${a}`;
}

/**
 * The model's reply made into a title: its first non-empty line, without
 * Markdown marks, a "Title:" label, surrounding quotation marks or a
 * closing full stop, cut like a prompt name (QUICK_QUESTION_NAME_CHARS).
 * Null when nothing usable is left.
 */
export function titleFromReply(reply: string): string | null {
  const line =
    reply
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";
  const cleaned = line
    .replace(/^#+\s*/, "")
    .replace(/[*_`]+/g, "")
    .replace(/^title\s*:\s*/i, "")
    .replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, "")
    .replace(/[.。]+$/, "")
    .trim();
  if (!cleaned) return null;
  return quickQuestionName(cleaned);
}

/**
 * Task U31k (12-D17): the words on a follow-up's indented row in the
 * Explorer: its own question, cut like a quick question's name.
 */
export function followUpRowName(prompt: string | null | undefined): string {
  if (!(prompt ?? "").trim()) return "Follow-up (picture)";
  return quickQuestionName(prompt ?? "");
}

/** The id of a follow-up's row in the Explorer's tree. */
export function followUpRowId(discussionId: string, turnId: string): string {
  return `${discussionId}::turn::${turnId}`;
}
