-- ==============================================================================
-- Phase 8a: identity checks (docs/proctoring/ANTI-CHEATING-PLAN.md).
--
-- With an exam's "Identity check" setting on, the face service (face-service/,
-- Python, run by Examlytic with the service-role key) records:
--   - before the exam, a photo of the student holding their ID card and a short
--     head-turn check (kind 'start');
--   - during the exam, a quiet face check every 4-6 minutes (kind 'during').
-- A face that doesn't match is a hint for the reviewer (an IDENTITY_MISMATCH
-- flag, yellow), never a block or a verdict.
--
-- 1. Adopts the face tables of the branch feat/face-recognition-microservice,
--    pasted into the live database by hand on 3 Dec 2026 (outside the migration
--    history): CREATE ... IF NOT EXISTS with the live definitions. Their data is
--    kept. Students and visitors lose direct access to them: only the face
--    service and the admin functions below read them.
--    The branch's login-gate objects (face_verification_logs,
--    get_my_face_auth_status_v1, admin_list_face_enrollments_v1) are left in
--    place, unused; removing them needs the owner's OK.
-- 2. attempt_identity_checks: one row per check. Only the face service writes
--    it. Photos and templates are deleted after 90 days (by the service).
-- 3. The private storage bucket `face-references` and its admin-only policy
--    (live since 3 Dec; created here on a fresh database).
-- 4. Admin reads: admin_identity_checks_v1 (one attempt) and
--    admin_face_profiles_v1 (who has a reference photo or identity photos).
--
-- Additive: no data is changed or removed.
-- ==============================================================================

