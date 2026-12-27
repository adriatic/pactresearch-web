import { createClient } from "@/utils/supabase/server";
import { withRouteErrorHandling } from "@/lib/withRouteErrorHandling";
import { trace } from "@opentelemetry/api";

const tracer = trace.getTracer("pact-api");

async function handleGet(request: Request) {
  const supabase = await createClient();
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

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const discussionId = searchParams.get("discussionId");

  if (!discussionId) {
    return Response.json(
      { error: "discussionId is required." },
      { status: 400 },
    );
  }
  trace.getActiveSpan()?.setAttribute("pact.discussion_id", discussionId);

  // Session-scoped client: RLS ("Users manage their own discussions")
  // restricts this to discussions the caller owns, so a discussionId
  // belonging to another user is indistinguishable here from one that
  // doesn't exist at all — both are just "not found" from this caller's
  // perspective. Same pattern as POST /api/discussions' notebook check.
  //
  // Task U31h (finding P7-F1): the existence check and the responses
  // select run side by side, not one after the other -- every discussion
  // switch waits for this route, and on a hosted database each query is
  // a network round trip. RLS limits both queries alike, so running the
  // select first can never reveal another user's rows: a discussion the
  // caller cannot see yields no responses and the 404 below.
  const [
    { data: discussion, error: discussionError },
    { data: responses, error },
  ] = await Promise.all([
    tracer.startActiveSpan("existence-check", async (span) => {
      try {
        return await supabase
          .from("discussions")
          .select("id")
          .eq("id", discussionId)
          .maybeSingle();
      } finally {
        span.end();
      }
    }),
    tracer.startActiveSpan("responses-select", async (span) => {
      try {
        return await supabase
          .from("responses")
          .select("*")
          .eq("discussion_id", discussionId)
          .order("created_at", { ascending: true });
      } finally {
        span.end();
      }
    }),
  ]);

  if (discussionError) {
    throw discussionError;
  }

  if (!discussion) {
    return Response.json({ error: "Discussion not found." }, { status: 404 });
  }

  if (error) {
    throw error;
  }

  return Response.json(responses);
}

export const GET = withRouteErrorHandling(handleGet);
