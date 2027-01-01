import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { promptContentToAnthropicBlocks } from "@/lib/promptContentToAnthropicBlocks";
import {
  countImageBlocks,
  historyToAnthropicMessages,
  type PriorTurn,
} from "@/lib/discussionHistory";
import { contextWindowFor } from "@/lib/historyBudget";
import {
  FALLBACK_MAX_TOKENS,
  parseContextChoice,
  planHistory,
  type ContextChoice,
  type PlanTurn,
} from "@/lib/historyPlan";
import { isEmptyDoc, docToPlainText } from "@/lib/richContent";
import type { RichContent } from "@/lib/richContent";
import { after } from "next/server";
import { modelForTier } from "@/lib/modelTiers";
import { providerFrom } from "@/lib/llmProviders";
import { trace, context } from "@opentelemetry/api";
import { DISCUSSION_GONE } from "@/lib/goneMessages";
import { isRepeatOfNewest, parseLastResponseId } from "@/lib/runOnce";
import { PROVIDER_ENTRIES } from "@/lib/llm/registry";
import { ProviderRequestError, type StreamEvent } from "@/lib/llm/provider";

const tracer = trace.getTracer("pact-api");

// Task 81 Stage 1. The model call itself lives behind the provider seam
// (lib/llm/): this route builds the request, hands it to the provider,
// and stores what streams back. Anthropic's URL, headers, event parsing
// and Task 58's typed error moved there unchanged.
// Task 50 item C: the model is chosen per user from their selected tier
// rather than fixed here. modelForTier falls back to Standard --
// claude-sonnet-5 -- for a user who has never picked one.
// Task 81 Stage 2: and from their chosen provider (user_metadata
// llm_provider, Claude unless they picked ChatGPT), whose key, model and
// refusal messages come from lib/llm/registry.ts.

// Used only if app_settings can't be read for some reason (empty table,
// query error) -- the previous hardcoded value, so a settings-table
// outage degrades to the old behavior rather than failing every run.
// Same fallback decision the clone already made (task 14) -- ported as
// a decision, not re-derived: a request shouldn't fail outright over a
// settings-read hiccup when a known-safe default exists.
// FALLBACK_MAX_TOKENS lives in lib/historyPlan.ts (Task 71), shared with
// the hint under the prompt box.

// Minimum time between UPDATEs to the responses row while content streams
// in. Anthropic's content_block_delta events can arrive many times a
// second — writing to Postgres on every single one would be wasteful and
// buys nothing, since no human (or Realtime-subscribed UI) can perceive
// updates faster than this anyway.
//
// 2000ms, not the original 500ms: measured and proven on the instrumented
// clone (pactresearch-web-instrumented) before porting here, not a guess
// made fresh against production. That investigation found these throttled
// writes costing 19-34% of total request time at 500ms across five real
// discussions (write count tracks generation_ms / interval almost
// exactly), dominated by fixed per-HTTP-call overhead (auth/RLS/PostgREST
// per round trip, not the UPDATE's own cost) rather than anything that
// scales with payload size -- so raising the interval directly cuts that
// cost with no change to the final-write durability guarantee below. A
// real before/after on the clone at this same 2000ms value measured write
// cost dropping from 19.4% to 4.5% of total request time on a matched
// pair of comparable-length responses. Live-preview UI (Realtime
// `postgres_changes` subscription) updates roughly every 2s during
// generation instead of every 500ms -- still clearly "streaming" at
// human reading speed.
const STREAM_WRITE_THROTTLE_MS = 2000;

interface ExecuteRequestBody {
  discussionId: string;
  promptContent: RichContent;
  // Task 71 Stage 2: which earlier turns (and pictures) go with this one
  // question. Absent means all, as before.
  context?: unknown;
  // Task U31p: the newest run the page has in this discussion, or null.
  lastResponseId?: unknown;
}

// Task U31p: how long a repeated Run waits for the first one to finish.
const REPEAT_WAIT_MS = 20_000;
const REPEAT_POLL_MS = 500;

type SavedRun = {
  id: string;
  prompt_content: unknown;
  response: string | null;
  model: string | null;
  resolved_model: string | null;
  created_at: string;
};

