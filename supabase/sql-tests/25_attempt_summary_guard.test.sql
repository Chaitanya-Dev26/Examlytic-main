-- Trial run of 20261213000200_attempt_summary_guard.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/25_attempt_summary_guard.test.sql
--
-- 1. Adds one test attempt whose telemetry and logs have malformed values next
--    to good ones, then reads Attempt insights for every attempt (live ones and
--    the test one) with the current function: it fails on the test attempt.
-- 2. Applies the migration and reads them all again: every live attempt gives
--    the identical result, the test attempt works and counts only the good
--    values, and only admins can call the function.
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.act_as(p_uid uuid, p_role text default 'authenticated') returns void language plpgsql as $$
declare v_email text;
begin
  execute 'reset role';
  v_email := (select email from auth.users where id = p_uid);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role, 'email', v_email)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  execute format('set local role %I', p_role);
end $$;
create or replace function pg_temp.expect_error(p_sql text, p_pattern text, p_label text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL ' || p_label || ' (no error)';
exception when others then
  if sqlerrm ~ p_pattern then return 'PASS ' || p_label || ' (' || sqlerrm || ')'; end if;
  return 'FAIL ' || p_label || ' (' || sqlstate || ': ' || sqlerrm || ')';
end $$;
-- The summary, or {"__error": "..."} when the function fails.
create or replace function pg_temp.try_summary(p_attempt uuid) returns jsonb language plpgsql as $$
begin
  return public.admin_attempt_summary_v1(p_attempt);
exception when others then
  return jsonb_build_object('__error', sqlstate || ': ' || sqlerrm);
end $$;
create or replace function pg_temp.ok(p_cond boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_cond, false) then 'PASS ' else 'FAIL ' end || p_label
$$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset
select id as s1 from public.users where role = 'student' and not is_tester order by created_at limit 1 \gset

\echo '--- the test attempt: malformed values next to good ones'
-- Inserted as the database owner with an admin's claims (exam_logs' audit trigger needs a signed-in caller).
select pg_temp.act_as(:'admin_id');
reset role;
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by)
values ('[TEST] summary guard', 'physics', 60, 'published', true, 'open', '[]', :'admin_id') returning id as ex \gset
insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at, submitted_at)
values (:'ex', :'s1', 'completed', now() - interval '40 minutes', now() - interval '40 minutes', now() - interval '5 minutes')
returning id as att \gset

insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at) values
  -- A snapshot with odd shapes (the panel's page code must cope with these too).
  (:'att', :'s1', 'g1', 'snapshot', 1,
   '{"device_id": 12345, "screen": "x", "media_devices": "none", "languages": "en", "client_hints": {"platform": {}}}',
   now() - interval '39 minutes'),
  -- An older tick of the same page load: replaced by the next one.
  (:'att', :'s1', 'g1', 'tick', 2, '{"typing": {"q_good": {"bursts": 100}}}', now() - interval '38 minutes'),
  (:'att', :'s1', 'g1', 'tick', 3, '{"typing": {
     "q_good":   {"bursts": 2, "dumps_after_pause": 1, "pasted_blocked": 3, "robotic": true},
     "q_text":   {"bursts": "x", "dumps_after_pause": "1.5", "pasted_blocked": "99999999999", "robotic": "maybe"},
     "q_nested": {"bursts": {"a": 1}, "dumps_after_pause": [1], "pasted_blocked": true, "robotic": {"x": true}},
     "q_str": "hello", "q_arr": [1, 2, 3], "q_num": 7}}', now() - interval '37 minutes'),
  (:'att', :'s1', 'g2', 'tick', 1, '{"typing": {"q_two": {"bursts": 1, "robotic": "true"}}}', now() - interval '20 minutes'),
  (:'att', :'s1', 'g3', 'tick', 1, '{"typing": "not an object"}', now() - interval '10 minutes');

insert into public.exam_logs (exam_attempt_id, student_id, exam_id, event_type, event_details, created_at) values
  (:'att', :'s1', :'ex', 'WINDOW_FOCUS', '{"away_ms": "x"}', now() - interval '30 minutes'),
  (:'att', :'s1', :'ex', 'WINDOW_FOCUS', '{"away_ms": 5000}', now() - interval '29 minutes'),
  (:'att', :'s1', :'ex', 'PROCTOR_EPISODE_ENDED', '{"flag_type": "NO_FACE_DETECTED", "duration_ms": "abc"}', now() - interval '28 minutes'),
  (:'att', :'s1', :'ex', 'COPY_CUT_PASTE', '{"type": "paste"}', now() - interval '27 minutes');

\echo '--- before: the current function on every attempt'
create temp table ids as select id from public.exam_attempts;
create temp table old_out (id uuid primary key, j jsonb);
create temp table new_out (id uuid primary key, j jsonb);
grant select on ids to authenticated;
grant select, insert on old_out, new_out to authenticated;

