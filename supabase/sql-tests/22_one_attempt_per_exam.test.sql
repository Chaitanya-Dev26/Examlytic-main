-- Trial run of 20261212000100_one_attempt_per_exam.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/22_one_attempt_per_exam.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261212000100_one_attempt_per_exam.sql

create or replace function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
declare v_email text;
begin
  execute 'reset role';
  v_email := (select email from auth.users where id = p_uid);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'email', v_email)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
-- Runs p_sql; PASS when it fails with a message matching p_pattern.
create or replace function pg_temp.expect_error(p_sql text, p_pattern text, p_label text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL ' || p_label || ' (no error)';
exception when others then
  if sqlerrm ~ p_pattern then return 'PASS ' || p_label || ' (' || sqlerrm || ')'; end if;
  return 'FAIL ' || p_label || ' (' || sqlstate || ': ' || sqlerrm || ')';
end $$;
create or replace function pg_temp.start(p_exam uuid) returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.exam_attempts (exam_id, student_id) values (p_exam, auth.uid()) returning id into v_id;
  return v_id;
end $$;
create or replace function pg_temp.access(p_exam uuid) returns text language sql as $$
  select (j->>'can_start') || '/' || (j->>'reason') from (select public.get_my_attempt_access_v1(p_exam) as j) x
$$;
grant execute on all functions in schema pg_temp to authenticated;

select id as s1 from public.users where role = 'student' order by created_at limit 1 \gset
select id as s2 from public.users where role = 'student' order by created_at offset 1 limit 1 \gset
select id as tester from public.users where role = 'student' order by created_at offset 2 limit 1 \gset
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset
update public.users set is_tester = false where id in (:'s1', :'s2');
update public.users set is_tester = true where id = :'tester';
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by) values
  ('[TEST] one attempt', 'physics', 30, 'published', true, 'open', '[]', :'admin_id'),
  ('[TEST] time ran out', 'physics', 30, 'published', true, 'open', '[]', :'admin_id');
select id as ex from public.exams where title = '[TEST] one attempt' \gset
select id as ex2 from public.exams where title = '[TEST] time ran out' \gset

\echo '--- first attempt, then no second one'
select pg_temp.act_as(:'s1');
select case when pg_temp.access(:'ex') = 'true/first' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' before starting: first';
select pg_temp.start(:'ex') as a1 \gset
select case when pg_temp.access(:'ex') = 'true/resume' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' while it runs: resume';
select pg_temp.expect_error(format('select pg_temp.start(%L)', :'ex'), '^ATTEMPT_IN_PROGRESS$', 'a second start while the first runs is refused');
reset role;
update public.exam_attempts set status = 'completed', submitted_at = now(), completed_at = now() where id = :'a1';
select pg_temp.act_as(:'s1');
select case when pg_temp.access(:'ex') = 'false/already_attempted' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' after submitting: already attempted';
select pg_temp.expect_error(format('select pg_temp.start(%L)', :'ex'), '^ALREADY_ATTEMPTED:completed$', 'starting again after submitting is refused');

\echo '--- the time ran out without a submit (the old "fresh attempt" loophole)'
select pg_temp.start(:'ex2') as b1 \gset
reset role;
update public.exam_attempts set started_at = now() - interval '2 hours' where id = :'b1';
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select pg_temp.start(%L)', :'ex2'), '^ALREADY_ATTEMPTED:expired$', 'a new attempt after the time ran out is refused');
select case when public.get_my_attempt_access_v1(:'ex2') -> 'attempt' ->> 'status' = 'expired' then 'PASS' else 'FAIL' end || ' the student is told the time ran out (status expired)';

\echo '--- students cannot reach retakes themselves'
select pg_temp.expect_error('select count(*) from public.exam_retake_grants', 'permission denied', 'students cannot read the retakes table');
select pg_temp.expect_error(format('insert into public.exam_retake_grants (exam_id, student_id, reason) values (%L, %L, %L)', :'ex', :'s1', 'please'), 'permission denied', 'students cannot write the retakes table');
select pg_temp.expect_error(format('select public.admin_grant_retake_v1(%L, %L, %L)', :'ex', :'s1', 'please'), 'Admin access required', 'students cannot allow themselves a retake');
select pg_temp.expect_error(format('select public.examlytic_claim_attempt_start(%L, gen_random_uuid())', :'ex'), 'Only used when', 'the start check cannot be called directly');

