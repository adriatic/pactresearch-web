import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";

// Task U65. The hand-run files of supabase/manual/u64 on the LOCAL stack:
// first on main's migrations (without the two U64 ones), as Preview and
// Production are before Nik runs them, then on the full set. SQL goes to
// the local database container through psql, as the SQL editor would run
// it: the whole file at once, as postgres.
//
// U65_OUT=<file> appends each check row to that file (for the report).

const DIR = "supabase/manual/u64";
const NEW_MIGRATIONS = [
  "20261231120000_rls_parent_owner.sql",
  "20261231120100_anon_table_rights.sql",
];
const projectId = /^project_id\s*=\s*"([^"]+)"/m.exec(
  readFileSync("supabase/config.toml", "utf-8"),
)![1];
const CONTAINER = `supabase_db_${projectId}`;
const file = (name: string) => readFileSync(`${DIR}/${name}`, "utf-8");

// The last migration before the two U64 ones: main's state.
const mainVersion = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql") && !NEW_MIGRATIONS.includes(f))
  .sort()
  .at(-1)!
  .split("_")[0];

function reset(version?: string) {
  execFileSync(
    "npx",
    [
      "supabase",
      "db",
      "reset",
      "--local",
      ...(version ? ["--version", version] : []),
    ],
    { stdio: "ignore" },
  );
}

// Runs SQL; returns psql's CSV output. Throws (with psql's message) on any
// error: ON_ERROR_STOP.
function psql(sql: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      CONTAINER,
      "psql",
      "-U",
      "postgres",
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "--csv",
    ],
    { input: sql, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] },
  );
}

// The one row a check file returns, as { column: value }.
function checkRow(name: string, label: string): Record<string, string> {
  const lines = psql(file(name)).trim().split("\n");
  expect(lines).toHaveLength(2);
  const [header, values] = lines.map((l) => l.split(","));
  const row = Object.fromEntries(header.map((h, i) => [h, values[i]]));
  if (process.env.U65_OUT) {
    appendFileSync(
      process.env.U65_OUT,
      `\n${label}: ${name}\n${lines[0]}\n${lines[1]}\n`,
    );
  }
  return row;
}

const withoutTime = (row: Record<string, string>) => {
  const { checked_at, ...rest } = row;
  expect(checked_at).toMatch(/^\d{4}-\d\d-\d\d /);
  return rest;
};

const ALL_TRUE_AFTER = {
  discussions_policy_checks_notebook_owner: "t",
  responses_policy_checks_discussion_owner: "t",
  locks_policy_checks_discussion_owner: "t",
  timings_insert_policy_checks_discussion_owner: "t",
  no_other_write_policies: "t",
  anon_has_no_table_rights: "t",
  default_privileges_give_anon_nothing: "t",
  stale_after_search_path_empty: "t",
  every_table_has_rls: "t",
  authenticated_rights_unchanged: "t",
  service_role_rights_unchanged: "t",
  all_ok: "t",
};

const RIGHTS_SQL = `
select r.role, t.name, string_agg(p.priv, ',' order by p.priv) as rights
from unnest(array['notebooks','discussions','responses','execution_locks',
  'execution_timings','app_settings','user_roles','user_api_keys',
  'refine_conversations']) t(name)
cross join unnest(array['authenticated','service_role']) r(role)
cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE',
  'REFERENCES','TRIGGER']) p(priv)
where has_table_privilege(r.role, format('public.%I', t.name), p.priv)
group by 1, 2 order by 1, 2;`;

// Two people; A's rows attached to B's notebook and discussion, as the
// old policies allowed (U63 probe rows 78, 79, 82, 83). Inserted as
// postgres here: the rows are the same as those the API let A make.
const PLANT_SQL = `
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-00000000000a', 'u65-a@example.com'),
  ('00000000-0000-4000-a000-00000000000b', 'u65-b@example.com');
insert into public.notebooks (id, user_id, name) values
  ('00000000-0000-4000-b000-00000000000b', '00000000-0000-4000-a000-00000000000b', 'B notebook');
insert into public.discussions (id, notebook_id, user_id, name) values
  ('00000000-0000-4000-c000-00000000000b', '00000000-0000-4000-b000-00000000000b', '00000000-0000-4000-a000-00000000000b', 'B discussion'),
  ('00000000-0000-4000-c000-0000000000ab', '00000000-0000-4000-b000-00000000000b', '00000000-0000-4000-a000-00000000000a', 'planted by A');
insert into public.responses (discussion_id, user_id, prompt_text)
  values ('00000000-0000-4000-c000-00000000000b', '00000000-0000-4000-a000-00000000000a', 'planted by A');
insert into public.execution_locks (user_id, discussion_id, acquired_at)
  values ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-c000-00000000000b', now());
insert into public.execution_timings (user_id, discussion_id)
  values ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-c000-00000000000b');`;
