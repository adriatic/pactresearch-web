import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { DISCUSSION_GONE, NOTEBOOK_GONE } from "@/lib/goneMessages";
import type { RichContent } from "@/lib/richContent";
import {
  promptImageSrc,
  storagePathFromPromptImageSrc,
} from "@/lib/promptImagePath";
import {
  FROM_QUICK_QUESTIONS_CELL_TYPE,
  NEW_QUICK_QUESTION_NAME,
  QUICK_QUESTIONS_CATEGORY,
  QUICK_QUESTIONS_NAME,
  isQuickQuestionsNotebook,
  quickQuestionName,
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
//                         after a quick question's Run: names it after its
//                         prompt, unless the user has renamed it.
//   { action: "copy", discussionId, notebookId | newNotebookName }
//                         12-D2, "Copy to notebook…": a new discussion in
//                         the chosen (or a new) notebook, with the quick
//                         question's prompt and answer as its first turn,
//                         marked as coming from Quick questions. The quick
//                         question stays.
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
    .select("id, name, notebook_id, notebooks(is_system, category)")
    .eq("id", discussionId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const notebook = data.notebooks as unknown as {
    is_system: boolean;
    category: string | null;
  } | null;
  if (!isQuickQuestionsNotebook(notebook)) return null;
  return data as { id: string; name: string; notebook_id: string };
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
  const { data: turns, error: turnsError } = await supabase
    .from("responses")
    .select(
      "prompt_text, prompt_content, response, model, resolved_model, created_at",
    )
    .eq("discussion_id", question.id)
    .not("response", "is", null)
    .order("created_at", { ascending: true })
    .limit(1);
  if (turnsError) throw turnsError;
  const turn = turns?.[0];

  if (body.action === "name") {
    // Only a quick question still called "New quick question" (or "New
    // quick question (2)" …) is named; a name the user gave stays.
    if (!turn || !question.name.startsWith(NEW_QUICK_QUESTION_NAME)) {
      return Response.json({ name: question.name });
    }
    const name = uniqueDiscussionName(
      quickQuestionName(turn.prompt_text),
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

    const discussion = await insertDiscussion(
      supabase,
      user.id,
      target.id,
      question.name,
    );
    try {
      const promptContent = await copyPictures(
        supabase,
        user.id,
        discussion.id,
        (turn.prompt_content as RichContent | null) ?? null,
      );
      const { error } = await supabase.from("responses").insert({
        discussion_id: discussion.id,
        user_id: user.id,
        prompt_text: turn.prompt_text,
        prompt_content: promptContent,
        response: turn.response,
        model: turn.model,
        resolved_model: turn.resolved_model,
        created_at: turn.created_at,
        cell_type: FROM_QUICK_QUESTIONS_CELL_TYPE,
      });
      if (error) throw error;
    } catch (copyError) {
      // Leave nothing half made.
      await supabase.from("discussions").delete().eq("id", discussion.id);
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

  return Response.json({ error: "Unknown action." }, { status: 400 });
}

export const POST = withRouteErrorHandling(handlePost);
