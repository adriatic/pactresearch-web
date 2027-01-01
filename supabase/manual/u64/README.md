# Applying the U64 migrations by hand

These files apply two migrations to a hosted Supabase project through its SQL editor, with a check before and a check after:

- `supabase/migrations/20261231120000_rls_parent_owner.sql`: row-level security also checks that the parent notebook or discussion belongs to the same person.
- `supabase/migrations/20261231120100_anon_table_rights.sql`: the not-signed-in role (anon) loses every table right; new tables give it nothing; one function gets a fixed search_path.

Other owners of pact-web normally apply migrations with `supabase db push` (INSTALL.md, section 4) and do not need these files.

## The files

| File                 | What it does                                                                                                                                      | Changes the database |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `1-check-before.sql` | One row: rows attached to someone else's notebook or discussion, whether the change is already in place, anon's table rights, tables without RLS. | No (read only)       |
| `2-apply.sql`        | The two migrations, unchanged, in order, between `begin;` and `commit;`.                                                                          | Yes                  |
| `3-check-after.sql`  | One row of true/false checks, and `all_ok`.                                                                                                       | No (read only)       |

## How to run them

Once per project: Preview first, then Production.

Each run: in the Supabase dashboard, SQL Editor, open a **new, empty query** (no earlier text left in it), paste the **whole** file, and run it **once**. The editor shows the result of the last statement, which is the row you need.

1. **Run `1-check-before.sql`.** Expected row:
   - `planted_discussions`, `planted_responses`, `planted_locks`, `planted_timings`: **0** each.
   - `already_applied`: **false**.
   - `anon_has_table_rights`: **true**.
   - `tables_without_rls`: **0**.

   If any `planted_` count is not 0: **stop. Do not run `2-apply.sql`.** Those rows were attached to another person's notebook or discussion through the API. The owner of the notebook never saw them, and after the change the person who made them could no longer see or delete them either, so they would stay unnoticed. Ask for help first (Nik: send the row to Claude.ai).

   If `already_applied` is **true**: the change is already in place. Do not run `2-apply.sql`; go to step 3.

   If `tables_without_rls` is not 0: stop and ask for help.

2. **Run `2-apply.sql`, once.** It succeeds with no rows to show (the editor reports success and no rows; its exact wording was not checked). If it shows an error, nothing was changed (it runs in one transaction); stop and ask for help with the error text.

   A second run by mistake does no harm: it drops and recreates the same four policies and repeats the same revokes, and ends in the same state (tested on the local stack). It is still not needed.

3. **Run `3-check-after.sql`.** Every column, and `all_ok`, must be **true**.

   If any column is **false**: do nothing further and ask for help (Nik: send the row to Claude.ai). Do not run `2-apply.sql` again to "fix" it.

## Applied

Both hosted projects have had the change applied with these files (task U66):

- **pact-web-preview:** 2027-01-01 04:19 UTC.
- **pact-web (Production):** 2027-01-01 04:57 UTC.

On both, `1-check-before.sql` showed 0 planted rows in all four counts, and `3-check-after.sql` gave `all_ok` true (every column true). The same record is in [docs/dashboard-settings.md](../../../docs/dashboard-settings.md).

## What the checks do not cover

- `supabase_admin`, a role only Supabase uses, keeps default privileges that give anon rights on tables it creates in `public`. The migration cannot change them (only that role can). pact-web's migrations and the SQL editor create tables as `postgres`, whose defaults the migration does change.
- The files do not record the two migrations in `supabase_migrations.schema_migrations`. A later `supabase db push` to the same project would try to apply them again; that succeeds and changes nothing (see step 2).
