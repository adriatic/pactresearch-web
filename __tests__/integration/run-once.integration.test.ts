import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { execFileSync } from "node:child_process";
import {
  createClient as createServiceClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { encryptSecret } from "@/lib/apiKeyCrypto";
import { plainTextToDoc } from "@/lib/richContent";
import { server } from "../mocks/server";
import { createAnthropicStreamHandler } from "../mocks/handlers";

// Task U31p (finding P15-F1): one Run starts exactly one run. On P15 a
// Run's request that reached /api/execute a second time, after the first
// had answered, was run again with the first answer in its history ("I
// appreciate you asking again"). Here the same request is sent twice to
// the real route, against the local database, with only the model
// mocked; the model is counted.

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
const currentCookies: CookieRecord[] = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => currentCookies,
    get: (name: string) => currentCookies.find((c) => c.name === name),
    set: () => {},
  }),
}));

const { POST } = await import("@/app/api/execute/route");

const execute = (body: unknown) =>
  POST(
    new Request("http://localhost/api/execute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const PROMPT = "Name one recording Clara Haskil made.";

describe("one Run, one run (U31p)", () => {
  let API_URL: string;
  let ANON_KEY: string;
  let admin: SupabaseClient;
  let userId: string;
  let modelCalls = 0;

  // The usual streamed answer, counted; `delayMs` between words keeps the
  // first run answering while a repeat arrives.
  function countModelCalls(delayMs = 0) {
    server.use(createAnthropicStreamHandler(delayMs));
  }

  beforeAll(async () => {
    execFileSync("npx", ["supabase", "db", "reset"], { stdio: "inherit" });
    runLocalSql(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON public.notebooks, " +
        "public.discussions, public.responses, public.execution_locks " +
        "TO anon, authenticated, service_role;",
    );
    runLocalSql(
      "GRANT EXECUTE ON FUNCTION public.try_acquire_execution_lock" +
        "(uuid, uuid, interval) TO anon, authenticated, service_role;",
    );
    runLocalSql(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO anon, authenticated, service_role;",
    );
    const status = getLocalSupabaseStatus();
    API_URL = status.API_URL;
    ANON_KEY = status.ANON_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = API_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = ANON_KEY;
    process.env.API_KEY_ENCRYPTION_SECRET = Buffer.alloc(32, 7).toString(
      "base64",
    );
    admin = createServiceClient(API_URL, status.SERVICE_ROLE_KEY);

    const email = `run-once-${Date.now()}@example.com`;
    const password = "correct horse battery staple 16!";
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error("no user");
    userId = created.user.id;
    const { error: keyError } = await admin.from("user_api_keys").upsert({
      user_id: userId,
      anthropic_key_encrypted: encryptSecret(
        "sk-ant-test-stored-user-key-do-not-use",
      ),
    });
    if (keyError) throw keyError;

    const jar = createServerClient(API_URL, ANON_KEY, {
      cookies: {
        getAll: () => currentCookies,
        setAll: (set) =>
          set.forEach(({ name, value }) => {
            const found = currentCookies.find((c) => c.name === name);
            if (found) found.value = value;
            else currentCookies.push({ name, value });
          }),
      },
    });
    const { error: signInError } = await jar.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) throw signInError;

    server.listen({ onUnhandledRequest: "bypass" });
    server.events.on("request:start", ({ request }) => {
      if (request.url.startsWith("https://api.anthropic.com/v1/messages"))
        modelCalls++;
    });
  }, 120000);

  afterEach(() => {
    server.resetHandlers();
    modelCalls = 0;
  });

  afterAll(() => {
    server.close();
  });

  async function newDiscussion(name: string): Promise<string> {
    const { data: notebook } = await admin
      .from("notebooks")
      .insert({ user_id: userId, name: `${name} notebook` })
      .select()
      .single();
    const { data: discussion } = await admin
      .from("discussions")
      .insert({ notebook_id: notebook!.id, user_id: userId, name })
      .select()
      .single();
    return discussion!.id as string;
  }

  async function savedRuns(discussionId: string) {
    const { data } = await admin
      .from("responses")
      .select("id, prompt_text")
      .eq("discussion_id", discussionId);
    return data ?? [];
  }

  test("the same Run's request arriving twice saves one run, and both get its answer", async () => {
    countModelCalls();
    const discussionId = await newDiscussion("Sent twice");
    const body = {
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: null,
    };

    const first = await execute(body);
    expect(first.status).toBe(200);
    const firstBody = await first.json();

    const again = await execute(body);
    expect(again.status).toBe(200);
    const againBody = await again.json();

    expect(await savedRuns(discussionId)).toHaveLength(1);
    expect(modelCalls).toBe(1);
    expect(againBody.response_row_id).toBe(firstBody.response_row_id);
    expect(againBody.response).toBe(firstBody.response);
  });

  test("a repeat that arrives while the first is still answering waits for it and gets the same run", async () => {
    countModelCalls(150);
    const discussionId = await newDiscussion("Sent twice, overlapping");
    const body = {
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: null,
    };

    const firstPromise = execute(body);
    // The first run's row exists (message_start) and its lock is held.
    await expect
      .poll(async () => (await savedRuns(discussionId)).length, {
        timeout: 10_000,
      })
      .toBe(1);
    const again = await execute(body);
    const first = await firstPromise;

    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    const firstBody = await first.json();
    const againBody = await again.json();
    expect(againBody.response_row_id).toBe(firstBody.response_row_id);
    expect(againBody.response).toBe(firstBody.response);
    expect(await savedRuns(discussionId)).toHaveLength(1);
    expect(modelCalls).toBe(1);
  }, 30_000);

  test("two copies of the same Run arriving together save one run, and both get its answer", async () => {
    countModelCalls(50);
    const discussionId = await newDiscussion("Sent twice, together");
    const body = {
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: null,
    };

    const [one, two] = await Promise.all([execute(body), execute(body)]);

    expect([one.status, two.status]).toEqual([200, 200]);
    const [oneBody, twoBody] = [await one.json(), await two.json()];
    expect(twoBody.response_row_id).toBe(oneBody.response_row_id);
    expect(await savedRuns(discussionId)).toHaveLength(1);
    expect(modelCalls).toBe(1);
  }, 30_000);

  test("asking the same prompt again after its answer arrived runs again", async () => {
    countModelCalls();
    const discussionId = await newDiscussion("Asked again on purpose");
    const first = await (
      await execute({
        discussionId,
        promptContent: plainTextToDoc(PROMPT),
        lastResponseId: null,
      })
    ).json();

    const again = await execute({
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: first.response_row_id,
    });
    expect(again.status).toBe(200);
    expect((await again.json()).response_row_id).not.toBe(
      first.response_row_id,
    );
    expect(await savedRuns(discussionId)).toHaveLength(2);
    expect(modelCalls).toBe(2);
  });

  test("a different prompt is a new run, and a request that does not say what it saw runs as before", async () => {
    countModelCalls();
    const discussionId = await newDiscussion("Different prompts");
    await execute({
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: null,
    });
    await execute({
      discussionId,
      promptContent: plainTextToDoc("Name another."),
      lastResponseId: null,
    });
    await execute({
      discussionId,
      promptContent: plainTextToDoc("Name another."),
    });
    expect(await savedRuns(discussionId)).toHaveLength(3);
    expect(modelCalls).toBe(3);
  });

  test("a lastResponseId that is not an id is refused before anything runs", async () => {
    countModelCalls();
    const discussionId = await newDiscussion("Bad id");
    const response = await execute({
      discussionId,
      promptContent: plainTextToDoc(PROMPT),
      lastResponseId: "not-an-id",
    });
    expect(response.status).toBe(400);
    expect(await savedRuns(discussionId)).toHaveLength(0);
    expect(modelCalls).toBe(0);
  });
});
