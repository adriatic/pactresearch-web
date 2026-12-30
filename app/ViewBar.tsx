"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { countDocImages } from "@/lib/historyBudget";
import type { ContextChoice } from "@/lib/historyPlan";
import type { RichContent } from "@/lib/richContent";
import { ticksFromAdvice } from "@/lib/contextAdvice";
import { OPEN_KEYS_LABEL } from "@/lib/rejectedKeyWords";
import type { PlanSummary } from "./contextSummary";
import { PointMenu } from "./PointMenu";
import { preview, shortTime } from "./viewLines";

// Task U31d (design part 11, 11-D1 to 11-D3). The View bar: a row of tabs
// between the Composer and the Transcript, drawn like the tabs of Visual
// Studio Code's bottom panel, in pact-web's own colours. Its first tab,
// Context, opens the list of the discussion's earlier answers with a check
// box each: what the NEXT Run sends (Workspace resets it after the Run,
// as Choose... did). The list replaces the line that was under the
// Composer (Choose... and Send all turns) and uses the same plan
// (lib/historyPlan.ts, through /api/history-plan), so the list and the
// Run cannot disagree.
//
// Task U31e (11-D6 to 11-D12): Context is the only tab (11-D8); "check"
// and "uncheck" replace "tick" (11-D7); a line's text, not its check box,
// shows that answer at the top of the Transcript, and the Up and Down
// arrows step through the lines, Home and End go to the first and the
// newest (11-D11, U31e-D5); while a Run is going the whole
// bar is greyed and inert (11-D6). There is no Run button here (11-D12).
//
// Task U31i (11-D13): the Continue and "Ask about this answer only"
// buttons under each answer in the Transcript are gone. Their work starts
// here: right-clicking an Answer line, or the Menu key or Shift-F10 on a
// focused one, opens a small menu with "Continue from this answer" and
// "Ask about this answer only". Like the rest of the bar it is off while
// a Run is going (11-D6): the menu closes and does not open. A touch
// screen has no right button, and Safari on the iPad raises no context
// menu event for a finger, so holding a finger on a line for half a
// second opens the same menu there (the tap that ends it does not also
// show the answer).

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