const UNPLANT_SQL = `
delete from public.execution_timings where user_id in
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-a000-00000000000b');
delete from auth.users where id in
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-a000-00000000000b');`;

describe("supabase/manual/u64 on the local stack (task U65)", () => {
  let rightsBefore = "";

  beforeAll(() => {
    reset(mainVersion);
  }, 300_000);

  afterAll(() => {
    // Leave the normal state behind for the next test file.
    reset();
  }, 300_000);

  test("on main's migrations: 1-check-before gives the expected row; 3-check-after is not all_ok", () => {
    const applied = psql(
      "select version from supabase_migrations.schema_migrations order by 1 desc limit 1;",
    );
    expect(applied).toContain(mainVersion);
    expect(
      withoutTime(checkRow("1-check-before.sql", "main's migrations")),
    ).toEqual({
      planted_discussions: "0",
      planted_responses: "0",
      planted_locks: "0",
      planted_timings: "0",
      already_applied: "f",
      anon_has_table_rights: "t",
      tables_without_rls: "0",
    });
    const after = checkRow("3-check-after.sql", "main's migrations");
    expect(after.all_ok).toBe("f");
    expect(after.anon_has_no_table_rights).toBe("f");
    rightsBefore = psql(RIGHTS_SQL);
  });

  test("planted rows made before 2-apply are counted by 1-check-before", () => {
    psql(PLANT_SQL);
    const row = withoutTime(
      checkRow("1-check-before.sql", "with planted rows"),
    );
    expect(row).toMatchObject({
      planted_discussions: "1",
      planted_responses: "1",
      planted_locks: "1",
      planted_timings: "1",
      already_applied: "f",
    });
    psql(UNPLANT_SQL);
    expect(
      checkRow("1-check-before.sql", "planted rows removed"),
    ).toMatchObject({
      planted_discussions: "0",
      planted_responses: "0",
      planted_locks: "0",
      planted_timings: "0",
    });
  });

  test("the check files are read-only: they run inside a read-only transaction; 2-apply does not", () => {
    for (const name of ["1-check-before.sql", "3-check-after.sql"]) {
      expect(() =>
        psql(`begin transaction read only;\n${file(name)}\nrollback;\n`),
      ).not.toThrow();
    }
    expect(() =>
      psql(`begin transaction read only;\n${file("2-apply.sql")}\nrollback;\n`),
    ).toThrow(/read-only transaction/);
  });

  test("2-apply runs without error; then 3-check-after is all_ok and 1-check-before says already_applied", () => {
    expect(() => psql(file("2-apply.sql"))).not.toThrow();
    expect(withoutTime(checkRow("3-check-after.sql", "after 2-apply"))).toEqual(
      ALL_TRUE_AFTER,
    );
    expect(
      withoutTime(checkRow("1-check-before.sql", "after 2-apply")),
    ).toEqual({
      planted_discussions: "0",
      planted_responses: "0",
      planted_locks: "0",
      planted_timings: "0",
      already_applied: "t",
      anon_has_table_rights: "f",
      tables_without_rls: "0",
    });
    // authenticated and service_role hold exactly what they held before.
    expect(psql(RIGHTS_SQL)).toBe(rightsBefore);
  });

  test("2-apply run a second time: succeeds and leaves the same state", () => {
    expect(() => psql(file("2-apply.sql"))).not.toThrow();
    expect(
      withoutTime(checkRow("3-check-after.sql", "after a second 2-apply")),
    ).toEqual(ALL_TRUE_AFTER);
    expect(psql(RIGHTS_SQL)).toBe(rightsBefore);
  });

  test("on the full set of migrations (the normal reset): all_ok, and already_applied", () => {
    reset();
    expect(
      withoutTime(checkRow("3-check-after.sql", "full migrations")),
    ).toEqual(ALL_TRUE_AFTER);
    expect(
      checkRow("1-check-before.sql", "full migrations").already_applied,
    ).toBe("t");
    expect(psql(RIGHTS_SQL)).toBe(rightsBefore);
  }, 300_000);
});
