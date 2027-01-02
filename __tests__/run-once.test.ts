import { describe, expect, test } from "vitest";
import {
  isRepeatOfNewest,
  parseLastResponseId,
  sameContent,
} from "@/lib/runOnce";
import { plainTextToDoc } from "@/lib/richContent";

// Task U31p (finding P15-F1): telling a Run from the same Run's request
// arriving a second time.

const ID_A = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";
const ID_B = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PROMPT = plainTextToDoc("Name one recording Clara Haskil made.");

describe("parseLastResponseId", () => {
  test("absent means the page did not say", () => {
    expect(parseLastResponseId({ discussionId: ID_A })).toBeUndefined();
  });
  test("null and an id are kept", () => {
    expect(parseLastResponseId({ lastResponseId: null })).toBeNull();
    expect(parseLastResponseId({ lastResponseId: ID_A })).toBe(ID_A);
  });
  test("anything else is invalid", () => {
    expect(parseLastResponseId({ lastResponseId: "x" })).toBe("invalid");
    expect(parseLastResponseId({ lastResponseId: 3 })).toBe("invalid");
  });
});

describe("sameContent", () => {
  test("key order does not matter, as jsonb reorders keys", () => {
    expect(
      sameContent(
        { type: "doc", content: [{ type: "paragraph", text: "a" }] },
        { content: [{ text: "a", type: "paragraph" }], type: "doc" },
      ),
    ).toBe(true);
  });
  test("different text or order of paragraphs differs", () => {
    expect(sameContent(plainTextToDoc("a"), plainTextToDoc("b"))).toBe(false);
    expect(sameContent({ content: [1, 2] }, { content: [2, 1] })).toBe(false);
  });
});

describe("isRepeatOfNewest", () => {
  const newest = { id: ID_B, prompt_content: PROMPT };
  test("the same prompt as a newest run the page did not know is a repeat", () => {
    expect(isRepeatOfNewest(ID_A, newest, PROMPT)).toBe(true);
    expect(isRepeatOfNewest(null, newest, PROMPT)).toBe(true);
  });
  test("asking again after seeing the newest run is not a repeat", () => {
    expect(isRepeatOfNewest(ID_B, newest, PROMPT)).toBe(false);
  });
  test("a different prompt, no saved run, or an older page is not a repeat", () => {
    expect(isRepeatOfNewest(ID_A, newest, plainTextToDoc("Other"))).toBe(false);
    expect(isRepeatOfNewest(null, null, PROMPT)).toBe(false);
    expect(isRepeatOfNewest(undefined, newest, PROMPT)).toBe(false);
  });
});
