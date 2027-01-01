import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";

// Task U65. The hand-run SQL files for the U64 migrations
// (supabase/manual/u64). No database: their content only. The integration
// test u64-manual-sql runs them on the local stack.

const dir = "supabase/manual/u64";
const read = (path: string) => readFileSync(path, "utf-8");
const MIGRATIONS = [
  "supabase/migrations/20261231120000_rls_parent_owner.sql",
  "supabase/migrations/20261231120100_anon_table_rights.sql",
];

// Statements of a file, comments removed (the check files hold no string
// with "--" or ";" in it, so a plain split is enough; asserted below).
function statements(sql: string): string[] {
  return sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

describe("supabase/manual/u64", () => {
  test("2-apply.sql is begin, the two migrations byte for byte (comments kept), commit, and nothing else", () => {
    const expected =
      "begin;\n\n" +
      read(MIGRATIONS[0]) +
      "\n" +
      read(MIGRATIONS[1]) +
      "\ncommit;\n";
    expect(read(`${dir}/2-apply.sql`)).toBe(expected);
  });

  test.each(["1-check-before.sql", "3-check-after.sql"])(
    "%s is one read-only statement: a select (or with ... select), nothing that writes",
    (file) => {
      const sql = read(`${dir}/${file}`);
      const parts = statements(sql);
      expect(parts).toHaveLength(1);
      expect(parts[0]).toMatch(/^(select|with)\s/i);
      // Words that write, outside string literals (the privilege names
      // such as 'INSERT' are strings passed to has_table_privilege).
      const code = parts[0].replace(/'[^']*'/g, "''");
      expect(code).not.toMatch(
        /\b(insert|update|delete|merge|create|alter|drop|grant|revoke|truncate|comment|copy|call|do|set|reset|lock|vacuum|analyze|refresh|begin|commit|rollback)\b\s/i,
      );
      // No string literal holds "--" or ";" (which would fool the split).
      for (const literal of sql.match(/'[^']*'/g) ?? []) {
        expect(literal).not.toMatch(/--|;/);
      }
    },
  );
});
