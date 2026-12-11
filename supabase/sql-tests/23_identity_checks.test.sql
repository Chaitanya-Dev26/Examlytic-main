-- Trial run of 20261213000100_identity_checks.sql, ROLLED BACK.
--   psql "service=examlytic" -X -f supabase/sql-tests/23_identity_checks.test.sql
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

select (select count(*) from public.face_profiles) as profiles_before,
       (select count(*) from public.face_templates) as templates_before \gset

\ir ../migrations/20261213000100_identity_checks.sql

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
  select case when p_cond then 'PASS ' else 'FAIL ' end || p_label
$$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

select id as s1 from public.users where role = 'student' order by created_at limit 1 \gset
select id as s2 from public.users where role = 'student' order by created_at offset 1 limit 1 \gset
select id as admin_id from public.users where role = 'admin' order by created_at limit 1 \gset
insert into public.exams (title, subject, duration_minutes, status, is_active, access_mode, questions, created_by, instructions) values
  ('[TEST] identity on', 'physics', 30, 'published', true, 'open', '[]', :'admin_id', E'Bring your ID card.\n\n---CONFIG---\n{"identity_check":true,"webcam_proctoring":true}'),
  ('[TEST] identity off', 'physics', 30, 'published', true, 'open', '[]', :'admin_id', E'No config here');
select id as ex from public.exams where title = '[TEST] identity on' \gset
select id as ex_off from public.exams where title = '[TEST] identity off' \gset

\echo '--- the live face data is kept'
select pg_temp.ok((select count(*) from public.face_profiles) = :profiles_before
              and (select count(*) from public.face_templates) = :templates_before,
              format('face_profiles (%s) and face_templates (%s) unchanged', :profiles_before, :templates_before));
select pg_temp.ok(exists (select 1 from storage.buckets where id = 'face-references' and not public), 'the face-references bucket exists and is private');
select pg_temp.ok(exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'face_references_admin_all'), 'admins-only storage policy exists');

\echo '--- two attempts of s1 (the first ended), one of s2; checks as the face service writes them'
insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at, submitted_at, completed_at)
values (:'ex', :'s1', 'completed', now() - interval '3 hours', now() - interval '3 hours', now() - interval '150 minutes', now() - interval '150 minutes')
returning id as old_attempt \gset
insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at)
values (:'ex', :'s1', 'in_progress', now() - interval '20 minutes', now() - interval '20 minutes')
returning id as attempt \gset
insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at)
values (:'ex', :'s2', 'in_progress', now() - interval '20 minutes', now() - interval '20 minutes')
returning id as attempt2 \gset

select pg_temp.act_as(null, 'service_role');
insert into public.attempt_identity_checks (exam_id, user_id, exam_attempt_id, kind, result, reason, created_at, photo_path, id_card_path, details) values
  (:'ex', :'s1', null, 'start', 'match', 'LIVENESS_PASSED', now() - interval '200 minutes', 'checks/old.jpg', null, '{"note":"before the first attempt"}'),
  (:'ex', :'s1', null, 'start', 'unclear', 'STATIC_IMAGE_SPOOF', now() - interval '23 minutes', 'checks/try1.jpg', 'checks/try1-id.jpg', '{}'),
  (:'ex', :'s1', null, 'start', 'no_reference', 'LIVENESS_PASSED', now() - interval '22 minutes', 'checks/try2.jpg', null, '{}'),
  (:'ex', :'s1', :'attempt', 'during', 'match', 'OK', now() - interval '15 minutes', null, null, '{}'),
  (:'ex', :'s1', :'attempt', 'during', 'mismatch', 'OK', now() - interval '10 minutes', 'checks/d2.jpg', null, '{"flagged":false}'),
  (:'ex', :'s2', null, 'start', 'match', 'LIVENESS_PASSED', now() - interval '21 minutes', 'checks/s2.jpg', null, '{}');
select pg_temp.ok(true, 'the service role writes checks');
insert into public.exam_flags (exam_id, user_id, exam_attempt_id, flag_type, timestamp, metadata)
values (:'ex', :'s1', :'attempt', 'IDENTITY_MISMATCH', now(), '{"source":"face-service","kind":"during"}');
select pg_temp.ok(true, 'the service role raises an IDENTITY_MISMATCH flag');
select pg_temp.expect_error(format($q$insert into public.attempt_identity_checks (exam_id, user_id, kind, result) values (%L, %L, 'login', 'match')$q$, :'ex', :'s1'), 'attempt_identity_checks_kind_check', 'an unknown kind is refused');
select pg_temp.expect_error(format($q$insert into public.attempt_identity_checks (exam_id, user_id, kind, result) values (%L, %L, 'start', 'verified')$q$, :'ex', :'s1'), 'attempt_identity_checks_result_check', 'an unknown result is refused');

