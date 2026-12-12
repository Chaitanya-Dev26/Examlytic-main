/**
 * Wording for "you already took this exam" (exam code page). Pure: no React,
 * no Supabase, so tests/student-taken-card.test.js can import it.
 */

/** get_my_attempt_access_v1 result -> { status, at, attemptId } when the student can't start, else null. */
export function takenFromAccess(access) {
  if (!access || access.can_start !== false) return null;
  const last = access.attempt || {};
  return {
    status: last.status || 'completed',
    at: last.submitted_at || last.completed_at || last.started_at || null,
    attemptId: last.id || null,
  };
}

const defaultWhen = (iso) => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

/**
 * @param {{ status: string, at?: string|null }} taken
 * @param {{ title?: string, result?: object|null, formatWhen?: (iso: string) => string }} opts
 *   result: get_my_exam_result_v1's answer, or null when unknown.
 * @returns {{ tone: 'primary'|'warning', title: string, body: string, fact: string, cta: string }}
 */
export function takenCard(taken, { title = '', result = null, formatWhen = defaultWhen } = {}) {
  const when = taken?.at ? formatWhen(taken.at) : '';
  const name = title ? `${title}. ` : '';
  const visible = Boolean(result) && result.result_hidden === false;
  const fact = !result
    ? 'One attempt per student'
    : !visible
      ? 'Results come later'
      : result.grading_status === 'pending' ? 'Written answers are being marked' : 'Results are out';
  const cta = visible ? 'See your result' : 'See your submission';

  if (taken?.status === 'expired') {
    return {
      tone: 'warning',
      title: 'Your time ran out on this exam',
      body: `${name}The timer ended${when ? ` (started ${when})` : ''} before you pressed Submit. Your saved answers were kept. If something went wrong, ask your teacher about a retake.`,
      fact,
      cta,
    };
  }
  if (taken?.status === 'terminated') {
    return {
      tone: 'warning',
      title: 'Your proctor ended this exam',
      body: `${name}It was ended${when ? ` on ${when}` : ''}, and your saved answers were submitted. Ask your teacher if you think this was a mistake.`,
      fact,
      cta,
    };
  }
  return {
    tone: 'primary',
    title: "You've already taken this exam",
    body: `${name}${when ? `You submitted it on ${when}. ` : ''}Each student gets one attempt.`,
    fact,
    cta,
  };
}
