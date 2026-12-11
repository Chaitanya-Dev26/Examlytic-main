-- Trial run of 20261214000100_review_risk.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/24_review_risk.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261214000100_review_risk.sql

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
create or replace function pg_temp.ok(p_cond boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_cond, false) then 'PASS ' else 'FAIL ' end || p_label
$$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- The queue's arguments, as the admin sends them (utils/alerts.js).
\set types '''{NO_FACE_DETECTED,MULTIPLE_FACES_DETECTED,SUSPICIOUS_OBJECT_DETECTED,LOOKING_AWAY,TAB_SWITCH,FULLSCREEN_EXIT,SCREEN_SHARE_STOPPED,SCREEN_SHARE_DECLINED,SCREEN_SHARE_PAUSED,DETECTION_STALLED,IDENTITY_MISMATCH,COPY_CUT_PASTE,SECOND_MONITOR,SCREEN_SHARE_NOT_FULL,VIRTUAL_DEVICE,AUTOMATION_DETECTED,DEVTOOLS_OPEN,VIRTUAL_MACHINE,UNSUPPORTED_BROWSER,EXTENSION_ACTIVITY,PROCTOR_FLAGGED,PROCTOR_WARNING,PROCTOR_TERMINATED}''::text[]'
\set danger '''{NO_FACE_DETECTED,MULTIPLE_FACES_DETECTED,SUSPICIOUS_OBJECT_DETECTED,SCREEN_SHARE_STOPPED,SCREEN_SHARE_DECLINED,IDENTITY_MISMATCH,SECOND_MONITOR,SCREEN_SHARE_NOT_FULL,VIRTUAL_DEVICE,AUTOMATION_DETECTED,DEVTOOLS_OPEN,PROCTOR_FLAGGED,PROCTOR_TERMINATED}''::text[]'

\echo '--- the live queue still works, and how long it takes'
select pg_temp.act_as((select id from public.users where role = 'admin' order by created_at limit 1));
select clock_timestamp() as t_start \gset
select count(*) as live_v2 from public.admin_review_cases_v2(:types, :danger, 3) \gset
select round(extract(epoch from clock_timestamp() - :'t_start'::timestamptz) * 1000) as live_ms \gset
select count(*) as live_v1 from public.admin_review_cases_v1(:types, :danger, 3) \gset
select pg_temp.ok(:live_v2 >= :live_v1, format('v2 lists every case v1 lists (v1 %s, v2 %s), in %s ms over all live finished attempts', :live_v1, :live_v2, :live_ms));
reset role;
\echo '    live facts, for calibration (finished attempts with each signal):'
select count(*) filter (where (s->>'available')::boolean) as with_telemetry,
       count(*) filter (where (s->>'no_telemetry')::boolean) as never_reported,
       count(*) filter (where jsonb_array_length(s->'tamper'->'patched') > 0) as patched,
       count(*) filter (where (s->'tamper'->>'blocked_gaps')::int > 0) as checks_silent,
       count(*) filter (where (s->'typing'->>'robotic')::int > 0) as robotic,
       count(*) filter (where (s->'shared'->>'same_time')::int > 0) as shared_same_time,
       count(*) filter (where (s->>'away_seconds')::numeric >= 60) as away_1min
from (select public.examlytic_attempt_signals(t.id, (select min(received_at) from public.attempt_telemetry)) as s
      from public.exam_attempts t
      where t.status <> 'abandoned' and (t.submitted_at is not null or t.status in ('completed', 'terminated', 'expired'))) x;

\echo '--- test data: one exam, ten finished attempts of ten students'
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset
select id as s1 from public.users where role = 'student' order by created_at limit 1 offset 0 \gset
select id as s2 from public.users where role = 'student' order by created_at limit 1 offset 1 \gset
select id as s3 from public.users where role = 'student' order by created_at limit 1 offset 2 \gset
select id as s4 from public.users where role = 'student' order by created_at limit 1 offset 3 \gset
select id as s5 from public.users where role = 'student' order by created_at limit 1 offset 4 \gset
select id as s6 from public.users where role = 'student' order by created_at limit 1 offset 5 \gset
select id as s7 from public.users where role = 'student' order by created_at limit 1 offset 6 \gset
select id as s8 from public.users where role = 'student' order by created_at limit 1 offset 7 \gset
select id as s9 from public.users where role = 'student' order by created_at limit 1 offset 8 \gset
select id as s10 from public.users where role = 'student' order by created_at limit 1 offset 9 \gset
select coalesce(nullif(user_name, ''), split_part(email, '@', 1), 'Student') as s3_name from public.users where id = :'s3' \gset
select coalesce(nullif(user_name, ''), split_part(email, '@', 1), 'Student') as s4_name from public.users where id = :'s4' \gset
select date_trunc('second', now() - interval '3 hours') as t0 \gset

insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by, instructions)
values ('[TEST] risk', 'physics', 60, 'published', true, 'open', '[]', :'admin_id', 'Risk trial');
select id as ex from public.exams where title = '[TEST] risk' \gset

-- An attempt that ran t0 .. t0 + 60 min (G ran an hour before, in the same browser as H).
create or replace function pg_temp.attempt(p_student uuid, p_start timestamptz, p_heartbeat_after interval default interval '59 minutes') returns uuid language sql as $$
  insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at, submitted_at, completed_at, last_heartbeat_at)
  values ((select id from public.exams where title = '[TEST] risk'), p_student, 'completed', p_start, p_start,
          p_start + interval '60 minutes', p_start + interval '60 minutes', p_start + p_heartbeat_after)
  returning id
$$;
-- One page load: a snapshot, then a tick every 30 s (minus the seconds in p_skip_from .. p_skip_to).
create or replace function pg_temp.telemetry(p_attempt uuid, p_user uuid, p_session text, p_device text, p_from timestamptz,
                                             p_minutes int default 60, p_skip_from int default null, p_skip_to int default null,
                                             p_snapshot jsonb default '{}', p_last_tick jsonb default '{}') returns void language sql as $$
  insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at)
  values (p_attempt, p_user, p_session, 'snapshot', 0, jsonb_build_object('device_id', p_device) || p_snapshot, p_from + interval '5 seconds');
  insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at)
  select p_attempt, p_user, p_session, 'tick', g,
         case when g = p_minutes * 2 - 2 then p_last_tick else '{}'::jsonb end,
         p_from + make_interval(secs => 30 * g)
  from generate_series(1, p_minutes * 2 - 2) g
  where p_skip_from is null or 30 * g not between p_skip_from and p_skip_to;
$$;

select pg_temp.attempt(:'s1', :'t0') as a_patched \gset
select pg_temp.telemetry(:'a_patched', :'s1', 'p1', 'dev-a1', :'t0', 60, null, null,
  '{"screen":{"is_extended":true}}', '{"tamper":{"patched":["setInterval","fetch","fetch"]}}');
-- a second page load in another browser: a device change
insert into public.attempt_telemetry (attempt_id, user_id, session, kind, seq, payload, received_at)
values (:'a_patched', :'s1', 'p2', 'snapshot', 0, '{"device_id":"dev-a2","screen":{"is_extended":true},"worker_mismatch":["tz"]}', :'t0'::timestamptz + interval '59 minutes');

select pg_temp.attempt(:'s2', :'t0') as a_robotic \gset
select pg_temp.telemetry(:'a_robotic', :'s2', 'r1', 'dev-b', :'t0', 60, null, null, '{}',
  '{"typing":{"q1":{"robotic":true,"bursts":2,"pasted_blocked":1},"q2":{"robotic":"true","bursts":"x","dumps_after_pause":"1; drop"},"q3":"not an object"},"tamper":"oops"}');

select pg_temp.attempt(:'s3', :'t0') as a_shared1 \gset
select pg_temp.attempt(:'s4', :'t0') as a_shared2 \gset
select pg_temp.telemetry(:'a_shared1', :'s3', 'c1', 'dev-shared', :'t0');
select pg_temp.telemetry(:'a_shared2', :'s4', 'd1', 'dev-shared', (:'t0'::timestamptz + interval '10 minutes'), 50);

select pg_temp.attempt(:'s5', :'t0') as a_blocked \gset
select pg_temp.telemetry(:'a_blocked', :'s5', 'e1', 'dev-e', :'t0', 60, 1230, 1500);
insert into public.exam_logs (exam_attempt_id, student_id, exam_id, event_type, event_details, created_at)
values (:'a_blocked', :'s5', :'ex', 'WINDOW_BLUR', '{}', :'t0'::timestamptz + interval '1300 seconds');

select pg_temp.attempt(:'s6', :'t0') as a_dropped \gset
select pg_temp.telemetry(:'a_dropped', :'s6', 'f1', 'dev-f', :'t0', 60, 1230, 1500);

