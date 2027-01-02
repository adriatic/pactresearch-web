import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { DISCUSSION_GONE, NOTEBOOK_GONE } from "@/lib/goneMessages";
import type { RichContent } from "@/lib/richContent";
import {
  promptImageSrc,
  storagePathFromPromptImageSrc,
} from "@/lib/promptImagePath";
import { removePromptImagesForDiscussion } from "@/lib/promptImagesCleanup";
import { providerFrom } from "@/lib/llmProviders";
import { modelForTier } from "@/lib/modelTiers";
import { PROVIDER_ENTRIES } from "@/lib/llm/registry";
import {
  FROM_QUICK_QUESTIONS_CELL_TYPE,
  NEW_NOTEBOOK_CATEGORY,
  NEW_QUICK_QUESTION_NAME,
  QUICK_QUESTIONS_CATEGORY,
  QUICK_QUESTIONS_NAME,
  TITLE_INSTRUCTION,
  TITLE_MAX_OUTPUT_TOKENS,
  TITLE_TIMEOUT_MS,
  isQuickQuestionsNotebook,
  quickQuestionName,
  titleFromReply,
  titleRequestText,
  uniqueDiscussionName,
} from "@/lib/quickQuestions";

// Task U31g (design part 12). The built-in Quick questions notebook:
//
//   { action: "ensure" }  makes the user's Quick questions notebook if it
//                         is missing, and returns it (the page calls this
//                         once on load).
//   { action: "new" }     a new quick question: an empty discussion in it,
//                         named "New quick question" until its Run.
//   { action: "name", discussionId }
//                         after a quick question's first answer: titles it
//                         from that answer (task U31k, 12-D9) by one short
//                         request to the Run's provider and model, unless
//                         the user has renamed it. If that request fails,
//                         the name comes from the prompt, as before.
//   { action: "copy", discussionId, notebookId | newNotebookName }
//                         12-D2, "Copy to notebook…": a new discussion in
//                         the chosen (or a new) notebook, with the quick
//                         question's whole thread (task U31k: its first
//                         question, follow-ups and answers), each answer
//                         marked as coming from Quick questions. The quick
//                         question stays.
//   { action: "notebook", discussionId }
//                         Task U31k (12-D12, 12-D13), "New notebook from
//                         this": a new notebook at once, named after the
//                         quick question, category Personal Research, no
//                         system prompt, with the whole thread as its
//                         first discussion. The quick question stays.
//   { action: "tidy", keep? }
//                         Task U31k (12-D15): removes the quick questions
//                         that hold no turn at all (left by earlier
//                         prototypes, or a new one left unsent), except
//                         `keep` (the one open in the page) and one that
//                         is running.
//   { action: "discard", discussionId }
//                         12-D15: removes that quick question if it still
//                         holds no turn (a new one left unsent).
//
//   GET                   Task U31k (12-D17): the turns of every quick
//                         question, oldest first, for the Explorer's rows:
//                         { turns: [{ id, discussion_id, prompt_text }] }.
//
// Everything goes through the caller's own session and row-level
// security, like every other route. No database change: see
// lib/quickQuestions.ts.

type Supabase = SupabaseClient;

interface NotebookRow {
  id: string;
  name: string;
  is_system: boolean;
  category: string | null;
  created_at: string;
}

async function ensureNotebook(
  supabase: Supabase,
  userId: string,
): Promise<NotebookRow> {
  const find = () =>
    supabase
      .from("notebooks")
      .select("id, name, is_system, category, created_at")
      .eq("is_system", true)
      .eq("category", QUICK_QUESTIONS_CATEGORY)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

  const { data: found, error } = await find();
  if (error) throw error;
  if (found && found.length > 0) return found[0] as NotebookRow;

  const { error: insertError } = await supabase.from("notebooks").insert({
    user_id: userId,
    name: QUICK_QUESTIONS_NAME,
    is_system: true,
    category: QUICK_QUESTIONS_CATEGORY,
    system_prompt: null,
  });
  // 23505: another first load made it a moment ago, if the unique index
  // proposed as U31g-D1 is in place; the select below finds that one.
  if (insertError && insertError.code !== "23505") throw insertError;

  // Two first loads at once (two tabs) can each insert one. Nothing in
  // the database forbids that without a migration (U31g-D1), so the
  // oldest is kept and any later, still empty, ones are removed.
  const { data: after, error: afterError } = await find();
  if (afterError) throw afterError;
  const rows = (after ?? []) as NotebookRow[];
  for (const extra of rows.slice(1)) {
    const { count } = await supabase
      .from("discussions")
      .select("id", { count: "exact", head: true })
      .eq("notebook_id", extra.id);
    if (count === 0) {
      await supabase.from("notebooks").delete().eq("id", extra.id);
    }
  }
  return rows[0];
}

