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
