import { createClient } from "@/utils/supabase/server";
import { isAdmin } from "@/lib/isAdmin";

// Task U64 (U63-D9). Whether PostHog may record this browser's session:
// only for a signed-in person who is an admin in user_roles (the
// deployment's owner). Everyone else is never recorded
// (instrumentation-client.ts starts the recorder only on { record: true }).
// Not signed in, or any error: no recording.
export async function GET(): Promise<Response> {
  let record = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) record = await isAdmin(supabase, user.id);
  } catch {
    record = false;
  }
  return Response.json(
    { record },
    { headers: { "cache-control": "private, no-store" } },
  );
}
