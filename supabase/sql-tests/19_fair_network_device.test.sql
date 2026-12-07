-- Trial run of 20261209000100_fair_network_device.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/19_fair_network_device.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261209000100_fair_network_device.sql

create or replace function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
declare v_email text;
begin
  execute 'reset role';
  v_email := (select email from auth.users where id = p_uid);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'email', v_email)::text, true);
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
select id as s2 from public.users where role = 'student' and not is_tester order by created_at offset 1 limit 1 \gset
select id as s3 from public.users where role = 'student' and not is_tester order by created_at offset 2 limit 1 \gset
select id as s4 from public.users where role = 'student' and not is_tester order by created_at offset 3 limit 1 \gset
select id as s5 from public.users where role = 'student' and not is_tester order by created_at offset 4 limit 1 \gset
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset

insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] fair links', 'physics', 60, 'published', true, 'open', '[]', :'admin_id') returning id as ex \gset
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] other exam', 'physics', 60, 'published', true, 'open', '[]', :'admin_id') returning id as ex2 \gset

insert into public.exam_attempts (exam_id, student_id) values (:'ex', :'s1') returning id as a1 \gset
insert into public.exam_attempts (exam_id, student_id) values (:'ex', :'s2') returning id as a2 \gset
insert into public.exam_attempts (exam_id, student_id) values (:'ex', :'s3') returning id as a3 \gset
insert into public.exam_attempts (exam_id, student_id) values (:'ex2', :'s4') returning id as a4 \gset
insert into public.exam_attempts (exam_id, student_id) values (:'ex', :'s5') returning id as a5 \gset

-- One page load = a snapshot then ticks. Times are minutes ago.
create or replace function pg_temp.page_load(p_attempt uuid, p_user uuid, p_session text, p_device text, p_ip text, p_from int, p_to int)
returns void language sql as $$
  insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at, ip)
  values (p_attempt, p_user, p_session, 'snapshot', 0, jsonb_build_object('device_id', p_device), now() - make_interval(mins => p_from), p_ip);
  insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at, ip)
  select p_attempt, p_user, p_session, 'tick', g, '{}'::jsonb, now() - make_interval(mins => p_from) + make_interval(secs => g * 15), p_ip
  from generate_series(1, ((p_from - p_to) * 4)) g;
$$;

-- s1: lab computer A from 40 to 30 min ago, then moves to computer B (30 -> 5).
select pg_temp.page_load(:'a1', :'s1', 's1-a', 'dev-A', '203.0.113.7', 40, 30);
select pg_temp.page_load(:'a1', :'s1', 's1-b', 'dev-B', '203.0.113.7', 29, 5);
-- s2: computer B at the same time as s1 (20 -> 10): two accounts, one browser.
select pg_temp.page_load(:'a2', :'s2', 's2-a', 'dev-B', '203.0.113.7', 20, 10);
-- s3: computer A after s1 left it (25 -> 5): the lab handover.
select pg_temp.page_load(:'a3', :'s3', 's3-a', 'dev-A', '203.0.113.7', 25, 5);
-- s4: computer B during s1's use, but in another exam.
select pg_temp.page_load(:'a4', :'s4', 's4-a', 'dev-B', '203.0.113.7', 15, 12);
-- s5: same exam, own computer, a phone hotspot.
select pg_temp.page_load(:'a5', :'s5', 's5-a', 'dev-C', '198.51.100.9', 30, 5);

\echo '--- students cannot read the summary'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select public.admin_attempt_summary_v1(%L)', :'a1'), 'students cannot read the summary');

\echo '--- shared browsers'
select pg_temp.act_as(:'admin_id');
create temp table s as select public.admin_attempt_summary_v1(:'a1') as j;
grant select on s to authenticated;
create temp view d as
  select x->>'student_id' as sid, (x->>'same_exam')::boolean as same_exam, (x->>'same_time')::boolean as same_time, x
  from s, jsonb_array_elements(s.j->'shared_devices') x;
grant select on d to authenticated;

select case when (select same_exam and same_time from d where sid = :'s2')
        then 'PASS' else 'FAIL' end || ' same browser, same exam, same time (s2) -> same_time';
select case when (select same_exam and not same_time from d where sid = :'s3')
        then 'PASS' else 'FAIL' end || ' lab computer handed over after s1 left it (s3) -> not same_time';
select case when (select not same_exam and same_time from d where sid = :'s4')
        then 'PASS' else 'FAIL' end || ' another exam (s4) -> same_exam false';
select case when not exists (select 1 from d where sid = :'s5') and not exists (select 1 from d where sid = :'s1')
        then 'PASS' else 'FAIL' end || ' own browser and own other computer are not listed';
select case when (select (select sid from d limit 1) = :'s2' and (j->>'shared_devices_total')::int = 3 from s)
        then 'PASS' else 'FAIL' end || ' same exam + same time listed first; 3 students in all';
select case when (select x->>'exam_title' = '[TEST] other exam' and x->>'from' is not null and x->>'to' is not null from d where sid = :'s4')
        then 'PASS' else 'FAIL' end || ' exam title and times reported';

\echo '--- network'
select case when (select jsonb_array_length(j->'network'->'ips') = 1
                     and j->'network'->'ips'->0->>'ip' = '203.0.113.7'
                     and (j->'network'->'ips'->0->>'others')::int = 2
                     and jsonb_array_length(j->'network'->'ips'->0->'students') = 2 from s)
        then 'PASS' else 'FAIL' end || ' same IP: 2 others in this exam (s4 in another exam, s5 on a hotspot not counted)';
select case when (select (j->'network'->>'exam_students')::int = 4 from s)
        then 'PASS' else 'FAIL' end || ' 4 students in this exam sent device data';
select case when (select not (j ? 'links') from s)
        then 'PASS' else 'FAIL' end || ' the old links list is gone';

\echo '--- the rest of the summary is unchanged'
select case when (select (j->'device'->>'device_changed')::boolean and (j->'tamper'->>'page_loads')::int = 2
                     and (j->'tamper'->>'ticks')::int > 100 from s)
        then 'PASS' else 'FAIL' end || ' device change, page loads, ticks';

\echo '--- an attempt without telemetry'
reset role;
insert into public.exam_attempts (exam_id, student_id) values (:'ex2', :'s5') returning id as a6 \gset
select pg_temp.act_as(:'admin_id');
select case when (select j->'shared_devices' = '[]' and (j->>'shared_devices_total')::int = 0 and j->'network'->'ips' = '[]'
                  from (select public.admin_attempt_summary_v1(:'a6') as j) z)
        then 'PASS' else 'FAIL' end || ' empty lists, no error';

reset role;
rollback;
\echo '--- rolled back: nothing was saved'
