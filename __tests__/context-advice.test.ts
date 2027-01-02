import { describe, expect, it } from "vitest";
import {
  ADVICE_INSTRUCTION,
  ADVICE_MAX_LINES,
  buildAdviceRequest,
  parseAdviceReply,
  ticksFromAdvice,
} from "@/lib/contextAdvice";

// Task U31d (design part 11, 11-D3): "Ask the LLM", the request and the
// reading of its reply.

const turn = (id: string, prompt: string, response: string) => ({
  id,
  prompt_text: prompt,
  response,
});

const GABAPENTIN = [
  turn(
    "a",
    "Describe Gabapentin function",
    "## Gabapentin\n\nGabapentin is an anticonvulsant " + "x".repeat(3000),
  ),
  turn(
    "b",
    "Give me weather prognosis for tomorrow",
    "Tomorrow will be sunny " + "y".repeat(3000),
  ),
  turn(
    "c",
    "When is Mary's birthday",
    "I do not know Mary's birthday. " + "z".repeat(3000),
  ),
];

describe("buildAdviceRequest", () => {
  it("sends the prompt and one short line per earlier answer, numbered oldest first", () => {
    const request = buildAdviceRequest(
      "Interaction between Gabapentin and antidepressants?",
      GABAPENTIN,
    );
    expect(request.numbers).toEqual(["a", "b", "c"]);
    expect(request.notOffered).toBe(0);
    const lines = request.text.split("\n");
    expect(lines[0]).toBe("New question:");
    expect(lines[1]).toBe(
      "Interaction between Gabapentin and antidepressants?",
    );
    expect(lines[4]).toMatch(
      /^\[1\] Question: Describe Gabapentin function \| Answer begins: Gabapentin Gabapentin is an anticonvulsant x+…$/,
    );
    expect(lines[5]).toMatch(/^\[2\] Question: Give me weather/);
    expect(lines[6]).toMatch(/^\[3\] Question: When is Mary's birthday/);
    // Small: each line is cut, whatever the answer's length.
    for (const line of lines.slice(4)) expect(line.length).toBeLessThan(320);
    expect(request.text.length).toBeLessThan(1000);
    expect(ADVICE_INSTRUCTION.length).toBeLessThan(1200);
  });

  it("cuts a long prompt and offers at most the newest lines", () => {
    const many = Array.from({ length: ADVICE_MAX_LINES + 5 }, (_, i) =>
      turn(`t${i}`, `Question ${i}`, `Answer ${i}`),
    );
    const request = buildAdviceRequest("q".repeat(5000), many);
    expect(request.numbers).toHaveLength(ADVICE_MAX_LINES);
    expect(request.numbers[0]).toBe("t5");
    expect(request.notOffered).toBe(5);
    expect(request.text.split("\n")[1]).toHaveLength(1000);
  });
});

describe("parseAdviceReply", () => {
  const numbers = ["a", "b", "c"];

  it("reads the suggested answers with their reasons", () => {
    expect(
      parseAdviceReply(
        '{"relevant":[{"n":1,"why":"Defines **Gabapentin**, needed for interactions"}]}',
        numbers,
      ),
    ).toEqual({
      suggestions: [
        { turnId: "a", why: "Defines Gabapentin , needed for interactions" },
      ],
      unknown: 0,
    });
  });

  it("accepts JSON inside a code fence or with words around it", () => {
    const reply =
      'Here you are:\n```json\n{"relevant":[{"n":"3","why":"x"},{"n":1,"why":"y"}]}\n```';
    expect(parseAdviceReply(reply, numbers)?.suggestions).toEqual([
      { turnId: "c", why: "x" },
      { turnId: "a", why: "y" },
    ]);
  });

  it("a reply that names no answer suggests none", () => {
    expect(parseAdviceReply('{"relevant":[]}', numbers)).toEqual({
      suggestions: [],
      unknown: 0,
    });
  });

  it("ignores and counts numbers that stand for no answer, and repeats", () => {
    expect(
      parseAdviceReply(
        '{"relevant":[{"n":7,"why":"?"},{"n":0},{"n":2.5},{"n":2,"why":"b"},{"n":2,"why":"again"},{"why":"no n"}]}',
        numbers,
      ),
    ).toEqual({ suggestions: [{ turnId: "b", why: "b" }], unknown: 4 });
  });

  it("returns null for a reply that is not the JSON asked for", () => {
    expect(parseAdviceReply("Answers 1 and 2 matter.", numbers)).toBeNull();
    expect(parseAdviceReply("{not json}", numbers)).toBeNull();
    expect(parseAdviceReply('{"answers":[1]}', numbers)).toBeNull();
  });

  it("cuts a long reason", () => {
    const why = "w".repeat(500);
    const result = parseAdviceReply(
      JSON.stringify({ relevant: [{ n: 1, why }] }),
      numbers,
    );
    expect(result!.suggestions[0].why.length).toBe(100);
  });
});

describe("ticksFromAdvice", () => {
  it("ticks the suggested answers and keeps the tick of those not offered", () => {
    expect(
      ticksFromAdvice(
        ["old", "a", "b", "c"],
        ["a", "b", "c"],
        ["c"],
        new Set(["old", "a", "b", "c"]),
      ),
    ).toEqual(["old", "c"]);
    expect(ticksFromAdvice(["a", "b"], ["a", "b"], [], new Set(["a"]))).toEqual(
      [],
    );
  });
});
