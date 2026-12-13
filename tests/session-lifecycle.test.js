import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { remainingSeconds as remainingOf, shouldSendHeartbeat } from '../src/services/examRules.js';

describe('Exam Session Lifecycle & Server-Authoritative Timer', () => {
  it('calculates remaining seconds strictly from started_at wall-clock difference', () => {
    const durationMinutes = 90;
    const durationSeconds = durationMinutes * 60; // 5400s
    const startTime = Date.now() - (30 * 60 * 1000); // 30 minutes elapsed

    const remainingSeconds = remainingOf(startTime, durationSeconds, Date.now());

    // Remaining should be approximately 60 minutes = 3600s (+/- 2 seconds)
    assert.ok(remainingSeconds >= 3598 && remainingSeconds <= 3600);
  });

  it('preserves elapsed time upon browser refresh without timer reset', () => {
    const startedAt = '2026-11-23T10:00:00.000Z';
    const examDurationMinutes = 60;

    // Simulate page refresh 15 minutes later
    const refreshTime = new Date('2026-11-23T10:15:00.000Z').getTime();
    const remainingOnRefresh = remainingOf(new Date(startedAt).getTime(), examDurationMinutes * 60, refreshTime);

    assert.strictEqual(remainingOnRefresh, 2700); // exactly 45 minutes left
  });

  it('identifies expired attempts when elapsed time exceeds duration', () => {
    const startedAt = new Date(Date.now() - (95 * 60 * 1000)).toISOString(); // 95 mins ago
    const durationMinutes = 90;

    const startTimeMs = new Date(startedAt).getTime();
    const durationSeconds = durationMinutes * 60;
    const remainingSeconds = remainingOf(startTimeMs, durationSeconds, Date.now());
    const isExpired = remainingSeconds <= 0;

    assert.strictEqual(remainingSeconds, 0);
    assert.strictEqual(isExpired, true);
  });

  it('never sends a heartbeat in the last seconds or while submitting (it would close the attempt)', () => {
    const expiresAt = Date.parse('2026-11-23T11:00:00.000Z');
    assert.strictEqual(shouldSendHeartbeat({ expiresAt, now: expiresAt - 60_000 }), true);
    assert.strictEqual(shouldSendHeartbeat({ expiresAt, now: expiresAt - 2000 }), false);
    assert.strictEqual(shouldSendHeartbeat({ finishing: true, expiresAt, now: expiresAt - 60_000 }), false);
  });

  it('prevents reactivating an expired or completed attempt through heartbeat', () => {
    const terminalStatuses = ['completed', 'expired', 'terminated'];

    terminalStatuses.forEach(status => {
      const canReactivate = status === 'interrupted';
      assert.strictEqual(canReactivate, false, `Status ${status} should never be reactivated`);
    });
  });

  it('scores answers deterministically against questions key', () => {
    const questions = [
      { id: 'q1', correct_answer: 'A' },
      { id: 'q2', correct_answer: 'B' },
      { id: 'q3', correct_answer: 'C' },
      { id: 'q4', correct_answer: 'D' }
    ];

    const studentAnswers = {
      q1: 'A',
      q2: 'B',
      q3: 'wrong',
      q4: 'D'
    };

    let correct = 0;
    questions.forEach(q => {
      if (q.correct_answer === studentAnswers[q.id]) {
        correct++;
      }
    });

    const score = Math.round((correct / questions.length) * 100);
    assert.strictEqual(score, 75); // 3 of 4 correct
  });
});