select pg_temp.attempt(:'s7', (:'t0'::timestamptz - interval '2 hours')) as a_lab1 \gset
select pg_temp.attempt(:'s8', :'t0') as a_lab2 \gset
select pg_temp.telemetry(:'a_lab1', :'s7', 'g1', 'dev-lab', (:'t0'::timestamptz - interval '2 hours'));
select pg_temp.telemetry(:'a_lab2', :'s8', 'h1', 'dev-lab', :'t0');

select pg_temp.attempt(:'s9', :'t0', interval '10 minutes') as a_silent \gset

select pg_temp.attempt(:'s10', :'t0') as a_away \gset
select pg_temp.telemetry(:'a_away', :'s10', 'k1', 'dev-k', :'t0');
insert into public.exam_logs (exam_attempt_id, student_id, exam_id, event_type, event_details, created_at) values
  (:'a_away', :'s10', :'ex', 'TAB_SWITCH', '{}', :'t0'::timestamptz + interval '5 minutes'),
  (:'a_away', :'s10', :'ex', 'WINDOW_FOCUS', '{"away_ms":45000}', :'t0'::timestamptz + interval '6 minutes'),
  (:'a_away', :'s10', :'ex', 'WINDOW_FOCUS', '{"away_ms":"30000"}', :'t0'::timestamptz + interval '7 minutes'),
  (:'a_away', :'s10', :'ex', 'WINDOW_FOCUS', '{"away_ms":"lots"}', :'t0'::timestamptz + interval '8 minutes'),
  (:'a_away', :'s10', :'ex', 'COPY_CUT_PASTE', '{"type":"paste"}', :'t0'::timestamptz + interval '9 minutes'),
  (:'a_away', :'s10', :'ex', 'COPY_CUT_PASTE', '{"type":"paste"}', :'t0'::timestamptz + interval '10 minutes');

\echo '--- each attempt''s facts'
select public.examlytic_attempt_signals(:'a_patched', :'t0'::timestamptz - interval '1 day') as sp \gset
select pg_temp.ok((:'sp'::jsonb -> 'tamper' -> 'patched') = '["fetch", "setInterval"]', 'replaced browser functions, once each: ' || (:'sp'::jsonb -> 'tamper' ->> 'patched'));
select pg_temp.ok((:'sp'::jsonb ->> 'device_changed')::boolean, 'two browsers in one attempt: device changed');
select pg_temp.ok((:'sp'::jsonb ->> 'second_screen')::boolean and (:'sp'::jsonb -> 'tamper' -> 'worker_mismatch') = '["tz"]', 'second screen and hidden settings');
select pg_temp.ok((:'sp'::jsonb -> 'tamper' ->> 'blocked_gaps')::int = 0, 'ticks every 30 s: no silent checks');

select public.examlytic_attempt_signals(:'a_robotic') as sr \gset
select pg_temp.ok((:'sr'::jsonb -> 'typing') = '{"bursts": 2, "robotic": 2, "paste_attempts": 1, "dumps_after_pause": 0}',
  'typing totals; "true" counts like true; malformed numbers count as 0 and break nothing: ' || (:'sr'::jsonb ->> 'typing'));
select pg_temp.ok((:'sr'::jsonb -> 'tamper' -> 'patched') = '[]', 'a malformed tamper value counts as nothing');

select public.examlytic_attempt_signals(:'a_shared1') as sc \gset
select public.examlytic_attempt_signals(:'a_shared2') as sd \gset
select pg_temp.ok((:'sc'::jsonb -> 'shared' ->> 'same_time')::int = 1 and (:'sc'::jsonb -> 'shared' -> 'names') = jsonb_build_array(:'s4_name'),
  'same browser at the same time, this exam: the other student is named');
select pg_temp.ok((:'sd'::jsonb -> 'shared' ->> 'same_time')::int = 1 and (:'sd'::jsonb -> 'shared' -> 'names') = jsonb_build_array(:'s3_name'), '... both ways');

select public.examlytic_attempt_signals(:'a_blocked') as se \gset
select public.examlytic_attempt_signals(:'a_dropped') as sf \gset
select pg_temp.ok((:'se'::jsonb -> 'tamper' ->> 'blocked_gaps')::int = 1 and (:'se'::jsonb -> 'tamper' ->> 'longest_blocked_seconds')::int between 290 and 340,
  'checks silent while the page sent events: ' || (:'se'::jsonb -> 'tamper' ->> 'longest_blocked_seconds') || ' s');
