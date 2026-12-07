/**
 * Admin v2 Review queue data layer (Supabase).
 *
 * A "case" is one FINISHED attempt (submitted / ended by proctor / time over)
 * whose proctoring needs a human decision:
 *  - flagged by an admin (Live Monitor "Flag for review", profile "Report incident"), or
 *  - any serious (danger) event, or 3+ suspicious events,
 * plus every attempt that already has a decision. Built by the RPC
 * admin_review_cases_v2 (migration 20261214000100_review_risk.sql: v1 plus each
 * attempt's facts, and attempts whose telemetry alone needs a look), falling back
 * to admin_review_cases_v1 (migration 20261129000600_review_queue.sql) on an older
 * database. The event types and severities come from ../utils/alerts so the rule
 * has one source. The order is the risk level (./mappers/risk.js, Phase 9). Only
 * the Review queue page adds Similar answers (./risk.js) for the exams with
 * undecided cases: the comparison is heavy, and the sidebar badge, notifications
 * and dashboard don't need it.
 * Verdicts live in ./reviewStore (attempt_reviews table), shared with Student Profile.
 * Event times (offset in the recording, duration, before_recording) come from
 * examlytic_attempt_events, migration 20261206000100_recording_aligned_events.sql.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { getReview, getReviewsVersion, primeReviews, subscribeReviews } from './reviewStore';
import { defineQuery, fetchCached, invalidate, useData } from './useData';
import { rpc } from './db';
import { getRoster } from './students';
import { getExamSimilarity } from './risk';
import { ALERT_TYPES } from '../utils/alerts';
import { PRIORITY, mapCase, withSimilarity } from './mappers/reviews';
import { compareRisk } from './mappers/risk.js';

export { PRIORITY };
export { flagBreakdown } from './mappers/reviews';

const ALERT_KEYS = Object.keys(ALERT_TYPES);
// Types that put an attempt in the queue on their own: serious ones, and hints a
// human should see even alone (reviewAlone, e.g. IDENTITY_MISMATCH) without
// making them serious.
const DANGER_KEYS = ALERT_KEYS.filter((k) => ALERT_TYPES[k].severity === 'danger' || ALERT_TYPES[k].reviewAlone);
const POLL_MS = 30_000;

const caseArgs = () => ({ p_types: ALERT_KEYS, p_danger_types: DANGER_KEYS, p_min_events: 3 });

/** v2 (each attempt's facts for the risk score); v1 on a database without migration 20261214000100. */
async function caseRows() {
  try {
    return await rpc('admin_review_cases_v2', caseArgs());
  } catch (err) {
    if (err?.kind !== 'missing_rpc') throw err;
    return rpc('admin_review_cases_v1', caseArgs());
  }
}

/** All cases (verdicts are primed into the shared store; read them with getReview). */
export const listReviewCases = defineQuery(
  async function listReviewCases() {
    const [rows, roster] = await Promise.all([
      caseRows(),
      // Class + roll number are a nice-to-have here: the queue still loads without them.
      fetchCached(getRoster).catch(() => new Map()),
    ]);
    const cases = (rows || []).map((row) => mapCase(row, roster.get(row.student_id)));
    primeReviews(cases);
    return cases;
  },
  { tags: ['reviews', 'attempts', 'students'], ttlMs: 20_000 },
);

/**
 * Similar answers per attempt for these exams (each kept 10 minutes by
 * getExamSimilarity). Optional: an exam that fails is left out, and the queue
 * orders without it.
 */
export const getCasesSimilarity = defineQuery(
  async function getCasesSimilarity(examIds) {
    const maps = await Promise.all((examIds || []).map((id) => fetchCached(getExamSimilarity, id).catch(() => null)));
    const byAttempt = new Map();
    for (const m of maps) if (m instanceof Map) for (const [id, entry] of m) byAttempt.set(id, entry);
    return byAttempt;
  },
  { tags: ['results'], ttlMs: 600_000 },
);

/** Pending first by risk (level, near-proof, strong kinds, weak kinds), then newest; decided ones by decision time. */
export function sortCases(list) {
  return [...list].sort((a, b) => {
    if (!a.review && !b.review) {
      return compareRisk(a.risk, b.risk) || new Date(b.flagged_at) - new Date(a.flagged_at);
    }
    return new Date(b.review?.at || 0) - new Date(a.review?.at || 0);
  });
}

/**
 * Cases with their current verdict; re-renders whenever a verdict changes anywhere.
 * While mounted, the list refreshes every 30s so newly finished flagged attempts appear.
 * similarity: also score the undecided cases with Similar answers (the Review queue page).
 */
export function useReviewCases({ poll = true, similarity = false } = {}) {
  const query = useData(listReviewCases);
  const version = useSyncExternalStore(subscribeReviews, getReviewsVersion);
  const { refetch } = query;

  useEffect(() => {
    if (!poll) return undefined;
    const t = setInterval(() => refetch(), POLL_MS);
    return () => clearInterval(t);
  }, [poll, refetch]);

  const base = useMemo(
    () => (query.data || []).map((c) => ({ ...c, review: getReview(c.id) })),
    // version: re-read verdicts when the store changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.data, version],
  );

  const examIds = useMemo(
    () => (similarity ? [...new Set(base.filter((c) => !c.review).map((c) => c.attempt.exam_id).filter(Boolean))].sort() : []),
    [similarity, base],
  );
  // A new set of exams (a case decided, a new one flagged) starts a new cache entry: keep showing the
  // last map until it loads, so levels don't blink and the list doesn't jump. Old entries stay valid
  // (finished attempts don't change).
  const loaded = useData(getCasesSimilarity, examIds).data;
  const [kept, setKept] = useState(null);
  if (loaded instanceof Map && loaded !== kept) setKept(loaded);
  const sim = loaded instanceof Map ? loaded : kept;
  const cases = useMemo(() => {
    if (!(sim instanceof Map) || sim.size === 0) return base;
    return base.map((c) => (sim.has(c.id) ? withSimilarity(c, sim.get(c.id)) : c));
  }, [base, sim]);
  return { cases, loading: query.loading, error: query.error, refetch };
}

/** Number of undecided cases (sidebar badge). Shares the cached case list. */
export function usePendingReviewCount() {
  const { cases, loading } = useReviewCases({ poll: false });
  return loading ? 0 : cases.filter((c) => !c.review).length;
}

/**
 * "Report incident": sends that attempt to the Review Queue with a note and an
 * optional time in the recording (seconds). A case that already had a verdict
 * is reopened. Resolves { reopened, previousReview: { status, by } | null }.
 */
export async function reportIncident(attemptId, note = '', offsetSeconds = null) {
  const result = await rpc('admin_report_incident_v1', {
    p_attempt_id: attemptId,
    p_note: note,
    p_offset_seconds: offsetSeconds,
  });
  invalidate('reviews');
  return { reopened: Boolean(result?.reopened), previousReview: result?.previous_review || null };
}
