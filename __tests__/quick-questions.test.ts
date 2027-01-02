import { describe, expect, it } from "vitest";
import {
  QUICK_QUESTIONS_CATEGORY,
  builtInFirst,
  builtInLast,
  isQuickQuestionsNotebook,
  quickQuestionName,
  uniqueDiscussionName,
} from "@/lib/quickQuestions";
import { sortForNotebookBar } from "@/lib/notebookBar";

// Task U31g (design part 12): the built-in Quick questions notebook.

const qq = {
  id: "q",
  name: "Quick questions",
  is_system: true,
  category: QUICK_QUESTIONS_CATEGORY,
};

describe("isQuickQuestionsNotebook", () => {
  it("needs both marks", () => {
    expect(isQuickQuestionsNotebook(qq)).toBe(true);
    expect(isQuickQuestionsNotebook({ ...qq, is_system: false })).toBe(false);
    expect(isQuickQuestionsNotebook({ ...qq, category: "Dev Test" })).toBe(
      false,
    );
    expect(isQuickQuestionsNotebook(null)).toBe(false);
  });
});

describe("quickQuestionName", () => {
  it("keeps a short prompt whole, on one line", () => {
    expect(quickQuestionName("  What does\n gabapentin   do? ")).toBe(
      "What does gabapentin do?",
    );
  });

  it("cuts a long prompt at a word, with …, to at most 60 characters", () => {
    const name = quickQuestionName(
      "Which antidepressants interact with gabapentin, and how strongly, in patients over seventy?",
    );
    expect(name).toBe(
      "Which antidepressants interact with gabapentin, and how…",
    );
    expect(Array.from(name).length).toBeLessThanOrEqual(60);
  });

  it("names a prompt with only pictures", () => {
    expect(quickQuestionName("  ")).toBe("Quick question");
  });
});

describe("uniqueDiscussionName", () => {
  it("adds (2), (3) … as the database compares names", () => {
    expect(uniqueDiscussionName("Dosage", [])).toBe("Dosage");
    expect(uniqueDiscussionName("Dosage", [" dosage "])).toBe("Dosage (2)");
    expect(uniqueDiscussionName("Dosage", ["Dosage", "DOSAGE (2)"])).toBe(
      "Dosage (3)",
    );
  });

  // Task U31m (12-D18): numbered from the plain name.
  it("numbers a taken name ending in (2) from its plain name", () => {
    expect(
      uniqueDiscussionName("Arthur Rubinstein (2)", [
        "Arthur Rubinstein",
        "Arthur Rubinstein (2)",
      ]),
    ).toBe("Arthur Rubinstein (3)");
    expect(
      uniqueDiscussionName("Arthur Rubinstein (3)", [
        "Arthur Rubinstein",
        "Arthur Rubinstein (2)",
        "Arthur Rubinstein (3)",
      ]),
    ).toBe("Arthur Rubinstein (4)");
  });

  it("keeps a name ending in (2) when it is free", () => {
    expect(uniqueDiscussionName("Arthur Rubinstein (2)", [])).toBe(
      "Arthur Rubinstein (2)",
    );
    expect(
      uniqueDiscussionName("Arthur Rubinstein (2)", ["Arthur Rubinstein"]),
    ).toBe("Arthur Rubinstein (2)");
  });

  it("uses the plain name when only the numbered one is taken", () => {
    expect(
      uniqueDiscussionName("Arthur Rubinstein (2)", ["Arthur Rubinstein (2)"]),
    ).toBe("Arthur Rubinstein");
  });

  it("fills the lowest gap in the numbers", () => {
    expect(
      uniqueDiscussionName("Dosage", ["Dosage", "Dosage (3)", "Dosage (4)"]),
    ).toBe("Dosage (2)");
    expect(
      uniqueDiscussionName("Dosage (4)", [
        "Dosage",
        "Dosage (2)",
        "Dosage (4)",
        "Dosage (5)",
      ]),
    ).toBe("Dosage (3)");
  });

  it("leaves brackets in the middle of a name, and (1) or words in brackets at the end, alone", () => {
    expect(
      uniqueDiscussionName("Waltz Op. (posth.) 69", ["Waltz Op. (posth.) 69"]),
    ).toBe("Waltz Op. (posth.) 69 (2)");
    expect(
      uniqueDiscussionName("Bach (BWV 846) notes", ["Bach (BWV 846) notes"]),
    ).toBe("Bach (BWV 846) notes (2)");
    expect(uniqueDiscussionName("Prelude (1)", ["Prelude (1)"])).toBe(
      "Prelude (1) (2)",
    );
    expect(uniqueDiscussionName("Chopin (late)", ["Chopin (late)"])).toBe(
      "Chopin (late) (2)",
    );
    expect(uniqueDiscussionName("(2)", ["(2)"])).toBe("(2) (2)");
  });
});

describe("order", () => {
  const own = [
    { id: "b", name: "beta", is_system: false, category: null },
    { id: "a", name: "Alpha", is_system: false, category: null },
  ];

  it("puts Quick questions first in the Notebook bar, whatever its name", () => {
    expect(sortForNotebookBar([...own, qq]).map((n) => n.id)).toEqual([
      "q",
      "a",
      "b",
    ]);
  });

  it("builtInFirst and builtInLast keep the rest in order", () => {
    expect(builtInFirst([own[0], qq, own[1]]).map((n) => n.id)).toEqual([
      "q",
      "b",
      "a",
    ]);
    expect(builtInLast([qq, ...own]).map((n) => n.id)).toEqual(["b", "a", "q"]);
  });
});