async function discussionNames(
  supabase: Supabase,
  notebookId: string,
  except?: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("discussions")
    .select("id, name")
    .eq("notebook_id", notebookId);
  if (error) throw error;
  return (data ?? [])
    .filter((d) => d.id !== except)
    .map((d) => d.name as string);
}

// Inserts a discussion under a name not yet used in the notebook; one
// retry if another insert took the name in between.
async function insertDiscussion(
  supabase: Supabase,
  userId: string,
  notebookId: string,
  base: string,
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const name = uniqueDiscussionName(
      base,
      await discussionNames(supabase, notebookId),
    );
    const { data, error } = await supabase
      .from("discussions")
      .insert({ notebook_id: notebookId, user_id: userId, name })
      .select("id, name, notebook_id")
      .single();
    if (!error)
      return data as { id: string; name: string; notebook_id: string };
    if (error.code !== "23505" || attempt === 1) throw error;
  }
  throw new Error("unreachable");
}

// The quick question (a discussion in the caller's Quick questions
// notebook), or null when it is not one or is gone.
async function readQuickQuestion(supabase: Supabase, discussionId: string) {
  const { data, error } = await supabase
    .from("discussions")
    .select(
      "id, name, notebook_id, total_time_ms, notebooks(is_system, category)",
    )
    .eq("id", discussionId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const notebook = data.notebooks as unknown as {
    is_system: boolean;
    category: string | null;
  } | null;
  if (!isQuickQuestionsNotebook(notebook)) return null;
  return data as {
    id: string;
    name: string;
    notebook_id: string;
    total_time_ms: number | null;
  };
}

// Copies each picture of a prompt into the new discussion's own folder,
// so deleting the quick question (which removes its pictures) leaves the
// copy whole.
async function copyPictures(
  supabase: Supabase,
  userId: string,
  discussionId: string,
  content: RichContent | null,
): Promise<RichContent | null> {
  if (!content) return null;
  async function walk(node: RichContent): Promise<RichContent> {
    if (node.type === "image" && typeof node.attrs?.src === "string") {
      const from = storagePathFromPromptImageSrc(node.attrs.src);
      if (from) {
        const extension = from.split(".").pop() ?? "png";
        const to = `${userId}/${discussionId}/${crypto.randomUUID()}.${extension}`;
        const { error } = await supabase.storage
          .from("prompt-images")
          .copy(from, to);
        if (error) throw error;
        return { ...node, attrs: { ...node.attrs, src: promptImageSrc(to) } };
      }
    }
    if (Array.isArray(node.content)) {
      const children: RichContent[] = [];
      for (const child of node.content) children.push(await walk(child));
      return { ...node, content: children };
    }
    return node;
  }
  return walk(content);
}

interface ThreadTurn {
  prompt_text: string;
  prompt_content: unknown;
  response: string | null;
  model: string | null;
  resolved_model: string | null;
  created_at: string;
}

// The quick question's whole thread, oldest first: only answered turns
// (a turn whose Run failed before any answer is left out).
async function readThread(
  supabase: Supabase,
  discussionId: string,
): Promise<ThreadTurn[]> {
  const { data, error } = await supabase
    .from("responses")
    .select(
      "prompt_text, prompt_content, response, model, resolved_model, created_at",
    )
    .eq("discussion_id", discussionId)
    .not("response", "is", null)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as ThreadTurn[]).filter(
    (t) => (t.response ?? "").trim().length > 0,
  );
}

// Copies the thread into a new discussion of `notebookId`, named after the
// quick question; removes what it made if any step fails. Task U31l
// (3-D6): the copy also carries the quick question's measured run time,
// so the notebook's and the discussion's labels count the copied answers
// (with the copied rows themselves, see activityRollup.ts).
async function copyThread(
  supabase: Supabase,
  userId: string,
  notebookId: string,
  name: string,
  thread: ThreadTurn[],
  totalTimeMs: number,
) {
  const discussion = await insertDiscussion(supabase, userId, notebookId, name);
  try {
    if (totalTimeMs > 0) {
      const { error: timeError } = await supabase
        .from("discussions")
        .update({ total_time_ms: totalTimeMs })
        .eq("id", discussion.id);
      if (timeError) throw timeError;
    }
    const rows = [];
    for (const turn of thread) {
      rows.push({
        discussion_id: discussion.id,
        user_id: userId,
        prompt_text: turn.prompt_text,
        prompt_content: await copyPictures(
          supabase,
          userId,
          discussion.id,
          (turn.prompt_content as RichContent | null) ?? null,
        ),
        response: turn.response,
        model: turn.model,
        resolved_model: turn.resolved_model,
        created_at: turn.created_at,
        cell_type: FROM_QUICK_QUESTIONS_CELL_TYPE,
      });
    }
    const { error } = await supabase.from("responses").insert(rows);
    if (error) throw error;
  } catch (copyError) {
    await removePromptImagesForDiscussion(supabase, userId, discussion.id);
    await supabase.from("discussions").delete().eq("id", discussion.id);
    throw copyError;
  }
  return discussion;
}

