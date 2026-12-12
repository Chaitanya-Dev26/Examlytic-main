import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closingInfo, countdownParts, examFacts, formatCountdown } from '../src/student/pages/examDetails.js';

const NOW = Date.parse('2026-12-11T10:00:00Z');

test('closingInfo: no closing time, nothing to show', () => {
  assert.equal(closingInfo({ endAt: null, now: NOW }), null);
  assert.equal(closingInfo({ endAt: 'not a date', now: NOW }), null);
});

test('closingInfo: the ring empties over the open window', () => {
  const info = closingInfo({ startAt: '2026-12-11T09:00:00Z', endAt: '2026-12-11T12:00:00Z', now: NOW });
  assert.equal(info.secondsLeft, 2 * 3600);
  assert.ok(Math.abs(info.fraction - 2 / 3) < 1e-9);
  assert.equal(info.urgent, false);
  assert.equal(info.closed, false);
});

test('closingInfo: urgent in the last 15 minutes, closed at the end', () => {
  assert.equal(closingInfo({ endAt: '2026-12-11T10:10:00Z', now: NOW }).urgent, true);
  const closed = closingInfo({ endAt: '2026-12-11T09:59:00Z', now: NOW });
  assert.equal(closed.closed, true);
  assert.equal(closed.secondsLeft, 0);
  assert.equal(closed.urgent, false);
});

test('formatCountdown', () => {
  assert.equal(formatCountdown(5025), '1:23:45');
  assert.equal(formatCountdown(300), '5:00');
  assert.equal(formatCountdown(-4), '0:00');
});

test('examFacts: time per question and how many to pass', () => {
  assert.deepEqual(examFacts({ questionCount: 20, durationMinutes: 45, passPercentage: 40 }),
    { count: 20, perQuestion: '≈ 2 min', passPercent: 40, passCount: 8 });
  assert.equal(examFacts({ questionCount: 3, durationMinutes: 10, passPercentage: 50 }).passCount, 2);
  assert.equal(examFacts({ questionCount: 60, durationMinutes: 30 }).perQuestion, '≈ 30 sec');
  const none = examFacts({ questionCount: 0, durationMinutes: 0, passPercentage: null });
  assert.deepEqual(none, { count: 0, perQuestion: null, passPercent: null, passCount: null });
});

test('countdownParts splits seconds for the opens-in countdown', () => {
  assert.deepEqual(countdownParts(2 * 86400 + 3 * 3600 + 14 * 60 + 9), { days: 2, hours: 3, minutes: 14, seconds: 9 });
  assert.deepEqual(countdownParts(-5), { days: 0, hours: 0, minutes: 0, seconds: 0 });
});
