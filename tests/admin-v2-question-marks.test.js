import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MARKS, applyDefaultMarks, cleanMarks, fromStored, guessMarkDefaults, newQuestion, parseImportedJson,
  questionIssues, setMarksForType, toStored, totalMarks,
} from '../src/admin-v2/utils/questionFormat.js';

const mcq = (marks) => ({ question: 'Q', type: 'mcq', optionA: 'a', optionB: 'b', optionC: 'c', optionD: 'd', correct_answer: 'A', ...(marks === undefined ? {} : { marks }) });
const written = (marks) => ({ question: 'W', type: 'answerable', correct_answer: 'x', ...(marks === undefined ? {} : { marks }) });

describe('question marks (whole numbers 1-100)', () => {
  it('cleanMarks', () => {
    assert.equal(cleanMarks(3), 3);
    assert.equal(cleanMarks('7'), 7);
    assert.equal(cleanMarks(2.6), 3);
    assert.equal(cleanMarks(0), 1);
    assert.equal(cleanMarks(500), 100);
    assert.equal(cleanMarks(''), null);
    assert.equal(cleanMarks('abc'), null);
    assert.equal(cleanMarks(null), null);
  });

  it('new questions use the defaults, or the exam’s own', () => {
    assert.equal(newQuestion('mcq').marks, DEFAULT_MARKS.mcq);
    assert.equal(newQuestion('written').marks, DEFAULT_MARKS.written);
    assert.equal(newQuestion('mcq', { mcq: 2, written: 10 }).marks, 2);
    assert.equal(newQuestion('written', { mcq: 2, written: 10 }).marks, 10);
  });

  it('a saved exam without marks shows what grading counted (1) and is flagged', () => {
    const q = fromStored(written(), { mcq: 1, written: 1 });
    assert.equal(q.marks, 1);
    assert.equal(q.marksUnset, true);
    assert.equal(fromStored(written(6), { mcq: 1, written: 1 }).marksUnset, undefined);
    assert.equal('marksUnset' in toStored(q), false);
    assert.equal(toStored(q).marks, 1);
  });

  it('imported or AI questions without marks take the exam defaults', () => {
    const { questions } = parseImportedJson(JSON.stringify([mcq(), written(), mcq(4)]));
    const out = applyDefaultMarks(questions, { mcq: 2, written: 8 });
    assert.deepEqual(out.map((q) => q.marks), [2, 8, 4]);
    assert.ok(out.every((q) => !q.marksUnset));
  });

  it('Set marks changes one type only', () => {
    const qs = [fromStored(mcq(1)), fromStored(written(5)), fromStored(mcq(), { mcq: 1, written: 1 })];
    const out = setMarksForType(qs, 'mcq', 3);
    assert.deepEqual(out.map((q) => q.marks), [3, 5, 3]);
    assert.ok(!out[2].marksUnset);
    assert.equal(totalMarks(out), 11);
  });

  it('guessMarkDefaults picks the most used marks per type', () => {
    const qs = [mcq(2), mcq(2), mcq(1), written(10)].map((q) => fromStored(q));
    assert.deepEqual(guessMarkDefaults(qs), { mcq: 2, written: 10 });
    assert.deepEqual(guessMarkDefaults([]), DEFAULT_MARKS);
  });

  it('marks must be a whole number from 1 to 100', () => {
    const base = { ...newQuestion('mcq'), text: 'Q', options: ['a', 'b', 'c', 'd'] };
    assert.deepEqual(questionIssues({ ...base, marks: 3 }), []);
    for (const bad of ['', 0, 101, 2.5]) {
      assert.match(questionIssues({ ...base, marks: bad })[0] || '', /whole number/);
    }
  });
});