\echo '--- an admin allows one retake'
select pg_temp.act_as(:'admin_id');
select pg_temp.expect_error(format('select public.admin_grant_retake_v1(%L, %L, %L)', :'ex', :'s1', ' '), '^REASON_REQUIRED', 'a reason is required');
select pg_temp.expect_error(format('select public.admin_grant_retake_v1(%L, %L, %L)', :'ex', :'s2', 'power cut'), '^NO_ATTEMPT', 'no retake for an exam the student has not taken');
select public.admin_grant_retake_v1(:'ex', :'s1', 'Power cut in the hall') ->> 'id' as g1 \gset
select case when public.admin_grant_retake_v1(:'ex', :'s1', 'again') ->> 'id' = :'g1' then 'PASS' else 'FAIL' end || ' allowing twice keeps the one open retake';
select pg_temp.act_as(:'s1');
select case when pg_temp.access(:'ex') = 'true/retake' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' the student sees: retake allowed';
select pg_temp.start(:'ex') as a2 \gset
reset role;
select case when (select used_at is not null and used_attempt_id = :'a2' from public.exam_retake_grants where id = :'g1') then 'PASS' else 'FAIL' end || ' the retake is used by the new attempt';
set constraints all immediate;
select 'PASS the used attempt link is valid (checked now, not only at commit)';
update public.exam_attempts set status = 'completed', submitted_at = now(), completed_at = now() where id = :'a2';
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select pg_temp.start(%L)', :'ex'), '^ALREADY_ATTEMPTED:completed$', 'one retake means one more attempt, not more');

\echo '--- cancelling'
select pg_temp.act_as(:'admin_id');
select public.admin_grant_retake_v1(:'ex', :'s1', 'Wrong paper was shown') ->> 'id' as g2 \gset
select case when (public.admin_revoke_retake_v1(:'g2') ->> 'revoked_at') is not null then 'PASS' else 'FAIL' end || ' an unused retake can be cancelled';
select pg_temp.expect_error(format('select public.admin_revoke_retake_v1(%L)', :'g1'), '^ALREADY_USED', 'a used retake cannot be cancelled');
select pg_temp.expect_error(format('select public.admin_revoke_retake_v1(%L)', :'g2'), '^NOT_OPEN', 'cancelling twice says it was already cancelled');
-- (Both were granted in this one transaction, so they share a time: order not checked.)
select case when (select count(*) = 2
                     and count(*) filter (where x->>'granted_by' is not null and x->>'reason' <> '') = 2
                     and count(*) filter (where x->>'used_at' is not null and x->>'used_attempt_id' = :'a2') = 1
                     and count(*) filter (where x->>'revoked_by' is not null) = 1
                  from jsonb_array_elements(public.admin_retake_grants_v1(:'s1')) x)
        then 'PASS' else 'FAIL' end || ' the history lists both, with who, why, used and cancelled';
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select pg_temp.start(%L)', :'ex'), '^ALREADY_ATTEMPTED', 'after a cancel the student is refused again');
select case when pg_temp.access(:'ex') = 'false/already_attempted' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' and sees: already attempted';

\echo '--- testers and admins'
select pg_temp.act_as(:'tester');
select pg_temp.start(:'ex') as t1 \gset
reset role;
update public.exam_attempts set status = 'completed', submitted_at = now() where id = :'t1';
select pg_temp.act_as(:'tester');
select case when pg_temp.access(:'ex') = 'true/tester' then 'PASS' else 'FAIL ' || pg_temp.access(:'ex') end || ' a tester sees: tester';
select case when pg_temp.start(:'ex') is not null then 'PASS' else 'FAIL' end || ' a tester can retake';
select pg_temp.act_as(:'admin_id');
select case when (select count(*) from (select pg_temp.start(:'ex')) x) = 1 then 'PASS' else 'FAIL' end || ' an admin can always start';
select pg_temp.act_as(:'s2');
select pg_temp.expect_error(format('insert into public.exam_attempts (exam_id, student_id) values (%L, %L)', :'ex', :'s1'), 'another student', 'nobody starts an attempt for someone else');

reset role;
rollback;
\echo '--- rolled back: nothing was saved'
