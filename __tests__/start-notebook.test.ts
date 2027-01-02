import { describe, expect, test } from "vitest";
import { resolveStart } from "@/lib/startNotebook";

// Task U31j, 12-D6: where pact-web starts.
const QQ = { id: "qq", is_system: true, category: "quick_questions" };
const newest = { id: "nb-new", is_system: false };
const older = { id: "nb-old", is_system: false };
// /api/notebooks order: newest first.
const notebooks = [QQ, newest, older];
// /api/discussions order: oldest first.
const discussions = [
  { id: "d-old-1", notebook_id: "nb-old" },
  { id: "q-1", notebook_id: "qq" },
  { id: "d-old-2", notebook_id: "nb-old" },
  { id: "d-new-1", notebook_id: "nb-new" },
  { id: "q-2", notebook_id: "qq" },
];

describe("resolveStart", () => {
  test("the remembered own notebook and its remembered discussion", () => {
    expect(
      resolveStart(notebooks, discussions, {
        notebookId: "nb-old",
        discussionId: "d-old-1",
      }),
    ).toEqual({ notebookId: "nb-old", discussionId: "d-old-1" });
  });

  test("never Quick questions, even when it is remembered", () => {
    expect(
      resolveStart(notebooks, discussions, {
        notebookId: "qq",
        discussionId: "q-2",
      }),
    ).toEqual({ notebookId: "nb-new", discussionId: "d-new-1" });
  });

  test("nothing remembered: the own notebook of the newest own discussion (U31g-D8 as built)", () => {
    // d-new-1 is the newest discussion outside Quick questions; q-2,
    // newer still, is a quick question and does not count.
    expect(resolveStart(notebooks, discussions, null)).toEqual({
      notebookId: "nb-new",
      discussionId: "d-new-1",
    });
    const oldNewest = [
      ...discussions,
      { id: "d-old-3", notebook_id: "nb-old" },
    ];
    expect(resolveStart(notebooks, oldNewest, null)).toEqual({
      notebookId: "nb-old",
      discussionId: "d-old-3",
    });
  });

  test("nothing remembered and no own discussion: the newest own notebook", () => {
    expect(
      resolveStart(notebooks, [{ id: "q-1", notebook_id: "qq" }], null),
    ).toEqual({ notebookId: "nb-new", discussionId: null });
  });

  test("the remembered notebook gone: the newest own notebook", () => {
    expect(
      resolveStart(notebooks, discussions, {
        notebookId: "deleted",
        discussionId: null,
      }),
    ).toEqual({ notebookId: "nb-new", discussionId: "d-new-1" });
  });

  test("a remembered discussion gone: that notebook's newest discussion", () => {
    expect(
      resolveStart(notebooks, discussions, {
        notebookId: "nb-old",
        discussionId: "deleted",
      }),
    ).toEqual({ notebookId: "nb-old", discussionId: "d-old-2" });
  });

  test("no own notebook at all: Quick questions", () => {
    expect(resolveStart([QQ], discussions, null)).toEqual({
      notebookId: "qq",
      discussionId: "q-2",
    });
  });

  test("no notebooks: nothing", () => {
    expect(resolveStart([], [], null)).toEqual({
      notebookId: null,
      discussionId: null,
    });
  });
});
