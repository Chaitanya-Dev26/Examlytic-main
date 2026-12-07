/**
 * admin_retake_grants_v1 rows (migration 20261212000100, docs/ISSUES.md M0)
 * -> retakes:
 *   { id, exam_id, exam_title, reason, granted_at, granted_by, used_at,
 *     used_attempt_id, revoked_at, revoked_by, state: 'open' | 'used' | 'cancelled' }
 *
 * Pure: tests/admin-v2-retakes.test.js.
 */

export function mapRetakes(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.id)
    .map((r) => ({
      id: String(r.id),
      exam_id: r.exam_id ? String(r.exam_id) : null,
      exam_title: r.exam_title || 'Exam',
      reason: String(r.reason || '').trim(),
      granted_at: r.granted_at || null,
      granted_by: r.granted_by || 'An admin',
      used_at: r.used_at || null,
      used_attempt_id: r.used_attempt_id ? String(r.used_attempt_id) : null,
      revoked_at: r.revoked_at || null,
      revoked_by: r.revoked_by || null,
      state: r.used_at ? 'used' : r.revoked_at ? 'cancelled' : 'open',
    }));
}

/**
 * The retakes of one exam, as the attempt review shows them:
 *   open     a retake allowed and not used yet (at most one)
 *   usedBy   the retake this attempt used (this attempt is a retake)
 *   earlier  the other ones (used by another attempt, or cancelled), newest first
 */
export function retakeStatus(retakes, examId, attemptId) {
  const mine = (Array.isArray(retakes) ? retakes : []).filter((r) => r.exam_id === String(examId));
  const open = mine.find((r) => r.state === 'open') || null;
  const usedBy = mine.find((r) => r.state === 'used' && r.used_attempt_id === String(attemptId)) || null;
  return { open, usedBy, earlier: mine.filter((r) => r !== open && r !== usedBy) };
}
