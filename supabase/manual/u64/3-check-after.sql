-- Task U65. Check AFTER supabase/manual/u64/2-apply.sql. Read-only: this
-- file only reads; it changes nothing. Paste it whole into a new, empty
-- query in the Supabase SQL editor and run it once. It returns one row of
-- true/false columns. all_ok is true only when every other column is true.
-- Any false: do nothing further and ask for help (README.md).
--
-- The columns:
--   discussions_policy_checks_notebook_owner      the policy exists, applies
--   responses_policy_checks_discussion_owner      to authenticated only, and
--   locks_policy_checks_discussion_owner          holds the parent check (in
--   timings_insert_policy_checks_discussion_owner using and with check; the
--                                                 timings insert policy has
--                                                 only with check)
--   no_other_write_policies        no other policy on discussions, responses
--                                  or execution_locks; on execution_timings
--                                  only the insert policy writes
--   anon_has_no_table_rights       anon holds no right on the 9 tables, nor
--                                  on any of their columns
--   default_privileges_give_anon_nothing
--                                  tables and sequences created later in
--                                  public by postgres give anon nothing
--   stale_after_search_path_empty  execution_lock_stale_after() has
--                                  search_path set to empty
--   every_table_has_rls            every table in public has row-level
--                                  security on
--   authenticated_rights_unchanged authenticated and service_role each still
--   service_role_rights_unchanged  hold SELECT, INSERT, UPDATE, DELETE,
--                                  TRUNCATE, REFERENCES and TRIGGER on all 9
--                                  tables (what they held before, read on
--                                  the local stack on 2026-12-31)

with
tables as (
  select format('public.%I', name) as name
  from unnest(array[
    'notebooks', 'discussions', 'responses', 'execution_locks',
    'execution_timings', 'app_settings', 'user_roles', 'user_api_keys',
    'refine_conversations'
  ]) as t(name)
),
rights as (
  select unnest(array[
    'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
  ]) as name
),
policies as (
  select
    tablename,
    policyname,
    cmd,
    roles,
    coalesce(regexp_replace(qual, '\s+', ' ', 'g'), '') as q,
    coalesce(regexp_replace(with_check, '\s+', ' ', 'g'), '') as w
  from pg_policies
  where schemaname = 'public'
    and tablename in ('discussions', 'responses', 'execution_locks', 'execution_timings')
),
checks as (
  select
    (
      select count(*) = 1
      from policies p
      where p.tablename = 'discussions'
        and p.policyname = 'Users manage their own discussions'
        and p.cmd = 'ALL'
        and p.roles = array['authenticated']::name[]
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('n.id = discussions.notebook_id' in p.q) > 0
        and position('n.user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
        and position('n.id = discussions.notebook_id' in p.w) > 0
        and position('n.user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
    ) as discussions_policy_checks_notebook_owner,
    (
      select count(*) = 1
      from policies p
      where p.tablename = 'responses'
        and p.policyname = 'Users manage their own responses'
        and p.cmd = 'ALL'
        and p.roles = array['authenticated']::name[]
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('d.id = responses.discussion_id' in p.q) > 0
        and position('d.user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
        and position('d.id = responses.discussion_id' in p.w) > 0
        and position('d.user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
    ) as responses_policy_checks_discussion_owner,
    (
      select count(*) = 1
      from policies p
      where p.tablename = 'execution_locks'
        and p.policyname = 'Users manage their own execution lock'
        and p.cmd = 'ALL'
        and p.roles = array['authenticated']::name[]
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('d.id = execution_locks.discussion_id' in p.q) > 0
        and position('d.user_id = ( SELECT auth.uid() AS uid)' in p.q) > 0
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
        and position('d.id = execution_locks.discussion_id' in p.w) > 0
        and position('d.user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
    ) as locks_policy_checks_discussion_owner,
    (
      select count(*) = 1
      from policies p
      where p.tablename = 'execution_timings'
        and p.policyname = 'Users can insert their own execution timings'
        and p.cmd = 'INSERT'
        and p.roles = array['authenticated']::name[]
        and position('user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
        and position('discussion_id IS NULL' in p.w) > 0
        and position('d.id = execution_timings.discussion_id' in p.w) > 0
        and position('d.user_id = ( SELECT auth.uid() AS uid)' in p.w) > 0
    ) as timings_insert_policy_checks_discussion_owner,
    (
      select count(*) = 0
      from policies p
      where (p.tablename = 'discussions' and p.policyname <> 'Users manage their own discussions')
        or (p.tablename = 'responses' and p.policyname <> 'Users manage their own responses')
        or (p.tablename = 'execution_locks' and p.policyname <> 'Users manage their own execution lock')
        or (p.tablename = 'execution_timings'
          and p.policyname <> 'Users can insert their own execution timings'
          and p.cmd <> 'SELECT')
    ) as no_other_write_policies,
    (
      select count(*) = 0
      from tables t
      where has_table_privilege('anon', t.name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege('anon', t.name, 'SELECT, INSERT, UPDATE, REFERENCES')
    ) as anon_has_no_table_rights,
    (
      select count(*) = 0
      from pg_default_acl a, aclexplode(a.defaclacl) e
      where a.defaclrole = 'postgres'::regrole
        and a.defaclnamespace = 'public'::regnamespace
        and a.defaclobjtype in ('r', 'S')
        and e.grantee = 'anon'::regrole
    ) as default_privileges_give_anon_nothing,
    (
      select coalesce('search_path=""' = any(f.proconfig), false)
      from pg_proc f
      where f.oid = 'public.execution_lock_stale_after()'::regprocedure
    ) as stale_after_search_path_empty,
    (
      select count(*) = 0
      from pg_class c
      where c.relnamespace = 'public'::regnamespace
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity
    ) as every_table_has_rls,
    (
      select bool_and(has_table_privilege('authenticated', t.name, r.name))
      from tables t cross join rights r
    ) as authenticated_rights_unchanged,
    (
      select bool_and(has_table_privilege('service_role', t.name, r.name))
      from tables t cross join rights r
    ) as service_role_rights_unchanged
)
select
  checks.*,
  coalesce(
    discussions_policy_checks_notebook_owner
    and responses_policy_checks_discussion_owner
    and locks_policy_checks_discussion_owner
    and timings_insert_policy_checks_discussion_owner
    and no_other_write_policies
    and anon_has_no_table_rights
    and default_privileges_give_anon_nothing
    and stale_after_search_path_empty
    and every_table_has_rls
    and authenticated_rights_unchanged
    and service_role_rights_unchanged,
    false
  ) as all_ok,
  now() as checked_at
from checks;
