import { beforeAll, describe, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  createClient as createServiceClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { getDiscussionRollup } from "@/lib/activityRollup";

// Task U31o (design 11.9, the Edit tab): DELETE and POST /api/runs
// against the local database, through a signed-in user's own session, so
// the row rules apply exactly as on a Preview. This is the proof for
// 11-Q2 (a): a run can be deleted and brought back, with its own id,
// time and content, by pact-web's existing tables and rules, with no
// database change.

interface LocalSupabaseStatus {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
}

function runLocalSql(sql: string): void {
  execFileSync("npx", ["supabase", "db", "query", "--local", sql], {
    stdio: "inherit",
  });
}

function getLocalSupabaseStatus(): LocalSupabaseStatus {
  const output = execFileSync("npx", ["supabase", "status", "-o", "json"], {
    encoding: "utf-8",
  });
  return JSON.parse(output) as LocalSupabaseStatus;
}

type CookieRecord = { name: string; value: string };
let currentCookies: CookieRecord[] = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => currentCookies,
    get: (name: string) => currentCookies.find((c) => c.name === name),
    set: () => {},
  }),
}));

const { DELETE, POST } = await import("@/app/api/runs/route");

const del = (id: string) =>
  DELETE(
    new Request(`http://localhost/api/runs?id=${id}`, { method: "DELETE" }),
  );
