/**
 * Question format helpers.
 *
 * Stored format (exams.questions, JSON import, Groq output):
 *   { id?, question, type: 'mcq' | 'answerable', optionA..optionD, correct_answer, marks? }
 * Builder format (v2 editor):
 *   { id, type: 'mcq' | 'written', text, options: [4], correct: 0-3, expected: '', marks, source_id? }
 * source_id / source_question_id: the Question Bank question an exam copy came
 * from (powers "Used in N exams"); absent for questions written in the exam.
 *
 * Fix vs the old app: every question gets a stable `id` (the old answer-sheet
 * PDF looked answers up by id, but created questions had none).
 */

export const LETTERS = ['A', 'B', 'C', 'D'];

let seq = 0;
export const newId = () => `q_${Date.now().toString(36)}_${(seq += 1).toString(36)}`;

/* ---------- marks: whole numbers 1-100 (user rule, 2026-12-13) ---------- */
export const MARKS_MIN = 1;
export const MARKS_MAX = 100;
/** New questions: 1 per multiple choice, 5 per written, unless the exam sets its own. */
export const DEFAULT_MARKS = { mcq: 1, written: 5 };
/** What grading counts for a question with no marks saved (submit_student_exam_attempt_v1). */
export const UNSET_MARKS_GRADED_AS = 1;

/** A marks value as a whole number from 1 to 100, or null when it isn't one. */
export function cleanMarks(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(MARKS_MAX, Math.max(MARKS_MIN, Math.round(n)));
}

/** { mcq, written } with both values clean (falls back to DEFAULT_MARKS). */
export function markDefaults(d) {
  return { mcq: cleanMarks(d?.mcq) ?? DEFAULT_MARKS.mcq, written: cleanMarks(d?.written) ?? DEFAULT_MARKS.written };
}

/**
 * Defaults for an exam being edited: the most used marks of each type, so new
 * questions match the paper (no questions of a type: DEFAULT_MARKS).
 */
export function guessMarkDefaults(questions = []) {
  const pick = (type) => {
    const counts = new Map();
    questions.filter((q) => q.type === type && !q.marksUnset).forEach((q) => counts.set(q.marks, (counts.get(q.marks) || 0) + 1));
    let best = null;
    counts.forEach((n, m) => { if (best === null || n > counts.get(best)) best = m; });
    return best ?? DEFAULT_MARKS[type];
  };
  return markDefaults({ mcq: pick('mcq'), written: pick('written') });
}

/** Questions that arrived without marks (AI, JSON import) get the exam's defaults. */
export function applyDefaultMarks(questions, defaults) {
  const d = markDefaults(defaults);
  return questions.map((q) => {
    if (!q.marksUnset) return q;
    const { marksUnset: _unset, ...rest } = q;
    return { ...rest, marks: d[q.type] };
  });
}

/** "Set marks": every question of one type gets these marks. */
export function setMarksForType(questions, type, marks) {
  const m = cleanMarks(marks);
  if (m === null) return questions;
  return questions.map((q) => {
    if (q.type !== type) return q;
    const { marksUnset: _unset, ...rest } = q;
    return { ...rest, marks: m };
  });
}

/** Total marks of the paper. */
export const totalMarks = (questions = []) => questions.reduce((s, q) => s + (cleanMarks(q.marks) ?? 0), 0);

export function newQuestion(type = 'mcq', defaults = DEFAULT_MARKS) {
  return { id: newId(), type, text: '', options: ['', '', '', ''], correct: 0, expected: '', marks: markDefaults(defaults)[type === 'mcq' ? 'mcq' : 'written'] };
}

/** Copy of a bank question for an exam: editor fields, a fresh id, and the bank id it came from. */
export function copyForExam(q) {
  return {
    id: newId(),
    type: q.type,
    text: q.text,
    options: [...q.options],
    correct: q.correct,
    expected: q.expected,
    marks: q.marks,
    source_id: q.id,
  };
}