select pg_temp.ok((:'sf'::jsonb -> 'tamper' ->> 'blocked_gaps')::int = 0, 'the same gap with nothing else arriving is a dropped connection: not counted');

select public.examlytic_attempt_signals(:'a_lab1') as sg \gset
select public.examlytic_attempt_signals(:'a_lab2') as sh \gset
select pg_temp.ok((:'sg'::jsonb -> 'shared' ->> 'same_time')::int = 0 and (:'sh'::jsonb -> 'shared' ->> 'same_time')::int = 0,
  'a lab computer used by the next student at another time: not counted');

select public.examlytic_attempt_signals(:'a_silent', :'t0'::timestamptz - interval '1 day') as sj \gset
select pg_temp.ok((:'sj'::jsonb ->> 'no_telemetry')::boolean and not (:'sj'::jsonb ->> 'available')::boolean,
  'page open 10 min after telemetry went live, nothing arrived: never reported');
select pg_temp.ok(not (public.examlytic_attempt_signals(:'a_silent', :'t0'::timestamptz + interval '1 minute') ->> 'no_telemetry')::boolean,
  'an attempt from before telemetry existed: not counted');
select pg_temp.ok(not (public.examlytic_attempt_signals(:'a_silent') ->> 'no_telemetry')::boolean, 'without a go-live time: not counted');

select public.examlytic_attempt_signals(:'a_away') as sk \gset
select pg_temp.ok((:'sk'::jsonb ->> 'away_seconds')::numeric = 75 and (:'sk'::jsonb ->> 'pastes')::int = 2,
  'time away 45 s + 30 s (a malformed one ignored) and 2 paste attempts: ' || (:'sk'::jsonb ->> 'away_seconds') || ' s, ' || (:'sk'::jsonb ->> 'pastes'));
select pg_temp.ok(public.examlytic_attempt_signals(gen_random_uuid()) is null, 'an unknown attempt gives null');

\echo '--- who is in the queue'
select pg_temp.act_as(:'admin_id');
select coalesce(jsonb_object_agg(attempt_id, signals), '{}') as q2 from public.admin_review_cases_v2(:types, :danger, 3) \gset
select coalesce(jsonb_agg(attempt_id), '[]') as q1 from public.admin_review_cases_v1(:types, :danger, 3) \gset
select pg_temp.ok(:'q2'::jsonb ? :'a_patched', 'replaced browser functions, no flags: listed');
select pg_temp.ok(:'q2'::jsonb ? :'a_robotic', 'machine-like typing, no flags: listed');
select pg_temp.ok(:'q2'::jsonb ? :'a_shared1' and :'q2'::jsonb ? :'a_shared2', 'two accounts in one browser at the same time: both listed');
select pg_temp.ok(:'q2'::jsonb ? :'a_blocked', 'checks silent while the page was open: listed');
select pg_temp.ok(:'q2'::jsonb ? :'a_away', '3 flags: listed (as in v1)');
select pg_temp.ok(not (:'q2'::jsonb ? :'a_dropped') and not (:'q2'::jsonb ? :'a_lab1') and not (:'q2'::jsonb ? :'a_lab2') and not (:'q2'::jsonb ? :'a_silent'),
  'a dropped connection, a lab computer, and "never reported" alone (weak): not listed');
select pg_temp.ok((:'q2'::jsonb -> :'a_away' ->> 'away_seconds')::numeric = 75, 'each case carries its facts');
select pg_temp.ok(not (:'q1'::jsonb @> jsonb_build_array(:'a_patched')) and :'q1'::jsonb @> jsonb_build_array(:'a_away'), 'v1 is unchanged');

\echo '--- only admins'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error(format('select count(*) from public.admin_review_cases_v2(%s, %s, 3)', :'types', :'danger'), 'Admin access required', 'a student calls admin_review_cases_v2');
select pg_temp.expect_error(format('select public.examlytic_attempt_signals(%L)', :'a_patched'), 'permission denied', 'a student calls the internal helper');
select pg_temp.act_as(null, 'anon');
select pg_temp.expect_error(format('select count(*) from public.admin_review_cases_v2(%s, %s, 3)', :'types', :'danger'), 'permission denied', 'a visitor calls admin_review_cases_v2');

reset role;
rollback;
\echo 'rolled back'
