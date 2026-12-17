import { describe, test, expect } from '@jest/globals';
import { gradeAnswers, isAnswerCorrect, answerKeyOf, isMissingFunctionError } from '../../src/services/grading.js';

const mcq = (id, key, extra = {}) => ({ id, type: 'mcq', correct_answer: key, optionA: 'Red', optionB: 'Blue', optionC: 'Green', optionD: 'Pink', ...extra });

describe('grading', () => {
  test('all correct scores 100', () => {
    const r = gradeAnswers([mcq('a', 'A'), mcq('b', 'B')], { a: 'A', b: 'B' });
    expect(r).toEqual({ score: 100, correctCount: 2, totalQuestions: 2, gradable: true });
  });
  test('none correct scores 0 but stays gradable', () => {
    const r = gradeAnswers([mcq('a', 'A')], { a: 'D' });
    expect(r.score).toBe(0);
    expect(r.gradable).toBe(true);
  });
  test('rounds to 2 decimals (1 of 3 = 33.33)', () => {
    expect(gradeAnswers([mcq('a', 'A'), mcq('b', 'A'), mcq('c', 'A')], { a: 'A' }).score).toBe(33.33);
  });
  test('comparison ignores case and surrounding spaces', () => {
    expect(isAnswerCorrect(mcq('a', 'b'), 0, { a: '  B ' })).toBe(true);
  });
  test('MCQ accepts full option text of the correct answer', () => {
    expect(isAnswerCorrect(mcq('a', 'B'), 0, { a: 'blue' })).toBe(true);
  });
  test('MCQ option text of a WRONG option is not accepted', () => {
    expect(isAnswerCorrect(mcq('a', 'B'), 0, { a: 'Red' })).toBe(false);
  });
  test('finds answers stored under q-<index> and bare index', () => {
    const qs = [{ type: 'written', answer: 'paris' }, { type: 'written', answer: 'rome' }];
    expect(gradeAnswers(qs, { 'q-0': 'Paris', 1: 'Rome' }).correctCount).toBe(2);
  });
  test('boundary: empty / missing / null question list is not gradable and never a fake 0', () => {
    for (const q of [[], null, undefined]) expect(gradeAnswers(q, {}).score).toBeNull();
  });
  test('questions without any answer key are not gradable (score null)', () => {
    expect(gradeAnswers([{ id: 1, type: 'written' }], { 1: 'x' })).toMatchObject({ score: null, gradable: false });
  });
  test('blank student answer is never correct, even if key is blank-like', () => {
    expect(isAnswerCorrect(mcq('a', 'A'), 0, { a: '' })).toBe(false);
    expect(isAnswerCorrect(mcq('a', 'A'), 0, null)).toBe(false);
  });
  test('answerKeyOf supports every key alias and bad input', () => {
    expect(answerKeyOf({ correctAnswer: 'c' })).toBe('C');
    expect(answerKeyOf({ expected_answer: ' x ' })).toBe('X');
    expect(answerKeyOf(null)).toBe('');
  });
  test('isMissingFunctionError recognises missing RPC codes/messages only', () => {
    expect(isMissingFunctionError({ code: 'PGRST202' })).toBe(true);
    expect(isMissingFunctionError({ message: 'function foo does not exist' })).toBe(true);
    expect(isMissingFunctionError({ code: '500', message: 'boom' })).toBe(false);
    expect(isMissingFunctionError(null)).toBe(false);
  });
});
