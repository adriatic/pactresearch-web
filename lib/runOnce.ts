// Task U31p (finding P15-F1): one Run click starts exactly one run.
//
// The page sends, with each Run, the id of the newest run it has in this
// discussion's history (`lastResponseId`, null when it has none). A
// request that repeats the newest saved run's prompt, but does not know
// that run, was sent before that run existed: it is the same Run arriving
// a second time (a request the browser or the network sent again), not a
// new question. /api/execute then answers it with the saved run and does
// not ask the model again. A Run the person starts after seeing the
// answer carries that answer's id, so asking the same prompt again on
// purpose still runs.
//
// No database change: the check reads the newest responses row, which
// the owner may already read.

import type { RichContent } from "@/lib/richContent";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// undefined: the request did not say (an older page); the check is off.
// null: the page has no run in this discussion.
// "invalid": present but not null or an id.
export function parseLastResponseId(
  body: unknown,
): string | null | undefined | "invalid" {
  if (!body || typeof body !== "object" || !("lastResponseId" in body))
    return undefined;
  const value = (body as { lastResponseId: unknown }).lastResponseId;
  if (value === null) return null;
  if (typeof value === "string" && UUID.test(value)) return value;
  return "invalid";
}

// The same document, whatever the key order (jsonb stores keys in its
// own order, so a saved prompt_content does not keep the page's order).
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((out, key) => {
        const item = (value as Record<string, unknown>)[key];
        if (item !== undefined) out[key] = canonical(item);
        return out;
      }, {});
  }
  return value;
}

export function sameContent(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export interface NewestRun {
  id: string;
  prompt_content: unknown;
}

// True when this request is a second arrival of the run `newest`.
export function isRepeatOfNewest(
  lastResponseId: string | null | undefined,
  newest: NewestRun | null,
  promptContent: RichContent,
): boolean {
  if (lastResponseId === undefined || !newest) return false;
  if (newest.id === lastResponseId) return false;
  return sameContent(newest.prompt_content, promptContent);
}
