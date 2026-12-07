-- Trial run of 20261210000100_similarity.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/20_similarity.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261210000100_similarity.sql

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
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset

insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] similarity', 'physics', 60, 'published', true, 'open', '[
  {"id": "m1", "type": "mcq", "question": "2+2?", "optionA": "3", "optionB": "4", "optionC": "5", "optionD": "6", "correct_answer": "B"},
  {"id": "m2", "type": "mcq", "question": "3+3?", "optionA": "6", "optionB": "7", "optionC": "8", "optionD": "9", "correct_answer": "A"},
  {"type": "mcq", "question": "No id", "optionA": "x", "optionB": "y", "correct_answer": "A"},
  {"id": "w1", "type": "answerable", "question": "Explain gravity.", "correct_answer": "Mass attracts mass."}
]', :'admin_id') returning id as ex \gset

-- s1: finished; an older finished attempt too (only the latest counts).
insert into public.exam_attempts (exam_id, student_id, answers, status, started_at, submitted_at)
values (:'ex', :'s1', '{"m1": "A"}', 'completed', now() - interval '3 hours', now() - interval '2 hours 30 minutes') returning id as a1old \gset
insert into public.exam_attempts (exam_id, student_id, answers, status, started_at, submitted_at)
values (:'ex', :'s1', '{"m1": "B", "m2": "C", "q-2": "A", "w1": "Gravity pulls things down."}', 'completed', now() - interval '40 minutes', now() - interval '10 minutes') returning id as a1 \gset
-- s2: finished.
insert into public.exam_attempts (exam_id, student_id, answers, status, started_at, submitted_at)
values (:'ex', :'s2', '{"m1": "B", "m2": "C"}', 'completed', now() - interval '40 minutes', now() - interval '12 minutes') returning id as a2 \gset
-- s3: still writing: not included.
insert into public.exam_attempts (exam_id, student_id, answers, status, started_at)
values (:'ex', :'s3', '{"m1": "C"}', 'in_progress', now() - interval '5 minutes') returning id as a3 \gset

-- s1's telemetry: one page load, a tick with two answer events.
insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at, ip) values
  (:'a1', :'s1', 'p1', 'snapshot', 0, '{"device_id": "dev-1"}', now() - interval '39 minutes', '203.0.113.7'),
  (:'a1', :'s1', 'p1', 'tick', 1, '{"answers": [{"q": "m1", "kind": "choose", "value": "B", "ago_ms": 5000},
                                                {"q": "w1", "kind": "write", "length": 3, "ago_ms": 1500},
                                                {"q": "m2", "kind": "choose", "value": "C", "ago_ms": "bad"}]}', now() - interval '30 minutes', '203.0.113.7');

\echo '--- access'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select public.admin_similarity_v1(%L)', :'ex'), 'students cannot read it');
select pg_temp.act_as(:'admin_id');
select pg_temp.expect_error(format('select public.admin_similarity_v1(%L)', gen_random_uuid()), 'unknown exam refused');

create temp table r as select public.admin_similarity_v1(:'ex') as j;
grant select on r to authenticated;

\echo '--- questions'
select case when (select jsonb_array_length(j->'questions') = 4
                     and j->'questions'->2->>'id' = 'q-2'
                     and j->'questions'->0->>'key' = 'B'
                     and j->'questions'->3->>'type' = 'written'
                     and j->>'exam' like '%[TEST] similarity%' from r)
        then 'PASS' else 'FAIL' end || ' questions: ids (q-<index> without one), keys, types';

\echo '--- attempts'
create temp view at as select x from r, jsonb_array_elements(r.j->'attempts') x;
grant select on at to authenticated;
select case when (select count(*) = 2 from at)
             and exists (select 1 from at where x->>'attempt_id' = :'a1')
             and not exists (select 1 from at where x->>'attempt_id' = :'a1old')
             and not exists (select 1 from at where x->>'attempt_id' = :'a3')
        then 'PASS' else 'FAIL' end || ' finished attempts only, the latest per student';
select case when (select x->'answers'->>'m2' = 'C' and x->'answers'->>'w1' like 'Gravity%' from at where x->>'attempt_id' = :'a1')
        then 'PASS' else 'FAIL' end || ' final answers included';
select case when (select (select count(*) from jsonb_array_elements(x->'results') q where (q->>'correct')::boolean) = 2
                     and exists (select 1 from jsonb_array_elements(x->'results') q where q->>'id' = 'm2' and not (q->>'correct')::boolean and (q->>'answered')::boolean)
                  from at where x->>'attempt_id' = :'a1')
        then 'PASS' else 'FAIL' end || ' right / wrong per question';
select case when (select jsonb_array_length(x->'events') = 2
                     and x->'events'->0->>'q' = 'm1' and x->'events'->0->>'value' = 'B'
                     and (x->'events'->1->>'length')::int = 3
                     and abs(extract(epoch from ((x->'events'->0->>'at')::timestamptz - (now() - interval '30 minutes' - interval '5 seconds')))) < 0.01
                  from at where x->>'attempt_id' = :'a1')
        then 'PASS' else 'FAIL' end || ' answer events with server time (tick time - ago); bad ones skipped';
select case when (select x->'loads'->0->>'device_id' = 'dev-1' and x->'loads'->0->>'ip' = '203.0.113.7' from at where x->>'attempt_id' = :'a1')
             and (select x->'events' = '[]' and x->'loads' = '[]' from at where x->>'attempt_id' = :'a2')
        then 'PASS' else 'FAIL' end || ' page loads; an attempt without telemetry has empty lists';

\echo '--- an exam with no finished attempts'
reset role;
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] empty', 'physics', 60, 'published', true, 'open', '[]', :'admin_id') returning id as ex2 \gset
select pg_temp.act_as(:'admin_id');
select case when (public.admin_similarity_v1(:'ex2')->'attempts') = '[]' then 'PASS' else 'FAIL' end || ' empty list, no error';

reset role;
rollback;
\echo '--- rolled back: nothing was saved'