select pg_temp.act_as(:'admin_id');
insert into old_out select id, pg_temp.try_summary(id) from ids;
reset role;

select pg_temp.ok(j ? '__error', 'the current function fails on the test attempt (' || coalesce(j->>'__error', 'no error') || ')')
from old_out where id = :'att';
select 'INFO live attempts the current function already fails on: ' || count(*) from old_out where id <> :'att' and j ? '__error';

\echo '--- apply the migration'
\ir ../migrations/20261213000200_attempt_summary_guard.sql

select pg_temp.act_as(:'admin_id');
insert into new_out select id, pg_temp.try_summary(id) from ids;
reset role;

\echo '--- every attempt'
select pg_temp.ok(count(*) = 0, format('the function works for all %s attempts (%s fail)', (select count(*) from ids), count(*)))
from new_out where j ? '__error';
select pg_temp.ok(count(*) = 0, format('identical result for every live attempt the current function can read (%s attempts, %s differ)',
                                       (select count(*) from old_out where id <> :'att' and not j ? '__error'), count(*)))
from old_out o join new_out n using (id)
where o.id <> :'att' and not o.j ? '__error' and o.j is distinct from n.j;

\echo '--- the test attempt: only the good values count'
select j as t from new_out where id = :'att' \gset
select pg_temp.ok((:'t'::jsonb -> 'typing' ->> 'bursts')::int = 3,
                  'fast typing bursts: 2 + 1 from the latest tick of each page load; "x" and an object are ignored (got ' || (:'t'::jsonb -> 'typing' ->> 'bursts') || ')');
select pg_temp.ok((:'t'::jsonb -> 'typing' ->> 'dumps_after_pause')::int = 1,
                  'long answers after a pause: 1; "1.5" and [1] are ignored (got ' || (:'t'::jsonb -> 'typing' ->> 'dumps_after_pause') || ')');
select pg_temp.ok((:'t'::jsonb -> 'typing' ->> 'paste_attempts')::int = 3,
                  'paste attempts: 3; an 11-digit value and true are ignored (got ' || (:'t'::jsonb -> 'typing' ->> 'paste_attempts') || ')');
select pg_temp.ok((select array_agg(x order by x collate "C") from jsonb_array_elements_text(:'t'::jsonb -> 'typing' -> 'robotic_questions') x)
                  = array['q_good', 'q_two'],
                  'machine-like typing only where robotic is true: ' || (:'t'::jsonb -> 'typing' ->> 'robotic_questions'));
select pg_temp.ok((select array_agg(k order by k collate "C") from jsonb_object_keys(:'t'::jsonb -> 'typing' -> 'per_question') k)
                  = array['q_good', 'q_nested', 'q_text', 'q_two'],
                  'per question keeps objects only: ' || (select string_agg(k, ', ' order by k collate "C") from jsonb_object_keys(:'t'::jsonb -> 'typing' -> 'per_question') k));
select pg_temp.ok((:'t'::jsonb ->> 'away_seconds')::numeric = 5,
                  'time away: the malformed away_ms is skipped (got ' || (:'t'::jsonb ->> 'away_seconds') || ' s)');
select pg_temp.ok((:'t'::jsonb -> 'episodes' -> 'NO_FACE_DETECTED' ->> 'count')::int = 1
                  and (:'t'::jsonb -> 'episodes' -> 'NO_FACE_DETECTED' ->> 'total_seconds')::numeric = 0,
                  'a webcam episode with a malformed length counts once, with 0 s');
select pg_temp.ok((:'t'::jsonb ->> 'pastes')::int = 1, 'paste logs: 1');
select pg_temp.ok((:'t'::jsonb -> 'device' -> 'device_ids') = '["12345"]', 'a numeric browser id is read as text: ' || (:'t'::jsonb -> 'device' ->> 'device_ids'));
select pg_temp.ok((:'t'::jsonb -> 'tamper' ->> 'page_loads')::int = 3, 'page loads: 3');

\echo '--- still admins only'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select public.admin_attempt_summary_v1(%L)', :'att'), 'Admin access required', 'a student calls it for their own attempt');
select pg_temp.act_as(null, 'anon');
select pg_temp.expect_error(format('select public.admin_attempt_summary_v1(%L)', :'att'), 'permission denied', 'a visitor calls it');
reset role;
select pg_temp.ok(p.prosecdef and p.proconfig = array['search_path=public, pg_temp'], 'still SECURITY DEFINER with search_path pinned')
from pg_proc p where p.oid = 'public.admin_attempt_summary_v1(uuid)'::regprocedure;
select pg_temp.ok(has_function_privilege('authenticated', 'public.admin_attempt_summary_v1(uuid)', 'execute')
                  and not has_function_privilege('anon', 'public.admin_attempt_summary_v1(uuid)', 'execute'),
                  'grants unchanged: signed-in users may call it (it checks for an admin), visitors may not');

rollback;
\echo 'rolled back'
