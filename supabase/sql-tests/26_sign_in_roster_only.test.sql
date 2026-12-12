-- Trial run of 20261215000100_sign_in_roster_only.sql, ROLLED BACK (nothing is kept).
--   psql "service=examlytic" -X -f supabase/sql-tests/26_sign_in_roster_only.test.sql
-- Every line of output should start with PASS.
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261215000100_sign_in_roster_only.sql

create or replace function pg_temp.act_as(p_uid uuid, p_email text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'email', p_email)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.check(p_ok boolean, p_label text) returns text language sql as $$
  select case when p_ok then 'PASS ' else 'FAIL ' end || p_label;
$$;

-- Test people (made up, removed by the rollback).
\set outsider '''00000000-0000-4000-8000-0000000000a1'''
\set listed   '''00000000-0000-4000-8000-0000000000a2'''
insert into public.student_roster (email, user_name) values ('qa.listed@example.edu', 'QA Listed');
insert into public.admin_invites (email) values ('qa.newadmin@example.edu');

select pg_temp.check(public.examlytic_sign_in_allowed('qa.listed@example.edu'), 'roster email is allowed');
select pg_temp.check(public.examlytic_sign_in_allowed('  QA.Listed@Example.edu '), 'roster email matches case and spaces');
select pg_temp.check(public.examlytic_sign_in_allowed('qa.newadmin@example.edu'), 'invited admin is allowed');
select pg_temp.check(not public.examlytic_sign_in_allowed('qa.outsider@example.edu'), 'unlisted email is refused');
select pg_temp.check(not public.examlytic_sign_in_allowed(''), 'empty email is refused');
select pg_temp.check(
  (select bool_and(public.examlytic_sign_in_allowed(email)) from public.users where role = 'admin'),
  'every existing admin can still sign in');

-- Hooks
select pg_temp.check(public.examlytic_before_user_created_hook('{"user":{"email":"qa.listed@example.edu"}}') = '{}'::jsonb,
  'before-user-created hook lets a roster email through');
select pg_temp.check((public.examlytic_before_user_created_hook('{"user":{"email":"qa.outsider@example.edu"}}') -> 'error' ->> 'http_code') = '403',
  'before-user-created hook refuses an unlisted email with 403');
select pg_temp.check(public.examlytic_custom_access_token_hook(
    jsonb_build_object('user_id', :outsider, 'claims', jsonb_build_object('email', 'qa.listed@example.edu', 'sub', :outsider))
  ) ? 'claims', 'access token hook returns the claims for a roster email');
select pg_temp.check((public.examlytic_custom_access_token_hook(
    jsonb_build_object('user_id', :outsider, 'claims', jsonb_build_object('email', 'qa.outsider@example.edu', 'sub', :outsider))
  ) -> 'error' ->> 'http_code') = '403', 'access token hook refuses an unlisted account');

-- Signed in as the outsider
select pg_temp.act_as(:outsider, 'qa.outsider@example.edu');
select pg_temp.check((public.examlytic_my_sign_in_access_v1() ->> 'allowed') = 'false', 'site check says not allowed');
select pg_temp.check(coalesce((select bool_and(public.examlytic_exam_availability_for_me(id) in ('not_assigned', 'missing'))
                               from public.exams), true), 'outsider cannot open any exam');
do $$
begin
  insert into public.users (id, email, role) values ('00000000-0000-4000-8000-0000000000a1', 'qa.outsider@example.edu', 'student');
  raise notice 'FAIL outsider could create a profile';
exception when others then
  if sqlerrm ~ 'NOT_ON_ROSTER' then raise notice 'PASS outsider cannot create a profile (%)', sqlerrm;
  else raise notice 'FAIL outsider profile insert failed for another reason: %', sqlerrm; end if;
end $$;

-- Signed in as the roster student
select pg_temp.act_as(:listed, 'qa.listed@example.edu');
select pg_temp.check((public.examlytic_my_sign_in_access_v1() ->> 'allowed') = 'true', 'site check says the roster student is allowed');

reset role;
rollback;