// Task U31k (12-D9): a few words naming what the answer names, from the
// provider and model the Run used (the user's choice) and the user's own
// key. Null when it cannot be had; the caller then names it from the
// prompt. Never logged: the question, the answer, the reply or the key.
async function titleFromAnswer(
  supabase: Supabase,
  user: { id: string; user_metadata?: Record<string, unknown> },
  question: string,
  answer: string,
): Promise<string | null> {
  const providerId = providerFrom(user.user_metadata?.llm_provider);
  const entry = PROVIDER_ENTRIES[providerId];
  const keyResult = await entry.resolveKey(supabase, user.id);
  if ("failure" in keyResult) return null;
  const signal = AbortSignal.timeout(TITLE_TIMEOUT_MS);
  try {
    let text = "";
    const events = await entry.provider.stream({
      apiKey: keyResult.key,
      model: modelForTier(user.user_metadata?.model_tier, providerId),
      maxTokens: TITLE_MAX_OUTPUT_TOKENS,
      systemPrompt: TITLE_INSTRUCTION,
      history: [],
      prompt: [{ type: "text", text: titleRequestText(question, answer) }],
      signal,
    });
    for await (const event of events) {
      if (event.type === "text") text += event.text;
    }
    return titleFromReply(text);
  } catch (caught) {
    console.error(
      `[quick-questions] title request failed provider=${providerId} ${signal.aborted ? "timeout" : caught instanceof Error ? caught.name : "unknown"}`,
    );
    return null;
  }
}

// Ids of the caller's quick questions that hold no turn at all.
async function emptyQuickQuestions(
  supabase: Supabase,
  notebookId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("discussions")
    .select("id, responses(count)")
    .eq("notebook_id", notebookId);
  if (error) throw error;
  return (
    (data ?? []) as unknown as { id: string; responses: { count: number }[] }[]
  )
    .filter((d) => (d.responses?.[0]?.count ?? 0) === 0)
    .map((d) => d.id);
}

async function removeDiscussion(
  supabase: Supabase,
  userId: string,
  discussionId: string,
) {
  await removePromptImagesForDiscussion(supabase, userId, discussionId);
  const { error } = await supabase
    .from("discussions")
    .delete()
    .eq("id", discussionId);
  if (error) throw error;
}

async function handleGet() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { data: notebooks, error } = await supabase
    .from("notebooks")
    .select("id")
    .eq("is_system", true)
    .eq("category", QUICK_QUESTIONS_CATEGORY);
  if (error) throw error;
  const ids = (notebooks ?? []).map((n) => n.id as string);
  if (ids.length === 0) return Response.json({ turns: [] });
  const { data: turns, error: turnsError } = await supabase
    .from("responses")
    .select("id, discussion_id, prompt_text, discussions!inner(notebook_id)")
    .in("discussions.notebook_id", ids)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (turnsError) throw turnsError;
  return Response.json({
    turns: (turns ?? []).map((t) => ({
      id: t.id,
      discussion_id: t.discussion_id,
      prompt_text: t.prompt_text,
    })),
  });
}