const restore = (body: unknown) =>
  POST(
    new Request("http://localhost/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("/api/runs", () => {
  let API_URL: string;
  let ANON_KEY: string;
  let admin: SupabaseClient;

  beforeAll(async () => {
    execFileSync("npx", ["supabase", "db", "reset"], { stdio: "inherit" });
    runLocalSql(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON public.notebooks, " +
        "public.discussions, public.responses, public.execution_locks " +
        "TO anon, authenticated, service_role;",
    );
    const status = getLocalSupabaseStatus();
    API_URL = status.API_URL;
    ANON_KEY = status.ANON_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = API_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = ANON_KEY;
    admin = createServiceClient(API_URL, status.SERVICE_ROLE_KEY);
  }, 120000);

  async function signedInUser() {
    const email = `runs-route-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const password = "correct horse battery staple 15!";
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error("no user");
    const cookies: CookieRecord[] = [];
    const jar = createServerClient(API_URL, ANON_KEY, {
      cookies: {
        getAll: () => cookies,
        setAll: (set) =>
          set.forEach(({ name, value }) => {
            const found = cookies.find((c) => c.name === name);
            if (found) found.value = value;
            else cookies.push({ name, value });
          }),
      },
    });
    const { error: signInError } = await jar.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) throw signInError;
    return { userId: created.user.id, cookies, client: jar };
  }

  const at = (minute: number, second = 0) =>
    new Date(Date.UTC(2026, 11, 30, 9, minute, second)).toISOString();

  // A discussion with three runs a minute apart, each with its timing row
  // written 20 seconds after it started; total 1200 + 3400 + 250 ms.
  async function seedDiscussion(userId: string, name: string) {
    const { data: notebook } = await admin
      .from("notebooks")
      .insert({ user_id: userId, name: `${name} notebook` })
      .select()
      .single();
    const { data: discussion } = await admin
      .from("discussions")
      .insert({
        notebook_id: notebook!.id,
        user_id: userId,
        name,
        total_time_ms: 4850,
      })
      .select()
      .single();
    const runs = [];
    for (const [i, ms] of [1200, 3400, 250].entries()) {
      const { data: row } = await admin
        .from("responses")
        .insert({
          discussion_id: discussion!.id,
          user_id: userId,
          prompt_text: `Prompt ${i + 1}`,
          prompt_content: { type: "doc", content: [] },
          response: `Answer ${i + 1}`,
          model: "claude",
          resolved_model: "claude-e2e-mock",
          cell_type: "assistant",
          image_path:
            i === 1 ? `${userId}/${discussion!.id}/picture.png` : null,
          image_mime_type: i === 1 ? "image/png" : null,
          created_at: at(i + 1),
        })
        .select()
        .single();
      await admin.from("execution_timings").insert({
        user_id: userId,
        discussion_id: discussion!.id,
        total_ms: ms,
        created_at: at(i + 1, 20),
      });
      runs.push(row!);
    }
    return { discussionId: discussion!.id as string, runs };
  }

  async function total(discussionId: string) {
    const { data } = await admin
      .from("discussions")
      .select("total_time_ms")
      .eq("id", discussionId)
      .single();
    return data!.total_time_ms as number;
  }

  async function runIds(discussionId: string) {
    const { data } = await admin
      .from("responses")
      .select("id")
      .eq("discussion_id", discussionId)
      .order("created_at");
    return (data ?? []).map((r) => r.id as string);
  }

  test("delete removes the whole run and takes its own time off the total; undo brings back the same row and time", async () => {
    const { userId, cookies } = await signedInUser();
    currentCookies = cookies;
    const { discussionId, runs } = await seedDiscussion(userId, "Delete one");

    const response = await del(runs[1].id);
    expect(response.status).toBe(200);
    const deleted = await response.json();
    expect(deleted.timeMs).toBe(3400);
    expect(deleted.run).toEqual(runs[1]);
    expect(await runIds(discussionId)).toEqual([runs[0].id, runs[2].id]);
    expect(await total(discussionId)).toBe(4850 - 3400);

    const back = await restore(deleted);
    expect(back.status).toBe(200);
    expect(await runIds(discussionId)).toEqual(runs.map((r) => r.id));
    const { data: row } = await admin
      .from("responses")
      .select("*")
      .eq("id", runs[1].id)
      .single();
    // Same id, time, prompt, answer, model and picture.
    expect(row).toEqual(runs[1]);
    expect(await total(discussionId)).toBe(4850);
  });

  test("a second undo of the same run is refused and changes nothing", async () => {
    const { userId, cookies } = await signedInUser();
    currentCookies = cookies;
    const { discussionId, runs } = await seedDiscussion(userId, "Twice");
    const deleted = await (await del(runs[0].id)).json();
    expect((await restore(deleted)).status).toBe(200);
    expect((await restore(deleted)).status).toBe(409);
    expect(await runIds(discussionId)).toEqual(runs.map((r) => r.id));
    expect(await total(discussionId)).toBe(4850);
  });

  test("with every run deleted the discussion reads no runs, though the timing rows stay", async () => {
    const { userId, cookies, client } = await signedInUser();
    currentCookies = cookies;
    const { discussionId, runs } = await seedDiscussion(userId, "All gone");
    for (const r of runs) expect((await del(r.id)).status).toBe(200);
    expect(await total(discussionId)).toBe(0);
    const { count } = await admin
      .from("execution_timings")
      .select("id", { count: "exact", head: true })
      .eq("discussion_id", discussionId);
    expect(count).toBe(3);
    const rollup = await getDiscussionRollup(client, discussionId);
    expect(rollup!.runCount).toBe(0);
    expect(rollup!.totalTimeMs).toBe(0);
  });

  test("a copy of a run in another discussion is a separate row and stays", async () => {
    const { userId, cookies } = await signedInUser();
    currentCookies = cookies;
    const first = await seedDiscussion(userId, "Original");
    const second = await seedDiscussion(userId, "Copy target");
    const { data: copy } = await admin
      .from("responses")
      .insert({
        discussion_id: second.discussionId,
        user_id: userId,
        prompt_text: first.runs[0].prompt_text,
        response: first.runs[0].response,
        model: "claude",
        cell_type: "from_quick_questions",
        created_at: at(9),
      })
      .select()
      .single();
    expect((await del(first.runs[0].id)).status).toBe(200);
    expect(await runIds(second.discussionId)).toContain(copy!.id);
    // A copied answer has no time of its own here: deleting it leaves the
    // total alone.
    const before = await total(second.discussionId);
    const deletedCopy = await (await del(copy!.id)).json();
    expect(deletedCopy.timeMs).toBe(0);
    expect(await total(second.discussionId)).toBe(before);
  });

  test("another user can neither delete nor bring back the run", async () => {
    const owner = await signedInUser();
    const { discussionId, runs } = await seedDiscussion(owner.userId, "Mine");
    currentCookies = owner.cookies;
    const deleted = await (await del(runs[2].id)).json();

    const stranger = await signedInUser();
    currentCookies = stranger.cookies;
    expect((await del(runs[0].id)).status).toBe(404);
    expect((await restore(deleted)).status).toBe(404);
    expect(await runIds(discussionId)).toEqual([runs[0].id, runs[1].id]);
  });

  test("while a Run holds the discussion's lock, delete and undo wait", async () => {
    const { userId, cookies } = await signedInUser();
    currentCookies = cookies;
    const { discussionId, runs } = await seedDiscussion(userId, "Locked");
    const deleted = await (await del(runs[2].id)).json();
    await admin.from("execution_locks").insert({
      user_id: userId,
      discussion_id: discussionId,
    });
    expect((await del(runs[0].id)).status).toBe(409);
    expect((await restore(deleted)).status).toBe(409);
    expect(await runIds(discussionId)).toEqual([runs[0].id, runs[1].id]);
  });

  test("a run that is not well formed is refused", async () => {
    const { cookies } = await signedInUser();
    currentCookies = cookies;
    expect((await restore({ run: { id: "x" }, timeMs: 5 })).status).toBe(400);
    expect((await del("00000000-0000-4000-8000-000000000000")).status).toBe(
      404,
    );
  });
});
