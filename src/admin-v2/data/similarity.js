/**
 * Admin v2 "Similar answers" data (Results → exam drawer), build plan Phase 7.
 *
 * Reads:
 *   - RPC admin_similarity_v1(p_exam_id): the exam's finished attempts (latest
 *     per student) with answers, right / wrong per question, answer times and
 *     page loads. Migration 20261210000100_similarity.sql (reads exams,
 *     exam_attempts, users, attempt_telemetry; stores nothing).
 * Write:
 *   - "Send to Review Queue" reuses reportIncident (./reviews.js,
 *     admin_report_incident_v1).
 * Scoring: ./mappers/similarity.js (pure, tested in
 * tests/admin-v2-similarity.test.js).
 */
import { isUuid, rpc } from './db';
import { defineQuery } from './useData';
import { analyzeSimilarity } from './mappers/similarity.js';

export const getSimilarity = defineQuery(
  async function getSimilarity(examId) {
    if (!isUuid(examId)) return null;
    const data = await rpc('admin_similarity_v1', { p_exam_id: examId });
    // Let the "Checking…" state paint before the (synchronous) comparison runs.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return analyzeSimilarity(data);
  },
  { tags: ['results', 'attempts'], ttlMs: 60_000 },
);
