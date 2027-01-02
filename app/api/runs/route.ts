import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { FROM_QUICK_QUESTIONS_CELL_TYPE } from "@/lib/quickQuestions";
import {
  restoreRow,
  restoreTimeMs,
  runTimeMs,
  type DeletedRun,
  type StoredRun,
} from "@/lib/runEdits";

// Task U31o (design 11.9, the Edit tab). DELETE /api/runs?id=<run id>
// deletes one run of a discussion; POST /api/runs with the DeletedRun
// that DELETE returned brings it back (Undo). Both use the caller's own
// session, so the row rules decide what is theirs: no service key, no
// database change (11-Q2 (a)). lib/runEdits.ts says what a run is and
// what happens to its time.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const RUN_GONE = "This run is no longer in the discussion.";
const RUNNING = "A Run is going in this discussion. Wait until the Run ends.";

async function signedInUser(supabase: Supabase) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

// Like deleting a discussion: never while a Run is writing to it.
async function isRunning(supabase: Supabase, discussionId: string) {
  const { data, error } = await supabase.rpc(
    "discussion_has_active_execution_lock",
    { p_discussion_id: discussionId },
  );
  if (error) throw error;
  return Boolean(data);
}

// The discussion's stored total, changed by `deltaMs` and never below 0.
// Read, then written, as the Run's own update does (app/api/execute).
async function changeTotal(
  supabase: Supabase,
  discussionId: string,
  deltaMs: number,
) {
  if (deltaMs === 0) return;
  const { data, error } = await supabase
    .from("discussions")
    .select("total_time_ms")
    .eq("id", discussionId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const next = Math.max(0, (data.total_time_ms ?? 0) + deltaMs);
  const { error: updateError } = await supabase
    .from("discussions")
    .update({ total_time_ms: next })
    .eq("id", discussionId);
  if (updateError) throw updateError;
}

async function handleDelete(request: Request) {
  const supabase = await createClient();
  const user = await signedInUser(supabase);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id is required." }, { status: 400 });

  const { data: run, error: readError } = await supabase
    .from("responses")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!run) return Response.json({ error: RUN_GONE }, { status: 404 });
  const stored = run as StoredRun;

  if (await isRunning(supabase, stored.discussion_id)) {
    return Response.json({ error: RUNNING }, { status: 409 });
  }

  // The run's own time (lib/runEdits.ts, runTimeMs): the timing rows of
  // the discussion from the run's start, up to the next run's start.
  const [{ data: next, error: nextError }, { data: timings, error: tError }] =
    await Promise.all([
      supabase
        .from("responses")
        .select("created_at")
        .eq("discussion_id", stored.discussion_id)
        .gt("created_at", stored.created_at)
        .order("created_at", { ascending: true })
        .limit(1),
      supabase
        .from("execution_timings")
        .select("created_at, total_ms")
        .eq("discussion_id", stored.discussion_id)
        .gte("created_at", stored.created_at)
        .order("created_at", { ascending: true })
        .limit(20),
    ]);
  if (nextError) throw nextError;
  if (tError) throw tError;
  const timeMs = runTimeMs(
    stored,
    FROM_QUICK_QUESTIONS_CELL_TYPE,
    timings ?? [],
    next?.[0]?.created_at ?? null,
  );

  const { data: deleted, error: deleteError } = await supabase
    .from("responses")
    .delete()
    .eq("id", id)
    .select("id");
  if (deleteError) throw deleteError;
  if (!deleted || deleted.length === 0) {
    return Response.json({ error: RUN_GONE }, { status: 404 });
  }

  try {
    await changeTotal(supabase, stored.discussion_id, -timeMs);
  } catch (totalError) {
    // The run is gone; a total that could not follow is not worth
    // failing the delete over (the Run's own update is treated alike).
    console.error("[run-delete-total-failed]", totalError);
  }

  const body: DeletedRun = { run: stored, timeMs };
  return Response.json(body);
}

async function handlePost(request: Request) {
  const supabase = await createClient();
  const user = await signedInUser(supabase);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as {
    run?: unknown;
    timeMs?: unknown;
  } | null;
  const row = restoreRow(body?.run, user.id);
  if (!row) {
    return Response.json(
      { error: "Not a run to bring back." },
      { status: 400 },
    );
  }
  const timeMs = restoreTimeMs(body?.timeMs);

  // The discussion must still be there, and the caller's (row rules).
  const { data: discussion, error: discussionError } = await supabase
    .from("discussions")
    .select("id")
    .eq("id", row.discussion_id)
    .maybeSingle();
  if (discussionError) throw discussionError;
  if (!discussion) {
    return Response.json(
      { error: "The discussion is no longer there." },
      { status: 404 },
    );
  }
  if (await isRunning(supabase, row.discussion_id)) {
    return Response.json({ error: RUNNING }, { status: 409 });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("responses")
    .insert(row)
    .select("*")
    .single();
  if (insertError) {
    // Already back (a second Undo from another tab, say).
    if (insertError.code === "23505") {
      return Response.json(
        { error: "This run is already in the discussion." },
        { status: 409 },
      );
    }
    throw insertError;
  }

  try {
    await changeTotal(supabase, row.discussion_id, timeMs);
  } catch (totalError) {
    console.error("[run-restore-total-failed]", totalError);
  }

  return Response.json({ run: inserted as StoredRun, timeMs });
}

export const DELETE = withRouteErrorHandling(handleDelete);
export const POST = withRouteErrorHandling(handlePost);
