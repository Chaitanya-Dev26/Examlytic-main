-- ==============================================================================
-- Sign-in: roster only.
--
-- Decided by the user on 2026-12-12: only accounts the admin added may sign in.
-- Before this, any Google account could sign in and was auto-created as a
-- student; the roster only limited "assigned" exams.
--
-- Who may sign in (examlytic_sign_in_allowed):
--   * admins (users.role = 'admin') and tester accounts (users.is_tester)
--   * every email on the roster (student_roster: CSV import or added by hand),
--     signed in already or not
--   * a pending or accepted admin invite (admin_invites)
-- Everyone else is refused, including student accounts that already exist but
-- are not on the roster (the user's choice: "roster only"). Adding them to the
-- roster lets them in again.
--
-- Enforced in four places, so one missing piece doesn't open the door:
--   1. Auth hook "Before User Created": an unlisted Google account is never
--      created (no session at all).                     <- enable in dashboard
--   2. Auth hook "Custom Access Token": an existing account that is not
--      allowed gets no token at sign-in or refresh.     <- enable in dashboard
--   3. The browser can't create a users row for an unlisted email
--      (protect_users_sign_in trigger).
--   4. examlytic_exam_availability_for_me returns 'not_assigned' for an
--      unlisted caller, so code lookup, exam links, attempt start and exam
--      reads refuse them even if the hooks are off.
-- The site also asks examlytic_my_sign_in_access_v1 after sign-in and signs
-- the person out with a clear message.
--
-- AFTER APPLYING, in the Supabase dashboard -> Authentication -> Hooks:
--   * Before User Created  -> Postgres -> public.examlytic_before_user_created_hook
--   * Customize Access Token (JWT) Claims -> Postgres -> public.examlytic_custom_access_token_hook
-- (If a custom access token hook is already set, merge this check into it.)
-- ==============================================================================

-- ---------- 1. The rule ----------
CREATE OR REPLACE FUNCTION public.examlytic_sign_in_allowed(p_email TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF v_email = '' THEN
    RETURN FALSE;
  END IF;
  RETURN EXISTS (
           SELECT 1 FROM public.users u
           WHERE lower(btrim(u.email)) = v_email
             AND (u.role = 'admin' OR u.is_tester IS TRUE)
         )
      OR EXISTS (SELECT 1 FROM public.student_roster r WHERE r.email = v_email)
      OR EXISTS (SELECT 1 FROM public.admin_invites i WHERE i.email = v_email);
END;
$$;

-- Not callable from the browser with any email (that would let anyone test
-- which emails are on the roster). Only the functions below use it.
REVOKE ALL ON FUNCTION public.examlytic_sign_in_allowed(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_sign_in_allowed(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.examlytic_sign_in_allowed(TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.examlytic_sign_in_allowed(TEXT) TO service_role;

-- The caller's own access, from the signed JWT email (never a browser value).
CREATE OR REPLACE FUNCTION public.examlytic_my_sign_in_allowed()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT public.examlytic_sign_in_allowed(auth.jwt() ->> 'email');
$$;

REVOKE ALL ON FUNCTION public.examlytic_my_sign_in_allowed() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_my_sign_in_allowed() FROM anon;
GRANT EXECUTE ON FUNCTION public.examlytic_my_sign_in_allowed() TO authenticated, service_role;

-- For the site: { allowed, email } right after sign-in.
CREATE OR REPLACE FUNCTION public.examlytic_my_sign_in_access_v1()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'allowed', public.examlytic_my_sign_in_allowed(),
    'email', lower(btrim(COALESCE(auth.jwt() ->> 'email', '')))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.examlytic_my_sign_in_access_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_my_sign_in_access_v1() FROM anon;
GRANT EXECUTE ON FUNCTION public.examlytic_my_sign_in_access_v1() TO authenticated, service_role;

-- ---------- 2. Auth hooks (enable them in the dashboard, see the top) ----------
-- Before User Created: refuse to create an account for an unlisted email.
CREATE OR REPLACE FUNCTION public.examlytic_before_user_created_hook(event JSONB)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.examlytic_sign_in_allowed(event -> 'user' ->> 'email') THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This account is not registered for Examlytic. Ask your teacher to add your email.'
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.examlytic_before_user_created_hook(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_before_user_created_hook(JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.examlytic_before_user_created_hook(JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.examlytic_before_user_created_hook(JSONB) TO supabase_auth_admin;

-- Custom Access Token: no token for an existing account that is not allowed
-- (runs at every sign-in and token refresh). Claims are returned unchanged.
CREATE OR REPLACE FUNCTION public.examlytic_custom_access_token_hook(event JSONB)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_email TEXT := event -> 'claims' ->> 'email';
BEGIN
  IF COALESCE(v_email, '') = '' THEN
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = (event ->> 'user_id')::UUID;
  END IF;
  IF public.examlytic_sign_in_allowed(v_email) THEN
    RETURN event;
  END IF;
  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This account is not registered for Examlytic. Ask your teacher to add your email.'
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.examlytic_custom_access_token_hook(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_custom_access_token_hook(JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.examlytic_custom_access_token_hook(JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.examlytic_custom_access_token_hook(JSONB) TO supabase_auth_admin;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;

-- ---------- 3. The browser can't create a profile for an unlisted email ----------
CREATE OR REPLACE FUNCTION public.protect_users_sign_in()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NOT public.examlytic_my_sign_in_allowed() THEN
    RAISE EXCEPTION 'NOT_ON_ROSTER: This account is not registered for Examlytic.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_users_sign_in ON public.users;
CREATE TRIGGER trg_protect_users_sign_in
  BEFORE INSERT ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_users_sign_in();

-- ---------- 4. Exams: an unlisted caller can't find, open or start any ----------
-- Same as 20261205000100 plus the sign-in check at the start.
CREATE OR REPLACE FUNCTION public.examlytic_exam_availability_for_me(p_exam_id UUID)
RETURNS TEXT
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v TEXT := public.examlytic_exam_availability(p_exam_id);
BEGIN
  IF v = 'missing' THEN
    RETURN v;
  END IF;
  -- Signed-in callers only; server-side callers without a user keep the old result.
  IF auth.uid() IS NOT NULL AND NOT public.examlytic_my_sign_in_allowed() THEN
    RETURN 'not_assigned';
  END IF;
  IF NOT public.examlytic_can_take_exam(p_exam_id) THEN
    RETURN 'not_assigned';
  END IF;
  IF v IN ('locked', 'scheduled', 'ended') AND public.examlytic_is_tester() THEN
    RETURN 'open';
  END IF;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.examlytic_exam_availability_for_me(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_exam_availability_for_me(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.examlytic_exam_availability_for_me(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
