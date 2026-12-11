-- ==============================================================================
-- Phase 7 step 3 (build plan): data for the group-cheating check.
--
-- admin_similarity_v1(p_exam_id)  admin, read-only. One exam's finished
--   attempts (the latest per student), with everything the similarity check
--   in src/admin-v2/data/mappers/similarity.js needs:
--
--   { exam: { id, title },
--     questions: [{ id, index, type, text, key }],
--     attempts:  [{ attempt_id, student_id, user_name, class_name, roll_no,
--                   started_at, finished_at, score,
--                   answers   { question id -> answer (text cut at 3,000) },
--                   results   [{ id, correct, answered }],
--                   events    [{ q, kind, value, length, at }],
--                   loads     [{ device_id, ip, from, to }] }] }
--
--   events = when each answer was picked or changed (Phase 7 step 2, the
--   'answers' list in each telemetry tick). at = the tick's received_at minus
--   the event's ago_ms, so the student's own clock doesn't matter.
--   loads = page loads (browser id, IP, first and last row).
--   Question ids follow examlytic_grade_answers: id, else 'q-<index>'.
--
-- All scoring happens in the mapper, so it can be tuned and tested without
-- database changes. Nothing is stored. No table or data change.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.admin_similarity_v1(p_exam_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_exam RECORD;
  v_questions JSONB;
  v_attempts JSONB;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT e.id, e.title, CASE WHEN jsonb_typeof(e.questions) = 'array' THEN e.questions ELSE '[]'::JSONB END AS questions
  INTO v_exam
  FROM public.exams e WHERE e.id = p_exam_id;
  IF v_exam.id IS NULL THEN
    RAISE EXCEPTION 'Exam not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', COALESCE(NULLIF(x.q->>'id', ''), 'q-' || (x.o - 1)),
           'index', x.o - 1,
           'type', CASE WHEN COALESCE(x.q->>'type', 'mcq') = 'mcq' THEN 'mcq' ELSE 'written' END,
           'text', left(COALESCE(x.q->>'question', x.q->>'question_text', ''), 2000),
           'key', left(btrim(COALESCE(x.q->>'correct_answer', x.q->>'correctAnswer', x.q->>'answer', x.q->>'expected_answer', '')), 3000)
         ) ORDER BY x.o), '[]'::JSONB)
  INTO v_questions
  FROM jsonb_array_elements(v_exam.questions) WITH ORDINALITY AS x(q, o);

  WITH fin AS (
    SELECT DISTINCT ON (s.student_id) s.attempt_id, s.student_id, s.started_at, s.finished_at, s.score
    FROM public.examlytic_attempt_summaries(NULL, '{}') s
    WHERE s.exam_id = p_exam_id AND s.is_finished
    ORDER BY s.student_id, s.finished_at DESC NULLS LAST, s.started_at DESC
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'attempt_id', f.attempt_id,
           'student_id', f.student_id,
           'user_name', COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1), 'Student'),
           'class_name', u.class_name,
           'roll_no', u.roll_no,
           'started_at', f.started_at,
           'finished_at', f.finished_at,
           'score', f.score,
           'answers', (SELECT COALESCE(jsonb_object_agg(k.key, left(k.value, 3000)), '{}'::JSONB)
                       FROM jsonb_each_text(CASE WHEN jsonb_typeof(a.answers) = 'object' THEN a.answers ELSE '{}'::JSONB END) k),
           'results', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r->>'id', 'correct', (r->>'correct')::BOOLEAN IS TRUE,
                                                                   'answered', (r->>'answered')::BOOLEAN IS TRUE)), '[]'::JSONB)
                       FROM jsonb_array_elements(public.examlytic_question_results(f.attempt_id)) r),
           'events', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                                'q', e->>'q', 'kind', e->>'kind', 'value', e->>'value',
                                'length', CASE WHEN (e->>'length') ~ '^[0-9]{1,7}$' THEN (e->>'length')::INT END,
                                'at', t.received_at - make_interval(secs => (e->>'ago_ms')::DOUBLE PRECISION / 1000))
                              ORDER BY t.received_at - make_interval(secs => (e->>'ago_ms')::DOUBLE PRECISION / 1000)), '[]'::JSONB)
                      FROM public.attempt_telemetry t,
                           jsonb_array_elements(CASE WHEN jsonb_typeof(t.payload->'answers') = 'array' THEN t.payload->'answers' ELSE '[]'::JSONB END) e
                      WHERE t.attempt_id = f.attempt_id AND t.kind = 'tick'
                        AND (e->>'ago_ms') ~ '^[0-9]{1,9}$' AND e->>'q' IS NOT NULL),
           'loads', (SELECT COALESCE(jsonb_agg(jsonb_build_object('device_id', l.device_id, 'ip', l.ip, 'from', l.from_at, 'to', l.to_at)
                                               ORDER BY l.from_at), '[]'::JSONB)
                     FROM (SELECT max(t.payload->>'device_id') FILTER (WHERE t.kind = 'snapshot') AS device_id,
                                  max(t.ip) FILTER (WHERE t.kind = 'snapshot') AS ip,
                                  min(t.received_at) AS from_at, max(t.received_at) AS to_at
                           FROM public.attempt_telemetry t
                           WHERE t.attempt_id = f.attempt_id
                           GROUP BY t.session) l)
         ) ORDER BY COALESCE(NULLIF(u.user_name, ''), u.email)), '[]'::JSONB)
  INTO v_attempts
  FROM fin f
  JOIN public.exam_attempts a ON a.id = f.attempt_id
  LEFT JOIN public.users u ON u.id = f.student_id;

  RETURN jsonb_build_object(
    'exam', jsonb_build_object('id', v_exam.id, 'title', v_exam.title),
    'questions', v_questions,
    'attempts', v_attempts
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_similarity_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_similarity_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_similarity_v1(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
