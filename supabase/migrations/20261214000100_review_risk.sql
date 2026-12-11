-- Phase 9 step 1 (docs/proctoring/ANTI-CHEATING-PLAN.md, design agreed 5 Dec 2026):
-- the Review queue's risk score.
--
--   examlytic_attempt_signals(attempt, telemetry_since): internal. A compact set
--     of the Phase 6 facts of one attempt (what Attempt insights shows): time
--     away, paste attempts, typing, replaced browser functions, checks gone
--     silent while the page was open, hidden settings, a device change, a second
--     screen, and other accounts in the same browser at the same time in this
--     exam. The score itself is computed in the browser
--     (src/admin-v2/data/mappers/risk.js), so its rules stay readable and tested.
--   admin_review_cases_v2: admin_review_cases_v1 plus `signals` per attempt. It
--     also lists finished attempts whose telemetry alone needs a look, because a
--     student who switches the checks off sends no flags: replaced browser
--     functions, checks silent while the page was open, machine-like typing, or
--     another account in the same browser at the same time in this exam.
--
-- Read-only: no tables, columns or data change. admin_review_cases_v1 stays for
-- older sites (the admin falls back to it).
-- Fairness (rule 6): the network is not read here, and a browser shared at
-- another time or in another exam (a lab computer) is not counted.
-- Telemetry payloads are written by the student's browser, so every value read
-- from them is checked before it is cast: a malformed payload counts as nothing
-- and can't break the queue.

