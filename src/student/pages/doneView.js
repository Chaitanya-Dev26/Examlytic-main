/**
 * Exam submitted page (Phase 4, mockup ui-mockups/done.html v2): what the
 * page shows, decided from the answer sheet (get_my_answer_sheet_v1).
 * Pure (no React, no Supabase): tests/student-done-view.test.js.
 *
 * The server already keeps the score, marks and correct answers out of the
 * answer sheet when results aren't visible. This module never invents them:
 * in "later" and "hidden" mode it only shows the student's own answers.
 */

/** "8f3a2c91-…" → "#8F3A2C91" (the same id the exam watermark shows). */
export function receiptNumber(attemptId) {
  const id = String(attemptId || '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  return id ? `#${id.toUpperCase()}` : null;
}

/**
 * How the exam ended: 'submitted' | 'expired' | 'proctor' | 'again'.
 * state: the router state from the exam page; status: the attempt's status.
 */
export function endingOf(state = {}, status = null) {
  if (state.endedByProctor || state.attemptStatus === 'terminated' || status === 'terminated') return 'proctor';
  if (state.attemptStatus === 'expired' || status === 'expired') return 'expired';
  if (state.alreadySubmitted) return 'again';
  return 'submitted';
}

export function heroText(ending, firstName) {
  if (ending === 'expired') return { title: 'Time’s up', lead: 'Your saved answers were submitted for you.' };
  if (ending === 'proctor') return { title: 'Your exam was ended', lead: 'Your proctor stopped the exam. Your saved answers were submitted.' };
  if (ending === 'again') return { title: 'Already submitted', lead: 'This exam is done. Here’s your summary.' };
  return {
    title: 'Exam submitted',
    lead: firstName ? `Nicely done, ${firstName}. Your answers are in and saved.` : 'Your answers are in and saved.',
  };
}

export function submittedBy(ending) {
  if (ending === 'expired') return 'When time ran out';
  if (ending === 'proctor') return 'By your proctor';
  return 'By you';
}

/**
 * 'shown' (score visible), 'pending' (visible, written answers still being
 * marked), 'later' (released later, not yet), 'hidden' (never shown) or
 * 'unknown' (the result couldn't be loaded just now).
 * result: { visible, visibility, pending } as the page keeps it; no result
 * (older database without the answer sheet) counts as shown.
 */
export function resultMode(result) {
  if (!result) return 'shown';
  // The result couldn't be loaded (network error): show no score at all.
  if (result.unavailable) return 'unknown';
  if (!result.visible) return result.visibility === 'after_release' ? 'later' : 'hidden';
  return result.pending ? 'pending' : 'shown';
}

export const showsScore = (mode) => mode === 'shown' || mode === 'pending';

/** 'pass' | 'fail' | 'pending' | null (no pass mark set). */
export function verdictOf(result, mode) {
  if (mode === 'pending') return 'pending';
  if (mode !== 'shown' || !result) return null;
  if (result.passed === true) return 'pass';
  if (result.passed === false) return 'fail';
  return null;
}

/** Marks still needed to reach the pass mark (0 when passed or unknown). */
export function marksShort(result) {
  if (!result || result.passPct === null || result.passPct === undefined) return 0;
  const need = (Number(result.passPct) / 100) * Number(result.marksTotal || 0) - Number(result.marksObtained || 0);
  return need > 0 ? Math.ceil(need * 100) / 100 : 0;
}

export const fmtNum = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
};

const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';

/** "C · 120 m" for an option letter, or the written text. */
function answerText(q, value) {
  if (!has(value)) return null;
  const v = String(value).trim();
  if (q.type === 'mcq' || q.options?.length) {
    const opt = (q.options || []).find((o) => String(o.letter).toUpperCase() === v.toUpperCase());
    if (opt) return `${opt.letter} · ${opt.text}`;
  }
  return v;
}

/**
 * One row per question for the review list.
 * status: good (full marks) | part (some marks) | bad | skip | wait (being
 * marked) | '' (results not shown: no right or wrong).
 * key: the correct answer, only when results show and the answer wasn't right.
 */
export function reviewRows(questions = [], mode) {
  const visible = showsScore(mode);
  return questions.map((q, i) => {
    const you = answerText(q, q.student_answer);
    const written = q.type !== 'mcq';
    const max = Number(q.marks);
    const awarded = q.awarded === null || q.awarded === undefined ? null : Number(q.awarded);
    let status = '';
    if (visible) {
      if (!you) status = 'skip';
      else if (awarded === null && typeof q.correct !== 'boolean') status = written && mode === 'pending' ? 'wait' : '';
      else if (q.correct === true || (awarded !== null && Number.isFinite(max) && max > 0 && awarded >= max)) status = 'good';
      else if (awarded !== null && awarded > 0) status = 'part';
      else status = 'bad';
    }
    const markText = !visible || status === 'wait' || status === ''
      ? null
      : awarded !== null && Number.isFinite(max) ? `${fmtNum(awarded)} / ${fmtNum(max)}` : null;
    const keyText = visible && status !== 'good' && status !== 'wait' ? answerText(q, q.correct_answer) : null;
    return {
      n: i + 1,
      text: q.text || `Question ${i + 1}`,
      written,
      you,
      status,
      markText,
      key: keyText && keyText !== you ? keyText : null,
      feedback: visible && status !== 'wait' && has(q.feedback) ? String(q.feedback) : null,
    };
  });
}

export function reviewCounts(rows) {
  const c = { all: rows.length, good: 0, part: 0, bad: 0, skip: 0, wait: 0, answered: 0 };
  rows.forEach((r) => {
    if (r.you) c.answered += 1;
    if (r.status === 'good') c.good += 1;
    else if (r.status === 'part') c.part += 1;
    else if (r.status === 'bad') c.bad += 1;
    else if (r.status === 'skip') c.skip += 1;
    else if (r.status === 'wait') c.wait += 1;
  });
  return c;
}

/** Review filter: all | good | part | bad | skip. */
export function rowShown(filter, row) {
  if (filter === 'good') return row.status === 'good';
  if (filter === 'part') return row.status === 'part';
  if (filter === 'bad') return row.status === 'bad';
  if (filter === 'skip') return row.status === 'skip';
  return true;
}

/** What the PDF has in it, listed next to the download button. */
export function pdfContents(mode) {
  if (showsScore(mode)) {
    return {
      title: 'Result & answer key',
      sub: 'A copy to keep. Fine to print.',
      items: [
        { yes: true, text: 'Your details and receipt number' },
        { yes: true, text: 'Your score and the pass mark' },
        { yes: true, text: 'Every answer, with the correct one' },
        { yes: true, text: 'Your teacher’s notes' },
      ],
    };
  }
  return {
    title: 'Your answers',
    sub: 'A copy of what you submitted, to keep.',
    items: [
      { yes: true, text: 'Your details and receipt number' },
      { yes: true, text: 'Every answer you gave' },
      { yes: false, text: mode === 'later' ? 'No score until results are released' : 'No score' },
      { yes: false, text: 'No correct answers' },
    ],
  };
}

/** "34 of 40 min", "34 min", or null. */
export function timeUsed(startedAt, submittedAt, durationMinutes) {
  const a = Date.parse(startedAt);
  const b = Date.parse(submittedAt);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  let used = Math.max(1, Math.round((b - a) / 60000));
  const total = Number(durationMinutes);
  if (Number.isFinite(total) && total > 0) {
    used = Math.min(used, total);
    return `${used} of ${total} min`;
  }
  return `${used} min`;
}
