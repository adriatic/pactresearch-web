import { beforeAll, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import {
  createClient,
  type PostgrestError,
  type SupabaseClient,
} from "@supabase/supabase-js";

// Task U64 (U63-D1, U63-D5). The U63 live test, kept as tests against the
// local stack:
//   - a signed-in person cannot attach rows of their own to someone
//     else's notebook or discussion (U63 probe rows 78-84 and 98);
//   - the not-signed-in role gets "permission denied" on every table;
//   - every table in public has row-level security on.
// On main the parent-owner tests fail (the rows are accepted) and the
// anon tests fail (anon reads an empty list instead of being refused).

interface LocalSupabaseStatus {
  API_URL: string;
  ANON_KEY: string;
  PUBLISHABLE_KEY?: string;
  SERVICE_ROLE_KEY: string;
}

function localStatus(): LocalSupabaseStatus {
  const output = execFileSync("npx", ["supabase", "status", "-o", "json"], {
    encoding: "utf-8",
  });
  return JSON.parse(output) as LocalSupabaseStatus;
}

// Rows of a read-only query on the local database.
function localQuery<T>(sql: string): T[] {
  const output = execFileSync(
    "npx",
    ["supabase", "db", "query", "--local", "-o", "json", sql],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
  );
  // The CLI prints a bare JSON array of rows, or, when it detects an AI
  // agent's session, an object { boundary, rows, warning }. Other lines
  // may follow the JSON (in CI, a notice that a newer CLI exists): parse
  // from the first line that opens JSON to the last closing bracket that
  // gives valid JSON.
  const start = output.search(/^[[{]/m);
  for (
    let end = Math.max(output.lastIndexOf("]"), output.lastIndexOf("}"));
    end > start;
    end = Math.max(
      output.lastIndexOf("]", end - 1),
      output.lastIndexOf("}", end - 1),
    )
  ) {
    try {
      const parsed = JSON.parse(output.slice(start, end + 1)) as
        T[] | { rows: T[] };
      return Array.isArray(parsed) ? parsed : parsed.rows;
    } catch {
      // not the end of the JSON yet
    }
  }
  throw new Error("supabase db query printed no JSON");
}

const TABLES = [
  "notebooks",
  "discussions",
  "responses",
  "execution_locks",
  "execution_timings",
  "app_settings",
  "user_roles",
  "user_api_keys",
  "refine_conversations",
] as const;

const opts = { auth: { persistSession: false, autoRefreshToken: false } };

// Refused by row-level security: an error saying so, or (for an update
// or delete) no row touched.
function refusedByRls(result: {
  error: PostgrestError | null;
  data: unknown[] | null;
}) {
  if (result.error) {
    expect(result.error.code).toBe("42501");
  } else {
    expect(result.data ?? []).toHaveLength(0);
  }
}

describe("row-level security: parent owner, anon, RLS on", () => {
  let status: LocalSupabaseStatus;
  let admin: SupabaseClient;

  type Person = {
    id: string;
    client: SupabaseClient;
    notebookId: string;
    discussionId: string;
    responseId: string;
  };
  let A: Person;
  let B: Person;

  async function person(tag: string): Promise<Person> {
    const email = `u64-${tag}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@example.com`;
    const password = "correct horse battery staple 64!";
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error("no user");
    const client = createClient(status.API_URL, status.ANON_KEY, opts);
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw signIn.error;

    const nb = await client
      .from("notebooks")
      .insert({ user_id: data.user.id, name: `Notebook ${tag}` })
      .select("id")
      .single();
    if (nb.error) throw nb.error;
    const d = await client
      .from("discussions")
      .insert({ user_id: data.user.id, notebook_id: nb.data.id, name: "d1" })
      .select("id")
      .single();
    if (d.error) throw d.error;
    const r = await client
      .from("responses")
      .insert({
        user_id: data.user.id,
        discussion_id: d.data.id,
        prompt_text: "private prompt",
        response: "private answer",
      })
      .select("id")
      .single();
    if (r.error) throw r.error;
    return {
      id: data.user.id,
      client,
      notebookId: nb.data.id,
      discussionId: d.data.id,
      responseId: r.data.id,
    };
  }

  beforeAll(async () => {
    execFileSync("npx", ["supabase", "db", "reset"], { stdio: "inherit" });
    status = localStatus();
    admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, opts);
    A = await person("a");
    B = await person("b");
    // B holds a lock on B's discussion, as during a Run.
    const lock = await B.client
      .from("execution_locks")
      .insert({ user_id: B.id, discussion_id: B.discussionId });
    if (lock.error) throw lock.error;
  }, 120000);

  describe("a signed-in person cannot attach rows to someone else's (U63 rows 78-84, 98)", () => {
    test("row 78: own discussion into another person's notebook is refused", async () => {
      const r = await A.client
        .from("discussions")
        .insert({ user_id: A.id, notebook_id: B.notebookId, name: "planted" })
        .select();
      expect(r.error?.code).toBe("42501");
    });

    test("row 79: own response into another person's discussion is refused", async () => {
      const r = await A.client
        .from("responses")
        .insert({
          user_id: A.id,
          discussion_id: B.discussionId,
          prompt_text: "x",
        })
        .select();
      expect(r.error?.code).toBe("42501");
    });

    test("row 80: moving own discussion into another person's notebook is refused", async () => {
      const r = await A.client
        .from("discussions")
        .update({ notebook_id: B.notebookId, name: "moved by A" })
        .eq("id", A.discussionId)
        .select();
      refusedByRls(r);
      const after = await admin
        .from("discussions")
        .select("notebook_id")
        .eq("id", A.discussionId)
        .single();
      expect(after.data?.notebook_id).toBe(A.notebookId);
    });

    test("row 81: moving own response into another person's discussion is refused", async () => {
      const r = await A.client
        .from("responses")
        .update({ discussion_id: B.discussionId })
        .eq("id", A.responseId)
        .select();
      refusedByRls(r);
      const after = await admin
        .from("responses")
        .select("discussion_id")
        .eq("id", A.responseId)
        .single();
      expect(after.data?.discussion_id).toBe(A.discussionId);
    });

    test("row 82: pointing own lock at another person's discussion is refused", async () => {
      const own = await A.client
        .from("execution_locks")
        .insert({ user_id: A.id, discussion_id: A.discussionId });
      expect(own.error).toBeNull();
      const r = await A.client
        .from("execution_locks")
        .update({ discussion_id: B.discussionId })
        .eq("user_id", A.id)
        .select();
      refusedByRls(r);
      const planted = await A.client
        .from("execution_locks")
        .upsert({ user_id: A.id, discussion_id: B.discussionId })
        .select();
      expect(planted.error?.code).toBe("42501");
      const after = await admin
        .from("execution_locks")
        .select("discussion_id")
        .eq("user_id", A.id)
        .single();
      expect(after.data?.discussion_id).toBe(A.discussionId);
      await A.client.from("execution_locks").delete().eq("user_id", A.id);
    });

    test("row 83: own timing naming another person's discussion is refused", async () => {
      const r = await A.client
        .from("execution_timings")
        .insert({ user_id: A.id, discussion_id: B.discussionId, total_ms: 1 })
        .select();
      expect(r.error?.code).toBe("42501");
    });

    test("row 84: a name in another person's notebook is refused by RLS, not revealed by the name index", async () => {
      // B's notebook has a discussion named "d1". On main the unique name
      // index answered 23505, telling A that the name exists there.
      const r = await A.client
        .from("discussions")
        .insert({ user_id: A.id, notebook_id: B.notebookId, name: "d1" })
        .select();
      expect(r.error?.code).toBe("42501");
    });

    test("row 98: the owner can still use a name someone tried to plant", async () => {
      const name = "A's discussion in B's notebook";
      await A.client
        .from("discussions")
        .insert({ user_id: A.id, notebook_id: B.notebookId, name })
        .select();
      const r = await B.client
        .from("discussions")
        .insert({ user_id: B.id, notebook_id: B.notebookId, name })
        .select();
      expect(r.error).toBeNull();
      expect(r.data).toHaveLength(1);
    });

    test("nothing of the other person's was added, changed or deleted", async () => {
      const discussions = await admin
        .from("discussions")
        .select("user_id")
        .eq("notebook_id", B.notebookId);
      expect(discussions.data?.every((d) => d.user_id === B.id)).toBe(true);
      const responses = await admin
        .from("responses")
        .select("user_id, response")
        .eq("discussion_id", B.discussionId);
      expect(responses.data).toEqual([
        { user_id: B.id, response: "private answer" },
      ]);
      const timings = await admin
        .from("execution_timings")
        .select("id")
        .eq("discussion_id", B.discussionId);
      expect(timings.data).toHaveLength(0);
    });

    test("each person still works on their own rows", async () => {
      const d = await A.client
        .from("discussions")
        .insert({
          user_id: A.id,
          notebook_id: A.notebookId,
          name: "own second",
        })
        .select("id")
        .single();
      expect(d.error).toBeNull();
      const r = await A.client
        .from("responses")
        .insert({ user_id: A.id, discussion_id: d.data!.id, prompt_text: "p" })
        .select();
      expect(r.error).toBeNull();
      const moved = await A.client
        .from("responses")
        .update({ discussion_id: d.data!.id })
        .eq("id", A.responseId)
        .select();
      expect(moved.error).toBeNull();
      expect(moved.data).toHaveLength(1);
      const lock = await A.client.rpc("try_acquire_execution_lock", {
        p_user_id: A.id,
        p_discussion_id: d.data!.id,
      });
      expect(lock.error).toBeNull();
      expect(lock.data).toBe(true);
      const timingOwn = await A.client
        .from("execution_timings")
        .insert({ user_id: A.id, discussion_id: d.data!.id, total_ms: 1 });
      expect(timingOwn.error).toBeNull();
      const timingNone = await A.client
        .from("execution_timings")
        .insert({ user_id: A.id, discussion_id: null, total_ms: 1 });
      expect(timingNone.error).toBeNull();
      const seen = await A.client.from("discussions").select("id");
      expect(seen.data).toHaveLength(2);
      const del = await A.client
        .from("discussions")
        .delete()
        .eq("id", d.data!.id)
        .select();
      expect(del.data).toHaveLength(1);
    });

    test("the lock functions see only the caller's own lock", async () => {
      const r1 = await A.client.rpc(
        "notebook_active_execution_lock_discussion_id",
        {
          p_notebook_id: B.notebookId,
        },
      );
      expect(r1.data).toBeNull();
      const r2 = await A.client.rpc("discussion_has_active_execution_lock", {
        p_discussion_id: B.discussionId,
      });
      expect(r2.data).toBe(false);
      const r3 = await A.client.rpc("try_acquire_execution_lock", {
        p_user_id: B.id,
        p_discussion_id: B.discussionId,
      });
      expect(r3.error).not.toBeNull();
    });
  });

  describe("the not-signed-in role has no table rights (U63-D5)", () => {
    for (const table of TABLES) {
      test(`${table}: reading, adding, changing and deleting are refused`, async () => {
        for (const key of [status.ANON_KEY, status.PUBLISHABLE_KEY]) {
          if (!key) continue;
          const anon = createClient(status.API_URL, key, opts);
          const read = await anon.from(table).select("*");
          expect(read.error?.code).toBe("42501");
          expect(read.error?.message).toMatch(/permission denied/);
          // app_settings is the one table without a user_id column.
          const col = table === "app_settings" ? "id" : "user_id";
          const val = table === "app_settings" ? 1 : B.id;
          // Typed loosely: the column differs per table.
          const row = { [col]: val } as never;
          const add = await anon.from(table).insert(row);
          expect(add.error?.code).toBe("42501");
          const change = await anon.from(table).update(row).eq(col, val);
          expect(change.error?.code).toBe("42501");
          const remove = await anon.from(table).delete().eq(col, val);
          expect(remove.error?.code).toBe("42501");
        }
      });
    }

    test("a table created later gives the not-signed-in role nothing", () => {
      const rows = localQuery<{ defaclacl: string }>(
        "select defaclacl::text from pg_default_acl " +
          "where defaclrole = 'postgres'::regrole " +
          "and defaclnamespace = 'public'::regnamespace and defaclobjtype = 'r'",
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows)
        expect(row.defaclacl).not.toMatch(/(^|[{,])anon=/);
    });
  });

  // A new table must be added to TABLES above (so the anon tests cover it)
  // and must have row-level security on; this test fails until both hold.
  // __tests__/migrations-rls.test.ts checks the same from the migration
  // files, without a database.
  test("every table in public has row-level security on", () => {
    const rows = localQuery<{ relname: string; rls: boolean }>(
      "select c.relname, c.relrowsecurity as rls from pg_class c " +
        "join pg_namespace n on n.oid = c.relnamespace " +
        "where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1",
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    expect(rows.filter((r) => !r.rls)).toEqual([]);
  });

  test("execution_lock_stale_after has a fixed search_path", () => {
    const rows = localQuery<{ cfg: string | null }>(
      "select proconfig::text as cfg from pg_proc " +
        "where proname = 'execution_lock_stale_after'",
    );
    expect(rows).toEqual([{ cfg: '{"search_path=\\"\\""}' }]);
  });
});
