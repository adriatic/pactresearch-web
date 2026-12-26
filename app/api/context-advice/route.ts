import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { providerFrom } from "@/lib/llmProviders";
import { modelForTier } from "@/lib/modelTiers";
import { PROVIDER_ENTRIES } from "@/lib/llm/registry";
import { ProviderRequestError } from "@/lib/llm/provider";
import { isComplete, type PlanTurn } from "@/lib/historyPlan";
import {
  ADVICE_INSTRUCTION,
  ADVICE_MAX_OUTPUT_TOKENS,
  ADVICE_TIMEOUT_MS,
  buildAdviceRequest,
  parseAdviceReply,
} from "@/lib/contextAdvice";

// Task U31d (design part 11, 11-D3). "Ask the LLM" in the Context list:
// one small request to the user's chosen provider and model, with their
// own key, asking which earlier answers matter for the prompt typed in
// the Composer. It reads the discussion (row-level security keeps it to
// the user's own) and changes nothing; the page shows the reply as
// suggested ticks.
//
// A missing or refused key gets the same words and codes as a Run
// (/api/execute), so the page can offer Account, Keys the same way.
//
// Never logged: the prompt, the answers, the reply or the key. Only the
// provider, the HTTP status and the provider's short code.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PROMPT_IN = 100_000;

const log = (line: string) => console.error(`[context-advice] ${line}`);

async function handlePost(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let body: { discussionId?: unknown; prompt?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }
  if (
    typeof body.discussionId !== "string" ||
    !UUID.test(body.discussionId) ||
    typeof body.prompt !== "string" ||
    body.prompt.length > MAX_PROMPT_IN
  ) {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }
  const prompt = body.prompt.trim();
  if (!prompt) {
    return Response.json(
      { error: "Type the new prompt in the Composer first." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase
    .from("responses")
    .select("id, prompt_text, prompt_content, response, created_at")
    .eq("discussion_id", body.discussionId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(`responses read failed (${error.code ?? "?"})`);
  const turns = ((data ?? []) as PlanTurn[]).filter(isComplete);
  if (turns.length === 0) {
    return Response.json({
      suggestions: [],
      unknown: 0,
      offered: [],
      notOffered: 0,
      requestChars: 0,
    });
  }

  // The provider, model and key a Run would use.
  const providerId = providerFrom(user.user_metadata?.llm_provider);
  const entry = PROVIDER_ENTRIES[providerId];
  const model = modelForTier(user.user_metadata?.model_tier, providerId);
  const keyResult = await entry.resolveKey(supabase, user.id);
  if ("failure" in keyResult) {
    const { error: message, code, status } = keyResult.failure;
    return Response.json({ error: message, code }, { status });
  }

  const advice = buildAdviceRequest(prompt, turns);
  const signal = AbortSignal.timeout(ADVICE_TIMEOUT_MS);
  let text = "";
  try {
    const events = await entry.provider.stream({
      apiKey: keyResult.key,
      model,
      maxTokens: ADVICE_MAX_OUTPUT_TOKENS,
      systemPrompt: ADVICE_INSTRUCTION,
      history: [],
      prompt: [{ type: "text", text: advice.text }],
      signal,
    });
    for await (const event of events) {
      if (event.type === "text") text += event.text;
    }
  } catch (caught) {
    if (signal.aborted) {
      log(`timed out provider=${providerId}`);
      return Response.json(
        { error: "The LLM took too long to answer. Try again." },
        { status: 504 },
      );
    }
    if (caught instanceof ProviderRequestError) {
      log(
        `failed provider=${providerId} status=${caught.status} code=${caught.providerCode ?? "none"}`,
      );
      const providerCode = entry.reasonLabel ? caught.providerCode : null;
      const withReason = (message: string) =>
        providerCode
          ? `${message} (${entry.reasonLabel}: ${providerCode})`
          : message;
      if (caught.keyRejected) {
        return Response.json(
          {
            error: withReason(entry.rejectedKey.error),
            code: entry.rejectedKey.code,
          },
          { status: 400 },
        );
      }
      const refusal = caught.reason ? entry.refusals[caught.reason] : undefined;
      if (refusal) {
        return Response.json(
          { error: withReason(refusal.error), code: refusal.code },
          { status: caught.reason === "rate_limited" ? 429 : 400 },
        );
      }
    } else {
      log(
        `failed provider=${providerId} status=none code=${caught instanceof Error ? caught.name : "unknown"}`,
      );
    }
    return Response.json(
      { error: "The LLM could not be asked. Try again." },
      { status: 502 },
    );
  }

  const result = parseAdviceReply(text, advice.numbers);
  if (!result) {
    log(`unreadable reply provider=${providerId}`);
    return Response.json(
      { error: "The LLM's reply could not be read. Try again." },
      { status: 502 },
    );
  }
  return Response.json({
    ...result,
    offered: advice.numbers,
    notOffered: advice.notOffered,
    requestChars: ADVICE_INSTRUCTION.length + advice.text.length,
  });
}

export const POST = withRouteErrorHandling(handlePost);
