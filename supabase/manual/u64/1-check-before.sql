-- Task U65. Check BEFORE supabase/manual/u64/2-apply.sql. Read-only: this
-- file only reads; it changes nothing. Paste it whole into a new, empty
-- query in the Supabase SQL editor and run it once. It returns one row.
--
-- Expected before 2-apply.sql:
--   planted_discussions, planted_responses, planted_locks, planted_timings
--       0 each. Anything else: stop, do not run 2-apply.sql (README.md).
--   already_applied        false (true: 2-apply.sql is already in place;
--                          do not run it again, run 3-check-after.sql)
--   anon_has_table_rights  true
--   tables_without_rls     0
--
-- planted_*: rows whose parent (notebook or discussion) belongs to another
-- user: what the old policies allowed and the new ones refuse (U63 rows
-- 78-84). already_applied: every change of 2-apply.sql is in place (the
-- four policies hold the parent check and apply to authenticated only;
-- anon holds no right on the 9 tables; the default privileges of postgres
-- give anon nothing; execution_lock_stale_after has an empty search_path).

select
  (
    select count(*)
    from public.discussions d
    join public.notebooks n on n.id = d.notebook_id
    where n.user_id is distinct from d.user_id
  ) as planted_discussions,
  (
    select count(*)
    from public.responses r
    join public.discussions d on d.id = r.discussion_id
    where d.user_id is distinct from r.user_id
  ) as planted_responses,
  (
    select count(*)
    from public.execution_locks l
    join public.discussions d on d.id = l.discussion_id
    where d.user_id is distinct from l.user_id
  ) as planted_locks,
  (
    select count(*)
    from public.execution_timings t
    join public.discussions d on d.id = t.discussion_id
    where d.user_id is distinct from t.user_id
  ) as planted_timings,
  (
    -- the four policies, in their new form
    (
      select count(*)
      from pg_policies p
      where p.schemaname = 'public'
        and p.roles = array['authenticated']::name[]
        and (
          (p.tablename = 'discussions'
            and p.policyname = 'Users manage their own discussions'
            and position('n.id = discussions.notebook_id' in regexp_replace(p.qual, '\s+', ' ', 'g')) > 0
            and position('n.id = discussions.notebook_id' in regexp_replace(p.with_check, '\s+', ' ', 'g')) > 0)
          or (p.tablename = 'responses'
            and p.policyname = 'Users manage their own responses'
            and position('d.id = responses.discussion_id' in regexp_replace(p.qual, '\s+', ' ', 'g')) > 0
            and position('d.id = responses.discussion_id' in regexp_replace(p.with_check, '\s+', ' ', 'g')) > 0)
          or (p.tablename = 'execution_locks'
            and p.policyname = 'Users manage their own execution lock'
            and position('d.id = execution_locks.discussion_id' in regexp_replace(p.qual, '\s+', ' ', 'g')) > 0
            and position('d.id = execution_locks.discussion_id' in regexp_replace(p.with_check, '\s+', ' ', 'g')) > 0)
          or (p.tablename = 'execution_timings'
            and p.policyname = 'Users can insert their own execution timings'
            and position('d.id = execution_timings.discussion_id' in regexp_replace(p.with_check, '\s+', ' ', 'g')) > 0)
        )
    ) = 4
    -- anon holds no right on the 9 tables
    and not exists (
      select 1
      from unnest(array[
        'notebooks', 'discussions', 'responses', 'execution_locks',
        'execution_timings', 'app_settings', 'user_roles', 'user_api_keys',
        'refine_conversations'
      ]) as t(name)
      where has_table_privilege('anon', format('public.%I', t.name), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    )
    -- the default privileges of postgres give anon nothing in public
    and not exists (
      select 1
      from pg_default_acl a, aclexplode(a.defaclacl) e
      where a.defaclrole = 'postgres'::regrole
        and a.defaclnamespace = 'public'::regnamespace
        and a.defaclobjtype in ('r', 'S')
        and e.grantee = 'anon'::regrole
    )
    -- execution_lock_stale_after has an empty search_path
    and exists (
      select 1
      from pg_proc f
      where f.oid = 'public.execution_lock_stale_after()'::regprocedure
        and 'search_path=""' = any(f.proconfig)
    )
  ) as already_applied,
  exists (
    select 1
    from unnest(array[
      'notebooks', 'discussions', 'responses', 'execution_locks',
      'execution_timings', 'app_settings', 'user_roles', 'user_api_keys',
      'refine_conversations'
    ]) as t(name)
    where has_table_privilege('anon', format('public.%I', t.name), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  ) as anon_has_table_rights,
  (
    select count(*)
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  ) as tables_without_rls,
  now() as checked_at;
