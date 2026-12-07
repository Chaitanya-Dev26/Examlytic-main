-- ==============================================================================
-- Attempt insights can't be broken from a student's browser (5 Dec 2026).
--
-- Replaces admin_attempt_summary_v1 (migration 20261209000100). Its typing
-- totals come from attempt_telemetry, which the student's browser writes (the
-- write function only checks for a JSON object of at most 64 KB). The old
-- version read bursts, dumps_after_pause and pasted_blocked with ::INT and
-- robotic with ::BOOLEAN, so one malformed value (for example "bursts": "x")
-- made the whole function fail: the Attempt insights panel showed an error for
-- that attempt, and a cheater could hide it that way.
--
-- Now each of those values is checked before it is read: a malformed one counts
-- as 0, robotic counts only when it is true, and per_question keeps only
-- objects. These are the rules the Review queue's examlytic_attempt_signals
-- uses (migration 20261214000100). Nothing else changes, and for well-formed
-- data the result is identical: supabase/sql-tests/25_attempt_summary_guard.test.sql
-- compares the old and new result on every live attempt.
--
-- No table or data change.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.admin_attempt_summary_v1(p_attempt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_a RECORD;
  v_end TIMESTAMPTZ;
  v_counts JSONB;
  v_episodes JSONB;
  v_away_ms NUMERIC;
  v_pastes INT;
  v_typing JSONB;
  v_tamper JSONB;
  v_gaps JSONB;
  v_device JSONB;
  v_shared JSONB;
  v_shared_total INT;
  v_network JSONB;
  v_consent JSONB;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT t.id, t.exam_id, t.student_id, t.started_at, t.submitted_at, t.status,
         COALESCE(t.submitted_at, t.started_at + make_interval(mins => COALESCE(e.duration_minutes, 90))) AS ends_at
  INTO v_a
  FROM public.exam_attempts t JOIN public.exams e ON e.id = t.exam_id
  WHERE t.id = p_attempt_id;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'P0002';
  END IF;
  v_end := LEAST(v_a.ends_at, now());

  -- Event counts (browser events + webcam flags).
  SELECT COALESCE(jsonb_object_agg(type, n), '{}'::JSONB) INTO v_counts FROM (
    SELECT type, count(*) AS n FROM (
      SELECT l.event_type AS type FROM public.exam_logs l WHERE l.exam_attempt_id = p_attempt_id
      UNION ALL
      SELECT f.flag_type FROM public.exam_flags f WHERE f.exam_attempt_id = p_attempt_id
    ) x GROUP BY type
  ) c;

  -- Webcam episode time per flag type, and time away from the exam.
  SELECT COALESCE(jsonb_object_agg(ft, jsonb_build_object('count', n, 'total_seconds', round(ms / 1000.0, 1))), '{}'::JSONB)
  INTO v_episodes FROM (
    SELECT l.event_details->>'flag_type' AS ft, count(*) AS n,
           sum(CASE WHEN (l.event_details->>'duration_ms') ~ '^[0-9]{1,9}(\.[0-9]+)?$' THEN (l.event_details->>'duration_ms')::NUMERIC ELSE 0 END) AS ms
    FROM public.exam_logs l
    WHERE l.exam_attempt_id = p_attempt_id AND l.event_type = 'PROCTOR_EPISODE_ENDED' AND l.event_details->>'flag_type' IS NOT NULL
    GROUP BY 1
  ) e;
  SELECT COALESCE(sum((l.event_details->>'away_ms')::NUMERIC), 0) INTO v_away_ms
  FROM public.exam_logs l
  WHERE l.exam_attempt_id = p_attempt_id AND l.event_type = 'WINDOW_FOCUS'
    AND (l.event_details->>'away_ms') ~ '^[0-9]{1,9}(\.[0-9]+)?$';
  SELECT count(*) INTO v_pastes FROM public.exam_logs l
  WHERE l.exam_attempt_id = p_attempt_id AND l.event_type = 'COPY_CUT_PASTE' AND l.event_details->>'type' = 'paste';

  -- Typing: the latest tick of each page load has the totals per question.
  -- The student's browser writes these values, so each one is checked before
  -- it is read as a number: a malformed value counts as 0 instead of failing
  -- the whole summary, robotic counts only when it is true, and only objects
  -- are kept per question (migration 20261213000200).
  WITH last_ticks AS (
    SELECT DISTINCT ON (session) payload->'typing' AS typing
    FROM public.attempt_telemetry
    WHERE attempt_id = p_attempt_id AND kind = 'tick' AND jsonb_typeof(payload->'typing') = 'object'
    ORDER BY session, seq DESC
  ), per_q AS (
    SELECT q.key AS question_id, q.value AS s FROM last_ticks, jsonb_each(last_ticks.typing) q
    WHERE jsonb_typeof(q.value) = 'object'
  )
  SELECT jsonb_build_object(
           'bursts', COALESCE(sum(CASE WHEN (s->>'bursts') ~ '^[0-9]{1,6}$' THEN (s->>'bursts')::INT ELSE 0 END), 0),
           'dumps_after_pause', COALESCE(sum(CASE WHEN (s->>'dumps_after_pause') ~ '^[0-9]{1,6}$' THEN (s->>'dumps_after_pause')::INT ELSE 0 END), 0),
           'paste_attempts', COALESCE(sum(CASE WHEN (s->>'pasted_blocked') ~ '^[0-9]{1,6}$' THEN (s->>'pasted_blocked')::INT ELSE 0 END), 0),
           'robotic_questions', COALESCE(jsonb_agg(question_id) FILTER (WHERE s->>'robotic' = 'true'), '[]'::JSONB),
           'per_question', COALESCE(jsonb_object_agg(question_id, s), '{}'::JSONB)
         )
  INTO v_typing FROM per_q;

  -- Tamper: replaced functions seen in any tick, worker mismatches, tick count.
  SELECT jsonb_build_object(
           'ticks', (SELECT count(*) FROM public.attempt_telemetry WHERE attempt_id = p_attempt_id AND kind = 'tick'),
           'page_loads', (SELECT count(DISTINCT session) FROM public.attempt_telemetry WHERE attempt_id = p_attempt_id),
           'patched', COALESCE((SELECT jsonb_agg(DISTINCT p) FROM public.attempt_telemetry t,
                                  jsonb_array_elements_text(CASE WHEN jsonb_typeof(t.payload->'tamper'->'patched') = 'array' THEN t.payload->'tamper'->'patched' ELSE '[]'::JSONB END) p
                                WHERE t.attempt_id = p_attempt_id), '[]'::JSONB),
           'worker_mismatch', COALESCE((SELECT jsonb_agg(DISTINCT m) FROM public.attempt_telemetry t,
                                  jsonb_array_elements_text(CASE WHEN jsonb_typeof(t.payload->'worker_mismatch') = 'array' THEN t.payload->'worker_mismatch' ELSE '[]'::JSONB END) m
                                WHERE t.attempt_id = p_attempt_id AND t.kind = 'snapshot'), '[]'::JSONB),
           'collectors', COALESCE((SELECT jsonb_agg(DISTINCT t.payload->>'collector') FROM public.attempt_telemetry t
                                WHERE t.attempt_id = p_attempt_id AND t.kind = 'snapshot' AND t.payload ? 'collector'), '[]'::JSONB)
         )
  INTO v_tamper;

  -- Gaps: > 60 s without telemetry while the attempt ran (start gets 90 s for
  -- the page to load). alive_during = other events arrived in the gap.
  WITH pts AS (
    SELECT v_a.started_at + interval '30 seconds' AS at
    UNION ALL SELECT received_at FROM public.attempt_telemetry WHERE attempt_id = p_attempt_id
    UNION ALL SELECT v_end
  ), ordered AS (
    SELECT at, lag(at) OVER (ORDER BY at) AS prev FROM pts
  ), gaps AS (
    SELECT prev AS from_at, at AS to_at FROM ordered
    WHERE prev IS NOT NULL AND at - prev > interval '60 seconds'
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'from', g.from_at, 'to', g.to_at,
           'seconds', floor(EXTRACT(EPOCH FROM g.to_at - g.from_at)),
           'alive_during', EXISTS (
             SELECT 1 FROM public.exam_logs l
             WHERE l.exam_attempt_id = p_attempt_id AND l.created_at > g.from_at + interval '20 seconds' AND l.created_at < g.to_at
             UNION ALL
             SELECT 1 FROM public.exam_flags f
             WHERE f.exam_attempt_id = p_attempt_id AND f.created_at > g.from_at + interval '20 seconds' AND f.created_at < g.to_at)
         ) ORDER BY g.from_at), '[]'::JSONB)
  INTO v_gaps FROM gaps g;

  -- Device and network.
  SELECT jsonb_build_object(
           'device_ids', COALESCE(jsonb_agg(DISTINCT payload->>'device_id') FILTER (WHERE payload->>'device_id' IS NOT NULL), '[]'::JSONB),
           'ips', COALESCE(jsonb_agg(DISTINCT ip) FILTER (WHERE ip IS NOT NULL), '[]'::JSONB),
           'latest', (SELECT payload - 'media_devices' FROM public.attempt_telemetry
                      WHERE attempt_id = p_attempt_id AND kind = 'snapshot' ORDER BY received_at DESC LIMIT 1),
           'media_devices', (SELECT payload->'media_devices' FROM public.attempt_telemetry
                      WHERE attempt_id = p_attempt_id AND kind = 'snapshot' ORDER BY received_at DESC LIMIT 1)
         )
  INTO v_device
  FROM public.attempt_telemetry
  WHERE attempt_id = p_attempt_id AND kind = 'snapshot';
  v_device := v_device || jsonb_build_object('device_changed', jsonb_array_length(v_device->'device_ids') > 1);

  -- Shared browsers (rule 6). A page load (session) has one snapshot with the
  -- random per-browser device id, then its ticks. A page load lasts from its
  -- first to its last row. same_time = one of the other student's page loads
  -- in this browser overlaps one of this attempt's page loads in it. A lab
  -- computer handed over to the next student is NOT same_time.
  WITH mine AS (
    SELECT session,
           max(payload->>'device_id') FILTER (WHERE kind = 'snapshot') AS device_id,
           min(received_at) AS from_at, max(received_at) AS to_at
    FROM public.attempt_telemetry
    WHERE attempt_id = p_attempt_id
    GROUP BY session
  ), their_snaps AS (
    SELECT DISTINCT t.attempt_id, t.session, t.user_id, t.payload->>'device_id' AS device_id
    FROM public.attempt_telemetry t
    WHERE t.kind = 'snapshot' AND t.user_id <> v_a.student_id
      AND t.payload->>'device_id' IN (SELECT m.device_id FROM mine m WHERE m.device_id IS NOT NULL)
  ), their_loads AS (
    SELECT s.attempt_id, s.user_id, s.device_id, min(t.received_at) AS from_at, max(t.received_at) AS to_at
    FROM their_snaps s
    JOIN public.attempt_telemetry t ON t.attempt_id = s.attempt_id AND t.session = s.session
    GROUP BY s.attempt_id, s.user_id, s.device_id, s.session
  ), per_attempt AS (
    SELECT l.attempt_id, l.user_id, min(l.from_at) AS from_at, max(l.to_at) AS to_at,
           bool_or(EXISTS (SELECT 1 FROM mine m
                           WHERE m.device_id = l.device_id AND m.from_at <= l.to_at AND l.from_at <= m.to_at)) AS same_time
    FROM their_loads l
    GROUP BY l.attempt_id, l.user_id
  ), ranked AS (
    SELECT p.*, a2.exam_id, e2.title AS exam_title, a2.exam_id = v_a.exam_id AS same_exam,
           COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1)) AS user_name
    FROM per_attempt p
    JOIN public.exam_attempts a2 ON a2.id = p.attempt_id
    LEFT JOIN public.exams e2 ON e2.id = a2.exam_id
    LEFT JOIN public.users u ON u.id = p.user_id
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
              'student_id', r.user_id, 'user_name', r.user_name, 'attempt_id', r.attempt_id,
              'exam_id', r.exam_id, 'exam_title', r.exam_title, 'same_exam', r.same_exam,
              'same_time', r.same_time, 'from', r.from_at, 'to', r.to_at)
            ORDER BY (r.same_exam AND r.same_time) DESC, r.same_exam DESC, r.to_at DESC), '[]'::JSONB)
     FROM (SELECT * FROM ranked
           ORDER BY (same_exam AND same_time) DESC, same_exam DESC, to_at DESC LIMIT 25) r),
    (SELECT count(DISTINCT user_id) FROM ranked)
  INTO v_shared, v_shared_total;

  -- Network (rule 6): context only. Per IP of this attempt, how many other
  -- students in this exam used it (campus Wi-Fi = most of the class, a
  -- hotspot = a few); names only for the first 5.
  WITH my_ips AS (
    SELECT DISTINCT ip FROM public.attempt_telemetry
    WHERE attempt_id = p_attempt_id AND kind = 'snapshot' AND ip IS NOT NULL
  ), same_net AS (
    SELECT DISTINCT t.ip, t.user_id
    FROM public.attempt_telemetry t
    JOIN public.exam_attempts a2 ON a2.id = t.attempt_id
    WHERE t.kind = 'snapshot' AND t.ip IN (SELECT ip FROM my_ips)
      AND a2.exam_id = v_a.exam_id AND t.user_id <> v_a.student_id
  )
  SELECT jsonb_build_object(
           'exam_students', (SELECT count(DISTINCT t.user_id)
                             FROM public.attempt_telemetry t
                             JOIN public.exam_attempts a2 ON a2.id = t.attempt_id
                             WHERE t.kind = 'snapshot' AND a2.exam_id = v_a.exam_id),
           'ips', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'ip', m.ip,
                     'others', (SELECT count(*) FROM same_net s WHERE s.ip = m.ip),
                     'students', (SELECT COALESCE(jsonb_agg(jsonb_build_object('student_id', x.user_id, 'user_name', x.user_name)
                                                            ORDER BY x.user_name), '[]'::JSONB)
                                  FROM (SELECT s.user_id, COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1)) AS user_name
                                        FROM same_net s LEFT JOIN public.users u ON u.id = s.user_id
                                        WHERE s.ip = m.ip ORDER BY 2 LIMIT 5) x))
                   ORDER BY m.ip) FROM my_ips m), '[]'::JSONB))
  INTO v_network;

  SELECT jsonb_build_object('version', c.version, 'accepted_at', c.accepted_at, 'ip', c.ip)
  INTO v_consent
  FROM public.attempt_consents c
  WHERE c.user_id = v_a.student_id AND c.exam_id = v_a.exam_id
  ORDER BY c.accepted_at DESC LIMIT 1;

  RETURN jsonb_build_object(
    'attempt_id', v_a.id,
    'started_at', v_a.started_at,
    'ended_at', v_a.submitted_at,
    'counts', v_counts,
    'episodes', v_episodes,
    'away_seconds', round(v_away_ms / 1000.0, 1),
    'pastes', v_pastes,
    'typing', COALESCE(v_typing, '{}'::JSONB),
    'tamper', v_tamper || jsonb_build_object(
      'gaps', v_gaps,
      'blocked_gaps', (SELECT count(*) FROM jsonb_array_elements(v_gaps) g WHERE (g->>'alive_during')::BOOLEAN)),
    'device', COALESCE(v_device, '{}'::JSONB),
    'shared_devices', v_shared,
    'shared_devices_total', v_shared_total,
    'network', v_network,
    'consent', v_consent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_attempt_summary_v1(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_attempt_summary_v1(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_attempt_summary_v1(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
