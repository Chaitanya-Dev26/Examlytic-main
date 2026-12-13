-- ==============================================================================
-- Face photos: where each reference photo came from.
--
-- Decided by the user on 2026-12-13: a student with no reference photo takes
-- their own, once, on the "Add your photo" page after signing in (face service
-- POST /v1/identity/enroll; it sets face_profiles.enrolled_by to the student).
-- Admins see in Students -> Face photos whether a photo was taken by the
-- student or uploaded by an admin, and whether an ID card photo was added
-- with it ({user_id}/reference-id.jpg in the private face-references bucket).
--
-- admin_face_profiles_v2 = admin_face_profiles_v1 plus:
--   self_taken      the student took it themselves (enrolled_by = the student)
--   id_card         an ID card photo was saved with it
-- The site falls back to v1 (no label) where this isn't applied.
--
-- Additive: one new read-only function; no table or data changes.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.admin_face_profiles_v2()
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
    ),
    cards AS (
      SELECT o.name
      FROM storage.objects o
      WHERE o.bucket_id = 'face-references' AND o.name LIKE '%/reference-id.jpg'
    )
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', COALESCE(fp.user_id, p.user_id),
      'status', COALESCE(fp.enrollment_status, 'none'),
      'storage_path', fp.storage_path,
      'enrolled_at', fp.enrolled_at,
      'updated_at', fp.updated_at,
      'has_template', ft.user_id IS NOT NULL,
      'check_photos', COALESCE(p.photos, 0),
      'last_check_at', p.last_check_at,
      'self_taken', fp.user_id IS NOT NULL AND fp.enrolled_by = fp.user_id,
      'id_card', EXISTS (SELECT 1 FROM cards WHERE cards.name = fp.user_id::text || '/reference-id.jpg')
    ))
    FROM public.face_profiles fp
    FULL OUTER JOIN photos p ON p.user_id = fp.user_id
    LEFT JOIN public.face_templates ft ON ft.user_id = COALESCE(fp.user_id, p.user_id)
  ), '[]'::JSONB);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_face_profiles_v2() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_face_profiles_v2() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_face_profiles_v2() TO authenticated;

NOTIFY pgrst, 'reload schema';
