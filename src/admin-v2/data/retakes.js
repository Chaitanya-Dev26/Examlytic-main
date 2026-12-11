/**
 * Retakes (docs/ISSUES.md M0). Each student gets one attempt per exam and the
 * database refuses a second one. An admin can allow one more for a student
 * and exam, with a reason; the student's next attempt uses it.
 *
 * RPCs (migration 20261212000100_one_attempt_per_exam.sql):
 *   admin_retake_grants_v1(p_student_id)          the student's retakes
 *   admin_grant_retake_v1(p_exam_id, p_student_id, p_reason)
 *   admin_revoke_retake_v1(p_grant_id)            only before it is used
 * Shaping: ./mappers/retakes.js.
 */
import { isUuid, rpc } from './db';
import { defineQuery, invalidate } from './useData';
import { mapRetakes } from './mappers/retakes.js';

export const getRetakes = defineQuery(
  async function getRetakes(studentId) {
    if (!isUuid(studentId)) return [];
    return mapRetakes(await rpc('admin_retake_grants_v1', { p_student_id: studentId }));
  },
  { tags: ['retakes'], ttlMs: 15_000 },
);

export async function allowRetake(examId, studentId, reason) {
  const result = await rpc('admin_grant_retake_v1', { p_exam_id: examId, p_student_id: studentId, p_reason: reason });
  invalidate('retakes');
  return result;
}

export async function cancelRetake(retakeId) {
  const result = await rpc('admin_revoke_retake_v1', { p_grant_id: retakeId });
  invalidate('retakes');
  return result;
}