const KEY_CODE = /^(missing|unreadable)_[a-z]+_key$|_rejected_key$/;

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
  shownId,
  onShowTurn,
  onContinueFrom,
  onAskAboutOnly,
  editOpen = false,
  onEditOpenChange,
  editLocked = false,
  editPanel,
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
  // A Run is in flight: the whole bar is greyed and inert until it ends.
  runDisabled: boolean;
  // The line whose answer the Transcript last showed (11-D11): a click
  // here, or the newest answer after a Run (U31e-D1, Workspace).
  shownId: string | null;
  // Scroll the Transcript so this answer's prompt is at the top, and mark
  // its line as the one shown.
  onShowTurn: (turnId: string) => void;
  // Task U31i (11-D13), the Answer line's menu. Continue from this answer:
  // clear the Composer and put the answer's closing question there as
  // grey hint text. Ask about this answer only: the same, with only this
  // line checked for the next Run.
  onContinueFrom: (turn: ContextTurn) => void;
  onAskAboutOnly: (turn: ContextTurn) => void;
  // Task U31o (design 11.9, 11-D14): the second tab, Edit, and its view
  // (app/EditView.tsx). One of Context and Edit is open at a time, or
  // neither. editLocked: a Run is going anywhere in pact-web, so the
  // Edit tab is greyed (11-D6; Context follows this tab's own Run).
  editOpen?: boolean;
  onEditOpenChange?: (open: boolean) => void;
  editLocked?: boolean;
  editPanel?: ReactNode;
}) {
  const contextTab = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<AdviceError | null>(null);
  const [errorFor, setErrorFor] = useState(discussionId);
  if (errorFor !== discussionId) {
    setErrorFor(discussionId);
    setError(null);
  }
  const showButtons = useRef(new Map<string, HTMLButtonElement>());

  // Task U31i (11-D13): the Answer line whose menu is open, where, and
  // whether the keyboard opened it. Closed when a Run starts (11-D6) and
  // when another discussion opens.
  const [lineMenu, setLineMenu] = useState<{
    turnId: string;
    at: { x: number; y: number };
    fromKeyboard: boolean;
  } | null>(null);
  const [menuFor, setMenuFor] = useState(discussionId);
  if (lineMenu && (runDisabled || menuFor !== discussionId)) {
    setLineMenu(null);
  }
  if (menuFor !== discussionId) setMenuFor(discussionId);
  // Task U31i: the long press on a touch screen.
  const LONG_PRESS_MS = 500;
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);
  function cancelPress() {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
    pressStart.current = null;
  }
  useEffect(() => cancelPress, []);
  const menuTurn = lineMenu
    ? turns.find((t) => t.id === lineMenu.turnId)
    : undefined;

  function openLineMenu(turnId: string, at: { x: number; y: number } | null) {
    if (runDisabled) return;
    if (at) {
      setLineMenu({ turnId, at, fromKeyboard: false });
      return;
    }
    // From the keyboard: under the line's text, at its left.
    const rect = showButtons.current.get(turnId)?.getBoundingClientRect();
    setLineMenu({
      turnId,
      at: rect ? { x: rect.left, y: rect.bottom } : { x: 0, y: 0 },
      fromKeyboard: true,
    });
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

  // Task U31g (U31f-D1 b): the marked line is kept in sight inside the
  // Context view's own scrolling list -- after a Run marks the newest
  // answer, and whenever the view opens with a line marked. Only the list
  // scrolls, never the page; a line already in sight does not move it.
  useEffect(() => {
    if (!open || !shownId) return;
    const row = showButtons.current.get(shownId)?.closest("li");
    const list = row?.closest<HTMLElement>("[data-context-list]");
    if (!row || !list) return;
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (r.top < l.top) list.scrollTop -= l.top - r.top;
    else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
  }, [open, shownId, turns.length]);

  function show(turnId: string) {
    onShowTurn(turnId);
  }

  // Up and Down move to the previous or next line and show its answer;
  // Home and End to the first and the newest (U31e-D5).
  const STEP: Record<string, (index: number) => number> = {
    ArrowDown: (i) => i + 1,
    ArrowUp: (i) => i - 1,
    Home: () => 0,
    End: () => turns.length - 1,
  };
  function onRowKeyDown(event: KeyboardEvent<HTMLLIElement>, index: number) {
    // Task U31i (11-D13): the Menu key, or Shift-F10, opens the line's
    // menu, as they open a context menu elsewhere.
    if (
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ) {
      event.preventDefault();
      openLineMenu(turns[index].id, null);
      return;
    }
    const step = STEP[event.key];
    if (!step) return;
    const next = step(index);
    event.preventDefault();
    if (next < 0 || next >= turns.length) return;
    const id = turns[next].id;
    showButtons.current.get(id)?.focus();
    show(id);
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
    <div
      data-view-bar-region
      className={runDisabled ? "view-region view-region-locked" : "view-region"}
      data-run-locked={runDisabled ? "true" : undefined}
      aria-disabled={runDisabled || undefined}
      inert={runDisabled}
    >
      <div className="view-bar" data-view-bar>
        <div
          role="tablist"
          aria-label="Views"
          className="view-tabs"
          // Task U31o: with two tabs, the tab row is one Tab stop; Left and
          // Right (Home, End) move between Context and Edit, as in any
          // tab row.
          onKeyDown={(event) => {
            const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
            if (!keys.includes(event.key)) return;
            const tabs = [
              ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="tab"]:not(:disabled)',
              ),
            ];
            const at = tabs.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (at === -1 || tabs.length < 2) return;
            event.preventDefault();
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? tabs.length - 1
                  : (at + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
                    tabs.length;
            tabs[next].focus();
          }}
        >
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
            tabIndex={editOpen ? -1 : 0}
            disabled={runDisabled}
            onClick={() => onOpenChange(!open)}
          >
            Context
          </button>
          {onEditOpenChange && (
            <button
              type="button"
              role="tab"
              id="view-tab-edit"
              aria-selected={editOpen}
              aria-expanded={editOpen}
              aria-controls="view-panel-edit"
              className="view-tab"
              data-view-tab="edit"
              tabIndex={editOpen ? 0 : -1}
              disabled={runDisabled || editLocked}
              title={
                editLocked && !runDisabled
                  ? "Wait until the Run ends"
                  : undefined
              }
              onClick={() => onEditOpenChange(!editOpen)}
            >
              Edit
            </button>
          )}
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
      {editOpen && editPanel}
      {open && !editOpen && (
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
                  ? " · the oldest checked answer is left out to fit the size limit"
                  : ` · the ${plan.leftOutByCap} oldest checked answers are left out to fit the size limit`
                : ""}
            </p>
            <div className="context-panel-actions">
              <button
                type="button"
                disabled={runDisabled || turns.length === 0}
                onClick={() => setChoice(new Set(allIds), new Set())}
              >
                Check all
              </button>
              <button
                type="button"
                disabled={runDisabled || turns.length === 0}
                onClick={() => setChoice(new Set(), picturesOff)}
              >
                Uncheck all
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
                ? "The LLM found no earlier answer that matters for this prompt, so none is checked."
                : `The LLM suggests ${count(shownAdvice.suggested, "earlier answer", "earlier answers")}, checked below with its reason.`}{" "}
              Keep or change the checks before Run.
              {shownAdvice.unknown > 0 &&
                ` Its reply also named ${count(shownAdvice.unknown, "answer", "answers")} not in the list; ignored.`}
              {shownAdvice.notOffered > 0 &&
                ` The ${shownAdvice.notOffered} oldest answers were not offered to it and keep their checks.`}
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
                const shown = shownId === turn.id;
                return (
                  <li
                    key={turn.id}
                    className="context-row"
                    data-context-turn={index + 1}
                    data-turn-id={turn.id}
                    data-ticked={on ? "true" : "false"}
                    data-suggested={why !== undefined ? "true" : undefined}
                    data-shown={shown ? "true" : undefined}
                    onKeyDown={(event) => onRowKeyDown(event, index)}
                    onPointerDown={(event) => {
                      longPressed.current = false;
                      if (event.pointerType !== "touch" || runDisabled) return;
                      cancelPress();
                      const at = { x: event.clientX, y: event.clientY };
                      pressStart.current = at;
                      pressTimer.current = window.setTimeout(() => {
                        pressTimer.current = null;
                        longPressed.current = true;
                        openLineMenu(turn.id, at);
                      }, LONG_PRESS_MS);
                    }}
                    onPointerMove={(event) => {
                      const start = pressStart.current;
                      if (
                        start &&
                        Math.hypot(
                          event.clientX - start.x,
                          event.clientY - start.y,
                        ) > 10
                      ) {
                        cancelPress();
                      }
                    }}
                    onPointerUp={cancelPress}
                    onPointerCancel={cancelPress}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      // A contextmenu the keyboard raised (Windows) comes
                      // at 0,0: place it as the keyboard's own.
                      const fromKeyboard =
                        event.clientX === 0 && event.clientY === 0;
                      openLineMenu(
                        turn.id,
                        fromKeyboard
                          ? null
                          : { x: event.clientX, y: event.clientY },
                      );
                    }}
                    data-menu-open={
                      lineMenu?.turnId === turn.id ? "true" : undefined
                    }
                  >
                    <div className="context-row-main">
                      <input
                        type="checkbox"
                        data-context-check
                        aria-label={`Send answer ${index + 1} with the next Run`}
                        title={
                          on
                            ? "Checked: goes with the next Run. Uncheck to leave it out."
                            : "Unchecked: left out of the next Run. Check to send it."
                        }
                        checked={on}
                        disabled={runDisabled}
                        onChange={() =>
                          setChoice(toggle(ticked, turn.id), picturesOff)
                        }
                      />
                      <button
                        type="button"
                        className="context-row-show"
                        data-context-show
                        aria-current={shown ? "true" : undefined}
                        title={`Show this answer in the Transcript: ${turn.prompt_text}`}
                        disabled={runDisabled}
                        ref={(el) => {
                          if (el) showButtons.current.set(turn.id, el);
                          else showButtons.current.delete(turn.id);
                        }}
                        onClick={() => {
                          // The tap that ends a long press opened the menu;
                          // it does not also show the answer.
                          if (longPressed.current) {
                            longPressed.current = false;
                            return;
                          }
                          show(turn.id);
                        }}
                      >
                        <span className="context-row-number">{index + 1}</span>
                        <span className="context-row-prompt">
                          {preview(turn.prompt_text)}
                        </span>
                        <time
                          className="context-row-time"
                          dateTime={turn.created_at}
                        >
                          {shortTime(turn.created_at)}
                        </time>
                      </button>
                    </div>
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
      {lineMenu && menuTurn && (
        <PointMenu
          label={`Answer ${turns.indexOf(menuTurn) + 1}`}
          at={lineMenu.at}
          focusFirst={lineMenu.fromKeyboard}
          anchor={() =>
            showButtons.current.get(menuTurn.id)?.closest("li") ?? null
          }
          onClose={(restoreFocus) => {
            setLineMenu(null);
            if (restoreFocus) showButtons.current.get(menuTurn.id)?.focus();
          }}
          items={[
            {
              label: "Continue from this answer",
              icon: "continue",
              onSelect: () => onContinueFrom(menuTurn),
            },
            {
              label: "Ask about this answer only",
              icon: "ask-one",
              onSelect: () => onAskAboutOnly(menuTurn),
            },
          ]}
        />
      )}
    </div>
  );
}
