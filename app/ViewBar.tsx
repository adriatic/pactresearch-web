"use client";

import { useRef, useState } from "react";
import { countDocImages } from "@/lib/historyBudget";
import type { ContextChoice } from "@/lib/historyPlan";
import type { RichContent } from "@/lib/richContent";
import { ticksFromAdvice } from "@/lib/contextAdvice";
import { OPEN_KEYS_LABEL } from "@/lib/rejectedKeyWords";
import type { PlanSummary } from "./contextSummary";

// Task U31d (design part 11, 11-D1 to 11-D3). The View bar: a row of tabs
// between the Composer and the Transcript, drawn like the tabs of Visual
// Studio Code's bottom panel, in pact-web's own colours. Its first tab,
// Context, opens the list of the discussion's earlier answers with a tick
// box each: what the NEXT Run sends (Workspace resets it after the Run,
// as Choose... did). The list replaces the line that was under the
// Composer (Choose... and Send all turns) and uses the same plan
// (lib/historyPlan.ts, through /api/history-plan), so the list and the
// Run cannot disagree. The other two tabs are placeholders until their
// views are designed.

export interface ContextTurn {
  id: string;
  prompt_text: string;
  prompt_content: RichContent | null;
  response: string | null;
  created_at: string;
}

export interface ContextAdvice {
  discussionId: string;
  // Why, by turn id, for each answer the LLM suggests.
  why: Record<string, string>;
  suggested: number;
  offered: number;
  unknown: number;
  notOffered: number;
}

export interface AdviceError {
  message: string;
  keyProblem: boolean;
}

export const PLACEHOLDER_TABS = ["View 2", "View 3"] as const;

const KEY_CODE = /^(missing|unreadable)_[a-z]+_key$|_rejected_key$/;

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// "3 of 5 earlier answers", "all 5 earlier answers", "no earlier answers".
export function nextRunWords(sent: number, total: number): string {
  if (total === 0) return "no earlier answers (there are none yet)";
  if (sent === 0)
    return `none of ${count(total, "earlier answer", "earlier answers")}`;
  if (sent === total)
    return total === 1
      ? "the 1 earlier answer"
      : `all ${total} earlier answers`;
  return `${sent} of ${count(total, "earlier answer", "earlier answers")}`;
}

function shortTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function ViewBar({
  open,
  onOpenChange,
  turns,
  choice,
  onChoiceChange,
  plan,
  discussionId,
  promptText,
  advice,
  onAdvice,
  onOpenKeys,
  runDisabled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Completed earlier answers, oldest first.
  turns: ContextTurn[];
  choice: ContextChoice | undefined;
  onChoiceChange: (choice: ContextChoice | undefined) => void;
  plan: PlanSummary | null;
  discussionId: string | null;
  // The Composer's text, for Ask the LLM; empty turns the button off.
  promptText: string;
  advice: ContextAdvice | null;
  onAdvice: (advice: ContextAdvice | null) => void;
  onOpenKeys: () => void;
  // A Run is in flight: the ticks belong to it until it ends.
  runDisabled: boolean;
}) {
  const contextTab = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<AdviceError | null>(null);
  const [errorFor, setErrorFor] = useState(discussionId);
  if (errorFor !== discussionId) {
    setErrorFor(discussionId);
    setError(null);
  }

  const allIds = turns.map((t) => t.id);
  const ticked = new Set(choice?.turnIds ?? allIds);
  const picturesOff = new Set(choice?.picturesOff ?? []);
  const sentIds = plan ? new Set(plan.turnIdsSent) : null;
  const sent = plan ? plan.turnsSent : ticked.size;
  const total = plan ? plan.totalTurns : turns.length;
  const summary = `Next Run sends ${nextRunWords(sent, total)}`;

  function setChoice(nextTicked: Set<string>, nextPicturesOff: Set<string>) {
    const off = [...nextPicturesOff].filter((id) => nextTicked.has(id));
    if (nextTicked.size === allIds.length && off.length === 0) {
      onChoiceChange(undefined);
    } else {
      onChoiceChange({
        turnIds: allIds.filter((id) => nextTicked.has(id)),
        picturesOff: off,
      });
    }
  }

  function toggle(set: Set<string>, id: string): Set<string> {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }

  async function askTheLlm() {
    if (!discussionId) return;
    setAsking(true);
    setError(null);
    try {
      const response = await fetch("/api/context-advice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ discussionId, prompt: promptText }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        suggestions?: { turnId: string; why: string }[];
        offered?: string[];
        unknown?: number;
        notOffered?: number;
      };
      if (!response.ok || !body.suggestions || !body.offered) {
        setError({
          message: body.error ?? "The LLM could not be asked. Try again.",
          keyProblem: typeof body.code === "string" && KEY_CODE.test(body.code),
        });
        return;
      }
      const why: Record<string, string> = {};
      for (const s of body.suggestions) why[s.turnId] = s.why;
      const nextTicked = new Set(
        ticksFromAdvice(
          allIds,
          body.offered,
          body.suggestions.map((s) => s.turnId),
          ticked,
        ),
      );
      setChoice(nextTicked, picturesOff);
      onAdvice({
        discussionId,
        why,
        suggested: body.suggestions.length,
        offered: body.offered.length,
        unknown: body.unknown ?? 0,
        notOffered: body.notOffered ?? 0,
      });
    } catch {
      setError({
        message: "The LLM could not be asked. Try again.",
        keyProblem: false,
      });
    } finally {
      setAsking(false);
    }
  }

  const promptEmpty = promptText.trim().length === 0;
  const askDisabled =
    asking || runDisabled || promptEmpty || turns.length === 0;
  const askTitle = promptEmpty
    ? "Type the new prompt in the Composer first"
    : turns.length === 0
      ? "There are no earlier answers yet"
      : "Ask the chosen LLM which earlier answers matter for this prompt";

  const shownAdvice =
    advice && advice.discussionId === discussionId ? advice : null;

  return (
    <div data-view-bar-region className="view-region">
      <div className="view-bar" data-view-bar>
        <div role="tablist" aria-label="Views" className="view-tabs">
          <button
            ref={contextTab}
            type="button"
            role="tab"
            id="view-tab-context"
            aria-selected={open}
            aria-expanded={open}
            aria-controls="view-panel-context"
            className="view-tab"
            data-view-tab="context"
            onClick={() => onOpenChange(!open)}
          >
            Context
          </button>
          {PLACEHOLDER_TABS.map((caption) => (
            <button
              key={caption}
              type="button"
              role="tab"
              aria-selected={false}
              aria-disabled
              disabled
              className="view-tab"
              data-view-tab="placeholder"
              title="Not designed yet"
            >
              {caption}
            </button>
          ))}
        </div>
        <span
          className="view-bar-summary"
          data-context-next
          title={
            plan
              ? `Size: ${plan.sizeWord} (about ${plan.roughSize} tokens)`
              : undefined
          }
        >
          {choice ? "Your choice. " : ""}
          {summary}
        </span>
      </div>
      {open && (
        <div
          role="tabpanel"
          id="view-panel-context"
          aria-labelledby="view-tab-context"
          className="context-panel"
          data-context-panel
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onOpenChange(false);
              contextTab.current?.focus();
            }
          }}
        >
          <div className="context-panel-head">
            <p className="context-panel-line" data-context-line>
              {summary}
              {plan && plan.picturesInHistory > 0
                ? plan.picturesSent < plan.picturesInHistory
                  ? ` · ${plan.picturesSent} of ${count(plan.picturesInHistory, "picture", "pictures")}`
                  : ` · ${count(plan.picturesSent, "picture", "pictures")}`
                : ""}
              {plan
                ? ` · size: ${plan.sizeWord} (about ${plan.roughSize})`
                : ""}
              {plan && plan.leftOutByCap > 0
                ? plan.leftOutByCap === 1
                  ? " · the oldest ticked answer is left out to fit the size limit"
                  : ` · the ${plan.leftOutByCap} oldest ticked answers are left out to fit the size limit`
                : ""}
            </p>
            <div className="context-panel-actions">
              <button
                type="button"
                disabled={runDisabled || turns.length === 0}
                onClick={() => setChoice(new Set(allIds), new Set())}
              >
                Tick all
              </button>
              <button
                type="button"
                disabled={runDisabled || turns.length === 0}
                onClick={() => setChoice(new Set(), picturesOff)}
              >
                Untick all
              </button>
              <button
                type="button"
                data-ask-llm
                disabled={askDisabled}
                title={askTitle}
                onClick={() => void askTheLlm()}
              >
                {asking ? "Asking…" : "Ask the LLM"}
              </button>
            </div>
          </div>
          {error && (
            <div className="context-panel-error" data-advice-error>
              <p role="alert">{error.message}</p>
              {error.keyProblem && (
                <button type="button" onClick={onOpenKeys}>
                  {OPEN_KEYS_LABEL}
                </button>
              )}
            </div>
          )}
          {shownAdvice && (
            <p className="context-panel-advice" data-advice-line role="status">
              {shownAdvice.suggested === 0
                ? "The LLM found no earlier answer that matters for this prompt, so none is ticked."
                : `The LLM suggests ${count(shownAdvice.suggested, "earlier answer", "earlier answers")}, ticked below with its reason.`}{" "}
              Keep or change the ticks before Run.
              {shownAdvice.unknown > 0 &&
                ` Its reply also named ${count(shownAdvice.unknown, "answer", "answers")} not in the list; ignored.`}
              {shownAdvice.notOffered > 0 &&
                ` The ${shownAdvice.notOffered} oldest answers were not offered to it and keep their ticks.`}
            </p>
          )}
          {turns.length === 0 ? (
            <p className="context-panel-empty">
              No earlier answers yet. The first Run sends only the prompt.
            </p>
          ) : (
            <ol className="context-list" data-context-list>
              {turns.map((turn, index) => {
                const on = ticked.has(turn.id);
                const pictures = countDocImages(turn.prompt_content);
                const why = shownAdvice?.why[turn.id];
                const cappedOut =
                  on && sentIds !== null && !sentIds.has(turn.id);
                return (
                  <li
                    key={turn.id}
                    className="context-row"
                    data-context-turn={index + 1}
                    data-turn-id={turn.id}
                    data-ticked={on ? "true" : "false"}
                    data-suggested={why !== undefined ? "true" : undefined}
                  >
                    <label className="context-row-main">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={runDisabled}
                        onChange={() =>
                          setChoice(toggle(ticked, turn.id), picturesOff)
                        }
                      />
                      <span className="context-row-number">{index + 1}</span>
                      <span
                        className="context-row-prompt"
                        title={turn.prompt_text}
                      >
                        {preview(turn.prompt_text)}
                      </span>
                      <time
                        className="context-row-time"
                        dateTime={turn.created_at}
                      >
                        {shortTime(turn.created_at)}
                      </time>
                    </label>
                    {why !== undefined && (
                      <p className="context-row-why" data-advice-why>
                        <span className="context-row-badge">LLM</span>
                        {why || "suggested"}
                      </p>
                    )}
                    {cappedOut && (
                      <p className="context-row-note" data-capped-out>
                        Left out of the next Run to fit the model&apos;s size
                        limit.
                      </p>
                    )}
                    {pictures > 0 && (
                      <label className="context-row-pictures">
                        <input
                          type="checkbox"
                          disabled={!on || runDisabled}
                          checked={on && !picturesOff.has(turn.id)}
                          onChange={() =>
                            setChoice(ticked, toggle(picturesOff, turn.id))
                          }
                        />
                        send its{" "}
                        {pictures === 1 ? "picture" : `${pictures} pictures`}
                      </label>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