/**
 * unsetAs: the marks to show when the question has none saved. Loading a
 * saved exam passes { mcq: 1, written: 1 }: what grading used for it. The
 * question is then marked `marksUnset` (never saved) so the builder can say so.
 */
export function fromStored(q, unsetAs = DEFAULT_MARKS) {
  const isMcq = q.type === 'mcq';
  const saved = cleanMarks(q.marks);
  const fallback = markDefaults(unsetAs)[isMcq ? 'mcq' : 'written'];
  return {
    id: q.id || newId(),
    type: isMcq ? 'mcq' : 'written',
    text: q.question || '',
    options: isMcq ? [q.optionA, q.optionB, q.optionC, q.optionD].map((o) => o || '') : ['', '', '', ''],
    correct: isMcq ? Math.max(0, LETTERS.indexOf(q.correct_answer)) : 0,
    expected: isMcq ? '' : q.correct_answer || '',
    marks: saved ?? fallback,
    ...(saved === null ? { marksUnset: true } : {}),
    ...(q.source_question_id ? { source_id: q.source_question_id } : {}),
  };
}

export function toStored(q) {
  const source = q.source_id ? { source_question_id: q.source_id } : {};
  if (q.type === 'mcq') {
    return {
      ...source,
      id: q.id,
      question: q.text.trim(),
      type: 'mcq',
      optionA: q.options[0].trim(),
      optionB: q.options[1].trim(),
      optionC: q.options[2].trim(),
      optionD: q.options[3].trim(),
      correct_answer: LETTERS[q.correct],
      marks: cleanMarks(q.marks),
    };
  }
  return { ...source, id: q.id, question: q.text.trim(), type: 'answerable', correct_answer: q.expected.trim(), marks: cleanMarks(q.marks) };
}

/** Problems that block publishing. Empty array = complete. */
export function questionIssues(q) {
  const issues = [];
  if (!q.text.trim()) issues.push('Question text is empty');
  if (q.type === 'mcq' && q.options.some((o) => !o.trim())) issues.push('All 4 options are required');
  if (!Number.isInteger(Number(q.marks)) || q.marks < MARKS_MIN || q.marks > MARKS_MAX || q.marks === '') issues.push(`Marks must be a whole number from ${MARKS_MIN} to ${MARKS_MAX}`);
  return issues;
}

/**
 * Validate an imported JSON array in the stored format.
 * Same rules as the old admin's importer (removed in Phase 11).
 * Returns { questions } or { error }.
 */
export function parseImportedJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: `Invalid JSON: ${e.message}` };
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.questions) ? data.questions : null;
  if (!list) return { error: 'Expected an array of questions (or an object with a "questions" array).' };
  if (!list.length) return { error: 'The array is empty.' };

  for (let i = 0; i < list.length; i += 1) {
    const q = list[i];
    const n = i + 1;
    if (!q || typeof q !== 'object') return { error: `Question ${n} is not an object.` };
    if (!q.question) return { error: `Question ${n} is missing "question".` };
    if (!['mcq', 'answerable'].includes(q.type)) return { error: `Question ${n} has type "${q.type}". Use "mcq" or "answerable".` };
    if (q.type === 'mcq') {
      if (!q.optionA || !q.optionB || !q.optionC || !q.optionD) return { error: `Question ${n} (mcq) needs optionA–optionD.` };
      if (!LETTERS.includes(q.correct_answer)) return { error: `Question ${n} (mcq) needs correct_answer A, B, C or D.` };
    }
  }
  return { questions: list.map((q) => fromStored(q)) };
}

export const SAMPLE_JSON = JSON.stringify(
  [
    {
      question: 'What is the SI unit of energy?',
      type: 'mcq',
      optionA: 'Newton',
      optionB: 'Joule',
      optionC: 'Watt',
      optionD: 'Pascal',
      correct_answer: 'B',
    },
    {
      question: "Explain Newton's second law of motion with an example.",
      type: 'answerable',
      correct_answer: 'Force equals mass times acceleration (F = ma). Example: pushing a heavier cart needs more force for the same acceleration.',
    },
  ],
  null,
  2,
);
