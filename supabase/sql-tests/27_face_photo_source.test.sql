-- Trial run of 20261216000100_face_photo_source.sql, ROLLED BACK (nothing is kept).
--   psql "service=examlytic" -X -f supabase/sql-tests/27_face_photo_source.test.sql
-- Every line of output should start with PASS.
\set ON_ERROR_STOP on
\pset pager off
\set QUIET on
begin;
set local lock_timeout = '5s';

\ir ../migrations/20261216000100_face_photo_source.sql

create or replace function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.check(p_ok boolean, p_label text) returns text language sql as $$
  select case when p_ok then 'PASS ' else 'FAIL ' end || p_label;
$$;

-- Made-up students and one admin (removed by the rollback).
\set selfie '''00000000-0000-4000-8000-0000000000b1'''
\set upload '''00000000-0000-4000-8000-0000000000b2'''
insert into public.users (id, email, role, user_name) values
  (:selfie, 'qa.selfie@example.edu', 'student', 'QA Selfie'),
  (:upload, 'qa.upload@example.edu', 'student', 'QA Upload');
insert into public.face_profiles (user_id, storage_path, enrolled_by) values
  (:selfie, :selfie || '/reference.jpg', :selfie),
  (:upload, :upload || '/reference.jpg', (select id from public.users where role = 'admin' limit 1));
insert into storage.objects (bucket_id, name) values ('face-references', :selfie || '/reference-id.jpg');

select pg_temp.act_as((select id from public.users where role = 'admin' limit 1));
create temp table out as select x from jsonb_array_elements(public.admin_face_profiles_v2()) x;
reset role;
select pg_temp.check((select (x->>'self_taken')::boolean from out where x->>'user_id' = :selfie), 'student''s own photo is marked self-taken');
select pg_temp.check((select (x->>'id_card')::boolean from out where x->>'user_id' = :selfie), 'its ID card photo is seen');
select pg_temp.check((select not (x->>'self_taken')::boolean from out where x->>'user_id' = :upload), 'an admin upload is not self-taken');
select pg_temp.check((select not (x->>'id_card')::boolean from out where x->>'user_id' = :upload), 'no ID card for the upload');
select pg_temp.check((select count(*) from out) >= 2, 'v2 lists the profiles like v1');

select pg_temp.act_as(:selfie);
do $$ begin
  perform public.admin_face_profiles_v2();
  raise exception 'not refused';
exception when insufficient_privilege then null; end $$;
reset role;
select pg_temp.check(true, 'a student is refused');

rollback;
