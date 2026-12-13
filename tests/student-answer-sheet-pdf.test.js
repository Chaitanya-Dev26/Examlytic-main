import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { drawAnswerSheet, pdfText, sheetFileName, sheetModel } from '../src/student/pdf/answerSheet.js';

const opts = (o) => o.map((t, i) => ({ letter: 'ABCD'[i], text: t }));
const questions = (withKeys) => [
  { type: 'mcq', text: 'Which quantity is a vector?', options: opts(['Speed', 'Mass', 'Velocity', 'Time']), student_answer: 'A', marks: 2,
    ...(withKeys ? { correct_answer: 'C', correct: false, awarded: 0 } : {}) },
  { type: 'mcq', text: 'Unit of force?', options: opts(['Joule', 'Watt', 'Newton', 'Pascal']), student_answer: 'C', marks: 2,
    ...(withKeys ? { correct_answer: 'C', correct: true, awarded: 2 } : {}) },
  { type: 'answerable', text: 'Explain inertia – use Newton’s first law.', student_answer: 'It keeps moving.\nUntil a force acts.', marks: 4,
    ...(withKeys ? { correct_answer: 'SECRETMODEL velocity stays', awarded: 3, feedback: 'SECRETNOTE good' } : {}) },
  { type: 'mcq', text: 'Skipped one', options: opts(['a', 'b', 'c', 'd']), student_answer: null, marks: 2,
    ...(withKeys ? { correct_answer: 'B', awarded: 0 } : {}) },
];
const base = (mode, withKeys = true) => ({
  mode, institution: 'Northfield College', receipt: '#8F3A2C91', submittedAt: '2026-12-13T10:42:00Z', timeUsed: '34 of 40 min',
  exam: { title: 'Physics Quiz', subject: 'Physics', code: 'PHY-7K2Q', durationMinutes: 40 },
  student: { name: 'Test Student', email: 't@example.edu', roll: '31' },
  result: { scorePct: 50, marksObtained: 5, marksTotal: 10, passPct: 50, passed: true },
  questions: questions(withKeys),
});
const render = (input) => {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: false });
  const pages = drawAnswerSheet(pdf, sheetModel(input));
  return { pages, out: pdf.output() };
};

describe('answer sheet PDF', () => {
  it('makes text safe for the built-in font', () => {
    assert.equal(pdfText('Newton’s – “ok” → ≥ ✓ 😀'), 'Newton\'s - "ok" -> >= v ?');
    assert.equal(pdfText('m/s² · é'), 'm/s² · é');
  });

  it('shown: score, verdict, correct answers and notes', () => {
    const m = sheetModel(base('shown'));
    assert.equal(m.docType, 'RESULT & ANSWER SHEET');
    assert.equal(m.result.verdict, 'PASSED');
    assert.equal(m.cards[0].options.find((o) => o.letter === 'C').label, 'CORRECT ANSWER');
    assert.equal(m.cards[0].options.find((o) => o.letter === 'A').role, 'wrong');
    assert.equal(m.cards[2].model, 'SECRETMODEL velocity stays');
    assert.equal(m.cards[2].note, 'SECRETNOTE good');
    const { pages, out } = render(base('shown'));
    assert.ok(pages >= 2);
    assert.match(out, /SECRETMODEL/);
    assert.match(out, /PASSED/);
  });

  for (const mode of ['later', 'hidden']) {
    it(`${mode}: no score, no keys, no notes, even if the input had them`, () => {
      const m = sheetModel(base(mode, true));
      assert.equal(m.docType, 'ANSWER SHEET · STUDENT COPY');
      assert.equal(m.result, null);
      assert.ok(m.noResult);
      assert.ok(m.cards.every((c) => !c.note && !c.model));
      assert.ok(m.cards.flatMap((c) => c.options || []).every((o) => o.role === '' || o.role === 'you'));
      assert.deepEqual(m.tiles.map((t) => t.sub), ['answered', 'answered', 'answered', 'skipped']);
      const { out } = render(base(mode, true));
      assert.doesNotMatch(out, /SECRETMODEL|SECRETNOTE|CORRECT ANSWER|PASSED|3\/4/);
      assert.match(out, /It keeps moving/);
    });
  }

  it('pending: written answer shows as being marked', () => {
    const input = base('pending');
    input.questions[2] = { ...input.questions[2], awarded: undefined, correct_answer: undefined, feedback: undefined };
    const m = sheetModel(input);
    assert.equal(m.cards[2].mark, 'Being marked');
    assert.equal(m.result.verdict, 'BEING MARKED');
    render(input);
  });

  it('no college set: Examlytic branding; many and long questions paginate', () => {
    const input = base('shown');
    input.institution = '';
    const long = 'word '.repeat(1200);
    input.questions = Array.from({ length: 70 }, (_, i) => ({ ...questions(true)[i % 4], text: i === 5 ? long : `Q ${i}`, student_answer: i === 6 ? long : questions(true)[i % 4].student_answer }));
    const m = sheetModel(input);
    assert.equal(m.brand.name, 'Examlytic');
    const { pages } = render(input);
    assert.ok(pages > 5);
  });

  it('file name', () => {
    assert.equal(sheetFileName('Physics – Motion & Forces!', '#8F3A2C91'), 'physics-motion-forces-8F3A2C91-answer-sheet.pdf');
  });
});
