"use client";

import { useEffect, useState } from "react";
import type { RichContent } from "@/lib/richContent";
import type { ContextChoice } from "@/lib/historyPlan";
import type { PlanSummary } from "./contextSummary";

// Task 71 Stage 2. Asks the server what the next question would send
// (/api/history-plan, the same plan the run uses). Re-asked when the
// discussion, its turns, the choice or the prompt changes -- the prompt
// after a short pause, so typing does not send a request per keystroke.
export function useHistoryPlan(
  discussionId: string | null,
  content: RichContent,
  choice: ContextChoice | undefined,
  historyKey: number,
  enabled = true,
  // Task 81 Stage 2: the provider and tier, so the hint is asked again
  // when the model it plans for changes.
  modelKey = "",
): PlanSummary | null {
  // Task U31k: kept with the discussion it was asked for. Until the next
  // discussion's own plan arrives (400 ms and a request after a switch),
  // none is returned, so the View bar counts from the loaded history
  // instead of showing the last discussion's numbers (seen as "Next Run
  // sends no earlier answers" in a notebook just made from a quick
  // question).
  const [planned, setPlanned] = useState<{
    discussionId: string;
    plan: PlanSummary | null;
  } | null>(null);
  const choiceKey = JSON.stringify(choice ?? null);

  useEffect(() => {
    if (!discussionId || !enabled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/history-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          discussionId,
          promptContent: content,
          context: choice,
        }),
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: PlanSummary | null) =>
          setPlanned({ discussionId, plan: body }),
        )
        .catch(() => {
          // A failed or superseded hint is not worth an error message;
          // the run itself is unaffected.
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // choiceKey stands in for choice; content is compared by identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discussionId, content, choiceKey, historyKey, enabled, modelKey]);

  return discussionId && enabled && planned?.discussionId === discussionId
    ? planned.plan
    : null;
}
