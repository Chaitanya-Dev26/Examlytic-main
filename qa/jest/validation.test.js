import { describe, test, expect } from '@jest/globals';
import { formatCode, nextCodeValue, codeToSubmit, codeFromLink, looksLikeLink } from '../../src/student/pages/examCodeInput.js';
import { cleanMarks, questionIssues, parseImportedJson, totalMarks } from '../../src/admin-v2/utils/questionFormat.js';
import { parseExamConfig, getDisplayInstructions, serializeExamConfig, resolveExamConfigFlag } from '../../src/utils/examConfig.js';
import { parseClock } from '../../src/admin-v2/utils/time.js';
import { parseCsv } from '../../src/admin-v2/utils/csv.js';
import { examStatus } from '../../src/admin-v2/utils/examStatus.js';
import { deviceGate, isPhoneOrTablet, MIN_WINDOW_WIDTH } from '../../src/student/pages/deviceGate.js';

describe('exam code input', () => {
  test('formats typed text as ABC-1234 and strips junk', () => {
    expect(formatCode('phy7k2q').value).toBe('PHY-7K2Q');
    expect(formatCode('p-h y!').value).toBe('PHY-');
  });
  test('first three characters must be letters', () => {
    expect(formatCode('123ABC').value).toBe('ABC-');
  });
  test('never longer than 7 characters', () => {
    expect(formatCode('PHY7K2QXXXX').chars).toHaveLength(7);
  });
  test('codeToSubmit: empty, too short and valid', () => {
    expect(codeToSubmit({ value: '' }).error).toMatch(/Enter the exam code/);
    expect(codeToSubmit({ value: 'PHY-7' }).error).toMatch(/too short/);
    expect(codeToSubmit({ value: 'phy7k2q' })).toEqual({ code: 'PHY-7K2Q' });
  });
  test('pasted link: UUID and short code are extracted', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(codeFromLink(`https://x.app/exam/${id}`)).toBe(id);
    expect(codeFromLink('https://x.app/e?code=PHY-7K2Q')).toBe('PHY-7K2Q');
    expect(looksLikeLink('https://x.app/y')).toBe(true);
    expect(looksLikeLink('PHY-7K2Q')).toBe(false);
  });
  test('backspace over the dash removes the letter before it', () => {
    expect(nextCodeValue('PHY-', 'PHY').value).toBe('PH');
  });
});

describe('question validation', () => {
  test('cleanMarks clamps to 1..100, rounds, and rejects non-numbers', () => {
    expect(cleanMarks('0')).toBe(1);
    expect(cleanMarks(250)).toBe(100);
    expect(cleanMarks('2.6')).toBe(3);
    expect(cleanMarks('')).toBeNull();
    expect(cleanMarks('abc')).toBeNull();
    expect(cleanMarks(null)).toBeNull();
  });
  test('questionIssues flags empty text, blank options and bad marks', () => {
    const ok = { text: 'Q?', type: 'mcq', options: ['a', 'b', 'c', 'd'], marks: 2 };
    expect(questionIssues(ok)).toEqual([]);
    expect(questionIssues({ ...ok, text: '  ' })).toContain('Question text is empty');
    expect(questionIssues({ ...ok, options: ['a', '', 'c', 'd'] })).toContain('All 4 options are required');
    expect(questionIssues({ ...ok, marks: 0 })).toHaveLength(1);
    expect(questionIssues({ ...ok, marks: 101 })).toHaveLength(1);
    expect(questionIssues({ ...ok, marks: 1.5 })).toHaveLength(1);
  });
  test('totalMarks sums valid marks only', () => {
    expect(totalMarks([{ marks: 2 }, { marks: 'x' }, { marks: 5 }])).toBe(7);
  });
  test('parseImportedJson rejects bad JSON, empty list, bad type and bad MCQ key', () => {
    expect(parseImportedJson('{').error).toMatch(/Invalid JSON/);
    expect(parseImportedJson('[]').error).toMatch(/empty/);
    expect(parseImportedJson('[{"question":"x","type":"foo"}]').error).toMatch(/type "foo"/);
    expect(parseImportedJson('[{"question":"x","type":"mcq","optionA":1,"optionB":1,"optionC":1,"optionD":1,"correct_answer":"E"}]').error).toMatch(/correct_answer/);
  });
});

describe('exam config, status and devices', () => {
  test('config round-trips and is hidden from display instructions', () => {
    const s = serializeExamConfig('Read carefully', { camera: false });
    expect(parseExamConfig(s)).toEqual({ camera: false });
    expect(getDisplayInstructions(s)).toBe('Read carefully');
  });
  test('malformed config never throws; flag defaults to enabled', () => {
    expect(parseExamConfig('x\n---CONFIG---\n{bad')).toBeNull();
    expect(resolveExamConfigFlag({ instructions: serializeExamConfig('', { camera: false }) }, 'camera')).toBe(false);
    expect(resolveExamConfigFlag({}, 'camera')).toBe(true);
  });
  test('parseClock handles mm:ss, h:mm:ss, blanks and invalid minutes', () => {
    expect(parseClock('13:43')).toBe(823);
    expect(parseClock('1:02:05')).toBe(3725);
    expect(parseClock('')).toBeNull();
    expect(parseClock('12:75')).toBeNaN();
    expect(parseClock('ab')).toBeNaN();
  });
  test('parseCsv handles quotes, embedded commas, CRLF and BOM', () => {
    expect(parseCsv('\uFEFFa,"b,1"\r\nc,"d ""q"""\r\n')).toEqual([['a', 'b,1'], ['c', 'd "q"']]);
  });
  test('examStatus: draft, scheduled, open, closed by window', () => {
    const now = Date.parse('2026-01-10T00:00:00Z');
    expect(examStatus({ status: 'draft' }, now)).toBe('draft');
    expect(examStatus({ status: 'published', start_at: '2026-02-01T00:00:00Z' }, now)).toBe('scheduled');
    expect(examStatus({ status: 'published', end_at: '2026-01-01T00:00:00Z' }, now)).toBe('closed');
    expect(examStatus({ status: 'published' }, now)).toBe('open');
  });
  test('device gate: phones/tablets blocked, narrow window warned, admin exempt', () => {
    expect(isPhoneOrTablet({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17)' })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: 'Macintosh', maxTouchPoints: 5 })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: 'Macintosh', maxTouchPoints: 0 })).toBe(false);
    expect(deviceGate({ phoneOrTablet: true })).toBe('device');
    expect(deviceGate({ width: MIN_WINDOW_WIDTH - 1 })).toBe('small');
    expect(deviceGate({ width: MIN_WINDOW_WIDTH })).toBeNull();
    expect(deviceGate({ phoneOrTablet: true, isAdmin: true })).toBeNull();
  });
});
