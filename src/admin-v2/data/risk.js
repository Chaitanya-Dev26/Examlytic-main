/**
 * Admin v2 risk score data (anti-cheating plan, Phase 9 step 1).
 *
 * Reads:
 *   - each Review queue case carries its attempt's facts from
 *     admin_review_cases_v2 (migration 20261214000100); see ./reviews.js;
 *   - RPC admin_similarity_v1(p_exam_id) (migration 20261210000100): Results →
 *     Similar answers for one exam, folded per attempt for the score.
 * Scoring: ./mappers/risk.js (pure, tested in tests/admin-v2-risk.test.js).
 */
import { isUuid, rpc } from './db';
import { defineQuery } from './useData';
import { analyzeSimilarity } from './mappers/similarity.js';
import { similarityByAttempt } from './mappers/risk.js';

/**
 * Map(attempt id -> { level, partners }) for one exam. Finished attempts don't
 * change, so it is kept 10 minutes (the queue refreshes every 30 s).
 */
export const getExamSimilarity = defineQuery(
  async function getExamSimilarity(examId) {
    if (!isUuid(examId)) return new Map();
    return similarityByAttempt(analyzeSimilarity(await rpc('admin_similarity_v1', { p_exam_id: examId })));
  },
  { tags: ['results'], ttlMs: 600_000 },
);