async function handlePost(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    action?: unknown;
    discussionId?: unknown;
    notebookId?: unknown;
    newNotebookName?: unknown;
    keep?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }

  if (body.action === "ensure") {
    const notebook = await ensureNotebook(supabase, user.id);
    return Response.json(notebook);
  }

  if (body.action === "new") {
    const notebook = await ensureNotebook(supabase, user.id);
    const discussion = await insertDiscussion(
      supabase,
      user.id,
      notebook.id,
      NEW_QUICK_QUESTION_NAME,
    );
    return Response.json(discussion, { status: 201 });
  }

  if (body.action === "tidy") {
    const notebook = await ensureNotebook(supabase, user.id);
    const keep = typeof body.keep === "string" ? body.keep : null;
    const { data: lock } = await supabase
      .from("execution_locks")
      .select("discussion_id")
      .maybeSingle();
    const removed: string[] = [];
    for (const id of await emptyQuickQuestions(supabase, notebook.id)) {
      if (id === keep || id === lock?.discussion_id) continue;
      await removeDiscussion(supabase, user.id, id);
      removed.push(id);
    }
    return Response.json({ removed });
  }

  if (typeof body.discussionId !== "string" || !body.discussionId) {
    return Response.json(
      { error: "discussionId is required." },
      { status: 400 },
    );
  }
  const question = await readQuickQuestion(supabase, body.discussionId);
  if (!question) {
    return Response.json({ error: DISCUSSION_GONE }, { status: 404 });
  }
  if (body.action === "discard") {
    const empty = await emptyQuickQuestions(supabase, question.notebook_id);
    if (!empty.includes(question.id)) {
      return Response.json({ removed: false });
    }
    await removeDiscussion(supabase, user.id, question.id);
    return Response.json({ removed: true });
  }

  const thread = await readThread(supabase, question.id);
  const turn = thread[0];

  if (body.action === "name") {
    // Only a quick question still called "New quick question" (or "New
    // quick question (2)" …) is named; a name the user gave stays.
    if (!turn || !question.name.startsWith(NEW_QUICK_QUESTION_NAME)) {
      return Response.json({ name: question.name });
    }
    const title =
      (await titleFromAnswer(
        supabase,
        user,
        turn.prompt_text,
        turn.response ?? "",
      )) ?? quickQuestionName(turn.prompt_text);
    const name = uniqueDiscussionName(
      title,
      await discussionNames(supabase, question.notebook_id, question.id),
    );
    const { error } = await supabase
      .from("discussions")
      .update({ name })
      .eq("id", question.id);
    if (error) {
      if (error.code === "23505") return Response.json({ name: question.name });
      throw error;
    }
    return Response.json({ name });
  }

  if (body.action === "copy") {
    if (!turn) {
      return Response.json(
        {
          error:
            "This quick question has no answer yet, so there is nothing to copy.",
        },
        { status: 409 },
      );
    }
    let target: { id: string; name: string };
    let madeNotebook = false;
    if (typeof body.newNotebookName === "string") {
      const name = body.newNotebookName.trim();
      if (!name) {
        return Response.json(
          { error: "Give the new notebook a name." },
          { status: 400 },
        );
      }
      const { data, error } = await supabase
        .from("notebooks")
        .insert({ user_id: user.id, name, category: null, system_prompt: null })
        .select("id, name")
        .single();
      if (error) throw error;
      target = data as { id: string; name: string };
      madeNotebook = true;
    } else if (typeof body.notebookId === "string" && body.notebookId) {
      const { data, error } = await supabase
        .from("notebooks")
        .select("id, name, is_system, category")
        .eq("id", body.notebookId)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return Response.json({ error: NOTEBOOK_GONE }, { status: 404 });
      }
      if (isQuickQuestionsNotebook(data)) {
        return Response.json(
          { error: "Choose one of your own notebooks." },
          { status: 400 },
        );
      }
      target = { id: data.id, name: data.name };
    } else {
      return Response.json(
        { error: "notebookId or newNotebookName is required." },
        { status: 400 },
      );
    }

    let discussion: { id: string; name: string };
    try {
      discussion = await copyThread(
        supabase,
        user.id,
        target.id,
        question.name,
        thread,
        question.total_time_ms ?? 0,
      );
    } catch (copyError) {
      // Leave nothing half made.
      if (madeNotebook) {
        await supabase.from("notebooks").delete().eq("id", target.id);
      }
      throw copyError;
    }
    return Response.json(
      {
        notebookId: target.id,
        notebookName: target.name,
        discussionId: discussion.id,
        discussionName: discussion.name,
      },
      { status: 201 },
    );
  }

  if (body.action === "notebook") {
    if (!turn) {
      return Response.json(
        {
          error:
            "This quick question has no answer yet, so there is nothing to make a notebook from.",
        },
        { status: 409 },
      );
    }
    // Named after the quick question; "(2)" … if one of the user's own
    // notebooks already has that name.
    const { data: own, error: ownError } = await supabase
      .from("notebooks")
      .select("name, is_system");
    if (ownError) throw ownError;
    const notebookName = uniqueDiscussionName(
      question.name,
      (own ?? [])
        .filter((n) => n.is_system !== true)
        .map((n) => (n.name as string | null) ?? ""),
    );
    const { data: made, error: madeError } = await supabase
      .from("notebooks")
      .insert({
        user_id: user.id,
        name: notebookName,
        category: NEW_NOTEBOOK_CATEGORY,
        system_prompt: null,
      })
      .select("id, name")
      .single();
    if (madeError) throw madeError;
    let discussion: { id: string; name: string };
    try {
      discussion = await copyThread(
        supabase,
        user.id,
        made.id as string,
        question.name,
        thread,
        question.total_time_ms ?? 0,
      );
    } catch (copyError) {
      await supabase.from("notebooks").delete().eq("id", made.id);
      throw copyError;
    }
    return Response.json(
      {
        notebookId: made.id,
        notebookName: made.name,
        discussionId: discussion.id,
        discussionName: discussion.name,
      },
      { status: 201 },
    );
  }

  return Response.json({ error: "Unknown action." }, { status: 400 });
}

export const GET = withRouteErrorHandling(handleGet);
export const POST = withRouteErrorHandling(handlePost);