// The newest saved run of this discussion when this request repeats it
// (lib/runOnce.ts), once that run has finished; null otherwise.
//
// While a run of this discussion is going, a repeat may arrive before
// that run's row exists (the row is written when the model starts to
// answer), so the check waits: for the row to appear, then for the run
// to end. A different run's row, or no run going, ends the wait at once.
// Still waiting after REPEAT_WAIT_MS: null, and the lock refuses it.
//
// The lock is read before the row, so a run seen ended has its final
// text: the route writes the answer before it releases the lock.
async function savedRunRepeated(
  supabase: Awaited<ReturnType<typeof createClient>>,
  discussionId: string,
  promptContent: RichContent,
  lastResponseId: string | null | undefined,
): Promise<SavedRun | null> {
  if (lastResponseId === undefined) return null;
  const waitUntil = Date.now() + REPEAT_WAIT_MS;
  for (;;) {
    const { data: locked, error: lockError } = await supabase.rpc(
      "discussion_has_active_execution_lock",
      { p_discussion_id: discussionId },
    );
    if (lockError) throw lockError;
    const { data: newest, error } = await supabase
      .from("responses")
      .select("id, prompt_content, response, model, resolved_model, created_at")
      .eq("discussion_id", discussionId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle<SavedRun>();
    if (error) throw error;
    if (isRepeatOfNewest(lastResponseId, newest, promptContent)) {
      if (!locked) return newest;
    } else {
      const rowNotYetWritten =
        locked && (!newest || newest.id === lastResponseId);
      if (!rowNotYetWritten) return null;
    }
    if (Date.now() >= waitUntil) return null;
    await new Promise((resolve) => setTimeout(resolve, REPEAT_POLL_MS));
  }
}

// The saved run, as /api/execute's answer to the Run it repeats.
function repeatedRunResponse(run: SavedRun, discussionId: string): Response {
  console.log(
    `[run-once] repeated request answered with the saved run, discussionId=${discussionId}`,
  );
  return Response.json({
    response: run.response ?? "",
    resolved_model: run.resolved_model,
    history_turns_left_out: 0,
    history_model: run.model,
    response_row_id: run.id,
    response_created_at: run.created_at,
    repeated: true,
  });
}

async function handlePost(request: Request) {
  const requestStartDate = Date.now();
  const supabase = await createClient();

  const authStart = Date.now();
  const user = await tracer.startActiveSpan("auth", async (span) => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      return user;
    } finally {
      span.end();
    }
  });
  const authMs = Date.now() - authStart;

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Task 51: the run uses the CALLING USER'S own Anthropic key. The
  // shared ANTHROPIC_API_KEY from the environment is no longer consulted
  // here -- that was one key paying for everyone's usage, which is the
  // thing this task removes.
  //
  // Checked here, before the execution lock is acquired and before any
  // execution_timings row could be written: a run blocked for want of a
  // key never happened, so it should leave no trace and hold nothing.
  //
  // Task 81 Stage 2: the key for the provider this user has chosen. With
  // ChatGPT chosen and no OpenAI key saved, the run stops here, the same
  // way it does for a missing Anthropic key.
  const providerId = providerFrom(user.user_metadata?.llm_provider);
  const providerEntry = PROVIDER_ENTRIES[providerId];
  const keyResult = await providerEntry.resolveKey(supabase, user.id);
  if ("failure" in keyResult) {
    // Covers "no key saved", "saved key can't be decrypted", and "this
    // server has no usable encryption secret" -- each with its own
    // actionable message and status. Previously only the first was
    // handled here and the other two escaped as throws, which
    // withRouteErrorHandling turned into a bare "Internal server
    // error." with no error id: the exact symptom reported on
    // production, and unactionable for user and operator alike.
    const { error, code, status } = keyResult.failure;
    return Response.json({ error, code }, { status });
  }
  const apiKey = keyResult.key;

  let discussionId: string;
  let promptContent: RichContent;
  let contextChoice: ContextChoice | undefined;
  let lastResponseId: string | null | undefined;
  try {
    const body = (await request.json()) as ExecuteRequestBody;
    discussionId = body.discussionId;
    promptContent = body.promptContent;
    const parsed = parseContextChoice(body.context);
    if (parsed === null) throw new Error("bad context");
    contextChoice = parsed;
    const last = parseLastResponseId(body);
    if (last === "invalid") throw new Error("bad lastResponseId");
    lastResponseId = last;
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }
  // Attaches to the automatic root span @vercel/otel creates for this
  // route invocation -- an attribute, not part of the span name, since
  // high-cardinality values (a per-request uuid) belong on attributes,
  // not names. Replaces the old HandlerTimer.setLabel mechanism.
  trace.getActiveSpan()?.setAttribute("pact.discussion_id", discussionId);

  if (!promptContent || isEmptyDoc(promptContent)) {
    return Response.json(
      { error: "promptContent is required and must not be empty." },
      { status: 400 },
    );
  }

  // Task U31p (finding P15-F1): the same Run arriving a second time is
  // answered with the run it already saved, not sent to the model again
  // (lib/runOnce.ts). Before the lock: a repeat that arrives while the
  // first is still answering waits for it here instead of being refused.
  // Costs one lock check and one row read on every Run.
  const repeated = await savedRunRepeated(
    supabase,
    discussionId,
    promptContent,
    lastResponseId,
  );
  if (repeated) return repeatedRunResponse(repeated, discussionId);

  // Task U31k (12-D10, 12-D16): a quick question is a thread, so a
  // prompt typed in an answered one is a follow-up: it runs like any
  // discussion's next turn, sent with the earlier turns under the same
  // length limit (lib/historyPlan.ts). P7's one-prompt refusal is gone.

  // The durable, plain-text record for everything that still reads
  // responses.prompt_text as a plain string (.pact export, History,
  // admin/timings) -- computed once, up front, reused at every insert
  // site below rather than re-derived. See docToPlainText's own comment
  // for why this is deliberately not the same Markdown-formatted text
  // sent to Anthropic below.
  const promptPlainText = docToPlainText(promptContent);

  // Resolved once per request, after auth: the tier lives in the user's
  // own metadata, which the auth call above already fetched, so this
  // costs no extra query.
  const requestedModel = modelForTier(
    user.user_metadata?.model_tier,
    providerId,
  );

  const lockAcquireStart = Date.now();
  const { acquired, lockError } = await tracer.startActiveSpan(
    "lock-acquire",
    async (span) => {
      try {
        const { data, error } = await supabase.rpc(
          "try_acquire_execution_lock",
          { p_user_id: user.id, p_discussion_id: discussionId },
        );
        return { acquired: data, lockError: error };
      } finally {
        span.end();
      }
    },
  );
  const lockAcquireMs = Date.now() - lockAcquireStart;

  if (lockError) {
    // Task 84. 23503 (foreign_key_violation): the lock row must point at
    // an existing discussion, and this one is gone -- typically deleted
    // in another tab while this one still showed it. Refused by the
    // database before anything is written; this only turns the bare
    // "Internal server error." it used to produce into the plain words.
    // No extra lookup on every run: the lock insert already is the check.
    if (lockError.code === "23503") {
      return Response.json({ error: DISCUSSION_GONE }, { status: 404 });
    }
    // Task U64 (U63-D1). Row-level security now also checks that the
    // locked discussion is the caller's, and that check runs before the
    // foreign key: a deleted discussion (or someone else's) now comes
    // back as 42501. Only on that error, look the discussion up: if the
    // caller cannot see it, it is gone for them, with the same plain
    // answer. Any other 42501 is a real problem and is thrown.
    if (lockError.code === "42501") {
      const { data: visible, error: lookupError } = await supabase
        .from("discussions")
        .select("id")
        .eq("id", discussionId)
        .maybeSingle();
      if (!lookupError && !visible) {
        return Response.json({ error: DISCUSSION_GONE }, { status: 404 });
      }
    }
    throw lockError;
  }

  if (!acquired) {
    // Task U31p: the two copies of one Run can arrive together, both find
    // no run going above, and race for the lock; the one that loses (the
    // page's own copy, as often as the resent one) waits for the winner
    // and gets its answer, instead of an error while the run is saved.
    const repeatedLate = await savedRunRepeated(
      supabase,
      discussionId,
      promptContent,
      lastResponseId,
    );
    if (repeatedLate) return repeatedRunResponse(repeatedLate, discussionId);
    return Response.json(
      { error: "An execution is already in progress for this user." },
      { status: 409 },
    );
  }

  // Everything below this point is a genuine execution attempt (the lock
  // is ours) -- this is also the boundary execution_timings uses for
  // "does this run get a row at all" (see the finally block below): a
  // failed auth, malformed request, missing API key, or lost lock race
  // never reaches here, so none of those produce a row. Once we're past
  // this point, a row is written unconditionally, however far the
  // execution actually gets -- see the finally block's own comment for
  // why "only fully-succeeded runs" would be the wrong call for a
  // latency report specifically.
  let maxTokens: number | null = null;
  let resolvedModel: string | null = null;
  let settingsReadMs: number | null = null;
  let anthropicConnectMs: number | null = null;
  let messageStartInsertMs: number | null = null;
  let timeToFirstTokenMs: number | null = null;
  let generationMs: number | null = null;
  let finalWriteMs: number | null = null;
  let streamingWriteCount = 0;
  let streamingWriteTotalMs = 0;

  // time-to-first-token's own lifetime spans multiple iterations of the
  // SSE read loop below (from the Anthropic fetch call until the first
  // real text_delta), so it can't be a single startActiveSpan callback the
  // way the other phases are -- it's opened here and closed wherever the
  // first token actually arrives (or, failing that, in the outer finally
  // below). ttftCtx is what anthropic-connect and message-start-insert
  // are created inside of, so they register as its children rather than
  // as siblings under the route's root span -- ttft *contains* both of
  // them, it isn't a third phase alongside them (confirmed against real
  // trace data on the clone: connect + insert account for essentially all
  // of the combined time-to-first-token duration).
  const ttftStartDate = Date.now();
  const ttftSpan = tracer.startSpan("time-to-first-token", {
    startTime: ttftStartDate,
  });
  const ttftCtx = trace.setSpan(context.active(), ttftSpan);
  let ttftEnded = false;
  function endTtft(endDate?: number) {
    if (!ttftEnded) {
      ttftEnded = true;
      const resolvedEndDate = endDate ?? Date.now();
      ttftSpan.end(resolvedEndDate);
      timeToFirstTokenMs = resolvedEndDate - ttftStartDate;
    }
  }

  try {
    // Global, admin-configurable cap (app_settings, task 22 -- the table
    // task 21 ported the migration for but left unread). A
    // missing/unreadable settings row falls back to the previous
    // hardcoded value rather than failing the run -- see
    // FALLBACK_MAX_TOKENS above for why.
    const settingsReadStart = Date.now();
    maxTokens = await tracer.startActiveSpan("settings-read", async (span) => {
      try {
        const { data: settings, error: settingsError } = await supabase
          .from("app_settings")
          .select("max_tokens")
          .eq("id", 1)
          .maybeSingle();

        if (settingsError || !settings) {
          console.error(
            `[app-settings-fallback] Could not read app_settings (id=1) -- falling back to max_tokens=${FALLBACK_MAX_TOKENS}.`,
            settingsError ?? "no row found",
          );
          return FALLBACK_MAX_TOKENS;
        }
        return settings.max_tokens;
      } finally {
        span.end();
      }
    });
    settingsReadMs = Date.now() - settingsReadStart;

    // The active discussion's own notebook's system prompt (task 33) --
    // read fresh on every run, not cached anywhere, so an edit made in
    // SettingsDialog.tsx takes effect on the very next run without
    // requiring a discussion switch or reload. A missing/unreadable row
    // degrades to "no system prompt" (today's exact behavior) rather than
    // failing the run -- same fallback philosophy as maxTokens above: a
    // read hiccup on a field that only ever narrows the model's behavior
    // shouldn't block execution outright when running with no system
    // prompt is already a known-safe, already-existing behavior.
    let systemPrompt: string | null = null;
    await tracer.startActiveSpan("system-prompt-read", async (span) => {
      try {
        const { data: discussionRow, error: discussionError } = await supabase
          .from("discussions")
          .select("notebooks(system_prompt)")
          .eq("id", discussionId)
          .maybeSingle();

        if (discussionError) {
          console.error(
            `[system-prompt-read-failed] discussionId=${discussionId}:`,
            discussionError,
          );
          return;
        }
        const notebook = discussionRow?.notebooks as
          { system_prompt: string | null } | null | undefined;
        const trimmed = notebook?.system_prompt?.trim();
        systemPrompt = trimmed ? trimmed : null;
      } finally {
        span.end();
      }
    });

    // Walks the submitted rich content into Anthropic's multimodal
    // content-block array (interleaved text/image blocks, formatting
    // marks converted to inline Markdown) -- see
    // lib/promptContentToAnthropicBlocks.ts and lib/promptContentToMarkdownBlocks.ts
    // for the actual conversion. A separate span for visibility, not a
    // new execution_timings column -- that table's shape is unchanged by
    // this task, per its own explicit scope.
    const contentConvertStart = Date.now();
    const anthropicContent = await tracer.startActiveSpan(
      "prompt-content-convert",
      async (span) => {
        try {
          return await promptContentToAnthropicBlocks(promptContent, supabase);
        } finally {
          span.end();
        }
      },
    );
    const contentConvertMs = Date.now() - contentConvertStart;
    trace
      .getActiveSpan()
      ?.setAttribute("pact.prompt_content_convert_ms", contentConvertMs);

    // Task 62. THIS DISCUSSION'S OWN PRIOR TURNS.
    //
    // Until now this route sent exactly one message -- the current
    // prompt -- so the model had never seen anything said earlier in
    // the discussion. Asked about its own first answer it replied "I
    // haven't made a previous response in our conversation", which was
    // not a lapse: it was true. Present since the route was first
    // written (bd71346); role: "assistant" had never appeared in this
    // file on any branch.
    //
    // Scoped to this discussionId alone -- not the notebook, not other
    // discussions. Chronological, with id breaking ties, the same
    // ordering task 60 had to fix in the tree and the export; a
    // conversation replayed out of order is worse than none.
    const historyReadStart = Date.now();
    const { data: priorTurns, error: historyError } =
      await tracer.startActiveSpan("history-read", async (span) => {
        try {
          return await supabase
            .from("responses")
            .select("prompt_text, prompt_content, response, created_at, id")
            .eq("discussion_id", discussionId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true });
        } finally {
          span.end();
        }
      });
    if (historyError) {
      // Deliberately fatal, unlike the system-prompt read above, which
      // degrades to "no system prompt". Silently running a later turn
      // with no history is the exact bug this fixes, and it would look
      // to the user like the model forgetting rather than like an
      // error. Better to fail loudly than to reintroduce it quietly.
      throw historyError;
    }
    trace
      .getActiveSpan()
      ?.setAttribute("pact.history_read_ms", Date.now() - historyReadStart);

    // Only completed turns, in order, with alternating roles (Task 62);
    // since Task 69 a turn's images come along too, within the request's
    // image limits -- see lib/discussionHistory.ts.
    //
    // Task 71: and only as many of the NEWEST whole turns as fit the
    // model's window, pictures counted (lib/historyBudget.ts). The
    // estimate leans high; if Anthropic still answers "prompt is too
    // long", the budget is cut by the reported overshoot (or halved) and
    // the request is built and sent once more. Left-out turns are only
    // left out of the request: nothing stored or exported changes.
    //
    // Task 71 Stage 2: the user's choice for this one question (which
    // turns, which turns' pictures) is applied first, by the same plan the
    // hint under the prompt box shows -- lib/historyPlan.ts.
    const currentImages = countImageBlocks(anthropicContent);
    let budgetOverride: number | undefined;
    let plan!: ReturnType<typeof planHistory<PlanTurn>>;
    let tokenBudget = 0;
    let historyStats!: Awaited<
      ReturnType<typeof historyToAnthropicMessages>
    >["stats"];
    let events!: AsyncIterable<StreamEvent>;
    for (let attempt = 1; ; attempt++) {
      const historyImagesStart = Date.now();
      plan = planHistory({
        turns: (priorTurns ?? []) as PlanTurn[],
        choice: contextChoice,
        model: requestedModel,
        maxTokens: maxTokens ?? FALLBACK_MAX_TOKENS,
        systemPrompt,
        currentPrompt: anthropicContent,
        budgetOverride,
      });
      tokenBudget = plan.budget;
      const built = await historyToAnthropicMessages(
        plan.kept as PriorTurn[],
        supabase,
        currentImages,
        undefined,
        { picturesOff: plan.picturesOff },
      );
      const priorMessages = built.messages;
      historyStats = {
        ...built.stats,
        turnsLeftOut: plan.leftOutByCap,
      };
      trace
        .getActiveSpan()
        ?.setAttribute(
          "pact.history_turns_left_out_by_choice",
          plan.leftOutByChoice,
        );
      const activeSpan = trace.getActiveSpan();
      activeSpan?.setAttribute(
        "pact.history_turn_count",
        historyStats.turnsSent,
      );
      activeSpan?.setAttribute(
        "pact.history_turns_left_out",
        historyStats.turnsLeftOut,
      );
      activeSpan?.setAttribute("pact.history_token_budget", tokenBudget);
      activeSpan?.setAttribute("pact.history_attempt", attempt);
      activeSpan?.setAttribute(
        "pact.history_images_sent",
        historyStats.imagesSent,
      );
      activeSpan?.setAttribute(
        "pact.history_image_bytes",
        historyStats.imageBytesSent,
      );
      activeSpan?.setAttribute(
        "pact.history_images_omitted",
        historyStats.imagesOmittedForSize,
      );
      activeSpan?.setAttribute(
        "pact.history_images_missing",
        historyStats.imagesMissing,
      );
      activeSpan?.setAttribute(
        "pact.history_images_ms",
        Date.now() - historyImagesStart,
      );

      const anthropicConnectStart = Date.now();
      try {
        events = await context.with(ttftCtx, () =>
          tracer.startActiveSpan("anthropic-connect", async (span) => {
            try {
              return await providerEntry.provider.stream({
                apiKey,
                model: requestedModel,
                maxTokens: maxTokens ?? FALLBACK_MAX_TOKENS,
                systemPrompt,
                history: priorMessages,
                prompt: anthropicContent,
              });
            } finally {
              span.end();
            }
          }),
        );
        anthropicConnectMs = Date.now() - anthropicConnectStart;
        break;
      } catch (error) {
        // As before the seam: a refused request still records how long
        // the connect took; a network failure (no answer at all) does not.
        if (error instanceof ProviderRequestError) {
          anthropicConnectMs = Date.now() - anthropicConnectStart;
        }
        if (
          error instanceof ProviderRequestError &&
          attempt === 1 &&
          error.promptTooLongBy !== null &&
          historyStats.turnsSent > 0
        ) {
          const overshoot = error.promptTooLongBy;
          const cushion = Math.floor(contextWindowFor(requestedModel) * 0.05);
          budgetOverride =
            overshoot > 0
              ? Math.max(0, tokenBudget - overshoot - cushion)
              : Math.floor(tokenBudget / 2);
          console.warn(
            `[history-cap] prompt too long by ${overshoot} tokens; retrying with a history budget of ${budgetOverride}.`,
          );
          continue;
        }
        endTtft();
        throw error;
      }
    }

    let accumulatedText = "";
    let responseRowId: string | null = null;
    let responseCreatedAt: string | null = null;
    // Seeded to "now" rather than 0, so the throttle genuinely applies to
    // the first delta too — otherwise Date.now() - 0 is always well past
    // the threshold and the very first delta bypasses it.
    let lastWriteAt = Date.now();
    let lastWrittenText = "";

    // Streaming-phase timing state — firstTokenAtDate marks the end of
    // time-to-first-token and the start of generation. The write
    // counters feed the throttled-writes span's attributes (a single
    // aggregated span, not one child span per write — at up to ~300
    // writes for one long response, per-write spans would be real
    // clutter in the waterfall for no diagnostic value beyond what
    // count/total/avg already give).
    let firstTokenAtDate: number | null = null;
    let firstWriteAtDate: number | null = null;

    for await (const event of events) {
      switch (event.type) {
        case "start": {
          resolvedModel = event.resolvedModel;

          // The row a Realtime subscriber would attach to — created as
          // soon as we know the resolved model, before any content has
          // arrived. A child of time-to-first-token, not of
          // anthropic-connect (which has already ended by this point) —
          // both are ttft's own children, not nested under each other.
          const messageStartInsertStart = Date.now();
          const inserted = await context.with(ttftCtx, () =>
            tracer.startActiveSpan("message-start-insert", async (span) => {
              try {
                const { data, error: insertError } = await supabase
                  .from("responses")
                  .insert({
                    discussion_id: discussionId,
                    user_id: user.id,
                    prompt_text: promptPlainText,
                    prompt_content: promptContent,
                    response: null,
                    model: requestedModel,
                    resolved_model: resolvedModel,
                    cell_type: "assistant",
                  })
                  .select("id, created_at")
                  .single();
                if (insertError) {
                  throw insertError;
                }
                return data;
              } finally {
                span.end();
              }
            }),
          );
          messageStartInsertMs = Date.now() - messageStartInsertStart;
          responseRowId = inserted.id as string;
          responseCreatedAt = inserted.created_at as string;
          break;
        }

        case "text": {
          if (firstTokenAtDate === null) {
            firstTokenAtDate = Date.now();
            endTtft(firstTokenAtDate);
          }
          accumulatedText += event.text;

          const now = Date.now();
          if (
            responseRowId &&
            accumulatedText !== lastWrittenText &&
            now - lastWriteAt >= STREAM_WRITE_THROTTLE_MS
          ) {
            if (firstWriteAtDate === null) {
              firstWriteAtDate = now;
            }
            const writeStart = performance.now();
            const { error: updateError } = await supabase
              .from("responses")
              .update({ response: accumulatedText })
              .eq("id", responseRowId);
            streamingWriteCount += 1;
            streamingWriteTotalMs += performance.now() - writeStart;

            if (updateError) {
              throw updateError;
            }
            lastWriteAt = now;
            lastWrittenText = accumulatedText;
          }
          break;
        }

        case "stop": {
          // Safety net: only fires if no text_delta ever arrived (an
          // empty or entirely-non-text response), so ttft wasn't
          // already ended above.
          endTtft();

          // Retroactive span: both endpoints (firstTokenAtDate, now)
          // are already known by the time execution reaches here, so
          // this is created and ended in one step rather than kept
          // open across the loop the way time-to-first-token is.
          // Non-overlapping with time-to-first-token by construction:
          // measured from firstTokenAt to message_stop, same as the
          // original console.log-based mark this replaces.
          const generationStartDate = firstTokenAtDate ?? ttftStartDate;
          const generationEndDate = Date.now();
          tracer
            .startSpan("generation", { startTime: generationStartDate })
            .end(generationEndDate);
          generationMs = generationEndDate - generationStartDate;

          // Aggregated span for every throttled UPDATE this response
          // made — see the comment above streamingWriteCount for why
          // this is one span with attributes rather than one span per
          // write.
          const writesSpan = tracer.startSpan(
            "throttled-writes",
            firstWriteAtDate !== null
              ? { startTime: firstWriteAtDate }
              : undefined,
          );
          writesSpan.setAttributes({
            "write.count": streamingWriteCount,
            "write.total_duration_ms": Number(streamingWriteTotalMs.toFixed(1)),
            "write.avg_duration_ms":
              streamingWriteCount > 0
                ? Number(
                    (streamingWriteTotalMs / streamingWriteCount).toFixed(1),
                  )
                : 0,
          });
          writesSpan.end(
            firstWriteAtDate !== null ? generationEndDate : undefined,
          );

          const finalWriteStart = Date.now();
          await tracer.startActiveSpan("final-write", async (span) => {
            try {
              // Final write, unconditional on the throttle, so no
              // trailing partial batch is lost.
              if (!responseRowId) {
                // Defensive fallback: message_start never arrived for
                // some reason, so there's no row yet — create it now
                // instead of silently dropping the content.
                const { data: inserted, error: insertError } = await supabase
                  .from("responses")
                  .insert({
                    discussion_id: discussionId,
                    user_id: user.id,
                    prompt_text: promptPlainText,
                    prompt_content: promptContent,
                    response: accumulatedText,
                    model: requestedModel,
                    resolved_model: resolvedModel,
                    cell_type: "assistant",
                  })
                  .select("id, created_at")
                  .single();
                if (insertError) {
                  throw insertError;
                }
                responseRowId = inserted.id as string;
                responseCreatedAt = inserted.created_at as string;
              } else if (accumulatedText !== lastWrittenText) {
                const { error: updateError } = await supabase
                  .from("responses")
                  .update({ response: accumulatedText })
                  .eq("id", responseRowId);
                if (updateError) {
                  throw updateError;
                }
              }
            } finally {
              span.end();
            }
          });
          finalWriteMs = Date.now() - finalWriteStart;
          break;
        }

        default:
          break;
      }
    }

    return Response.json({
      response: accumulatedText,
      resolved_model: resolvedModel,
      // Task 71. How many of the oldest turns were left out of this
      // request to fit the model's window -- the client says so, quietly,
      // under this answer. 0 for almost every run.
      history_turns_left_out: historyStats.turnsLeftOut,
      history_turns_sent: historyStats.turnsSent,
      // Numbers only, never content: what the cap worked with, so a
      // "Report a problem" capture can say why a note did or did not
      // appear (Nik's Preview test, 2026-10-09).
      history_budget: tokenBudget,
      history_max_tokens: maxTokens,
      history_model: requestedModel,
      // The real, persisted responses row this run produced -- lets the
      // client append this exact entry directly to its in-memory history
      // instead of only ever learning about it on a future discussion
      // switch's own fetch. Always set by this point: the message_start
      // branch above sets it as soon as the model resolves, and the
      // message_stop branch's own defensive fallback insert (for the
      // pathological case where message_start never arrived) sets it too
      // -- null only if the stream produced neither event at all, which
      // the client treats as "nothing to append" rather than assuming a
      // row exists.
      response_row_id: responseRowId,
      // The row's own database-assigned created_at, set alongside
      // response_row_id above -- the actual moment this response was
      // created (near the start of generation, at message_start), not
      // whenever this request happens to finish returning. Using the
      // client's own "now" at receipt time here would be a genuinely
      // wrong timestamp for anything but the fastest responses, not
      // merely an approximation of a real one.
      response_created_at: responseCreatedAt,
    });
  } catch (error) {
    // The real cause (Anthropic error body, a Supabase error object, a
    // network failure, whatever it is) must always be logged in full here
    // -- this is the only place it's ever seen, and the user-facing
    // response below is deliberately generic, never the raw error. A
    // vague "Execution failed." with nothing logged turned a one-line
    // diagnosis into two rounds of hypothesis-testing once already; see
    // errorId below for matching a user's report back to this line.
    const errorId = crypto.randomUUID();
    const errorMessage =
      error instanceof Error ? error.message : JSON.stringify(error);
    console.error(
      `[execute-error] id=${errorId} discussionId=${discussionId}: ${errorMessage}`,
      error instanceof Error ? error.stack : error,
    );
    // Task 58. A key Anthropic refuses is the user's to fix, and saying
    // "contact support" sends them to the wrong place. Everything else
    // -- model errors, timeouts, rate limits, our own bugs -- keeps the
    // generic message and its error id, which is what correlates a
    // report back to the log line above.
    //
    // 400, not 401: this route already returns 401 for "no session", and
    // reusing it would make "you are signed out" and "Anthropic refused
    // your key" indistinguishable to any caller reading the status.
    //
    // No errorId here on purpose. It exists so support can find the log
    // line for a failure the user cannot act on; this one needs no
    // support round trip, and an opaque id would only make an
    // actionable message look like a crash report.
    // Task 81 Stage 2. For ChatGPT every refusal also names OpenAI's own
    // short reason, "(OpenAI: credit_balance_exhausted)", beside the plain
    // words, so a refusal is never guessed at again: Nik's first Preview
    // run was refused for no credit and shown as a rate limit. Only the
    // code (letters, digits, _), never OpenAI's message or the key.
    // Claude's messages are unchanged (reasonLabel null).
    const providerCode =
      error instanceof ProviderRequestError && providerEntry.reasonLabel
        ? error.providerCode
        : null;
    const withReason = (message: string) =>
      providerCode
        ? `${message} (${providerEntry.reasonLabel}: ${providerCode})`
        : message;
    const reasonField = providerCode ? { providerCode } : {};

    if (error instanceof ProviderRequestError && error.keyRejected) {
      return Response.json(
        {
          error: withReason(providerEntry.rejectedKey.error),
          code: providerEntry.rejectedKey.code,
          ...reasonField,
        },
        { status: 400 },
      );
    }
    // Task 81 Stage 2. ChatGPT's other refusals the user can act on: no
    // API credit, a spend limit, a rate limit, a picture it would not
    // take. Plain words and no error id, for the same reason as the
    // refused key above. The status says whose move it is: 429 to wait,
    // 400 to change something.
    const refusal =
      error instanceof ProviderRequestError && error.reason
        ? providerEntry.refusals[error.reason]
        : undefined;
    if (refusal) {
      return Response.json(
        {
          error: withReason(refusal.error),
          code: refusal.code,
          ...reasonField,
        },
        {
          status:
            (error as ProviderRequestError).reason === "rate_limited"
              ? 429
              : 400,
        },
      );
    }

    return Response.json(
      {
        error: withReason(
          "Execution failed. Please try again or contact support if this persists.",
        ),
        errorId,
        ...reasonField,
      },
      { status: 500 },
    );
  } finally {
    // Safety net: guarantees ttft is never left open if something threw
    // before either of the two normal end points (the error check right
    // after anthropic-connect, or the first text_delta) was reached.
    endTtft();

    // total_ms is captured HERE, before anything below is deferred, and
    // that is a deliberate change of meaning as of task 42: it now means
    // "how long the user actually waited", not "how long the handler
    // stayed alive". Neither the lock release nor the execution_timings
    // insert is on the user's critical path any more, so neither belongs
    // in the number that answers "why is pact-web slow". NOTE for anyone
    // comparing rows across this deploy: pre-task-42 total_ms included
    // the lock release (282ms average), post-task-42 total_ms does not.
    // Those two populations are not directly comparable.
    const totalMs = Date.now() - requestStartDate;

    // Task 42 Part A: the lock release no longer blocks the response.
    //
    // This is next/server's after(), NOT a bare floating promise. The
    // task specified "fire-and-forget", and on a long-lived server those
    // are the same thing -- on Vercel they are emphatically not. Once a
    // serverless function returns its response the runtime is free to
    // freeze or terminate the instance, so a detached promise can simply
    // never run. That failure mode is strictly worse than the 282ms this
    // change is trying to save: an un-deleted lock blocks that user from
    // running anything at all until the 5-minute staleness cutoff
    // reclaims it. after() is backed by the platform's waitUntil, which
    // is the supported way to keep post-response work alive.
    //
    // The execution_timings insert moves in here too. It has to: it
    // records lock_release_ms, which cannot be measured without awaiting
    // the release. Deferring both together keeps that diagnostic intact
    // (task 42 Part B depends on these rows) and, as a bonus, takes the
    // insert off the response path as well -- it was never work the user
    // should have been waiting on either.
    // Wrapped rather than called directly: next/server's after() throws
    // "called outside a request scope" when a route handler is invoked
    // directly, which is exactly what the integration tests do. That
    // threw inside this finally block, escaped as a 500, and had
    // silently broken every execution integration test since task 42
    // introduced after() -- masked afterwards by task 51, whose missing
    // -key 400 returned before this line was ever reached.
    //
    // Falling back to running the work inline is the honest behaviour:
    // after() is an optimisation that moves work off the response path,
    // and where it is unavailable the work still needs to happen. In
    // production after() is always available, so this changes nothing
    // there.
    const deferred = async () => {
      const lockReleaseStart = Date.now();
      await tracer.startActiveSpan("lock-release", async (span) => {
        try {
          await supabase
            .from("execution_locks")
            .delete()
            .eq("user_id", user.id);
        } finally {
          span.end();
        }
      });
      const lockReleaseMs = Date.now() - lockReleaseStart;

      // Durable counterpart to the spans above (ported from the clone's
      // task 15, decision and reasoning unchanged): one row per genuine
      // execution attempt -- everything from here down only ever runs once
      // the lock was actually acquired, so a failed auth, malformed
      // request, missing API key, or lost lock race never produces a row;
      // those aren't executions. Deliberately unconditional beyond that
      // boundary, though -- this block runs whether the try above returned
      // successfully or threw, so a run that fails partway through (a bad
      // Anthropic response, a DB error mid-stream) still gets a row, with
      // whichever ms columns never got assigned left null. A "only insert
      // on full success" rule would silently exclude exactly the
      // slow-then-failed runs a latency report most needs to see.
      //
      // Wrapped in its own try/catch, never rethrown: this is diagnostic
      // data, not core functionality. Before task 42 the reason was that
      // a throw here would escape the finally block and replace the real
      // response with withRouteErrorHandling's generic 500 -- turning a
      // successful execution into an apparent failure over a broken
      // diagnostic insert. That specific route is now closed (the
      // response is already sent by the time after() runs), but the
      // catch stays, for a second reason that still applies: an
      // unhandled rejection inside after() is a platform-level error on
      // a request the user already considers finished, and it would bury
      // the actual insert failure in runtime noise instead of logging it
      // where the next person looking at execution_timings will find it.
      try {
        const { error: timingInsertError } = await supabase
          .from("execution_timings")
          .insert({
            user_id: user.id,
            discussion_id: discussionId,
            resolved_model: resolvedModel,
            max_tokens: maxTokens,
            auth_ms: authMs,
            lock_acquire_ms: lockAcquireMs,
            settings_read_ms: settingsReadMs,
            anthropic_connect_ms: anthropicConnectMs,
            message_start_insert_ms: messageStartInsertMs,
            time_to_first_token_ms: timeToFirstTokenMs,
            generation_ms: generationMs,
            throttled_write_count: streamingWriteCount,
            throttled_write_total_ms: Math.round(streamingWriteTotalMs),
            final_write_ms: finalWriteMs,
            lock_release_ms: lockReleaseMs,
            total_ms: totalMs,
          });
        if (timingInsertError) {
          console.error("[execution-timings-insert-failed]", timingInsertError);
        }
      } catch (timingInsertException) {
        console.error(
          "[execution-timings-insert-failed]",
          timingInsertException,
        );
      }

      // Task 55b part 1: keep discussions.total_time_ms real.
      //
      // The column has existed since the first storage migration, is
      // read by .pact export and restored by .pact import -- but nothing
      // ever wrote it, so every discussion in production read 0. This
      // adds the run's own elapsed time to the running total.
      //
      // total_ms, not generation_ms: the same number the row above
      // records, and the one .pact's totalTimeMs is understood to mean
      // (full server round trip, what the user waited).
      //
      // Read-modify-write rather than an atomic increment, because an
      // atomic one would need a SQL function and therefore a migration.
      // Safe in practice: a user holds one execution lock at a time and
      // the Run button is disabled while a run is in flight, so two runs
      // on the same discussion cannot overlap. Losing an update would
      // require two runs to FINISH within milliseconds of each other,
      // which requires them to have started together -- which the lock
      // prevents.
      //
      // Deliberately after the timings insert and in its own try/catch:
      // this is a derived convenience total, and execution_timings is
      // the authoritative record. A failure here must not cost us that
      // row, and neither is worth failing a completed run over.
      try {
        const { data: currentTotals, error: totalReadError } = await supabase
          .from("discussions")
          .select("total_time_ms")
          .eq("id", discussionId)
          .maybeSingle();
        if (totalReadError) throw totalReadError;
        const previous = currentTotals?.total_time_ms ?? 0;
        const { error: totalUpdateError } = await supabase
          .from("discussions")
          .update({ total_time_ms: previous + totalMs })
          .eq("id", discussionId);
        if (totalUpdateError) throw totalUpdateError;
      } catch (totalTimeException) {
        console.error(
          "[discussion-total-time-update-failed]",
          totalTimeException,
        );
      }
    };

    try {
      after(deferred);
    } catch {
      await deferred();
    }
  }
}

export const POST = withRouteErrorHandling(handlePost);
