import { describe, expect, test } from "vitest";
import {
  coverLetters,
  resolveCurrentNotebookId,
  sortForNotebookBar,
} from "@/lib/notebookBar";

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

// Task U31b, U31a-D3: alphabetical, ignoring letter case.
describe("sortForNotebookBar", () => {
  const nb = (id: string, name: string | null) => ({ id, name });
  test("alphabetical by name, ignoring letter case", () => {
    const sorted = sortForNotebookBar([
      nb("1", "Research"),
      nb("2", "beta blockers"),
      nb("3", "Clinical Trials"),
      nb("4", "Aspirin"),
    ]);
    expect(sorted.map((n) => n.name)).toEqual([
      "Aspirin",
      "beta blockers",
      "Clinical Trials",
      "Research",
    ]);
  });
  test("a notebook with no name sorts as Untitled notebook", () => {
    const sorted = sortForNotebookBar([
      nb("1", "Zeta"),
      nb("2", null),
      nb("3", "Alpha"),
    ]);
    expect(sorted.map((n) => n.id)).toEqual(["3", "2", "1"]);
  });
  test("equal names keep a stable order by id, and the input is not changed", () => {
    const input = [nb("b", "Same"), nb("a", "same")];
    expect(sortForNotebookBar(input).map((n) => n.id)).toEqual(["a", "b"]);
    expect(input.map((n) => n.id)).toEqual(["b", "a"]);
  });
});