-- ---------- One attempt's facts for the risk score ----------
CREATE OR REPLACE FUNCTION public.examlytic_attempt_signals(p_attempt_id UUID, p_telemetry_since TIMESTAMPTZ DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_a RECORD;
  v_end TIMESTAMPTZ;
  v_rows INT;
  v_away_ms NUMERIC;
  v_pastes INT;
  v_typing JSONB;
  v_patched JSONB;
  v_mismatch JSONB;
  v_blocked INT := 0;
  v_longest NUMERIC := 0;
  v_devices INT := 0;
  v_extended BOOLEAN := FALSE;
  v_shared JSONB;
  v_no_telemetry BOOLEAN := FALSE;
BEGIN
  SELECT t.id, t.exam_id, t.student_id, t.started_at, t.last_heartbeat_at,
         COALESCE(t.submitted_at, t.completed_at,
                  t.started_at + make_interval(mins => COALESCE(e.duration_minutes, 90))) AS ends_at
  INTO v_a
  FROM public.exam_attempts t JOIN public.exams e ON e.id = t.exam_id
  WHERE t.id = p_attempt_id;
  IF v_a.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_end := LEAST(v_a.ends_at, now());

  SELECT count(*) INTO v_rows FROM public.attempt_telemetry WHERE attempt_id = p_attempt_id;

  -- Time away and paste attempts come from exam_logs, so they exist even
  -- without telemetry.
  SELECT COALESCE(sum((l.event_details->>'away_ms')::NUMERIC), 0) INTO v_away_ms
  FROM public.exam_logs l
  WHERE l.exam_attempt_id = p_attempt_id AND l.event_type = 'WINDOW_FOCUS'
    AND (l.event_details->>'away_ms') ~ '^[0-9]{1,9}(\.[0-9]+)?$';
  SELECT count(*) INTO v_pastes
  FROM public.exam_logs l
  WHERE l.exam_attempt_id = p_attempt_id AND l.event_type = 'COPY_CUT_PASTE' AND l.event_details->>'type' = 'paste';

  IF v_rows > 0 THEN
    -- Typing: the latest tick of each page load has the totals per question.
    WITH last_ticks AS (
      SELECT DISTINCT ON (session) payload->'typing' AS typing
      FROM public.attempt_telemetry
      WHERE attempt_id = p_attempt_id AND kind = 'tick' AND jsonb_typeof(payload->'typing') = 'object'
      ORDER BY session, seq DESC
    ), per_q AS (
      SELECT q.value AS s
      FROM last_ticks, jsonb_each(last_ticks.typing) q
      WHERE jsonb_typeof(q.value) = 'object'
    )
    SELECT jsonb_build_object(
             'bursts', COALESCE(sum(CASE WHEN (s->>'bursts') ~ '^[0-9]{1,6}$' THEN (s->>'bursts')::INT ELSE 0 END), 0),
             'dumps_after_pause', COALESCE(sum(CASE WHEN (s->>'dumps_after_pause') ~ '^[0-9]{1,6}$' THEN (s->>'dumps_after_pause')::INT ELSE 0 END), 0),
             'paste_attempts', COALESCE(sum(CASE WHEN (s->>'pasted_blocked') ~ '^[0-9]{1,6}$' THEN (s->>'pasted_blocked')::INT ELSE 0 END), 0),
             'robotic', count(*) FILTER (WHERE s->>'robotic' = 'true')   -- true or "true", like Attempt insights
           )
    INTO v_typing FROM per_q;

    -- Replaced browser functions (any tick) and hidden settings (snapshots).
    SELECT COALESCE(jsonb_agg(p ORDER BY p), '[]'::JSONB) INTO v_patched
    FROM (SELECT DISTINCT left(x, 60) AS p
          FROM public.attempt_telemetry t,
               jsonb_array_elements_text(CASE WHEN jsonb_typeof(t.payload->'tamper'->'patched') = 'array'
                                              THEN t.payload->'tamper'->'patched' ELSE '[]'::JSONB END) x
          WHERE t.attempt_id = p_attempt_id
          LIMIT 12) d;
    SELECT COALESCE(jsonb_agg(m ORDER BY m), '[]'::JSONB) INTO v_mismatch
    FROM (SELECT DISTINCT left(x, 40) AS m
          FROM public.attempt_telemetry t,
               jsonb_array_elements_text(CASE WHEN jsonb_typeof(t.payload->'worker_mismatch') = 'array'
                                              THEN t.payload->'worker_mismatch' ELSE '[]'::JSONB END) x
          WHERE t.attempt_id = p_attempt_id AND t.kind = 'snapshot'
          LIMIT 8) d;

    -- Checks gone silent: > 60 s without telemetry while the attempt ran, and
    -- other events kept arriving (the page was open). Same rule as Attempt
    -- insights; a gap with nothing at all is a dropped connection, not counted.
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
    SELECT count(*), COALESCE(max(floor(EXTRACT(EPOCH FROM g.to_at - g.from_at))), 0)
    INTO v_blocked, v_longest
    FROM gaps g
    WHERE EXISTS (
      SELECT 1 FROM public.exam_logs l
      WHERE l.exam_attempt_id = p_attempt_id AND l.created_at > g.from_at + interval '20 seconds' AND l.created_at < g.to_at
      UNION ALL
      SELECT 1 FROM public.exam_flags f
      WHERE f.exam_attempt_id = p_attempt_id AND f.created_at > g.from_at + interval '20 seconds' AND f.created_at < g.to_at);

    -- Device change and a second screen (the latest snapshot).
    SELECT count(DISTINCT payload->>'device_id') INTO v_devices
    FROM public.attempt_telemetry
    WHERE attempt_id = p_attempt_id AND kind = 'snapshot' AND payload->>'device_id' IS NOT NULL;
    SELECT COALESCE(payload->'screen'->'is_extended' = 'true'::JSONB, FALSE) INTO v_extended
    FROM public.attempt_telemetry
    WHERE attempt_id = p_attempt_id AND kind = 'snapshot'
    ORDER BY received_at DESC LIMIT 1;

    -- Another account in the same browser (the random per-browser device id,
    -- never the hardware model) at the same time in this exam. A page load lasts
    -- from its first to its last row; a lab computer handed over to the next
    -- student doesn't overlap.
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
      JOIN public.exam_attempts a2 ON a2.id = t.attempt_id AND a2.exam_id = v_a.exam_id
      WHERE t.kind = 'snapshot' AND t.user_id <> v_a.student_id
        AND t.payload->>'device_id' IN (SELECT m.device_id FROM mine m WHERE m.device_id IS NOT NULL)
    ), their_loads AS (
      SELECT s.user_id, s.device_id, min(t.received_at) AS from_at, max(t.received_at) AS to_at
      FROM their_snaps s
      JOIN public.attempt_telemetry t ON t.attempt_id = s.attempt_id AND t.session = s.session
      GROUP BY s.user_id, s.device_id, s.attempt_id, s.session
    ), overlapping AS (
      SELECT DISTINCT l.user_id
      FROM their_loads l
      WHERE EXISTS (SELECT 1 FROM mine m
                    WHERE m.device_id = l.device_id AND m.from_at <= l.to_at AND l.from_at <= m.to_at)
    )
    SELECT jsonb_build_object(
             'same_time', (SELECT count(*) FROM overlapping),
             'names', COALESCE((SELECT jsonb_agg(x.n ORDER BY x.n)
                                FROM (SELECT COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1), 'Student') AS n
                                      FROM overlapping o LEFT JOIN public.users u ON u.id = o.user_id
                                      ORDER BY 1 LIMIT 3) x), '[]'::JSONB))
    INTO v_shared;
  ELSIF p_telemetry_since IS NOT NULL AND v_a.started_at > p_telemetry_since
        AND COALESCE(v_a.last_heartbeat_at, v_a.started_at) >= v_a.started_at + interval '5 minutes' THEN
    -- The page was open 5+ minutes after telemetry went live, yet no check
    -- result arrived: blocked, or an old browser or site version. Weak only.
    v_no_telemetry := TRUE;
  END IF;

  RETURN jsonb_build_object(
    'available', v_rows > 0,
    'no_telemetry', v_no_telemetry,
    'away_seconds', round(v_away_ms / 1000.0, 1),
    'pastes', v_pastes,
    'typing', COALESCE(v_typing, jsonb_build_object('bursts', 0, 'dumps_after_pause', 0, 'paste_attempts', 0, 'robotic', 0)),
    'tamper', jsonb_build_object(
      'patched', COALESCE(v_patched, '[]'::JSONB),
      'worker_mismatch', COALESCE(v_mismatch, '[]'::JSONB),
      'blocked_gaps', COALESCE(v_blocked, 0),
      'longest_blocked_seconds', COALESCE(v_longest, 0)),
    'device_changed', COALESCE(v_devices, 0) > 1,
    'second_screen', COALESCE(v_extended, FALSE),
    'shared', COALESCE(v_shared, jsonb_build_object('same_time', 0, 'names', '[]'::JSONB))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.examlytic_attempt_signals(UUID, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.examlytic_attempt_signals(UUID, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION public.examlytic_attempt_signals(UUID, TIMESTAMPTZ) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.examlytic_attempt_signals(UUID, TIMESTAMPTZ) TO service_role;

-- ---------- The Review queue, with each attempt's facts ----------
CREATE OR REPLACE FUNCTION public.admin_review_cases_v2(p_types TEXT[], p_danger_types TEXT[], p_min_events INT DEFAULT 3)
RETURNS TABLE (
  attempt_id UUID,
  student_id UUID,
  user_name TEXT,
  email TEXT,
  user_avatar TEXT,
  class_name TEXT,
  exam_id UUID,
  exam_title TEXT,
  subject TEXT,
  attempt_status TEXT,
  started_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  duration_minutes INT,
  score NUMERIC,
  recording_url TEXT,
  recording_duration NUMERIC,
  events JSONB,
  review_status TEXT,
  review_note TEXT,
  reviewer_id UUID,
  reviewer_name TEXT,
  decided_at TIMESTAMPTZ,
  signals JSONB
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_since TIMESTAMPTZ;
BEGIN
  IF NOT public.examlytic_is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  -- When telemetry went live: older attempts can't have any.
  SELECT min(t.received_at) INTO v_since FROM public.attempt_telemetry t;

  RETURN QUERY
  WITH finished AS (
    SELECT t.*, e.title, e.subject AS exam_subject, e.class_name AS exam_class, COALESCE(e.duration_minutes, 90) AS dur
    FROM public.exam_attempts t
    JOIN public.exams e ON e.id = t.exam_id
    WHERE t.status <> 'abandoned'
      AND (t.submitted_at IS NOT NULL OR t.status IN ('completed', 'terminated', 'expired'))
  ),
  withev AS (
    SELECT f.*,
           public.examlytic_attempt_events(f.id, p_types) AS evs,
           public.examlytic_attempt_signals(f.id, v_since) AS sig
    FROM finished f
  )
  SELECT
    w.id, w.student_id,
    COALESCE(NULLIF(u.user_name, ''), split_part(u.email, '@', 1), 'Student'),
    u.email, u.user_avatar,
    COALESCE(w.exam_class, ''),
    w.exam_id, w.title, COALESCE(w.exam_subject, ''),
    w.status::TEXT, w.started_at, COALESCE(w.submitted_at, w.completed_at), w.dur,
    COALESCE(r.score_pct, w.score),
    w.recording_url, w.recording_duration,
    w.evs,
    rv.status, rv.note, rv.reviewer_id,
    COALESCE(NULLIF(ru.user_name, ''), split_part(ru.email, '@', 1)),
    rv.decided_at,
    w.sig
  FROM withev w
  LEFT JOIN public.users u ON u.id = w.student_id
  LEFT JOIN public.exam_attempt_results r ON r.attempt_id = w.id
  LEFT JOIN public.attempt_reviews rv ON rv.attempt_id = w.id
  LEFT JOIN public.users ru ON ru.id = rv.reviewer_id
  WHERE rv.attempt_id IS NOT NULL                                      -- decided cases stay listed
     OR jsonb_array_length(w.evs) >= COALESCE(p_min_events, 3)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(w.evs) x
                WHERE x->>'type' = 'PROCTOR_FLAGGED' OR x->>'type' = ANY (p_danger_types))
     -- Telemetry alone (the checks may have been switched off, so no flags came):
     OR jsonb_array_length(w.sig->'tamper'->'patched') > 0             -- browser functions replaced
     OR (w.sig->'tamper'->>'blocked_gaps')::INT > 0                     -- checks silent, page open
     OR (w.sig->'typing'->>'robotic')::INT > 0                          -- machine-like typing
     OR (w.sig->'shared'->>'same_time')::INT > 0                        -- two accounts, one browser, same time
  ORDER BY COALESCE(w.submitted_at, w.completed_at, w.started_at) DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_cases_v2(TEXT[], TEXT[], INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_review_cases_v2(TEXT[], TEXT[], INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_review_cases_v2(TEXT[], TEXT[], INT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
