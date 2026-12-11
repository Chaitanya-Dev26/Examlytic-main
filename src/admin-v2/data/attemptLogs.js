/**
 * Admin v2 "Logs" for one attempt (Review Queue case → Logs button).
 *
 * Reads:
 *   - RPC admin_attempt_logs_v1(p_attempt_id): every record kept for the
 *     attempt (exam_logs, exam_flags, attempt_telemetry, attempt_consents,
 *     proctor_messages, attempt_reviews, exam_attempt_results,
 *     exam_code_misses). Migration 20261211000100_attempt_logs.sql.
 * Shaping: ./mappers/attemptLogs.js. The raw JSON is kept for "Download".
 */
import { isUuid, rpc } from './db';
import { defineQuery } from './useData';
import { mapAttemptLogs } from './mappers/attemptLogs.js';

export const getAttemptLogs = defineQuery(
  async function getAttemptLogs(attemptId) {
    if (!isUuid(attemptId)) return null;
    const raw = await rpc('admin_attempt_logs_v1', { p_attempt_id: attemptId });
    return { ...mapAttemptLogs(raw), raw };
  },
  { tags: ['attempts', 'reviews'], ttlMs: 15_000 },
);