-- ---------- 1. Reference photos and templates ----------
CREATE TABLE IF NOT EXISTS public.face_profiles (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  enrollment_status TEXT NOT NULL DEFAULT 'enrolled'
    CHECK (enrollment_status IN ('pending', 'enrolled', 'revoked')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  enrolled_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.face_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  model_version TEXT NOT NULL DEFAULT 'sface_2021dec',
  encrypted_embedding TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.face_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.face_profiles FROM anon, authenticated;
REVOKE ALL ON public.face_templates FROM anon, authenticated;
GRANT ALL ON public.face_profiles TO service_role;
GRANT ALL ON public.face_templates TO service_role;

-- The login-gate log of the branch, where it exists: no direct access either.
DO $$
BEGIN
  IF to_regclass('public.face_verification_logs') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.face_verification_logs FROM anon, authenticated';
  END IF;
END $$;

-- ---------- 2. Identity checks ----------
CREATE TABLE IF NOT EXISTS public.attempt_identity_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- NULL for a start check taken before the attempt existed; the face service
  -- links it on the first check during the exam.
  exam_attempt_id UUID REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('start', 'during')),
  -- match | mismatch: compared with the start photo or the reference photo;
  -- unclear: no clear, live face; no_reference: nothing to compare with yet.
  result TEXT NOT NULL CHECK (result IN ('match', 'mismatch', 'unclear', 'no_reference')),
  reason TEXT,
  similarity_reference REAL,
  similarity_start REAL,
  threshold REAL NOT NULL DEFAULT 0.40,
  -- Seconds since the attempt started (checks during the exam).
  offset_seconds INTEGER,
  photo_path TEXT,
  id_card_path TEXT,
  -- AES-GCM template, kept only where later checks compare with it.
  encrypted_embedding TEXT,
  photos_deleted_at TIMESTAMPTZ,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attempt_identity_checks_attempt_idx
  ON public.attempt_identity_checks (exam_attempt_id, created_at);
CREATE INDEX IF NOT EXISTS attempt_identity_checks_student_idx
  ON public.attempt_identity_checks (exam_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS attempt_identity_checks_user_idx
  ON public.attempt_identity_checks (user_id);
CREATE INDEX IF NOT EXISTS attempt_identity_checks_retention_idx
  ON public.attempt_identity_checks (created_at) WHERE photos_deleted_at IS NULL;

ALTER TABLE public.attempt_identity_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attempt_identity_checks FROM anon, authenticated;
GRANT ALL ON public.attempt_identity_checks TO service_role;

-- ---------- 3. Photo storage (private; admins read through signed links) ----------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('face-references', 'face-references', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'face_references_admin_all'
  ) THEN
    CREATE POLICY face_references_admin_all ON storage.objects
      FOR ALL TO authenticated
      USING (bucket_id = 'face-references' AND public.examlytic_is_admin())
      WITH CHECK (bucket_id = 'face-references' AND public.examlytic_is_admin());
  END IF;
END $$;

-- ---------- 4. Admin reads ----------

-- One attempt: whether the exam has the check, the student's reference photo,
-- and every check, oldest first (templates are never returned). Start checks
-- not linked yet count when they were taken after this student's previous
-- attempt at the exam started, and at most 10 minutes into this one.
CREATE OR REPLACE FUNCTION public.admin_identity_checks_v1(p_attempt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt RECORD;
  v_prev TIMESTAMPTZ;
  v_on BOOLEAN;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT a.id, a.exam_id, a.student_id, a.status, COALESCE(a.started_at, a.created_at) AS started_at
  INTO v_attempt
  FROM public.exam_attempts a
  WHERE a.id = p_attempt_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT max(COALESCE(a.started_at, a.created_at)) INTO v_prev
  FROM public.exam_attempts a
  WHERE a.exam_id = v_attempt.exam_id
    AND a.student_id = v_attempt.student_id
    AND COALESCE(a.started_at, a.created_at) < v_attempt.started_at;

  SELECT COALESCE((public.examlytic_exam_config(e.instructions) ->> 'identity_check') = 'true', false)
  INTO v_on
  FROM public.exams e
  WHERE e.id = v_attempt.exam_id;

  RETURN jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_attempt.id,
      'exam_id', v_attempt.exam_id,
      'student_id', v_attempt.student_id,
      'status', v_attempt.status,
      'started_at', v_attempt.started_at
    ),
    'identity_check', COALESCE(v_on, false),
    'reference', (
      SELECT jsonb_build_object(
        'status', fp.enrollment_status,
        'storage_path', fp.storage_path,
        'enrolled_at', fp.enrolled_at,
        'updated_at', fp.updated_at
      )
      FROM public.face_profiles fp
      WHERE fp.user_id = v_attempt.student_id
    ),
    'checks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'kind', c.kind,
        'result', c.result,
        'reason', c.reason,
        'similarity_reference', c.similarity_reference,
        'similarity_start', c.similarity_start,
        'threshold', c.threshold,
        'offset_seconds', c.offset_seconds,
        'photo_path', c.photo_path,
        'id_card_path', c.id_card_path,
        'photos_deleted_at', c.photos_deleted_at,
        'details', c.details,
        'created_at', c.created_at
      ) ORDER BY c.created_at)
      FROM public.attempt_identity_checks c
      WHERE c.exam_attempt_id = v_attempt.id
         OR (c.exam_attempt_id IS NULL
             AND c.kind = 'start'
             AND c.exam_id = v_attempt.exam_id
             AND c.user_id = v_attempt.student_id
             AND c.created_at <= v_attempt.started_at + INTERVAL '10 minutes'
             AND (v_prev IS NULL OR c.created_at > v_prev))
    ), '[]'::JSONB)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_identity_checks_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_identity_checks_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_identity_checks_v1(UUID) TO authenticated;

-- Everyone with face data: a reference photo, identity photos, or both.
CREATE OR REPLACE FUNCTION public.admin_face_profiles_v1()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    WITH photos AS (
      SELECT c.user_id,
             count(*) FILTER (WHERE c.photo_path IS NOT NULL OR c.id_card_path IS NOT NULL) AS photos,
             max(c.created_at) AS last_check_at
      FROM public.attempt_identity_checks c
      GROUP BY c.user_id
    )
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', COALESCE(fp.user_id, p.user_id),
      'status', COALESCE(fp.enrollment_status, 'none'),
      'storage_path', fp.storage_path,
      'enrolled_at', fp.enrolled_at,
      'updated_at', fp.updated_at,
      'has_template', ft.user_id IS NOT NULL,
      'check_photos', COALESCE(p.photos, 0),
      'last_check_at', p.last_check_at
    ))
    FROM public.face_profiles fp
    FULL OUTER JOIN photos p ON p.user_id = fp.user_id
    LEFT JOIN public.face_templates ft ON ft.user_id = COALESCE(fp.user_id, p.user_id)
  ), '[]'::JSONB);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_face_profiles_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_face_profiles_v1() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_face_profiles_v1() TO authenticated;

NOTIFY pgrst, 'reload schema';
