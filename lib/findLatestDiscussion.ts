import type { SupabaseClient } from "@supabase/supabase-js";

// Plain lookup — the caller's most recently created discussion, or null if
// they have none. Same recency ordering as DiscussionList. This used to
// also create a notebook + discussion when none existed (as ensureDiscussion),
// but real creation (NotebookCreator) and a working "no discussion selected"
// empty state (ExecuteTester) both exist now, so silently resurrecting a
// generic discussion is no longer justified — a caller with zero discussions
// just gets null.
export async function findLatestDiscussion(
  supabase: SupabaseClient,
  userId: string,
): Promise<string | null> {
  // Task U31j (12-D6): never a discussion in a built-in notebook (Quick
  // questions, Tutorials), so pact-web does not open on one; the browser
  // then settles on the remembered own notebook (lib/startNotebook.ts).
  const { data: builtIn, error: builtInError } = await supabase
    .from("notebooks")
    .select("id")
    .eq("user_id", userId)
    .eq("is_system", true);
  if (builtInError) {
    throw builtInError;
  }
  let query = supabase.from("discussions").select("id").eq("user_id", userId);
  const builtInIds = (builtIn ?? []).map((n) => n.id as string);
  if (builtInIds.length > 0) {
    query = query.not("notebook_id", "in", `(${builtInIds.join(",")})`);
  }
  const { data: latest, error } = await query
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return latest ? (latest.id as string) : null;
}
