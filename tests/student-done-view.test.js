import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  endingOf, heroText, marksShort, pdfContents, receiptNumber, resultMode, reviewCounts,
  reviewRows, rowShown, showsScore, submittedBy, timeUsed, verdictOf,
} from '../src/student/pages/doneView.js';

const opts = [{ letter: 'A', text: 'Speed' }, { letter: 'B', text: 'Mass' }, { letter: 'C', text: 'Velocity' }];

describe('done page: which result view', () => {
  it('visible → shown or pending; not visible → later or hidden', () => {
    assert.equal(resultMode({ visible: true, pending: false }), 'shown');
    assert.equal(resultMode({ visible: true, pending: true }), 'pending');
    assert.equal(resultMode({ visible: false, visibility: 'after_release' }), 'later');
    assert.equal(resultMode({ visible: true, unavailable: true }), 'unknown');
    assert.equal(showsScore('unknown'), false);
    assert.equal(resultMode({ visible: false, visibility: 'hidden' }), 'hidden');
    assert.equal(resultMode(null), 'shown', 'older database without the answer sheet');
    assert.equal(showsScore('later'), false);
    assert.equal(showsScore('hidden'), false);
  });

  it('verdict only when a score is shown and a pass mark is set', () => {
    assert.equal(verdictOf({ passed: true }, 'shown'), 'pass');
    assert.equal(verdictOf({ passed: false }, 'shown'), 'fail');
    assert.equal(verdictOf({ passed: null }, 'shown'), null);
    assert.equal(verdictOf({ passed: true }, 'hidden'), null);
    assert.equal(verdictOf({}, 'pending'), 'pending');
  });

  it('marks still needed for the pass mark', () => {
    assert.equal(marksShort({ passPct: 50, marksTotal: 40, marksObtained: 17 }), 3);
    assert.equal(marksShort({ passPct: 50, marksTotal: 40, marksObtained: 31 }), 0);
    assert.equal(marksShort({ passPct: null, marksTotal: 40, marksObtained: 1 }), 0);
  });
});

describe('done page: answer review', () => {
  const qs = [
    { type: 'mcq', text: 'Vector?', options: opts, student_answer: 'A', correct_answer: 'C', correct: false, awarded: 0, marks: 2 },
    { type: 'mcq', text: 'Mass unit', options: opts, student_answer: 'B', correct_answer: 'B', correct: true, awarded: 2, marks: 2 },
    { type: 'mcq', text: 'Skipped', options: opts, student_answer: '', correct_answer: 'A', correct: false, awarded: 0, marks: 2 },
    { type: 'answerable', text: 'Explain', student_answer: 'Inertia…', awarded: 3, marks: 4, correct: false, feedback: 'Good.' },
    { type: 'answerable', text: 'Describe', student_answer: 'It keeps moving', marks: 4 },
  ];

  it('results shown: right, wrong, part marks, skipped, being marked, with the key only where wrong', () => {
    const rows = reviewRows(qs, 'pending');
    assert.deepEqual(rows.map((r) => r.status), ['bad', 'good', 'skip', 'part', 'wait']);
    assert.equal(rows[0].you, 'A · Speed');
    assert.equal(rows[0].key, 'C · Velocity');
    assert.equal(rows[1].key, null, 'no key when right');
    assert.equal(rows[0].markText, '0 / 2');
    assert.equal(rows[3].markText, '3 / 4');
    assert.equal(rows[3].feedback, 'Good.');
    assert.equal(rows[4].markText, null);
    const c = reviewCounts(rows);
    assert.deepEqual([c.good, c.part, c.bad, c.skip, c.wait, c.answered], [1, 1, 1, 1, 1, 4]); // part marks counted on their own
    assert.equal(rows.filter((r) => rowShown('good', r)).length, 1);
    assert.equal(rows.filter((r) => rowShown('part', r)).length, 1);
  });

  it('results not shown: only the student’s own answers, never right/wrong, marks or key', () => {
    // What the server sends when results are hidden: no correct, awarded, feedback or key.
    const hiddenQs = qs.map(({ correct_answer: _k, correct: _c, awarded: _a, feedback: _f, ...q }) => q);
    for (const mode of ['later', 'hidden']) {
      const rows = reviewRows(hiddenQs, mode);
      rows.forEach((r) => {
        assert.equal(r.status, '');
        assert.equal(r.markText, null);
        assert.equal(r.key, null);
        assert.equal(r.feedback, null);
      });
      assert.equal(rows[0].you, 'A · Speed');
      assert.equal(rows[2].you, null);
    }
    // Even if a key slipped through, it is not shown.
    const leaky = reviewRows(qs, 'hidden');
    assert.ok(leaky.every((r) => r.key === null && r.markText === null && r.feedback === null));
  });
});

describe('done page: receipt and wording', () => {
  it('receipt number', () => {
    assert.equal(receiptNumber('8f3a2c91-1111-2222'), '#8F3A2C91');
    assert.equal(receiptNumber(null), null);
  });
  it('how it ended', () => {
    assert.equal(endingOf({ endedByProctor: 'x' }), 'proctor');
    assert.equal(endingOf({}, 'terminated'), 'proctor');
    assert.equal(endingOf({ attemptStatus: 'expired' }), 'expired');
    assert.equal(endingOf({ alreadySubmitted: true }), 'again');
    assert.equal(endingOf({}, 'completed'), 'submitted');
    assert.equal(submittedBy('expired'), 'When time ran out');
    assert.match(heroText('submitted', 'Aarav').lead, /Aarav/);
    assert.equal(heroText('submitted', '').lead, 'Your answers are in and saved.');
  });
  it('time used', () => {
    assert.equal(timeUsed('2026-12-13T10:00:00Z', '2026-12-13T10:34:10Z', 40), '34 of 40 min');
    assert.equal(timeUsed('2026-12-13T10:00:00Z', '2026-12-13T10:50:00Z', 40), '40 of 40 min');
    assert.equal(timeUsed('2026-12-13T10:00:00Z', '2026-12-13T10:05:00Z', null), '5 min');
    assert.equal(timeUsed(null, '2026-12-13T10:05:00Z', 40), null);
  });
  it('the PDF card says what is (and isn’t) inside', () => {
    assert.equal(pdfContents('shown').title, 'Result & answer key');
    const hidden = pdfContents('hidden');
    assert.equal(hidden.title, 'Your answers');
    assert.ok(hidden.items.some((i) => !i.yes && i.text === 'No correct answers'));
    assert.match(pdfContents('later').items[2].text, /released/);
  });
});
