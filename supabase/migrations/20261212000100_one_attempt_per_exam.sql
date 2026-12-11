-- ==============================================================================
-- One attempt per exam, enforced by the database (docs/ISSUES.md M0).
--
-- Before, only the exam pages refused a second attempt. The database let a
-- student start the same exam again (DevTools or a direct API call), and the
-- exam page itself started a fresh attempt, with a full timer and the
-- questions already seen, whenever the old one was no longer 'in_progress'
-- (its time ran out without a submit, or it was expired).
--
-- Now protect_exam_attempts_insert refuses a new attempt when the student
-- already has one for the exam, whatever its status:
--   ATTEMPT_IN_PROGRESS         an unfinished attempt with time left (resume it)
--   ALREADY_ATTEMPTED:<status>  otherwise (completed, expired, terminated, ...)
-- The exceptions are decided here, on the server:
--   * admins (and server code, as before);
--   * tester accounts (users.is_tester, migration 20261205000100);
--   * a retake an admin allowed for this student and exam. exam_retake_grants
--     keeps who allowed it, when and why, and which attempt used it. One open
--     retake per student and exam; the next attempt uses it.
-- Starts are serialised per student and exam (an advisory lock), so two tabs
-- can't both get in. A unique index can't say "one attempt unless a retake
-- was allowed" (and older data already has repeats), so the lock and the
-- check are the backstop.
--
-- New:
--   exam_retake_grants                      table, read / written only below
--   examlytic_claim_attempt_start(...)      used by the insert guard only
--   get_my_attempt_access_v1(exam)          the exam pages ask before starting
--   admin_retake_grants_v1(student)         retakes of one student
--   admin_grant_retake_v1(exam, student, reason) / admin_revoke_retake_v1(id)
-- Results keep counting the latest attempt: a second one now exists only
-- when an admin allowed it.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.exam_retake_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  granted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ,
  -- Set while the new attempt row is being inserted, so checked at commit.
  used_attempt_id UUID REFERENCES public.exam_attempts(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS exam_retake_grants_student_idx ON public.exam_retake_grants (student_id, exam_id);
-- At most one open (not used, not cancelled) retake per student and exam.
CREATE UNIQUE INDEX IF NOT EXISTS exam_retake_grants_one_open_idx
  ON public.exam_retake_grants (exam_id, student_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;

ALTER TABLE public.exam_retake_grants ENABLE ROW LEVEL SECURITY;
-- No policies and no grants: only the functions below read or write it.
REVOKE ALL ON TABLE public.exam_retake_grants FROM PUBLIC;
REVOKE ALL ON TABLE public.exam_retake_grants FROM anon, authenticated;
GRANT ALL ON TABLE public.exam_retake_grants TO service_role;

-- ------------------------------------------------------------------------------
-- May the signed-in student start this exam? NULL = yes (a retake an admin
-- allowed is used up here), otherwise the reason it is refused. Only callable
-- from inside the insert guard (pg_trigger_depth), never directly.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.examlytic_claim_attempt_start(p_exam_id UUID, p_attempt_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_last RECORD;
  v_grant UUID;
BEGIN
  IF pg_trigger_depth() = 0 THEN
    RAISE EXCEPTION 'Only used when an exam attempt starts.' USING ERRCODE = '42501';
  END IF;
  IF v_uid IS NULL THEN
    RETURN 'AUTH_REQUIRED';
  END IF;

  -- Two tabs starting at once: the second waits here, then sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('exam_attempt_start:' || p_exam_id::TEXT || ':' || v_uid::TEXT, 0));

  SELECT a.id, a.status, a.submitted_at,
         COALESCE(a.started_at, a.created_at) + make_interval(mins => COALESCE(e.duration_minutes, 0)) AS ends_at
  INTO v_last
  FROM public.exam_attempts a
  JOIN public.exams e ON e.id = a.exam_id
  WHERE a.exam_id = p_exam_id AND a.student_id = v_uid
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF v_last.id IS NULL THEN
    RETURN NULL; -- the first attempt
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE id = v_uid AND is_tester) THEN
    RETURN NULL; -- tester accounts retake freely
  END IF;
  IF v_last.submitted_at IS NULL AND v_last.status IN ('in_progress', 'interrupted') AND v_last.ends_at > now() THEN
    RETURN 'ATTEMPT_IN_PROGRESS';
  END IF;

  UPDATE public.exam_retake_grants g
  SET used_at = now(), used_attempt_id = p_attempt_id
  WHERE g.id = (
    SELECT o.id FROM public.exam_retake_grants o
    WHERE o.exam_id = p_exam_id AND o.student_id = v_uid AND o.used_at IS NULL AND o.revoked_at IS NULL
    ORDER BY o.granted_at
    LIMIT 1
    FOR UPDATE
  )
  RETURNING g.id INTO v_grant;
  IF v_grant IS NOT NULL THEN
    RETURN NULL; -- a retake an admin allowed, now used
  END IF;

  RETURN 'ALREADY_ATTEMPTED:' || COALESCE(v_last.status, 'unknown');
END;
$$;
REVOKE ALL ON FUNCTION public.examlytic_claim_attempt_start(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_claim_attempt_start(UUID, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.examlytic_claim_attempt_start(UUID, UUID) TO authenticated;

-- ------------------------------------------------------------------------------
-- The insert guard (last replaced in 20261129000900): + one attempt per exam.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_exam_attempts_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_availability TEXT;
  v_refused TEXT;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF public.examlytic_is_admin() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL OR NEW.student_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Permission denied: Cannot start an exam attempt for another student.' USING ERRCODE = '42501';
  END IF;

  v_availability := public.examlytic_exam_availability_for_me(NEW.exam_id);
  IF v_availability <> 'open' THEN
    RAISE EXCEPTION 'EXAM_NOT_AVAILABLE:%', v_availability USING ERRCODE = 'P0001';
  END IF;

  -- Close attempts whose time ran out, so they count as finished below.
  PERFORM public.examlytic_expire_my_stale_attempts(NEW.exam_id);

  -- One attempt per exam (M0); a retake an admin allowed is used here.
  v_refused := public.examlytic_claim_attempt_start(NEW.exam_id, NEW.id);
  IF v_refused IS NOT NULL THEN
    RAISE EXCEPTION '%', v_refused USING ERRCODE = 'P0001';
  END IF;

  NEW.status := 'in_progress';
  NEW.score := NULL;
  NEW.submitted_at := NULL;
  NEW.completed_at := NULL;
  NEW.started_at := now();
  NEW.last_heartbeat_at := now();

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- What the exam pages ask before starting (the guard above still decides):
--   { can_start, reason, attempt: { id, status, started_at, submitted_at,
--     completed_at } | null }
--   reason: first | resume | admin | tester | retake | already_attempted
--   status is as it stands now: an unfinished attempt whose time ran out
--   reads 'expired' even before anything marked it so.
-- The reason an admin wrote for a retake stays private.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_attempt_access_v1(p_exam_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_me RECORD;
  v_last RECORD;
  v_retake BOOLEAN;
  v_reason TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  SELECT u.role, u.is_tester INTO v_me FROM public.users u WHERE u.id = v_uid;

  SELECT a.id, a.status, a.started_at, a.submitted_at, a.completed_at,
         COALESCE(a.started_at, a.created_at) + make_interval(mins => COALESCE(e.duration_minutes, 0)) AS ends_at
  INTO v_last
  FROM public.exam_attempts a
  JOIN public.exams e ON e.id = a.exam_id
  WHERE a.exam_id = p_exam_id AND a.student_id = v_uid
  ORDER BY a.created_at DESC
  LIMIT 1;

  v_retake := EXISTS (
    SELECT 1 FROM public.exam_retake_grants g
    WHERE g.exam_id = p_exam_id AND g.student_id = v_uid AND g.used_at IS NULL AND g.revoked_at IS NULL
  );

  v_reason := CASE
    WHEN v_last.id IS NULL THEN 'first'
    WHEN v_last.submitted_at IS NULL AND v_last.status IN ('in_progress', 'interrupted') AND v_last.ends_at > now() THEN 'resume'
    WHEN v_me.role = 'admin' THEN 'admin'
    WHEN v_me.is_tester THEN 'tester'
    WHEN v_retake THEN 'retake'
    ELSE 'already_attempted'
  END;

  RETURN jsonb_build_object(
    'can_start', v_reason <> 'already_attempted',
    'reason', v_reason,
    'attempt', CASE WHEN v_last.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_last.id,
      'status', CASE WHEN v_last.submitted_at IS NULL AND v_last.status IN ('in_progress', 'interrupted') AND v_last.ends_at <= now()
                     THEN 'expired' ELSE v_last.status END,
      'started_at', v_last.started_at,
      'submitted_at', v_last.submitted_at, 'completed_at', v_last.completed_at) END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_attempt_access_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_attempt_access_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_attempt_access_v1(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- Admin: the retakes of one student (all exams), newest first.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_retake_grants_v1(p_student_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', g.id, 'exam_id', g.exam_id, 'exam_title', e.title, 'reason', g.reason,
             'granted_at', g.granted_at, 'granted_by', COALESCE(NULLIF(gb.user_name, ''), split_part(gb.email, '@', 1)),
             'used_at', g.used_at, 'used_attempt_id', g.used_attempt_id,
             'revoked_at', g.revoked_at, 'revoked_by', COALESCE(NULLIF(rb.user_name, ''), split_part(rb.email, '@', 1)))
           ORDER BY g.granted_at DESC), '[]'::JSONB)
    FROM public.exam_retake_grants g
    JOIN public.exams e ON e.id = g.exam_id
    LEFT JOIN public.users gb ON gb.id = g.granted_by
    LEFT JOIN public.users rb ON rb.id = g.revoked_by
    WHERE g.student_id = p_student_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_retake_grants_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_retake_grants_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_retake_grants_v1(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- Admin: allow one more attempt (a reason is required). Allowing again while
-- one is open returns that one.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_grant_retake_v1(p_exam_id UUID, p_student_id UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason TEXT := btrim(COALESCE(p_reason, ''));
  v_id UUID;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: say why, in 3 to 500 characters' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.exam_attempts WHERE exam_id = p_exam_id AND student_id = p_student_id) THEN
    RAISE EXCEPTION 'NO_ATTEMPT: the student has not taken this exam yet, so no retake is needed' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.exam_retake_grants (exam_id, student_id, reason, granted_by)
  VALUES (p_exam_id, p_student_id, v_reason, auth.uid())
  ON CONFLICT (exam_id, student_id) WHERE used_at IS NULL AND revoked_at IS NULL DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT g.id INTO v_id FROM public.exam_retake_grants g
    WHERE g.exam_id = p_exam_id AND g.student_id = p_student_id AND g.used_at IS NULL AND g.revoked_at IS NULL;
  END IF;

  RETURN (SELECT jsonb_build_object('id', g.id, 'exam_id', g.exam_id, 'student_id', g.student_id,
                                    'reason', g.reason, 'granted_at', g.granted_at)
          FROM public.exam_retake_grants g WHERE g.id = v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_grant_retake_v1(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_grant_retake_v1(UUID, UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_retake_v1(UUID, UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- Admin: cancel a retake the student has not started yet.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_revoke_retake_v1(p_grant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_at TIMESTAMPTZ;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.exam_retake_grants
  SET revoked_at = now(), revoked_by = auth.uid()
  WHERE id = p_grant_id AND used_at IS NULL AND revoked_at IS NULL
  RETURNING revoked_at INTO v_at;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.exam_retake_grants WHERE id = p_grant_id AND used_at IS NOT NULL) THEN
      RAISE EXCEPTION 'ALREADY_USED: the student has already started the retake' USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'NOT_OPEN: this retake was already cancelled, or no longer exists' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('id', p_grant_id, 'revoked_at', v_at);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_revoke_retake_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_revoke_retake_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_revoke_retake_v1(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