\echo '--- students and visitors have no direct access'
select pg_temp.act_as(:'s1');
select pg_temp.expect_error('select count(*) from public.attempt_identity_checks', 'permission denied', 'student reads checks');
select pg_temp.expect_error(format($q$insert into public.attempt_identity_checks (exam_id, user_id, kind, result) values (%L, %L, 'start', 'match')$q$, :'ex', :'s1'), 'permission denied', 'student writes a check');
select pg_temp.expect_error('select count(*) from public.face_profiles', 'permission denied', 'student reads face_profiles');
select pg_temp.expect_error('select count(*) from public.face_templates', 'permission denied', 'student reads face_templates');
select pg_temp.expect_error(format($q$update public.face_profiles set enrollment_status = 'revoked' where user_id = %L$q$, :'s1'), 'permission denied', 'student edits face_profiles');
select pg_temp.expect_error('select count(*) from public.face_verification_logs', 'permission denied', 'student reads the old login-gate log');
select pg_temp.expect_error(format('select public.admin_identity_checks_v1(%L)', :'attempt'), 'Admin access required', 'student calls admin_identity_checks_v1');
select pg_temp.expect_error('select public.admin_face_profiles_v1()', 'Admin access required', 'student calls admin_face_profiles_v1');
select pg_temp.act_as(null, 'anon');
select pg_temp.expect_error(format('select public.admin_identity_checks_v1(%L)', :'attempt'), 'permission denied', 'visitor calls admin_identity_checks_v1');
select pg_temp.expect_error('select count(*) from public.attempt_identity_checks', 'permission denied', 'visitor reads checks');

\echo '--- admins read one attempt'
select pg_temp.act_as(:'admin_id');
select public.admin_identity_checks_v1(:'attempt') as j \gset
select pg_temp.ok((:'j'::jsonb ->> 'identity_check') = 'true', 'the exam has the identity check on');
select pg_temp.ok(jsonb_array_length(:'j'::jsonb -> 'checks') = 4,
  'this attempt: 2 start tries taken before it (not linked yet) + 2 checks during it; not the check before the first attempt, not s2''s ('
  || jsonb_array_length(:'j'::jsonb -> 'checks') || ')');
select pg_temp.ok((select string_agg(x ->> 'kind' || ':' || (x ->> 'result'), ',') from jsonb_array_elements(:'j'::jsonb -> 'checks') x)
  = 'start:unclear,start:no_reference,during:match,during:mismatch', 'oldest first');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'j'::jsonb -> 'checks') x where x ? 'encrypted_embedding'), 'templates are never returned');
select public.admin_identity_checks_v1(:'old_attempt') as j_old \gset
select pg_temp.ok(jsonb_array_length(:'j_old'::jsonb -> 'checks') = 1 and (:'j_old'::jsonb -> 'checks' -> 0 -> 'details' ->> 'note') = 'before the first attempt',
  'the first attempt gets the start check taken before it');
select public.admin_identity_checks_v1(:'attempt2') as j2 \gset
select pg_temp.ok(jsonb_array_length(:'j2'::jsonb -> 'checks') = 1, 's2''s attempt gets only s2''s check');
select pg_temp.ok(public.admin_identity_checks_v1(gen_random_uuid()) is null, 'an unknown attempt gives null');
reset role;
insert into public.exam_attempts (exam_id, student_id, status, started_at, created_at)
values (:'ex_off', :'s2', 'in_progress', now(), now()) returning id as attempt_off \gset
select pg_temp.act_as(:'admin_id');
select pg_temp.ok((public.admin_identity_checks_v1(:'attempt_off') ->> 'identity_check') = 'false', 'an exam without the setting says so');

\echo '--- admins list face data'
select public.admin_face_profiles_v1() as fp \gset
select pg_temp.ok(jsonb_array_length(:'fp'::jsonb) >= :profiles_before, 'every reference photo is listed');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'fp'::jsonb) x where x ->> 'user_id' = :'s2' and (x ->> 'check_photos')::int = 1),
  'a student with only identity photos is listed with their count');

reset role;
rollback;
\echo 'rolled back'
