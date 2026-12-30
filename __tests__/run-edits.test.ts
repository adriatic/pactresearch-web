import { describe, expect, it } from "vitest";
import {
  NO_EDITS,
  afterDelete,
  afterRedo,
  afterUndo,
  restoreRow,
  restoreTimeMs,
  runTimeMs,
  withRunRemoved,
  withRunRestored,
  type DeletedRun,
  type StoredRun,
} from "@/lib/runEdits";

// Task U31o (design 11.9, the Edit tab): deleting one run and bringing it
// back with Undo, as pure functions.

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const DISCUSSION = "11111111-1111-4111-8111-111111111111";

function run(n: number, extra: Partial<StoredRun> = {}): StoredRun {
  return {
    id: ID(n),
    discussion_id: DISCUSSION,
    user_id: "someone-else",
    parent_id: null,
    prompt_text: `Prompt ${n}`,
    prompt_content: { type: "doc", content: [] },
    response: `Answer ${n}`,
    model: "claude",
    resolved_model: "claude-e2e-mock",
    cell_type: "assistant",
    image_path: null,
    image_mime_type: null,
    created_at: new Date(Date.UTC(2026, 11, 30, 9, n)).toISOString(),
    ...extra,
  };
}

const deleted = (n: number, timeMs = 0): DeletedRun => ({
  run: run(n),
  timeMs,
});

describe("withRunRemoved and withRunRestored", () => {
  it("a removed run comes back in its own place, by its time", () => {
    const history = [run(1), run(2), run(3), run(4)];
    const without = withRunRemoved(history, ID(3));
    expect(without.map((r) => r.id)).toEqual([ID(1), ID(2), ID(4)]);
    expect(withRunRestored(without, run(3)).map((r) => r.id)).toEqual(
      history.map((r) => r.id),
    );
  });

  it("the first and the last come back first and last", () => {
    const history = [run(1), run(2), run(3)];
    expect(
      withRunRestored(withRunRemoved(history, ID(1)), run(1)).map((r) => r.id),
    ).toEqual([ID(1), ID(2), ID(3)]);
    expect(
      withRunRestored(withRunRemoved(history, ID(3)), run(3)).map((r) => r.id),
    ).toEqual([ID(1), ID(2), ID(3)]);
  });

  it("a run already there is not added twice", () => {
    const history = [run(1), run(2)];
    expect(withRunRestored(history, run(2))).toBe(history);
  });
});

describe("Undo and Redo stacks", () => {
  it("undo goes back in order, several steps deep, and redo goes forward again", () => {
    let s = afterDelete(NO_EDITS, deleted(1));
    s = afterDelete(s, deleted(2));
    s = afterDelete(s, deleted(3));
    expect(s.undo.map((d) => d.run.id)).toEqual([ID(1), ID(2), ID(3)]);
    // Undo brings back 3, then 2.
    s = afterUndo(s);
    expect(s.redo.at(-1)!.run.id).toBe(ID(3));
    s = afterUndo(s);
    expect(s.undo.map((d) => d.run.id)).toEqual([ID(1)]);
    expect(s.redo.map((d) => d.run.id)).toEqual([ID(3), ID(2)]);
    // Redo deletes 2 again first, then 3.
    s = afterRedo(s, deleted(2, 50));
    expect(s.undo.map((d) => d.run.id)).toEqual([ID(1), ID(2)]);
    expect(s.undo.at(-1)!.timeMs).toBe(50);
    s = afterRedo(s, deleted(3));
    expect(s.redo).toEqual([]);
    expect(s.undo.map((d) => d.run.id)).toEqual([ID(1), ID(2), ID(3)]);
  });

  it("a new delete clears Redo", () => {
    let s = afterDelete(NO_EDITS, deleted(1));
    s = afterUndo(s);
    expect(s.redo).toHaveLength(1);
    s = afterDelete(s, deleted(2));
    expect(s.redo).toEqual([]);
  });

  it("nothing to undo or redo changes nothing", () => {
    expect(afterUndo(NO_EDITS)).toBe(NO_EDITS);
    expect(afterRedo(NO_EDITS, deleted(1))).toBe(NO_EDITS);
  });
});

describe("restoreRow", () => {
  it("keeps every column, the same id and time, and the signed-in user", () => {
    const original = run(2, {
      image_path: "user/discussion/picture.png",
      image_mime_type: "image/png",
    });
    const row = restoreRow(JSON.parse(JSON.stringify(original)), "me");
    expect(row).toEqual({ ...original, user_id: "me" });
  });

  it("drops columns that are not the table's", () => {
    const row = restoreRow({ ...run(1), turns_left_out: 2, extra: "x" }, "me");
    expect(row).not.toHaveProperty("turns_left_out");
    expect(row).not.toHaveProperty("extra");
  });

  it("refuses what is not a stored run", () => {
    expect(restoreRow(null, "me")).toBeNull();
    expect(restoreRow({ ...run(1), id: "not-a-uuid" }, "me")).toBeNull();
    expect(restoreRow({ ...run(1), created_at: "yesterday" }, "me")).toBeNull();
    expect(restoreRow({ ...run(1), prompt_text: 3 }, "me")).toBeNull();
  });

  it("takes back only a positive time", () => {
    expect(restoreTimeMs(1234.4)).toBe(1234);
    expect(restoreTimeMs(-5)).toBe(0);
    expect(restoreTimeMs("100")).toBe(0);
  });
});

describe("runTimeMs", () => {
  const at = (minute: number, second = 0) =>
    new Date(Date.UTC(2026, 11, 30, 9, minute, second)).toISOString();
  const timings = [
    { created_at: at(1, 20), total_ms: 1200 },
    { created_at: at(3, 10), total_ms: 3400 },
  ];

  it("is the first timing written after the run started, before the next run", () => {
    expect(runTimeMs(run(1), "copied", timings, at(3))).toBe(1200);
    expect(runTimeMs(run(3), "copied", timings, null)).toBe(3400);
  });

  it("is none when no timing falls before the next run, or for a copied answer", () => {
    expect(runTimeMs(run(2), "copied", timings, at(3))).toBe(0);
    expect(
      runTimeMs(run(1, { cell_type: "copied" }), "copied", timings, at(3)),
    ).toBe(0);
  });
});
