import { describe, expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Task U64 (U63-D5). Every table a migration creates in the public schema
// must also have row-level security enabled in the migrations. Supabase
// exposes the public schema through its API, so a table without RLS
// would be open to anyone the table's grants allow. Runs without a
// database; the integration test rls-parent-owner checks the live state.

const DIR = path.join(__dirname, "..", "supabase", "migrations");

function migrationsText(): { file: string; sql: string }[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      // Comments removed, so a table named only in a comment never counts.
      sql: readFileSync(path.join(DIR, file), "utf-8")
        .replace(/--[^\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, ""),
    }));
}

const IDENT = String.raw`"?([A-Za-z_][A-Za-z0-9_]*)"?`;

// Tables created in public (written public.x, or with no schema) that no
// migration enables row-level security on.
function tablesWithoutRls(files: { file: string; sql: string }[]): string[] {
  const created = new Map<string, string>();
  const enabled = new Set<string>();
  const createRe = new RegExp(
    String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:${IDENT}\.)?${IDENT}`,
    "gi",
  );
  const enableRe = new RegExp(
    String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:${IDENT}\.)?${IDENT}\s+enable\s+row\s+level\s+security`,
    "gi",
  );
  for (const { file, sql } of files) {
    for (const m of sql.matchAll(createRe)) {
      const schema = (m[1] ?? "public").toLowerCase();
      if (schema === "public") created.set(m[2].toLowerCase(), file);
    }
    for (const m of sql.matchAll(enableRe)) {
      const schema = (m[1] ?? "public").toLowerCase();
      if (schema === "public") enabled.add(m[2].toLowerCase());
    }
  }
  return [...created.entries()]
    .filter(([table]) => !enabled.has(table))
    .map(([table, file]) => `${table} (${file})`);
}

describe("migrations: row-level security on every public table", () => {
  test("every table created in public has RLS enabled", () => {
    const files = migrationsText();
    expect(files.length).toBeGreaterThan(0);
    expect(tablesWithoutRls(files)).toEqual([]);
  });

  test("the check finds the nine tables pact-web has today", () => {
    const created = migrationsText()
      .flatMap(({ sql }) =>
        [
          ...sql.matchAll(
            /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi,
          ),
        ].map((m) => m[1]),
      )
      .sort();
    expect(created).toEqual(
      [
        "app_settings",
        "discussions",
        "execution_locks",
        "execution_timings",
        "notebooks",
        "refine_conversations",
        "responses",
        "user_api_keys",
        "user_roles",
      ].sort(),
    );
  });

  test("a table without RLS is caught", () => {
    expect(
      tablesWithoutRls([
        {
          file: "a.sql",
          sql: "create table public.ok (id int);\nalter table public.ok enable row level security;",
        },
        {
          file: "b.sql",
          sql: "create table if not exists public.open_table (id int);",
        },
        { file: "c.sql", sql: "create table plain (id int);" },
        { file: "d.sql", sql: "create table private.elsewhere (id int);" },
      ]),
    ).toEqual(["open_table (b.sql)", "plain (c.sql)"]);
  });
});
