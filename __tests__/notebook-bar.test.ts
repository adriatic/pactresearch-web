import { describe, expect, test } from "vitest";
import { coverLetters, resolveCurrentNotebookId } from "@/lib/notebookBar";

// Task U31a: area 10.1's stand-in cover letters (question C25 still open).
describe("coverLetters", () => {
  test("the first two letters of the name, in capitals", () => {
    expect(coverLetters("Gabapentin")).toBe("GA");
    expect(coverLetters("clinical trials")).toBe("CL");
  });
  test("spaces and punctuation are skipped", () => {
    expect(coverLetters("  (Drug) interactions")).toBe("DR");
    expect(coverLetters("A-b")).toBe("AB");
  });
  test("letters of any script and digits count", () => {
    expect(coverLetters("Ärzte")).toBe("ÄR");
    expect(coverLetters("2026 notes")).toBe("20");
  });
  test("a one-letter name gives one letter; no letters gives ?", () => {
    expect(coverLetters("x")).toBe("X");
    expect(coverLetters("")).toBe("?");
    expect(coverLetters(null)).toBe("?");
    expect(coverLetters("…")).toBe("?");
  });
});

describe("resolveCurrentNotebookId", () => {
  const ids = ["a", "b", "c"];
  test("the chosen notebook, when it exists", () => {
    expect(resolveCurrentNotebookId(ids, "b", "c")).toBe("b");
  });
  test("else the open discussion's notebook", () => {
    expect(resolveCurrentNotebookId(ids, "gone", "c")).toBe("c");
    expect(resolveCurrentNotebookId(ids, null, "c")).toBe("c");
  });
  test("else the first notebook", () => {
    expect(resolveCurrentNotebookId(ids, null, null)).toBe("a");
    expect(resolveCurrentNotebookId(ids, "gone", "gone too")).toBe("a");
  });
  test("no notebooks: none", () => {
    expect(resolveCurrentNotebookId([], "a", "a")).toBeNull();
  });
});
