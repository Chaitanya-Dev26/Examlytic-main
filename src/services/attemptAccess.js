import supabase from '../SupabaseClient';
import { takenFromAccess } from '../student/pages/takenCard.js';

/**
 * Has this student already used their one attempt at the exam?
 * Returns { status, at, attemptId } when they can't start again, otherwise null.
 *
 * Asks the server first (get_my_attempt_access_v1, migration 20261212000100:
 * admins, tester accounts, an allowed retake and an attempt still in progress
 * may start). On a database without that function it falls back to the
 * browser check the exam details page always used.
 */
export async function findTakenAttempt(examId) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !examId) return null;

  const { data: access, error } = await supabase.rpc('get_my_attempt_access_v1', { p_exam_id: examId });
  if (!error && access) return takenFromAccess(access);

  const { data: me } = await supabase.from('users').select('role, is_tester').eq('id', user.id).maybeSingle();
  if (me?.role === 'admin' || me?.is_tester === true) return null;
  const { data: done } = await supabase
    .from('exam_attempts')
    .select('id, submitted_at, completed_at')
    .eq('exam_id', examId)
    .eq('student_id', user.id)
    .or('submitted_at.not.is.null,completed_at.not.is.null,status.eq.completed')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return done ? { status: 'completed', at: done.submitted_at || done.completed_at || null, attemptId: done.id } : null;
}

/** Where "See your result" goes: the done page, told this is a past attempt. */
export const doneRoute = (examId, taken) => ({
  to: `/exam/${examId}/done`,
  state: { examId, attemptId: taken?.attemptId || undefined, alreadySubmitted: true, attemptStatus: taken?.status },
});
