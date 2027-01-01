import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const TEST_TABLE = "_test_probe";

interface LocalSupabaseStatus {
  API_URL: string;
  SERVICE_ROLE_KEY: string;
}

function getLocalSupabaseStatus(): LocalSupabaseStatus {
  const output = execFileSync("npx", ["supabase", "status", "-o", "json"], {
    encoding: "utf-8",
  });
  return JSON.parse(output) as LocalSupabaseStatus;
}

function runLocalSql(sql: string): void {
  execFileSync("npx", ["supabase", "db", "query", "--local", sql], {
    stdio: "inherit",
  });
}

// PostgREST's answer while its schema cache does not yet have the table.
const NOT_IN_SCHEMA_CACHE = "PGRST205";
const SCHEMA_CACHE_WAIT_MS = 10_000;

// Task U68 (U67-D2): the first read through the API, retried while
// PostgREST has not yet reloaded its schema cache after the CREATE TABLE
// (CI run of 2027-01-01 failed here with PGRST205). Any other answer, an
// error included, is returned at once for the test to judge.
async function readProbeTableOnceVisible(supabase: SupabaseClient) {
  const waitUntil = Date.now() + SCHEMA_CACHE_WAIT_MS;
  for (;;) {
    const result = await supabase.from(TEST_TABLE).select("*");
    if (result.error?.code !== NOT_IN_SCHEMA_CACHE) return result;
    if (Date.now() >= waitUntil) {
      throw new Error(
        `PostgREST still cannot see public.${TEST_TABLE} ` +
          `${SCHEMA_CACHE_WAIT_MS / 1000} seconds after it was created and ` +
          `a schema reload was asked for (${NOT_IN_SCHEMA_CACHE}: ` +
          `${result.error.message}).`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe("local Supabase wiring", () => {
  let supabase: SupabaseClient;

  beforeAll(async () => {
    // Wipe and re-apply migrations so every run starts from a known-clean local DB.
    // This is also the thing under test: reset must leave zero rows behind.
    execFileSync("npx", ["supabase", "db", "reset"], { stdio: "inherit" });

    const { API_URL, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
    supabase = createClient(API_URL, SERVICE_ROLE_KEY);

    // Test-only table, created directly (not via supabase/migrations/, which
    // is shared with production db push) — underscore prefix marks it as
    // non-application schema at a glance.
    runLocalSql(
      `CREATE TABLE IF NOT EXISTS public.${TEST_TABLE} (` +
        `id uuid primary key default gen_random_uuid(), ` +
        `value text not null, ` +
        `created_at timestamptz not null default now());`,
    );
    runLocalSql(`ALTER TABLE public.${TEST_TABLE} ENABLE ROW LEVEL SECURITY;`);
    runLocalSql(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON public.${TEST_TABLE} TO service_role;`,
    );
    // Task U68 (U67-D2). PostgREST learns about a new table only when it
    // reloads its schema cache, which happens a moment after the CREATE
    // TABLE. Ask for the reload explicitly; the first read below still
    // waits for it (readProbeTableOnceVisible).
    runLocalSql(`NOTIFY pgrst, 'reload schema';`);
  }, 45000);

  afterAll(async () => {
    runLocalSql(`DROP TABLE IF EXISTS public.${TEST_TABLE};`);
  });

  test("reset leaves the probe table empty, then a row round-trips", async () => {
    const { data: initialRows, error: initialError } =
      await readProbeTableOnceVisible(supabase);

    expect(initialError).toBeNull();
    expect(initialRows).toHaveLength(0);

    const value = `probe-${Date.now()}`;
    const { data: inserted, error: insertError } = await supabase
      .from(TEST_TABLE)
      .insert({ value })
      .select()
      .single();

    expect(insertError).toBeNull();
    expect(inserted?.value).toBe(value);

    const { data: readBack, error: readError } = await supabase
      .from(TEST_TABLE)
      .select("*")
      .eq("id", inserted!.id)
      .single();

    expect(readError).toBeNull();
    expect(readBack?.value).toBe(value);
  });
});
