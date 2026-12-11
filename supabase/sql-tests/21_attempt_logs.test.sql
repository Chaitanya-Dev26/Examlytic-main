-- Trial run of 20261211000100_attempt_logs.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/21_attempt_logs.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261211000100_attempt_logs.sql

create or replace function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.expect_error(p_sql text, p_label text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL ' || p_label || ' (no error)';
exception when others then
  return 'PASS ' || p_label || ' (' || sqlstate || ')';
end $$;
grant execute on function pg_temp.expect_error(text, text) to authenticated, anon;

select id as s1 from public.users where role = 'student' and not is_tester order by created_at limit 1 \gset
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] logs', 'physics', 30, 'published', true, 'open', '[{"id": "q1", "type": "mcq", "correct_answer": "A"}, {"type": "mcq"}]', :'admin_id') returning id as ex \gset
insert into public.exam_attempts (exam_id, student_id, status, started_at, submitted_at)
values (:'ex', :'s1', 'completed', now() - interval '20 minutes', now() - interval '5 minutes') returning id as a1 \gset
select set_config('request.jwt.claims', '{"role": "service_role"}', true) is not null as x \gset
insert into public.exam_logs (exam_attempt_id, student_id, exam_id, event_type, event_details, created_at) values
  (:'a1', :'s1', :'ex', 'TAB_SWITCH', '{"kind": "tab"}', now() - interval '15 minutes'),
  (:'a1', :'s1', :'ex', 'EXAM_STARTED', '{}', now() - interval '19 minutes');
insert into public.exam_flags (exam_id, user_id, flag_type, metadata, exam_attempt_id, timestamp)
values (:'ex', :'s1', 'NO_FACE_DETECTED', '{}', :'a1', now() - interval '14 minutes');
insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at, ip) values
  (:'a1', :'s1', 'p1', 'snapshot', 0, '{"device_id": "dev-1"}', now() - interval '19 minutes', '203.0.113.7'),
  (:'a1', :'s1', 'p1', 'tick', 1, '{"answers": []}', now() - interval '18 minutes', '203.0.113.7');
insert into public.attempt_consents (user_id, exam_id, version, ip) values (:'s1', :'ex', 'v-test', '203.0.113.7');
insert into public.exam_code_misses (user_id, code, missed_at) values (:'s1', 'PHY-NOPE', now() - interval '21 minutes'), (:'s1', 'OLD-ONE', now() - interval '3 days');

\echo '--- access'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select public.admin_attempt_logs_v1(%L)', :'a1'), 'students cannot read logs');
select pg_temp.act_as(:'admin_id');
select pg_temp.expect_error(format('select public.admin_attempt_logs_v1(%L)', gen_random_uuid()), 'unknown attempt refused');

create temp table r as select public.admin_attempt_logs_v1(:'a1') as j;
grant select on r to authenticated;
\echo '--- contents'
select case when (select j->'attempt'->>'exam_title' = '[TEST] logs' and j->'attempt'->>'status' = 'completed' from r) then 'PASS' else 'FAIL' end || ' attempt header';
select case when (select jsonb_array_length(j->'logs') = 2 and j->'logs'->0->>'type' = 'EXAM_STARTED' from r) then 'PASS' else 'FAIL' end || ' browser logs, oldest first';
select case when (select jsonb_array_length(j->'flags') = 1 and j->'flags'->0->>'type' = 'NO_FACE_DETECTED' from r) then 'PASS' else 'FAIL' end || ' webcam flags';
select case when (select jsonb_array_length(j->'telemetry') = 2 and j->'telemetry'->0->>'ip' = '203.0.113.7' and j->'telemetry'->0->'payload'->>'device_id' = 'dev-1' from r) then 'PASS' else 'FAIL' end || ' telemetry with public IP and device';
select case when (select jsonb_array_length(j->'consents') = 1 and j->'questions'->1->>'id' = 'q-1' from r) then 'PASS' else 'FAIL' end || ' consent; question ids';
select case when (select jsonb_array_length(j->'code_misses') = 1 and j->'code_misses'->0->>'code' = 'PHY-NOPE' from r) then 'PASS' else 'FAIL' end || ' wrong codes around the attempt only';
select case when (select j->'messages' = '[]' and j->'review' = 'null'::jsonb from r) then 'PASS' else 'FAIL' end || ' empty parts are empty, no error';

reset role;
rollback;
\echo '--- rolled back: nothing was saved'
