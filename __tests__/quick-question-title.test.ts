import { describe, expect, it } from "vitest";
import {
  TITLE_ANSWER_CHARS,
  followUpRowId,
  followUpRowName,
  titleFromReply,
  titleRequestText,
} from "@/lib/quickQuestions";

// Task U31k (design part 12, 12-D9 and 12-D17): a quick question's title
// from its answer, and its follow-ups' rows in the Explorer.

describe("titleFromReply", () => {
  it("keeps a short title as it is", () => {
    expect(titleFromReply("Sulphur-crested Cockatoo")).toBe(
      "Sulphur-crested Cockatoo",
    );
  });

  it("takes the first line and drops quotation marks, Markdown, a Title: label and a full stop", () => {
    expect(titleFromReply('\n"Sulphur-crested Cockatoo."\nMore text')).toBe(
      "Sulphur-crested Cockatoo",
    );
    expect(titleFromReply("**Title:** Sviatoslav Richter")).toBe(
      "Sviatoslav Richter",
    );
    expect(titleFromReply("# “Late-starting pianists”")).toBe(
      "Late-starting pianists",
    );
  });

  it("cuts a long reply like a prompt name, at most 60 characters", () => {
    const title = titleFromReply(
      "A very long reply that goes on and on about many different things at once",
    )!;
    expect(Array.from(title).length).toBeLessThanOrEqual(60);
    expect(title.endsWith("…")).toBe(true);
  });

  it("gives null for an empty reply, so the name comes from the prompt", () => {
    expect(titleFromReply("")).toBeNull();
    expect(titleFromReply('  \n ""  \n')).toBeNull();
  });
});

describe("titleRequestText", () => {
  it("sends the question and the start of the answer", () => {
    const text = titleRequestText(
      "What is this object:",
      "This is a Sulphur-crested Cockatoo.",
    );
    expect(text).toContain("What is this object:");
    expect(text).toContain("This is a Sulphur-crested Cockatoo.");
  });

  it("names a question of pictures only, and cuts a long answer", () => {
    const text = titleRequestText("", "x".repeat(TITLE_ANSWER_CHARS + 500));
    expect(text).toContain("(a picture only)");
    expect(text.length).toBeLessThan(TITLE_ANSWER_CHARS + 100);
  });
});

describe("follow-up rows", () => {
  it("are named after their own question, cut like a quick question's name", () => {
    expect(followUpRowName("By old age, I meant 50 or more")).toBe(
      "By old age, I meant 50 or more",
    );
    const long = followUpRowName("word ".repeat(40));
    expect(Array.from(long).length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
    expect(followUpRowName("")).toBe("Follow-up (picture)");
    expect(followUpRowName(null)).toBe("Follow-up (picture)");
  });

  it("have an id under their quick question", () => {
    expect(followUpRowId("d1", "t2")).toBe("d1::turn::t2");
  });
});
