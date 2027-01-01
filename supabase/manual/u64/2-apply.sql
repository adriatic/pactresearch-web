begin;

-- Task U64 (U63-D1). Row-level security also checks who owns the parent
-- row.
--
-- WHY. Until now the policies on discussions, responses, execution_locks
-- and execution_timings checked only the row's own user_id. A signed-in
-- person who knew the id of someone else's notebook or discussion could
-- attach rows of their own to it through the API (found by the U63 live
-- test). The other person never saw those rows, but a planted discussion
-- could take a name in their notebook (the unique name index then refused
-- the owner's own discussion of that name), and the index's error told
-- the caller whether a name existed there. pact-web's own routes already
-- check the parent first; this makes the database say the same thing.
--
-- THE PATTERN is the one refine_conversations has had since
-- 20261106120000: the row's user_id is the caller AND the parent row is
-- the caller's. The parent check is in `with check` (new and changed
-- rows) and, for rows that can be moved to another parent, in `using`
-- too, so a row planted before this migration can no longer be read,
-- changed or deleted through the API by the person who planted it.
-- Foreign-key cascades (deleting a notebook deletes its discussions) do
-- not go through row-level security, so they are unaffected.
--
-- auth.uid() is written (select auth.uid()) so Postgres evaluates it once
-- per statement, not once per row (Supabase advisor auth_rls_initplan).
--
-- `to authenticated`: every pact-web request that reads or writes these
-- tables is signed in. The not-signed-in role also loses its table rights
-- in 20261231120100_anon_table_rights.sql.
--
-- WHAT DOES NOT CHANGE: the policies of notebooks, user_api_keys,
-- user_roles, app_settings, refine_conversations and storage.objects; the
-- read policies of execution_timings (a timing row keeps its user's
-- access after its discussion is deleted and discussion_id becomes null);
-- every grant; every function.
--
-- No begin/commit here: the migration tool runs each file in one
-- transaction. A copy run by hand in the SQL editor needs them.

-- discussions: the notebook must be the caller's.
drop policy "Users manage their own discussions" on public.discussions;
create policy "Users manage their own discussions"
  on public.discussions
  for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.notebooks n
      where n.id = discussions.notebook_id
        and n.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.notebooks n
      where n.id = discussions.notebook_id
        and n.user_id = (select auth.uid())
    )
  );

-- responses: the discussion must be the caller's.
drop policy "Users manage their own responses" on public.responses;
create policy "Users manage their own responses"
  on public.responses
  for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.discussions d
      where d.id = responses.discussion_id
        and d.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.discussions d
      where d.id = responses.discussion_id
        and d.user_id = (select auth.uid())
    )
  );

-- execution_locks: the locked discussion must be the caller's.
drop policy "Users manage their own execution lock" on public.execution_locks;
create policy "Users manage their own execution lock"
  on public.execution_locks
  for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.discussions d
      where d.id = execution_locks.discussion_id
        and d.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.discussions d
      where d.id = execution_locks.discussion_id
        and d.user_id = (select auth.uid())
    )
  );

-- execution_timings: written once, never moved (no update policy). The
-- discussion, when named, must be the caller's.
drop policy "Users can insert their own execution timings" on public.execution_timings;
create policy "Users can insert their own execution timings"
  on public.execution_timings
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      discussion_id is null
      or exists (
        select 1 from public.discussions d
        where d.id = execution_timings.discussion_id
          and d.user_id = (select auth.uid())
      )
    )
  );

-- Task U64 (U63-D5). The not-signed-in role (anon) loses every table
-- right, and one function gets a fixed search_path.
--
-- WHY. Four earlier migrations granted select, insert, update and delete
-- on every table to anon, authenticated and service_role (see
-- 20260925180000_grant_repair_original_tables.sql for the history). anon
-- never needs them: every pact-web request that reads or writes a table
-- is made signed in (checked for task U64: the sign-in pages, the auth
-- callback and confirm routes and Realtime touch no table before sign-in).
-- Row-level security has kept anon out of every row so far; without the
-- grants, a table added later without RLS would still be closed to anyone
-- not signed in.
--
-- WHAT CHANGES.
--   1. anon: every table right on the 9 tables is revoked (the API answers
--      "permission denied" instead of an empty list).
--   2. Default privileges: a table or sequence created later in public by
--      the postgres role (migrations, the SQL editor) gives anon nothing.
--      A new table still needs its own grant to authenticated and
--      service_role, as every migration here already writes.
--   3. public.execution_lock_stale_after() gets search_path = '' (Supabase
--      advisor function_search_path_mutable). Its body names nothing
--      outside itself, so its result is unchanged.
--
-- WHAT DOES NOT CHANGE: authenticated and service_role keep exactly the
-- rights they have; every policy; storage (its own schema and rules);
-- the execute rights on functions.
--
-- Safe to run twice: revoking what is not granted and setting the same
-- search_path again change nothing.

revoke all on table
  public.notebooks,
  public.discussions,
  public.responses,
  public.execution_locks,
  public.execution_timings,
  public.app_settings,
  public.user_roles,
  public.user_api_keys,
  public.refine_conversations
from anon;

alter default privileges for role postgres in schema public
  revoke all on tables from anon;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon;

alter function public.execution_lock_stale_after() set search_path = '';

commit;
