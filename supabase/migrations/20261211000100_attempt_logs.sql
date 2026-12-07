-- ==============================================================================
-- Admin "Logs" for one attempt (Review Queue case → Logs button).
--
-- admin_attempt_logs_v1(p_attempt_id)  admin, read-only. Every record kept
--   for the attempt, in one call:
--
--   attempt      who, which exam, status and times, score, recording
--   questions    [{ id, index }] to show "Q3" instead of an id
--   logs         exam_logs (browser events, proctor actions, reports)
--   flags        exam_flags (webcam / AI detections, proctor flags)
--   telemetry    attempt_telemetry: device snapshots and 15 s ticks, with
--                the public IP and browser the server saw (max 3,000 rows)
--   consents     attempt_consents for this student and exam
--   messages     proctor_messages sent to the attempt
--   review       attempt_reviews verdict (+ reviewer name)
--   result       exam_attempt_results (marks, grading)
--   code_misses  wrong exam codes typed by the student from 1 h before the
--                start to the end of the attempt
--
-- Only the public IP exists: the server sees the address the request comes
-- from; a browser never reveals its private (local network) address.
-- Nothing is stored. No table or data change.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.admin_attempt_logs_v1(p_attempt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_a RECORD;
  v_end TIMESTAMPTZ;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT t.id, t.exam_id, t.student_id, t.status, t.started_at, t.submitted_at, t.completed_at,
         t.last_heartbeat_at, t.created_at, t.score, t.recording_url, t.recording_duration,
         e.title AS exam_title, e.duration_minutes,
         CASE WHEN jsonb_typeof(e.questions) = 'array' THEN e.questions ELSE '[]'::JSONB END AS questions,
         COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1)) AS user_name, u.email, u.class_name, u.roll_no
  INTO v_a
  FROM public.exam_attempts t
  JOIN public.exams e ON e.id = t.exam_id
  LEFT JOIN public.users u ON u.id = t.student_id
  WHERE t.id = p_attempt_id;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'P0002';
  END IF;
  v_end := COALESCE(v_a.submitted_at, v_a.completed_at, v_a.last_heartbeat_at, now());

  RETURN jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_a.id, 'exam_id', v_a.exam_id, 'exam_title', v_a.exam_title, 'duration_minutes', v_a.duration_minutes,
      'student_id', v_a.student_id, 'user_name', v_a.user_name, 'email', v_a.email,
      'class_name', v_a.class_name, 'roll_no', v_a.roll_no,
      'status', v_a.status, 'created_at', v_a.created_at, 'started_at', v_a.started_at,
      'submitted_at', v_a.submitted_at, 'completed_at', v_a.completed_at, 'last_heartbeat_at', v_a.last_heartbeat_at,
      'score', v_a.score, 'recording_url', v_a.recording_url, 'recording_duration', v_a.recording_duration),
    'questions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', COALESCE(NULLIF(x.q->>'id', ''), 'q-' || (x.o - 1)), 'index', x.o - 1) ORDER BY x.o), '[]'::JSONB)
                  FROM jsonb_array_elements(v_a.questions) WITH ORDINALITY AS x(q, o)),
    'logs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.created_at, 'type', l.event_type, 'details', l.event_details)
                                       ORDER BY l.created_at, l.id), '[]'::JSONB)
             FROM public.exam_logs l WHERE l.exam_attempt_id = p_attempt_id),
    'flags', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'at', COALESCE(f.timestamp, f.created_at), 'saved_at', f.created_at,
                                                           'type', f.flag_type, 'details', f.metadata)
                                        ORDER BY COALESCE(f.timestamp, f.created_at), f.id), '[]'::JSONB)
              FROM public.exam_flags f WHERE f.exam_attempt_id = p_attempt_id),
    'telemetry', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'at', t.received_at, 'client_at', t.client_at, 'session', t.session,
                                                               'kind', t.kind, 'seq', t.seq, 'ip', t.ip, 'user_agent', t.user_agent,
                                                               'payload', t.payload)
                                            ORDER BY t.received_at, t.id), '[]'::JSONB)
                  FROM (SELECT * FROM public.attempt_telemetry WHERE attempt_id = p_attempt_id ORDER BY received_at, id LIMIT 3000) t),
    'consents', (SELECT COALESCE(jsonb_agg(jsonb_build_object('at', c.accepted_at, 'version', c.version, 'ip', c.ip, 'user_agent', c.user_agent)
                                           ORDER BY c.accepted_at), '[]'::JSONB)
                 FROM public.attempt_consents c WHERE c.user_id = v_a.student_id AND c.exam_id = v_a.exam_id),
    'messages', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.created_at, 'kind', m.kind, 'body', m.body, 'read_at', m.read_at,
                                                              'by', COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1)))
                                           ORDER BY m.created_at, m.id), '[]'::JSONB)
                 FROM public.proctor_messages m LEFT JOIN public.users u ON u.id = m.created_by
                 WHERE m.attempt_id = p_attempt_id),
    'review', (SELECT jsonb_build_object('status', r.status, 'note', r.note, 'decided_at', r.decided_at, 'updated_at', r.updated_at,
                                         'by', COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1)))
               FROM public.attempt_reviews r LEFT JOIN public.users u ON u.id = r.reviewer_id
               WHERE r.attempt_id = p_attempt_id),
    'result', (SELECT jsonb_build_object('marks_obtained', r.marks_obtained, 'marks_total', r.marks_total, 'score_pct', r.score_pct,
                                         'pending_count', r.pending_count, 'grading_status', r.grading_status,
                                         'graded_at', r.graded_at, 'created_at', r.created_at, 'updated_at', r.updated_at)
               FROM public.exam_attempt_results r WHERE r.attempt_id = p_attempt_id),
    'code_misses', (SELECT COALESCE(jsonb_agg(jsonb_build_object('at', c.missed_at, 'code', c.code) ORDER BY c.missed_at), '[]'::JSONB)
                    FROM public.exam_code_misses c
                    WHERE c.user_id = v_a.student_id
                      AND c.missed_at BETWEEN COALESCE(v_a.started_at, v_a.created_at) - interval '1 hour' AND v_end)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_attempt_logs_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_attempt_logs_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_attempt_logs_v1(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
