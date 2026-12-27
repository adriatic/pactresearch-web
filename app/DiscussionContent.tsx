"use client";

import {
  FROM_QUICK_QUESTIONS_CELL_TYPE,
  FROM_QUICK_QUESTIONS_NOTE,
} from "@/lib/quickQuestions";
import type { PastResponse } from "./useDiscussionExecution";
import { MarkdownResponse } from "./MarkdownResponse";
import { responseLlmLabel } from "@/lib/llmProviders";
import { PromptContent, simpleTextOf } from "./PromptContent";
import { EmptyStateHint } from "./EmptyStateHint";

// The scrolling middle region of the fixed layout: the active
// discussion's history, the live-streaming response, and the last run's
// raw result — everything from the old ExecuteTester except the composer,
// which now lives separately (Composer.tsx) in its own fixed position.
// Purely a rendering split for layout purposes; none of this content or
// its underlying state changed.
//
// The active discussion's NAME is deliberately not rendered here (task
// 38). It used to lead this region as "Discussion: <name>", but task 37
// added ComposerHeader directly above the composer, which shows the same
// name — so it appeared twice on screen. ComposerHeader is now the single
// source of truth for it, and is the better home: it's fixed, whereas
// this region scrolls, so the name here would scroll out of view anyway.
// Persistence audit finding E's own reasoning (never show a raw uuid as
// identifying text, even transiently) moved with it — see ComposerHeader.
//
// The hint below for no discussion open is kept, despite ComposerHeader
// also covering that state, because it carries the extra guidance (how to
// get a discussion, Task 91's EmptyStateHint) that belongs in the empty
// content area rather than in a one-line status row.

// Task 42 Part C. Colocated in this component's own JS chunk rather than
// app/globals.css, for the reason Composer.tsx records at length: a
// preview build on the task 37 branch once shipped correct JS alongside a
// STALE compiled globals.css, silently dropping that component's only
// visible rule. This indicator has the same property -- the animation IS
// the feature, so a dropped stylesheet would leave a static glyph and no
// signal that anything is happening. Keeping it here keeps it off the
// build-cache path entirely.
//
// prefers-reduced-motion is honoured: the star stops rotating and the
// whole thing degrades to a static glyph plus its label, which still
// answers "is it alive?" without animating anything.
const THINKING_STYLE = `
@keyframes pw-thinking-spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}
@keyframes pw-thinking-pulse {
  0%, 100% { opacity: 1; }
  50%      { opacity: 0.45; }
}
.pw-thinking {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--text-faint);
  font-size: 0.9rem;
  padding: 0.75rem 0;
}
.pw-thinking-star {
  display: inline-block;
  font-size: 1rem;
  line-height: 1;
  animation:
    pw-thinking-spin 1.6s linear infinite,
    pw-thinking-pulse 1.6s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .pw-thinking-star { animation: none; }
}
`;

// Purely an "the app is alive" signal -- deliberately no percentage, no
// ETA, nothing implying knowledge of how much longer the run will take,
// because nothing here has that knowledge.
function ThinkingIndicator() {
  return (
    // aria-hidden, and deliberately NOT role="status".
    //
    // This is a visual affordance, not new information: ComposerHeader
    // (task 37) already exposes run state as a live region announcing
    // "Running, Ns elapsed", which is strictly more informative than
    // "Thinking...". A second polite live region saying the same thing
    // would make a screen reader announce the run twice, and the elapsed
    // timer means the header's version is the one worth hearing. What
    // this element adds is purely positional -- the signal in the place a
    // sighted user is actually looking (the empty response panel), which
    // the header cannot do.
    //
    // It also has to not be role="status" for a concrete reason: task
    // 39's report-a-problem spec asserts on page.getByRole("status") to
    // confirm it is mid-run, and a second status node makes that a
    // strict-mode violation. Discovered by that spec failing, which is
    // the check working as intended.
    <div className="pw-thinking" aria-hidden="true">
      <style>{THINKING_STYLE}</style>
      <span className="pw-thinking-star">✦</span>
      Thinking…
    </div>
  );
}

// Task 86 brings the model back on each history entry, in a new form:
// a small grey "Claude · claude-sonnet-5" beside the Response heading
// (Nik, 2026-10-11, so a Claude answer and a ChatGPT answer can be told
// apart). The note below is the history of that.
//
// Task 43 item 3 removed the model name from both response header lines
// -- the live one ("Response — <model> — <date>") and each history
// entry's equivalent. Only the DISPLAY is gone: useDiscussionExecution
// still tracks streamedModel, /api/execute still resolves and persists
// responses.resolved_model, .pact export/import still carries it, and
// /admin/timings still shows it. Nothing downstream reads it from here,
// so this is a display-layer change only.

export function DiscussionContent({
  discussionId,
  history,
  streamedResponse,
  streamedResponseCreatedAt,
  isStreaming,
  isRunning,
  onContinue,
  onAskAbout,
  executionError,
  notebookCount = null,
}: {
  discussionId: string | null;
  history: PastResponse[];
  streamedResponse: string | null;
  streamedResponseCreatedAt: string | null;
  isStreaming: boolean;
  isRunning: boolean;
  // Task 49. Called with that response's own text when its Continue
  // button is used.
  // Absent in a quick question (task U31g, 12-D3): it takes one prompt,
  // so neither Continue nor "Ask about this answer only" is shown.
  onContinue?: (responseText: string) => void;
  // Task 71 Stage 2. Like Continue, and the next question sends only this
  // earlier turn.
  onAskAbout?: (responseId: string, responseText: string) => void;
  executionError: string | null;
  // Task 91. For the hint shown with no discussion open; null while the
  // tree is still loading.
  notebookCount?: number | null;
}) {
  return (
    // Task 44 item B: same 12px horizontal inset as the composer and
    // ComposerHeader, so the prompt a user types and the response they
    // read line up in one column rather than each starting at a
    // different edge.
    <main style={{ paddingLeft: 12, paddingRight: 12 }}>
      {!discussionId && <EmptyStateHint notebookCount={notebookCount} />}
      {discussionId && history.length > 0 && (
        <div>
          {history.map((entry) => {
            // Task 46 item B: render the stored rich prompt, not the
            // flattened prompt_text -- the latter turns a pasted image
            // into the literal string "[image]".
            //
            // Two deliberate fallbacks. A doc that is a single run of
            // unformatted text (the common case) still renders INLINE
            // after the label, exactly as before, so ordinary entries are
            // visually unchanged. And a row with no prompt_content at all
            // still uses prompt_text: most existing production rows
            // predate that column (11 of 13 at last count), so this is
            // the normal path for history, not an edge case.
            const simple = simpleTextOf(entry.prompt_content);
            const rich = entry.prompt_content !== null && simple === null;
            return (
              // Task U31e (11-D11): the Context view's lines scroll here.
              <div key={entry.id} data-transcript-entry={entry.id}>
                {rich ? (
                  <>
                    <p>
                      <strong>Prompt:</strong>
                    </p>
                    <PromptContent content={entry.prompt_content!} />
                  </>
                ) : (
                  <p>
                    <strong>Prompt:</strong> {simple ?? entry.prompt_text}
                  </p>
                )}
                <p>
                  <strong>Response</strong>
                  {/* Each entry's own created_at, not a single header-level
                    value -- 7986c92 originally put this on the
                    "Discussion:" line sourced from the *latest* response,
                    which stayed wrong for every older entry once you
                    scrolled past it. */}
                  {` — ${new Date(entry.created_at).toLocaleString()}`}:
                  {/* Task 86. Which service and model produced this
                      answer, quiet beside its heading rather than near
                      the text or the buttons. */}
                  <span
                    data-llm-label
                    style={{
                      marginLeft: 8,
                      color: "var(--text-muted)",
                      fontSize: "0.85em",
                    }}
                  >
                    {responseLlmLabel(entry)}
                  </span>
                </p>
                {/* Task 77. Older PACT apps saved prompts that were never
                    run -- 195 of 295 cells in the older .pact files on
                    record have an empty response. They import as data,
                    so say so instead of showing a heading over nothing.
                    pact-web itself only saves completed runs, so this
                    branch is reached by imported rows alone. Continue is
                    hidden: there is no response to continue from. */}
                {/* Task U31g (12-D2): an answer copied out of Quick
                    questions says so, quietly. */}
                {entry.cell_type === FROM_QUICK_QUESTIONS_CELL_TYPE && (
                  <p
                    data-from-quick-questions
                    style={{
                      margin: "0 0 0.5em",
                      color: "var(--text-muted)",
                      fontSize: "0.85em",
                    }}
                  >
                    {FROM_QUICK_QUESTIONS_NOTE}: asked there with no system
                    prompt.
                  </p>
                )}
                {entry.response?.trim() ? (
                  <>
                    <MarkdownResponse content={entry.response} />
                    {/* Task 71. Quiet, and only when it happened. */}
                    {(entry.turns_left_out ?? 0) > 0 && (
                      <p
                        data-history-left-out
                        style={{
                          color: "var(--text-muted)",
                          fontSize: "0.85em",
                        }}
                      >
                        {historyLeftOutNote(entry.turns_left_out!)}
                      </p>
                    )}
                    {/* Task 49. marginTop is roughly two blank lines: a
                        response that ends on a question would otherwise
                        put the button directly under the question mark,
                        which is exactly the case this button exists for
                        and the one where it reads worst. */}
                    {onContinue && (
                      <div
                        style={{ marginTop: "2.5em", marginBottom: "0.5em" }}
                      >
                        <button
                          type="button"
                          onClick={() => onContinue(entry.response ?? "")}
                        >
                          Continue
                        </button>
                        {/* Task 71 Stage 2. Continue, but the next question
                          carries only this one earlier turn. */}
                        {onAskAbout && (
                          <>
                            {" "}
                            <button
                              type="button"
                              onClick={() =>
                                onAskAbout(entry.id, entry.response ?? "")
                              }
                            >
                              Ask about this answer only
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p
                    data-no-response
                    style={{ color: "var(--text-muted)", fontStyle: "italic" }}
                  >
                    No response — this prompt was never run.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* Sits exactly where the response is about to land -- below any
          history, above the streamed response -- rather than relying on
          ComposerHeader's status dot (tasks 37/38), which is correct but
          easy to miss and nowhere near where the user is looking.
          `isRunning` is useDiscussionExecution's existing `loading`, the
          same value already driving the Run button and that status dot,
          so all three can never disagree. The streamedResponse === null
          half is what makes this "still working" rather than "still
          running": the moment the first throttled write arrives this
          disappears and the real content takes its place, whatever the
          write throttle interval happens to be (Part B changes nothing
          here). */}
      {isRunning && streamedResponse === null && <ThinkingIndicator />}
      {streamedResponse !== null && (
        <div>
          <h2>
            {isStreaming ? "Live response (streaming...)" : "Response"}
            {streamedResponseCreatedAt &&
              ` — ${new Date(streamedResponseCreatedAt).toLocaleString()}`}
          </h2>
          <MarkdownResponse content={streamedResponse} />
        </div>
      )}
      {/* Task 51. An execution error is now often a setup instruction --
          "add your Anthropic API key in Account -> Keys" -- rather than a
          failure, so it needs to be unmissable rather than a bare
          paragraph indistinguishable from response text. role="alert"
          also makes a screen reader announce it, which matters most for
          exactly that message. */}
      {executionError && (
        <p
          role="alert"
          style={{
            border: "1px solid var(--danger)",
            background: "var(--danger-bg)",
            color: "var(--danger)",
            padding: "8px 12px",
            margin: "12px 0",
          }}
        >
          {executionError}
        </p>
      )}
    </main>
  );
}

// Task 71. Plain words, for the note under an answer whose request left
// out the oldest turns.
export function historyLeftOutNote(count: number): string {
  return count === 1
    ? "To fit the model's size limit, this answer did not see the oldest turn of this discussion. It is still saved here and in exports."
    : `To fit the model's size limit, this answer did not see the ${count} oldest turns of this discussion. They are still saved here and in exports.`;
}
